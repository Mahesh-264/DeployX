import express, { NextFunction, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { ZodError } from "zod";
import { env } from "./config";
import { requireAuth, requireWorkspace } from "./middleware/auth";
import { authRouter } from "./routes/auth";
import { projectsRouter } from "./routes/projects";
import { deploymentsRouter } from "./routes/deployments";
import { dashboardRouter } from "./routes/dashboard";
import { auditRouter } from "./routes/audit";
import { workspacesRouter } from "./routes/workspaces";
import { deploymentRunnerControl, runnerAgentRouter, runnersRouter } from "./routes/runners";

export const app = express();
app.disable("x-powered-by");
app.use(helmet());
app.use(cors({ origin: env.FRONTEND_ORIGIN, methods: ["GET", "POST", "PUT", "PATCH", "DELETE"], allowedHeaders: ["Content-Type", "Authorization", "X-Request-Id", "X-Workspace-Id", "X-Runner-Token"] }));
app.use((req, res, next) => { const id = randomUUID(); res.setHeader("X-Request-Id", id); res.locals.requestId = id; next(); });
app.use(express.json({ limit: "1mb", verify: (req: Request & { rawBody?: Buffer }, _res, buf) => { req.rawBody = Buffer.from(buf); } }));
app.use("/api", rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false }));

app.get("/health", (_req, res) => res.json({ status: "ok", service: "deployx-api" }));
app.use("/api/auth", authRouter);
app.use("/api/workspaces", requireAuth, workspacesRouter);
app.use("/api/dashboard", requireAuth, requireWorkspace, dashboardRouter);
app.use("/api/projects", requireAuth, requireWorkspace, environmentsRouter);
app.use("/api/projects", requireAuth, requireWorkspace, projectsRouter);
app.use("/api/deployments", requireAuth, requireWorkspace, deploymentsRouter);
app.use("/api/deployments", requireAuth, requireWorkspace, deploymentRunnerControl);
app.use("/api/runners", requireAuth, requireWorkspace, runnersRouter);
app.use("/api/runner-agent", runnerAgentRouter);
app.use("/api/audit", requireAuth, requireWorkspace, auditRouter);
import { environmentsRouter } from "./routes/environments";
import { githubRouter, githubWebhookRouter, githubCallbackRouter } from "./routes/github";
app.use(githubCallbackRouter);
app.use("/api/github", requireAuth, requireWorkspace, githubRouter);
app.use("/webhooks/github", githubWebhookRouter);

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (typeof err === "object" && err !== null && "status" in err && (err as { status?: number }).status === 403) {
    return res.status(403).json({ error: err instanceof Error ? err.message : "Insufficient permissions" });
  }
  if (err instanceof ZodError) return res.status(400).json({ error: "Validation failed", details: err.issues });
  if (typeof err === "object" && err !== null && "code" in err && (err as { code?: string }).code === "P2002") {
    return res.status(409).json({ error: "A record with these details already exists" });
  }
  if (typeof err === "object" && err !== null && "code" in err && (err as { code?: string }).code === "P2003") {
    return res.status(409).json({ error: "This record is referenced by another resource" });
  }
  console.error("Request failed", res.locals.requestId, err instanceof Error ? err.name : "UnknownError");
  return res.status(500).json({ error: "Internal server error" });
});
