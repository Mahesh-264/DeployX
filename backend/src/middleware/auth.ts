import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config";
import { prisma } from "../db";
import type { WorkspaceRole } from "@deployx/prisma-phase5";

export interface AuthRequest extends Request {
  userId?: string;
  workspaceId?: string;
  workspaceRole?: WorkspaceRole;
}

export async function requireWorkspace(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const requestedId = (typeof req.params.workspaceId === "string" ? req.params.workspaceId : undefined) || req.header("x-workspace-id");
    const membership = await prisma.workspaceMember.findFirst({
      where: { userId: req.userId!, ...(requestedId ? { workspaceId: requestedId } : {}) },
      orderBy: { createdAt: "asc" }, select: { workspaceId: true, role: true }
    });
    if (!membership) return res.status(403).json({ error: "Workspace membership required" });
    req.workspaceId = membership.workspaceId;
    req.workspaceRole = membership.role;
    next();
  } catch (error) { next(error); }
}

export function requireRoles(...roles: WorkspaceRole[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.workspaceRole || !roles.includes(req.workspaceRole)) return res.status(403).json({ error: "Insufficient workspace permissions" });
    next();
  };
}

export function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const header = req.header("authorization");
  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Authentication required" });
  }
  try {
    const payload = jwt.verify(header.slice(7), env.JWT_SECRET) as jwt.JwtPayload;
    if (typeof payload.sub !== "string") throw new Error("Invalid token subject");
    req.userId = payload.sub;
    next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
}
