import { hashRunnerCredential } from "../runnerSecurity";
import { Router } from "express";
import { z } from "zod";
import { DeploymentStatus, WorkspaceRole } from "@deployx/prisma-phase5";
import { prisma } from "../db";
import { AuthRequest, requireRoles } from "../middleware/auth";
import { requireRunner, RunnerRequest } from "../middleware/runnerAuth";
import { getExecutionProviderReadiness } from "../executionProvider";
import { deploymentQueue, enqueueDeployment } from "../queue";
import { ACTIVE_DEPLOYMENT_STATES, MAX_RUNNER_ATTEMPTS, recoverExpiredRunnerLeases, RUNNER_LEASE_SECONDS, RUNNER_OFFLINE_SECONDS, redactDeploymentText, writeDeploymentLog, writeDeploymentLogs } from "../runnerLifecycle";
import { publicRepositoryReference, RunnerJobContract, RUNNER_RESOURCE_POLICY } from "../runnerContract";

export const runnersRouter = Router();
export const runnerAgentRouter = Router();
const managers = [WorkspaceRole.OWNER, WorkspaceRole.ADMIN];
const mutators = [WorkspaceRole.OWNER, WorkspaceRole.ADMIN, WorkspaceRole.DEVELOPER];

runnersRouter.get("/", async (req: AuthRequest, res, next) => {
  try {
    const runners = await prisma.runner.findMany({ where: { workspaceId: req.workspaceId! }, include: { project: { select: { id: true, name: true } } }, orderBy: { createdAt: "desc" } });
    const now = Date.now();
    const provider = getExecutionProviderReadiness();
    res.json({ executionProviderConfigured: provider.available && provider.executesUntrustedCode, executionProvider: provider.kind, runners: runners.map(({ credentialHash: _credentialHash, ...runner }) => ({
      ...runner,
      status: runner.status === "DISABLED" ? "DISABLED" : !runner.lastHeartbeatAt || now - runner.lastHeartbeatAt.getTime() > RUNNER_OFFLINE_SECONDS * 1000 ? "OFFLINE" : runner.status
    })) });
  } catch (error) { next(error); }
});

runnersRouter.post("/", requireRoles(...managers), async (req: AuthRequest, res, next) => {
  try {
    const input = z.object({ name: z.string().trim().min(2).max(80), projectId: z.string().min(1).optional(), credential: z.string().regex(/^dxr_[A-Za-z0-9_-]{43}$/) }).parse(req.body);
    if (input.projectId && !await prisma.project.findFirst({ where: { id: input.projectId, workspaceId: req.workspaceId! }, select: { id: true } })) return res.status(404).json({ error: "Project not found" });
    const runner = await prisma.runner.create({ data: { name: input.name, credentialHash: hashRunnerCredential(input.credential), workspaceId: req.workspaceId!, projectId: input.projectId || null }, select: { id: true, name: true, status: true, projectId: true, createdAt: true } });
    await prisma.auditLog.create({ data: { userId: req.userId!, workspaceId: req.workspaceId!, action: "runner.registered", details: { runnerId: runner.id, projectId: runner.projectId } } });
    // Credential material is provided by the enrolling client and is never echoed.
    res.status(201).json({ runner, credentialStoredAs: "sha256-hash", message: "Runner registered. The credential is never returned by the API." });
  } catch (error) { next(error); }
});

runnersRouter.delete("/:runnerId", requireRoles(...managers), async (req: AuthRequest, res, next) => {
  try {
    const runnerId = z.string().min(1).parse(req.params.runnerId);
    const result = await prisma.runner.updateMany({ where: { id: runnerId, workspaceId: req.workspaceId! }, data: { status: "DISABLED", disabledAt: new Date() } });
    if (!result.count) return res.status(404).json({ error: "Runner not found" });
    await prisma.auditLog.create({ data: { userId: req.userId!, workspaceId: req.workspaceId!, action: "runner.revoked", details: { runnerId } } });
    res.status(204).send();
  } catch (error) { next(error); }
});

runnerAgentRouter.use(requireRunner);

