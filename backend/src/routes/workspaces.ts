import { Router } from "express";
import { WorkspaceRole } from "@deployx/prisma-phase5";
import { z } from "zod";
import { prisma } from "../db";
import { AuthRequest, requireRoles, requireWorkspace } from "../middleware/auth";
import { decryptSecret, encryptSecret } from "../security";
import { env } from "../config";

export const workspacesRouter = Router();
workspacesRouter.use("/:workspaceId", requireWorkspace);
const id = z.string().min(1);
const privileged = [WorkspaceRole.OWNER, WorkspaceRole.ADMIN];

workspacesRouter.get("/", async (req: AuthRequest, res, next) => {
  try {
    const memberships = await prisma.workspaceMember.findMany({ where: { userId: req.userId! }, include: { workspace: { select: { id: true, name: true, ownerId: true } } }, orderBy: { createdAt: "asc" } });
    res.json({ workspaces: memberships.map(m => ({ ...m.workspace, role: m.role })) });
  } catch (e) { next(e); }
});
workspacesRouter.post("/", async (req: AuthRequest, res, next) => {
  try {
    const { name } = z.object({ name: z.string().trim().min(2).max(100) }).parse(req.body);
    const workspace = await prisma.workspace.create({ data: { name, ownerId: req.userId!, members: { create: { userId: req.userId!, role: "OWNER" } } }, select: { id: true, name: true, ownerId: true, createdAt: true } });
    await prisma.auditLog.create({ data: { userId: req.userId!, workspaceId: workspace.id, action: "workspace.created", details: { workspaceId: workspace.id, name } } });
    res.status(201).json({ workspace: { ...workspace, role: "OWNER" } });
  } catch (e) { next(e); }
});
workspacesRouter.get("/:workspaceId/members", async (req: AuthRequest, res, next) => {
  try {
    const workspaceId = id.parse(req.params.workspaceId);
    if (!await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId: req.userId! } } })) return res.status(404).json({ error: "Workspace not found" });
    const members = await prisma.workspaceMember.findMany({ where: { workspaceId }, include: { user: { select: { id: true, name: true, email: true } } }, orderBy: { createdAt: "asc" } });
    res.json({ members: members.map(m => ({ id: m.id, role: m.role, createdAt: m.createdAt, user: m.user })) });
  } catch (e) { next(e); }
});
workspacesRouter.post("/:workspaceId/members", requireRoles(...privileged), async (req: AuthRequest, res, next) => {
  try {
    const workspaceId = id.parse(req.params.workspaceId), input = z.object({ email: z.string().email().transform(v => v.toLowerCase()), role: z.enum(["ADMIN", "DEVELOPER", "VIEWER"]).default("DEVELOPER") }).parse(req.body);
    if (req.workspaceRole === "ADMIN" && input.role === "ADMIN") return res.status(403).json({ error: "Only the workspace owner may grant admin access" });
    const target = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true, name: true, email: true } });
    if (!target) return res.status(404).json({ error: "User must register before they can be added" });
    const member = await prisma.workspaceMember.create({ data: { workspaceId, userId: target.id, role: input.role }, include: { user: { select: { id: true, name: true, email: true } } } });
    await prisma.auditLog.create({ data: { userId: req.userId!, workspaceId, action: "workspace.member.added", details: { targetUserId: target.id, role: input.role } } });
    res.status(201).json({ member: { id: member.id, role: member.role, user: member.user } });
  } catch (e) { next(e); }
});
workspacesRouter.patch("/:workspaceId/members/:userId", requireRoles(...privileged), async (req: AuthRequest, res, next) => {
  try {
    const workspaceId = id.parse(req.params.workspaceId), targetId = id.parse(req.params.userId), role = z.enum(["OWNER", "ADMIN", "DEVELOPER", "VIEWER"]).parse(req.body.role);
    const workspace = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true } });
    if (!workspace) return res.status(404).json({ error: "Workspace not found" });
    if (targetId === workspace.ownerId || role === "OWNER") return res.status(400).json({ error: "Workspace ownership cannot be changed through member role updates" });
    if (req.workspaceRole === "ADMIN" && role === "ADMIN") return res.status(403).json({ error: "Only the workspace owner may grant admin access" });
    const member = await prisma.workspaceMember.update({ where: { workspaceId_userId: { workspaceId, userId: targetId } }, data: { role } });
    await prisma.auditLog.create({ data: { userId: req.userId!, workspaceId, action: "workspace.member.role_changed", details: { targetUserId: targetId, role } } });
    res.json({ member: { id: member.id, role: member.role, userId: member.userId } });
  } catch (e) { next(e); }
});
workspacesRouter.delete("/:workspaceId/members/:userId", requireRoles(...privileged), async (req: AuthRequest, res, next) => {
  try {
    const workspaceId = id.parse(req.params.workspaceId), targetId = id.parse(req.params.userId);
    const workspace = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true } });
    if (!workspace) return res.status(404).json({ error: "Workspace not found" });
    if (targetId === workspace.ownerId) return res.status(400).json({ error: "The workspace owner cannot be removed" });
    const targetMembership = await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId: targetId } } });
    if (!targetMembership) return res.status(404).json({ error: "Workspace member not found" });
    if (req.workspaceRole === "ADMIN" && targetMembership.role === "ADMIN") return res.status(403).json({ error: "Admins cannot remove another admin" });
    await prisma.workspaceMember.delete({ where: { workspaceId_userId: { workspaceId, userId: targetId } } });
    await prisma.auditLog.create({ data: { userId: req.userId!, workspaceId, action: "workspace.member.removed", details: { targetUserId: targetId } } });
    res.status(204).send();
  } catch (e) { next(e); }
});

workspacesRouter.post("/:workspaceId/encryption/rotate", requireRoles(WorkspaceRole.OWNER), async (req: AuthRequest, res, next) => {
  try {
    const workspaceId = id.parse(req.params.workspaceId);
    const result = await prisma.$transaction(async tx => {
      const secrets = await tx.environmentVariable.findMany({ where: { isSecret: true, project: { workspaceId } }, select: { id: true, encryptedValue: true } });
      for (const variable of secrets) await tx.environmentVariable.update({ where: { id: variable.id }, data: { encryptedValue: encryptSecret(decryptSecret(variable.encryptedValue)) } });
      const environments = await tx.environmentConfigVersion.findMany({ where: { environment: { project: { workspaceId } } }, select: { id: true, snapshot: true } });
      for (const version of environments) {
        const snapshot = version.snapshot as any;
        for (const variable of snapshot.variables || []) if (variable.isSecret) variable.encryptedValue = encryptSecret(decryptSecret(variable.encryptedValue));
        await tx.environmentConfigVersion.update({ where: { id: version.id }, data: { snapshot } });
      }
      await tx.auditLog.create({ data: { userId: req.userId!, workspaceId, action: "workspace.encryption.rotated", details: { variableCount: secrets.length } } });
      return { rotatedSecretCount: secrets.length, updatedSnapshots: environments.length };
    });
    res.json({ ...result, keyId: process.env.ENVIRONMENT_ENCRYPTION_KEY_ID || env.ENVIRONMENT_ENCRYPTION_KEY_ID });
  } catch (e) { next(e); }
});

export function requireWorkspaceRole(...roles: WorkspaceRole[]) { return requireRoles(...roles); }
