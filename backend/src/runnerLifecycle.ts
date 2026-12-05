import { DeploymentLogLevel, DeploymentStatus } from "@deployx/prisma-phase5";
import { prisma } from "./db";
import { decryptSecret } from "./security";
import { enqueueDeployment } from "./queue";
import { redactRunnerLog } from "./runnerSecurity";

export const RUNNER_LEASE_SECONDS = 60;
export const RUNNER_OFFLINE_SECONDS = 45;
export const MAX_RUNNER_ATTEMPTS = 3;
export const ACTIVE_DEPLOYMENT_STATES: DeploymentStatus[] = ["INITIALIZING", "BUILDING", "DEPLOYING", "VERIFYING", "RUNNING"];

async function secretValuesForDeployment(deploymentId: string) {
  const deployment = await prisma.deployment.findUnique({ where: { id: deploymentId }, select: { projectId: true, log: true } });
  if (!deployment) throw new Error("Deployment not found");
  const storedSecrets = await prisma.environmentVariable.findMany({ where: { projectId: deployment.projectId, isSecret: true }, select: { encryptedValue: true } });
  // Fail closed when a secret cannot be decrypted: never persist unredacted runner output.
  return { deployment, secretValues: storedSecrets.map(item => decryptSecret(item.encryptedValue)) };
}

export async function redactDeploymentText(deploymentId: string, message: string) {
  const { secretValues } = await secretValuesForDeployment(deploymentId);
  return redactRunnerLog(message, secretValues);
}

export async function writeDeploymentLogs(deploymentId: string, runnerId: string | null, entries: { level: DeploymentLogLevel; message: string }[]) {
  const { deployment, secretValues } = await secretValuesForDeployment(deploymentId);
  const now = new Date();
  const safeEntries = entries.map(entry => ({ level: entry.level, message: redactRunnerLog(entry.message.slice(0, 4000), secretValues) }));
  const legacyLines = safeEntries.map(entry => `[${now.toISOString()}] ${entry.level} ${entry.message}\n`).join("");
  await prisma.$transaction([
    prisma.deploymentLog.createMany({ data: safeEntries.map(entry => ({ deploymentId, runnerId, ...entry, createdAt: now })) }),
    prisma.deployment.update({ where: { id: deploymentId }, data: { log: `${deployment.log}${legacyLines}`.slice(-64000) } })
  ]);
}

export async function writeDeploymentLog(deploymentId: string, runnerId: string | null, level: DeploymentLogLevel, message: string) {
  return writeDeploymentLogs(deploymentId, runnerId, [{ level, message }]);
}

export async function recoverExpiredRunnerLeases(workspaceId: string) {
  const now = new Date();
  const stale = await prisma.deployment.findMany({
    where: { project: { workspaceId }, status: { in: ACTIVE_DEPLOYMENT_STATES }, leaseExpiresAt: { lte: now } },
    select: { id: true, runnerId: true, attempt: true }
  });
  for (const deployment of stale) {
    const exhausted = deployment.attempt >= MAX_RUNNER_ATTEMPTS;
    const nextStatus: DeploymentStatus = exhausted ? "FAILED" : "QUEUED";
    const reason = exhausted ? "Runner lease expired after the maximum retry attempts." : "Runner heartbeat expired; deployment returned to the queue.";
    const result = await prisma.$transaction(async tx => {
      const updated = await tx.deployment.updateMany({
        where: { id: deployment.id, runnerId: deployment.runnerId, status: { in: ACTIVE_DEPLOYMENT_STATES }, leaseExpiresAt: { lte: now } },
        data: { status: nextStatus, runnerId: null, leaseExpiresAt: null, waitingReason: exhausted ? null : reason, failureCode: exhausted ? "RUNNER_LEASE_EXHAUSTED" : null, errorMessage: exhausted ? reason : null, finishedAt: exhausted ? now : null }
      });
      if (updated.count) await tx.deploymentLog.create({ data: { deploymentId: deployment.id, level: exhausted ? "ERROR" : "WARN", message: reason } });
      return updated.count;
    });
    if (result && deployment.runnerId) {
      const stillAssigned = await prisma.deployment.count({ where: { runnerId: deployment.runnerId, status: { in: ACTIVE_DEPLOYMENT_STATES } } });
      if (!stillAssigned) await prisma.runner.updateMany({ where: { id: deployment.runnerId, status: { not: "DISABLED" } }, data: { status: "OFFLINE" } });
    }
    if (result && !exhausted) await enqueueDeployment(deployment.id);
  }
  await prisma.runner.updateMany({ where: { workspaceId, status: { not: "DISABLED" }, lastHeartbeatAt: { lt: new Date(now.getTime() - RUNNER_OFFLINE_SECONDS * 1000) } }, data: { status: "OFFLINE" } });
}