runnerAgentRouter.post("/heartbeat", async (req: RunnerRequest, res, next) => {
  try {
    const active = await prisma.deployment.findFirst({ where: { runnerId: req.runner!.id, status: { in: ACTIVE_DEPLOYMENT_STATES } }, orderBy: { startedAt: "desc" }, select: { id: true, status: true, cancellationRequestedAt: true } });
    const now = new Date();
    await prisma.runner.update({ where: { id: req.runner!.id }, data: { lastHeartbeatAt: now, status: active ? "BUSY" : "ONLINE" } });
    if (active) await prisma.deployment.updateMany({ where: { id: active.id, runnerId: req.runner!.id, status: { in: ACTIVE_DEPLOYMENT_STATES } }, data: { leaseExpiresAt: new Date(now.getTime() + RUNNER_LEASE_SECONDS * 1000) } });
    res.json({ status: active ? "BUSY" : "ONLINE", leaseSeconds: RUNNER_LEASE_SECONDS, activeJob: active ? { deploymentId: active.id, status: active.status, cancellationRequested: Boolean(active.cancellationRequestedAt) } : null });
  } catch (error) { next(error); }
});

runnerAgentRouter.post("/claim", async (req: RunnerRequest, res, next) => {
  try {
    const provider = getExecutionProviderReadiness();
    if (!provider.available) return res.status(503).json({ error: "No secure execution provider is configured; jobs remain queued." });
    await recoverExpiredRunnerLeases(req.runner!.workspaceId);
    const lock = await prisma.runner.updateMany({ where: { id: req.runner!.id, disabledAt: null, status: { not: "BUSY" } }, data: { status: "BUSY", lastHeartbeatAt: new Date() } });
    if (!lock.count) return res.json({ job: null, status: "BUSY", waitingReason: "Runner already has an active claim." });
    const active = await prisma.deployment.findFirst({ where: { runnerId: req.runner!.id, status: { in: ACTIVE_DEPLOYMENT_STATES } }, orderBy: { startedAt: "desc" }, select: { id: true, status: true, cancellationRequestedAt: true } });
    if (active) {
      await prisma.runner.update({ where: { id: req.runner!.id }, data: { status: "BUSY", lastHeartbeatAt: new Date() } });
      return res.json({ job: null, status: "BUSY", activeJob: { deploymentId: active.id, status: active.status, cancellationRequested: Boolean(active.cancellationRequestedAt) } });
    }
    for (let attempt = 0; attempt < 10; attempt++) {
      const candidate = await prisma.deployment.findFirst({
        where: { project: { workspaceId: req.runner!.workspaceId, ...(req.runner!.projectId ? { id: req.runner!.projectId } : {}) }, status: "QUEUED", attempt: { lt: MAX_RUNNER_ATTEMPTS } },
        include: { project: { select: { id: true, name: true, repositoryUrl: true, installCommand: true, buildCommand: true, outputDirectory: true, defaultBranch: true } }, environment: { select: { id: true, name: true, type: true } } },
        orderBy: { createdAt: "asc" }
      });
      if (!candidate) {
        await prisma.runner.update({ where: { id: req.runner!.id }, data: { status: "ONLINE", lastHeartbeatAt: new Date() } });
        return res.json({ job: null, status: "ONLINE", waitingReason: "No queued deployment is available for this runner." });
      }
      const now = new Date();
      const claimed = await prisma.deployment.updateMany({
        where: { id: candidate.id, status: "QUEUED", attempt: candidate.attempt },
        data: { status: "INITIALIZING", runnerId: req.runner!.id, attempt: { increment: 1 }, startedAt: now, leaseExpiresAt: new Date(now.getTime() + RUNNER_LEASE_SECONDS * 1000), waitingReason: null, errorMessage: null, failureCode: null, finishedAt: null }
      });
      if (!claimed.count) continue;
      await prisma.runner.update({ where: { id: req.runner!.id }, data: { status: "BUSY", lastHeartbeatAt: now } });
      await writeDeploymentLog(candidate.id, req.runner!.id, "INFO", `Claimed by runner ${req.runner!.id}; execution policy requires an isolated, ephemeral environment.`);
      // The BullMQ item is only a wake-up signal. Database compare-and-set is the
      // authoritative claim; if a worker already owns the item it will observe the
      // non-QUEUED state and cannot start a second execution.
      const queueJob = await deploymentQueue.getJob(candidate.id);
      if (queueJob && ["waiting", "delayed", "completed", "failed"].includes(await queueJob.getState())) await queueJob.remove().catch(() => undefined);
      const job: RunnerJobContract = {
        deploymentId: candidate.id, status: "INITIALIZING", attempt: candidate.attempt + 1,
        project: { ...candidate.project, repositoryUrl: publicRepositoryReference(candidate.project.repositoryUrl) }, environment: candidate.environment,
        branch: candidate.branch, commitSha: candidate.commitSha, commitMessage: candidate.commitMessage,
        resourcePolicy: RUNNER_RESOURCE_POLICY,
        secretPolicy: "Environment secrets and platform credentials are never included in runner job payloads."
      };
      res.json({ job });
      return;
    }
    await prisma.runner.updateMany({ where: { id: req.runner!.id, status: "BUSY" }, data: { status: "ONLINE", lastHeartbeatAt: new Date() } });
    res.status(409).json({ error: "Deployment claim contention; retry the poll." });
  } catch (error) { next(error); }
});

