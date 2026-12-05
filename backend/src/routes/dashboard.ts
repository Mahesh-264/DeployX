import { Router } from "express";
import { prisma } from "../db";
import { AuthRequest } from "../middleware/auth";
import { fillDailyActivity, summarizeDashboard } from "../dashboardMetrics";

export const dashboardRouter = Router();
const rangeDays = { "7d": 7, "30d": 30, "90d": 90 } as const;

dashboardRouter.get("/", async (req: AuthRequest, res, next) => {
  try {
    const requestedRange = typeof req.query.range === "string" ? req.query.range : "";
    const range: keyof typeof rangeDays = Object.hasOwn(rangeDays, requestedRange) ? requestedRange as keyof typeof rangeDays : "7d";
    const days = rangeDays[range];
    const now = new Date();
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1)));

    const [projectCount, statusCounts, recentDeployments, dailyRows] = await Promise.all([
      prisma.project.count({ where: { workspaceId: req.workspaceId! } }),
      prisma.deployment.groupBy({
        by: ["status"], where: { project: { workspaceId: req.workspaceId! } },
        _count: { _all: true }
      }),
      prisma.deployment.findMany({
        where: { project: { workspaceId: req.workspaceId! } },
        include: { project: { select: { id: true, name: true } }, environment: true },
        orderBy: { createdAt: "desc" }, take: 5
      }),
      prisma.$queryRaw<{ day: Date; count: number }[]>`
        SELECT DATE_TRUNC('day', d."createdAt") AS day, COUNT(*)::int AS count
        FROM "Deployment" d
        INNER JOIN "Project" p ON p.id = d."projectId"
        WHERE p."workspaceId" = ${req.workspaceId!} AND d."createdAt" >= ${from} AND d."createdAt" <= ${now}
        GROUP BY DATE_TRUNC('day', d."createdAt")
        ORDER BY day ASC
      `
    ]);

    res.json({
      range,
      stats: summarizeDashboard(projectCount, statusCounts),
      activity: fillDailyActivity(from, days, dailyRows),
      recentDeployments
    });
  } catch (error) { next(error); }
});
