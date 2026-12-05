import { NextFunction, Request, Response } from "express";
import { prisma } from "../db";
import { hashRunnerCredential } from "../runnerSecurity";

export interface RunnerRequest extends Request {
  runner?: { id: string; workspaceId: string; projectId: string | null };
}

/** Runner tokens are random bearer credentials; only their SHA-256 hashes are stored. */
export async function requireRunner(req: RunnerRequest, res: Response, next: NextFunction) {
  try {
    const token = req.header("x-runner-token") || req.header("authorization")?.replace(/^Bearer\s+/i, "");
    if (!token || !token.startsWith("dxr_") || token.length > 100) return res.status(401).json({ error: "Runner authentication required" });
    const runner = await prisma.runner.findUnique({ where: { credentialHash: hashRunnerCredential(token) }, select: { id: true, workspaceId: true, projectId: true, status: true, disabledAt: true } });
    if (!runner || runner.status === "DISABLED" || runner.disabledAt) return res.status(401).json({ error: "Runner credential is invalid or revoked" });
    req.runner = { id: runner.id, workspaceId: runner.workspaceId, projectId: runner.projectId };
    next();
  } catch (error) { next(error); }
}