const allowedNext: Record<string, string[]> = {
  INITIALIZING: ["BUILDING", "FAILED", "CANCELLED"],
  BUILDING: ["DEPLOYING", "FAILED", "CANCELLED"],
  DEPLOYING: ["VERIFYING", "FAILED"],
  VERIFYING: ["FAILED"]
};

runnerAgentRouter.patch("/jobs/:deploymentId/status", async (req: RunnerRequest, res, next) => {
  try {
    const deploymentId = z.string().min(1).parse(req.params.deploymentId);
    const input = z.object({ status: z.enum(["BUILDING", "DEPLOYING", "VERIFYING", "SUCCESS", "FAILED", "CANCELLED"]), reason: z.string().max(1000).optional() }).parse(req.body);
    if (input.status === "SUCCESS") return res.status(409).json({ error: "Runner attestations cannot mark a deployment successful. A verified deployment and health check are required." });
    const deployment = await prisma.deployment.findFirst({ where: { id: deploymentId, runnerId: req.runner!.id, project: { workspaceId: req.runner!.workspaceId } } });
    if (!deployment) return res.status(404).json({ error: "Assigned deployment not found" });
    if (deployment.status === input.status) return res.json({ deployment: { id: deployment.id, status: deployment.status }, idempotent: true });
    if (!ACTIVE_DEPLOYMENT_STATES.includes(deployment.status) || !allowedNext[deployment.status]?.includes(input.status)) return res.status(409).json({ error: `Invalid deployment transition from ${deployment.status} to ${input.status}` });
    if (input.status === "CANCELLED" && (!deployment.cancellationRequestedAt || !["INITIALIZING", "BUILDING"].includes(deployment.status))) return res.status(409).json({ error: "Cancellation is only accepted before deployment and after a cancellation request." });
    const terminal = ["FAILED", "CANCELLED"].includes(input.status);
    const reason = input.reason ? await redactDeploymentText(deployment.id, input.reason.replace(/[\r\n]+/g, " ").trim()) : undefined;
    const now = new Date();
    const result = await prisma.deployment.updateMany({
      where: { id: deployment.id, runnerId: req.runner!.id, status: deployment.status },
      data: { status: input.status as DeploymentStatus, ...(terminal ? { finishedAt: now, leaseExpiresAt: null, waitingReason: null } : { leaseExpiresAt: new Date(now.getTime() + RUNNER_LEASE_SECONDS * 1000) }), ...(input.status === "FAILED" ? { errorMessage: reason || "Runner reported execution failure.", failureCode: "RUNNER_EXECUTION_FAILED" } : {}) }
    });
    if (!result.count) return res.status(409).json({ error: "Deployment changed concurrently; refresh runner state." });
    await writeDeploymentLog(deployment.id, req.runner!.id, input.status === "FAILED" ? "ERROR" : input.status === "CANCELLED" ? "WARN" : "INFO", reason || `Deployment entered ${input.status}.`);
    if (terminal) await prisma.runner.update({ where: { id: req.runner!.id }, data: { status: "ONLINE", lastHeartbeatAt: now } });
    const updated = await prisma.deployment.findUnique({ where: { id: deployment.id }, select: { id: true, status: true, finishedAt: true, errorMessage: true } });
    res.json({ deployment: updated });
  } catch (error) { next(error); }
});

