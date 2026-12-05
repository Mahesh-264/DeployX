import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db";
import { AuthRequest } from "../middleware/auth";
import { enqueueDeployment } from "../queue";
import { WorkspaceRole } from "@deployx/prisma-phase5";
import { requireRoles } from "../middleware/auth";

export const deploymentsRouter = Router();

deploymentsRouter.get("/", async (req: AuthRequest, res, next) => {
  try {
    const deployments = await prisma.deployment.findMany({
      where: { project: { workspaceId: req.workspaceId! } },
      include: { project: { select: { id: true, name: true } }, environment: true },
      orderBy: { createdAt: "desc" },
      take: 100
    });
    res.json({ deployments });
  } catch (error) { next(error); }
});

deploymentsRouter.post("/", requireRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN, WorkspaceRole.DEVELOPER), async (req: AuthRequest, res, next) => {
  try {
    const input = z.object({
      projectId: z.string().min(1),
      environmentId: z.string().min(1),
      branch: z.string().trim().min(1).max(200).default("main"),
      commitSha: z.string().max(64).optional(),
      commitMessage: z.string().max(500).optional()
    }).parse(req.body);

    const project = await prisma.project.findFirst({
      where: { id: input.projectId, workspaceId: req.workspaceId! },
      include: { environments: true }
    });
    if (!project) return res.status(404).json({ error: "Project not found" });
    const environment = project.environments.find(e => e.id === input.environmentId);
    if (!environment) return res.status(400).json({ error: "Environment does not belong to this project" });
    if (environment.type === "PRODUCTION" && req.workspaceRole !== WorkspaceRole.OWNER && req.workspaceRole !== WorkspaceRole.ADMIN) return res.status(403).json({ error: "Only workspace admins can deploy to production" });

    if (!project.repositoryUrl) {
      return res.status(400).json({ error: "Add a repository URL before requesting a deployment" });
    }

    const deployment = await prisma.$transaction(async tx => {
      const latest = await tx.deployment.aggregate({ where: { projectId: project.id }, _max: { version: true } });
      return tx.deployment.create({ data: {
        projectId: project.id, environmentId: environment.id, branch: input.branch,
        commitSha: input.commitSha, commitMessage: input.commitMessage,
        version: (latest._max.version ?? 0) + 1
      } });
    }, { isolationLevel: "Serializable" });

    try {
      await enqueueDeployment(deployment.id);
    } catch (queueError) {
      await prisma.deployment.update({ where: { id: deployment.id }, data: {
        status: "FAILED", finishedAt: new Date(), errorMessage: "Deployment queue is unavailable; no execution was attempted.",
        log: "Deployment request was persisted, but the queue rejected it. No deployment was attempted.\n"
      } });
      throw queueError;
    }
    res.status(202).json({ deployment });
  } catch (error) { next(error); }
});

deploymentsRouter.get("/:deploymentId/logs", async (req: AuthRequest, res, next) => {
  try {
    const deploymentId = z.string().parse(req.params.deploymentId);
    const deployment = await prisma.deployment.findFirst({ where: { id: deploymentId, project: { workspaceId: req.workspaceId! } }, select: { id: true } });
    if (!deployment) return res.status(404).json({ error: "Deployment not found" });
    const logs = await prisma.deploymentLog.findMany({ where: { deploymentId }, orderBy: { createdAt: "asc" }, take: 1000, select: { id: true, level: true, message: true, createdAt: true } });
    res.json({ logs });
  } catch (error) { next(error); }
});

deploymentsRouter.get("/:deploymentId", async (req: AuthRequest, res, next) => {
  try {
    const deployment = await prisma.deployment.findFirst({
      where: { id: z.string().parse(req.params.deploymentId), project: { workspaceId: req.workspaceId! } },
      include: { project: { select: { name: true } }, environment: true }
    });
    if (!deployment) return res.status(404).json({ error: "Deployment not found" });
    res.json({ deployment });
  } catch (error) { next(error); }
});
