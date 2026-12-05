import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db";
import { encryptSecret } from "../security";
import { AuthRequest, requireRoles } from "../middleware/auth";
import { WorkspaceRole } from "@deployx/prisma-phase5";

export const environmentsRouter = Router();
const idSchema = z.string().min(1);
const environmentBody = z.object({ name: z.string().trim().min(2).max(50).regex(/^[a-zA-Z0-9 _-]+$/), type: z.enum(["DEVELOPMENT", "STAGING", "PRODUCTION", "CUSTOM"]).default("DEVELOPMENT"), branchPattern: z.string().max(200).nullable().optional() });
async function ownedEnvironment(workspaceId: string, projectId: string, environmentId: string) {
  return prisma.environment.findFirst({ where: { id: environmentId, projectId, project: { workspaceId } } });
}
const canManage = (req: AuthRequest, type: string) => req.workspaceRole === "OWNER" || req.workspaceRole === "ADMIN" || (req.workspaceRole === "DEVELOPER" && type !== "PRODUCTION");
async function captureSnapshot(tx: any, environmentId: string, version: number) {
  const [environment, variables] = await Promise.all([
    tx.environment.findUnique({ where: { id: environmentId }, select: { id: true, name: true, type: true, branchPattern: true } }),
    tx.environmentVariable.findMany({ where: { environmentId }, select: { key: true, encryptedValue: true, isSecret: true } })
  ]);
  await tx.environmentConfigVersion.create({ data: { environmentId, version, snapshot: { ...environment, variables } } });
}
environmentsRouter.post("/:projectId/environments", requireRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN, WorkspaceRole.DEVELOPER), async (req: AuthRequest, res, next) => {
  try {
    const projectId = idSchema.parse(req.params.projectId), input = environmentBody.parse(req.body);
    const project = await prisma.project.findFirst({ where: { id: projectId, workspaceId: req.workspaceId! }, select: { id: true } });
    if (!project) return res.status(404).json({ error: "Project not found" });
    if (!canManage(req, input.type)) return res.status(403).json({ error: "Only workspace admins can create production environments" });
    const environment = await prisma.$transaction(async tx => {
      const created = await tx.environment.create({ data: { ...input, projectId }, select: { id: true, name: true, type: true, projectId: true, branchPattern: true, configVersion: true, createdAt: true } });
      await captureSnapshot(tx, created.id, 1);
      await tx.auditLog.create({ data: { userId: req.userId!, workspaceId: req.workspaceId!, projectId, environmentId: created.id, action: "environment.created", details: { name: created.name } } });
      return created;
    });
    return res.status(201).json({ environment });
  } catch (e) { next(e); }
});
environmentsRouter.patch("/:projectId/environments/:environmentId", requireRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN, WorkspaceRole.DEVELOPER), async (req: AuthRequest, res, next) => {
  try {
    const projectId = idSchema.parse(req.params.projectId), envId = idSchema.parse(req.params.environmentId), input = environmentBody.partial().refine(v => Object.keys(v).length > 0).parse(req.body);
    if (!await ownedEnvironment(req.workspaceId!, projectId, envId)) return res.status(404).json({ error: "Environment not found" });
    const current = await prisma.environment.findUnique({ where: { id: envId }, select: { type: true } });
    if (!canManage(req, current!.type) || !canManage(req, input.type || current!.type)) return res.status(403).json({ error: "Only workspace admins can modify production environments" });
    const environment = await prisma.$transaction(async tx => {
      const updated = await tx.environment.update({ where: { id: envId }, data: { ...input, configVersion: { increment: 1 } }, select: { id: true, name: true, type: true, projectId: true, branchPattern: true, configVersion: true, createdAt: true } });
      await captureSnapshot(tx, envId, updated.configVersion);
      await tx.auditLog.create({ data: { userId: req.userId!, workspaceId: req.workspaceId!, projectId, environmentId: envId, action: "environment.updated", details: input } });
      return updated;
    });
    res.json({ environment });
  } catch (e) { next(e); }
});
environmentsRouter.get("/:projectId/environments/:environmentId/versions", async (req: AuthRequest, res, next) => {
  try {
    const projectId = idSchema.parse(req.params.projectId), envId = idSchema.parse(req.params.environmentId);
    if (!await ownedEnvironment(req.workspaceId!, projectId, envId)) return res.status(404).json({ error: "Environment not found" });
    const versions = await prisma.environmentConfigVersion.findMany({ where: { environmentId: envId }, select: { version: true, createdAt: true }, orderBy: { version: "desc" } });
    res.json({ versions });
  } catch (e) { next(e); }
});
environmentsRouter.get("/:projectId/environments/:environmentId/versions/:version", async (req: AuthRequest, res, next) => {
  try {
    const projectId = idSchema.parse(req.params.projectId), envId = idSchema.parse(req.params.environmentId), version = z.coerce.number().int().positive().parse(req.params.version);
    if (!await ownedEnvironment(req.workspaceId!, projectId, envId)) return res.status(404).json({ error: "Environment not found" });
    const snapshot = await prisma.environmentConfigVersion.findUnique({ where: { environmentId_version: { environmentId: envId, version } }, select: { version: true, createdAt: true, snapshot: true } });
    if (!snapshot) return res.status(404).json({ error: "Configuration version not found" });
    const data = snapshot.snapshot as any;
    res.json({ version: snapshot.version, createdAt: snapshot.createdAt, snapshot: { ...data, variables: data.variables.map((v: any) => ({ key: v.key, isSecret: v.isSecret, value: v.isSecret ? undefined : v.encryptedValue })) } });
  } catch (e) { next(e); }
});
environmentsRouter.get("/:projectId/environments/:environmentId/variables", async (req: AuthRequest, res, next) => {
  try {
    const projectId = idSchema.parse(req.params.projectId), envId = idSchema.parse(req.params.environmentId);
    if (!await ownedEnvironment(req.workspaceId!, projectId, envId)) return res.status(404).json({ error: "Environment not found" });
    const records = await prisma.environmentVariable.findMany({ where: { projectId, environmentId: envId }, select: { id: true, key: true, isSecret: true, encryptedValue: true, createdAt: true, updatedAt: true } });
    const variables = records.map(({ encryptedValue, isSecret, ...record }) => ({ ...record, isSecret, value: isSecret ? undefined : encryptedValue }));
    res.json({ variables });
  } catch (e) { next(e); }
});
environmentsRouter.put("/:projectId/environments/:environmentId/variables", requireRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN, WorkspaceRole.DEVELOPER), async (req: AuthRequest, res, next) => {
  try {
    const projectId = idSchema.parse(req.params.projectId), envId = idSchema.parse(req.params.environmentId);
    if (!await ownedEnvironment(req.workspaceId!, projectId, envId)) return res.status(404).json({ error: "Environment not found" });
    const envRecord = await prisma.environment.findUnique({ where: { id: envId }, select: { type: true } });
    if (!canManage(req, envRecord!.type)) return res.status(403).json({ error: "Only workspace admins can modify production secrets" });
    const input = z.object({ key: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/), value: z.string().max(10000), secret: z.boolean().default(false) }).parse(req.body);
    const stored = input.secret ? encryptSecret(input.value) : input.value;
    const result = await prisma.$transaction(async tx => {
      const variable = await tx.environmentVariable.upsert({ where: { environmentId_key: { environmentId: envId, key: input.key } }, create: { projectId, environmentId: envId, key: input.key, encryptedValue: stored, isSecret: input.secret }, update: { encryptedValue: stored, isSecret: input.secret }, select: { id: true, key: true, isSecret: true, updatedAt: true } });
      const updatedEnvironment = await tx.environment.update({ where: { id: envId }, data: { configVersion: { increment: 1 } }, select: { configVersion: true } });
      await captureSnapshot(tx, envId, updatedEnvironment.configVersion);
      await tx.auditLog.create({ data: { userId: req.userId!, workspaceId: req.workspaceId!, projectId, environmentId: envId, action: input.secret ? "environment.secret.rotated" : "environment.variable.updated", details: { key: input.key } } });
      return variable;
    });
    res.status(200).json({ variable: result });
  } catch (e) { next(e); }
});
environmentsRouter.delete("/:projectId/environments/:environmentId/variables/:key", requireRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN, WorkspaceRole.DEVELOPER), async (req: AuthRequest, res, next) => {
  try {
    const projectId = idSchema.parse(req.params.projectId), envId = idSchema.parse(req.params.environmentId), key = idSchema.parse(req.params.key);
    if (!await ownedEnvironment(req.workspaceId!, projectId, envId)) return res.status(404).json({ error: "Environment not found" });
    const envRecord = await prisma.environment.findUnique({ where: { id: envId }, select: { type: true } });
    if (!canManage(req, envRecord!.type)) return res.status(403).json({ error: "Only workspace admins can modify production secrets" });
    const result = await prisma.environmentVariable.deleteMany({ where: { projectId, environmentId: envId, key } });
    if (!result.count) return res.status(404).json({ error: "Variable not found" });
    await prisma.$transaction(async tx => { const updated = await tx.environment.update({ where: { id: envId }, data: { configVersion: { increment: 1 } }, select: { configVersion: true } }); await captureSnapshot(tx, envId, updated.configVersion); await tx.auditLog.create({ data: { userId: req.userId!, workspaceId: req.workspaceId!, projectId, environmentId: envId, action: "environment.variable.deleted", details: { key } } }); });
    res.status(204).send();
  } catch (e) { next(e); }
});
