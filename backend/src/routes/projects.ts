import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db";
import { AuthRequest, requireRoles } from "../middleware/auth";
import { WorkspaceRole } from "@deployx/prisma-phase5";

export const projectsRouter = Router();

const projectInput = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().max(500).optional(),
  repositoryUrl: z.string().url().optional().or(z.literal("")),
  defaultBranch: z.string().trim().min(1).max(100).default("main"),
  installCommand: z.string().max(300).optional().nullable(), buildCommand: z.string().max(300).optional().nullable(), outputDirectory: z.string().max(200).optional().nullable(), detectedFramework: z.string().max(100).optional().nullable()
});
const projectUpdate = projectInput.partial().refine(value => Object.keys(value).length > 0, "At least one field is required");
const routeId = (value: string | string[] | undefined) => z.string().parse(value);

projectsRouter.get("/", async (req: AuthRequest, res, next) => {
  try {
    const projects = await prisma.project.findMany({
      where: { workspaceId: req.workspaceId!, archivedAt: null },
      include: {
        environments: true,
        deployments: { orderBy: { createdAt: "desc" }, take: 1 }
      },
      orderBy: { updatedAt: "desc" }
    });
    res.json({ projects });
  } catch (error) { next(error); }
});

projectsRouter.get("/archived", async (req: AuthRequest, res, next) => {
  try { const projects = await prisma.project.findMany({ where: { workspaceId: req.workspaceId!, archivedAt: { not: null } }, include: { environments: true, deployments: { orderBy: { createdAt: "desc" }, take: 1 } }, orderBy: { updatedAt: "desc" } }); res.json({ projects }); }
  catch (e) { next(e); }
});

projectsRouter.post("/", requireRoles("OWNER", "ADMIN", "DEVELOPER"), async (req: AuthRequest, res, next) => {
  try {
    const input = projectInput.parse(req.body);
    const project = await prisma.$transaction(async tx => {
      const created = await tx.project.create({
        data: {
          ...input,
          repositoryUrl: input.repositoryUrl || null,
          ownerId: req.userId!,
          workspaceId: req.workspaceId!,
          environments: {
            create: [
              { name: "development", type: "DEVELOPMENT" },
              { name: "staging", type: "STAGING" },
              { name: "production", type: "PRODUCTION" }
            ]
          }
        },
        include: { environments: true }
      });
      await tx.environmentConfigVersion.createMany({ data: created.environments.map(environment => ({ environmentId: environment.id, version: environment.configVersion, snapshot: { id: environment.id, name: environment.name, type: environment.type, branchPattern: environment.branchPattern, variables: [] } })) });
      await tx.auditLog.create({ data: { userId: req.userId!, workspaceId: req.workspaceId!, projectId: created.id, action: "project.created", details: { name: created.name } } });
      return created;
    });
    res.status(201).json({ project });
  } catch (error) { next(error); }
});

projectsRouter.patch("/:projectId", requireRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN, WorkspaceRole.DEVELOPER), async (req: AuthRequest, res, next) => {
  try {
    const id = routeId(req.params.projectId);
    const input = projectUpdate.parse(req.body);
    const result = await prisma.project.updateMany({
      where: { id, workspaceId: req.workspaceId! },
      data: { ...input, ...(input.repositoryUrl !== undefined ? { repositoryUrl: input.repositoryUrl || null } : {}) }
    });
    if (!result.count) return res.status(404).json({ error: "Project not found" });
    await prisma.auditLog.create({ data: { userId: req.userId!, workspaceId: req.workspaceId!, projectId: id, action: "project.updated", details: input } });
    const project = await prisma.project.findUnique({ where: { id }, include: { environments: true } });
    res.json({ project });
  } catch (error) { next(error); }
});

projectsRouter.post("/:projectId/archive", requireRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN), async (req: AuthRequest, res, next) => {
  try { const id = routeId(req.params.projectId); const result = await prisma.project.updateMany({ where: { id, workspaceId: req.workspaceId!, archivedAt: null }, data: { archivedAt: new Date() } }); if (!result.count) return res.status(404).json({ error: "Project not found or already archived" }); await prisma.auditLog.create({ data: { userId: req.userId!, workspaceId: req.workspaceId!, projectId: id, action: "project.archived" } }); res.json({ archived: true }); }
  catch (e) { next(e); }
});
projectsRouter.post("/:projectId/restore", requireRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN), async (req: AuthRequest, res, next) => {
  try { const id = routeId(req.params.projectId); const result = await prisma.project.updateMany({ where: { id, workspaceId: req.workspaceId!, archivedAt: { not: null } }, data: { archivedAt: null } }); if (!result.count) return res.status(404).json({ error: "Archived project not found" }); await prisma.auditLog.create({ data: { userId: req.userId!, workspaceId: req.workspaceId!, projectId: id, action: "project.restored" } }); res.json({ restored: true }); }
  catch (e) { next(e); }
});
projectsRouter.get("/:projectId/activity", async (req: AuthRequest, res, next) => {
  try { const id = routeId(req.params.projectId); const owned = await prisma.project.findFirst({ where: { id, workspaceId: req.workspaceId! }, select: { id: true } }); if (!owned) return res.status(404).json({ error: "Project not found" }); const [audit, deployments] = await Promise.all([prisma.auditLog.findMany({ where: { projectId: id }, orderBy: { createdAt: "desc" }, take: 100 }), prisma.deployment.findMany({ where: { projectId: id }, orderBy: { createdAt: "desc" }, take: 100, select: { id: true, status: true, branch: true, version: true, createdAt: true, commitMessage: true } })]); res.json({ audit, deployments }); }
  catch (e) { next(e); }
});

projectsRouter.get("/:projectId/environments", async (req: AuthRequest, res, next) => {
  try {
    const project = await prisma.project.findFirst({ where: { id: routeId(req.params.projectId), workspaceId: req.workspaceId! }, select: { id: true } });
    if (!project) return res.status(404).json({ error: "Project not found" });
    const environments = await prisma.environment.findMany({ where: { projectId: project.id }, orderBy: { createdAt: "asc" } });
    res.json({ environments });
  } catch (error) { next(error); }
});

projectsRouter.get("/:projectId", async (req: AuthRequest, res, next) => {
  try {
    const project = await prisma.project.findFirst({
      where: { id: routeId(req.params.projectId), workspaceId: req.workspaceId! },
      include: { environments: true, deployments: { include: { environment: true }, orderBy: { createdAt: "desc" }, take: 20 } }
    });
    if (!project) return res.status(404).json({ error: "Project not found" });
    res.json({ project });
  } catch (error) { next(error); }
});

projectsRouter.delete("/:projectId", requireRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN), async (req: AuthRequest, res, next) => {
  try {
    const id = routeId(req.params.projectId);
    const project = await prisma.project.findFirst({ where: { id, workspaceId: req.workspaceId! }, select: { id: true } });
    if (!project) return res.status(404).json({ error: "Project not found" });
    await prisma.$transaction(async tx => {
      await tx.auditLog.create({ data: { userId: req.userId!, workspaceId: req.workspaceId!, action: "project.deleted", details: { projectId: id } } });
      await tx.project.delete({ where: { id } });
    });
    res.status(204).send();
  } catch (error) { next(error); }
});
