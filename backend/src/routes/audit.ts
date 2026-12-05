import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db";
import { AuthRequest } from "../middleware/auth";
export const auditRouter = Router();
auditRouter.get("/", async (req: AuthRequest, res, next) => {
  try {
    const limit = z.coerce.number().int().min(1).max(200).default(50).parse(req.query.limit);
    const events = await prisma.auditLog.findMany({ where: { workspaceId: req.workspaceId! }, include: { project: { select: { id: true, name: true } } }, orderBy: { createdAt: "desc" }, take: limit });
    res.json({ events });
  } catch (e) { next(e); }
});