runnerAgentRouter.post("/jobs/:deploymentId/logs", async (req: RunnerRequest, res, next) => {
  try {
    const deploymentId = z.string().min(1).parse(req.params.deploymentId);
    const { entries } = z.object({ entries: z.array(z.object({ level: z.enum(["INFO", "WARN", "ERROR"]), message: z.string().min(1).max(4000) })).min(1).max(100) }).parse(req.body);
    const owned = await prisma.deployment.findFirst({ where: { id: deploymentId, runnerId: req.runner!.id, status: { in: ACTIVE_DEPLOYMENT_STATES } }, select: { id: true } });
    if (!owned) return res.status(404).json({ error: "Active assigned deployment not found" });
    if (entries.reduce((size, entry) => size + entry.message.length, 0) > 64000) return res.status(413).json({ error: "Log batch is too large" });
    await writeDeploymentLogs(deploymentId, req.runner!.id, entries);
    res.status(201).json({ accepted: entries.length, redaction: "applied" });
  } catch (error) { next(error); }
});

runnerAgentRouter.post("/jobs/:deploymentId/cancelled", async (req: RunnerRequest, res, next) => {
  try {
    const deploymentId = z.string().min(1).parse(req.params.deploymentId);
    const deployment = await prisma.deployment.findFirst({ where: { id: deploymentId, runnerId: req.runner!.id, status: { in: ["INITIALIZING", "BUILDING"] }, cancellationRequestedAt: { not: null } }, select: { id: true, status: true } });
    if (!deployment) return res.status(409).json({ error: "No safe cancellation is pending for this job." });
    const result = await prisma.deployment.updateMany({ where: { id: deployment.id, runnerId: req.runner!.id, status: deployment.status, cancellationRequestedAt: { not: null } }, data: { status: "CANCELLED", finishedAt: new Date(), leaseExpiresAt: null, waitingReason: null } });
    if (!result.count) return res.status(409).json({ error: "Deployment changed concurrently." });
    await writeDeploymentLog(deployment.id, req.runner!.id, "WARN", "Runner acknowledged safe cancellation.");
    await prisma.runner.update({ where: { id: req.runner!.id }, data: { status: "ONLINE", lastHeartbeatAt: new Date() } });
    res.json({ deploymentId, status: "CANCELLED" });
  } catch (error) { next(error); }
});

export const deploymentRunnerControl = Router();
deploymentRunnerControl.post("/:deploymentId/cancel", requireRoles(...mutators), async (req: AuthRequest, res, next) => {
  try {
    const deploymentId = z.string().min(1).parse(req.params.deploymentId);
    const deployment = await prisma.deployment.findFirst({ where: { id: deploymentId, project: { workspaceId: req.workspaceId! } }, include: { environment: { select: { type: true } } } });
    if (!deployment) return res.status(404).json({ error: "Deployment not found" });
    if (deployment.environment.type === "PRODUCTION" && req.workspaceRole !== "OWNER" && req.workspaceRole !== "ADMIN") return res.status(403).json({ error: "Only workspace admins can cancel production deployments" });
    if (["SUCCESS", "SUCCEEDED", "FAILED", "CANCELLED"].includes(deployment.status)) return res.json({ deploymentId, status: deployment.status, idempotent: true });
    if (deployment.status === "QUEUED") {
      const result = await prisma.deployment.updateMany({ where: { id: deploymentId, status: "QUEUED" }, data: { status: "CANCELLED", finishedAt: new Date(), waitingReason: null, cancellationRequestedAt: new Date() } });
      if (!result.count) return res.status(409).json({ error: "Deployment was claimed concurrently; refresh and retry." });
      const job = await deploymentQueue.getJob(deploymentId);
      if (job && ["waiting", "delayed", "completed", "failed"].includes(await job.getState())) await job.remove().catch(() => undefined);
      await prisma.auditLog.create({ data: { userId: req.userId!, workspaceId: req.workspaceId!, projectId: deployment.projectId, action: "deployment.cancelled", details: { deploymentId } } });
      await writeDeploymentLog(deploymentId, null, "WARN", "Queued deployment cancelled before runner claim.");
      return res.json({ deploymentId, status: "CANCELLED" });
    }
    if (!["INITIALIZING", "BUILDING"].includes(deployment.status)) return res.status(409).json({ error: "Cancellation is unsafe after the deployment stage has begun." });
    if (deployment.cancellationRequestedAt) return res.json({ deploymentId, status: deployment.status, cancellationRequested: true, idempotent: true });
    await prisma.deployment.update({ where: { id: deploymentId }, data: { cancellationRequestedAt: new Date() } });
    await prisma.auditLog.create({ data: { userId: req.userId!, workspaceId: req.workspaceId!, projectId: deployment.projectId, action: "deployment.cancellation_requested", details: { deploymentId } } });
    await writeDeploymentLog(deploymentId, deployment.runnerId, "WARN", "Cancellation requested; runner must acknowledge after stopping safely.");
    res.json({ deploymentId, status: deployment.status, cancellationRequested: true });
  } catch (error) { next(error); }
});

deploymentRunnerControl.post("/:deploymentId/retry", requireRoles(...mutators), async (req: AuthRequest, res, next) => {
  try {
    const deploymentId = z.string().min(1).parse(req.params.deploymentId);
    const { idempotencyKey } = z.object({ idempotencyKey: z.string().trim().min(8).max(100).regex(/^[A-Za-z0-9._:-]+$/) }).parse(req.body);
    const original = await prisma.deployment.findFirst({ where: { id: deploymentId, project: { workspaceId: req.workspaceId! } }, include: { project: { include: { environments: true } }, environment: true } });
    if (!original) return res.status(404).json({ error: "Deployment not found" });
    if (original.status !== "FAILED") return res.status(409).json({ error: "Only failed deployments can be retried." });
    if (original.environment.type === "PRODUCTION" && req.workspaceRole !== "OWNER" && req.workspaceRole !== "ADMIN") return res.status(403).json({ error: "Only workspace admins can retry production deployments" });
    const retryKey = `${deploymentId}:${idempotencyKey}`;
    const existing = await prisma.deployment.findUnique({ where: { retryKey } });
    if (existing) return res.status(200).json({ deployment: existing, idempotent: true });
    let created: Awaited<ReturnType<typeof prisma.deployment.create>>;
    try {
      created = await prisma.$transaction(async tx => {
        const latest = await tx.deployment.aggregate({ where: { projectId: original.projectId }, _max: { version: true } });
        return tx.deployment.create({ data: { projectId: original.projectId, environmentId: original.environmentId, branch: original.branch, commitSha: original.commitSha, commitMessage: original.commitMessage, version: (latest._max.version ?? 0) + 1, retryKey } });
      }, { isolationLevel: "Serializable" });
    } catch (error) {
      const concurrentRetry = await prisma.deployment.findUnique({ where: { retryKey } });
      if (concurrentRetry) return res.status(200).json({ deployment: concurrentRetry, idempotent: true });
      throw error;
    }
    await prisma.auditLog.create({ data: { userId: req.userId!, workspaceId: req.workspaceId!, projectId: original.projectId, action: "deployment.retried", details: { deploymentId, retryDeploymentId: created.id } } });
    try { await enqueueDeployment(created.id); }
    catch (error) {
      await prisma.deployment.update({ where: { id: created.id }, data: { status: "FAILED", failureCode: "QUEUE_UNAVAILABLE", errorMessage: "Deployment queue is unavailable; no execution was attempted.", finishedAt: new Date() } });
      throw error;
    }
    res.status(202).json({ deployment: created });
  } catch (error) { next(error); }
});
