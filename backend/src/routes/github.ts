import { Router } from "express";
import { createSign } from "node:crypto";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "../config";
import { prisma } from "../db";
import { AuthRequest } from "../middleware/auth";
import { requireRoles } from "../middleware/auth";
import { WorkspaceRole } from "@deployx/prisma-phase5";
import { deploymentQueue, enqueueDeployment } from "../queue";
import { verifyGithubSignature } from "../security";

export const githubRouter = Router();
export const githubCallbackRouter = Router();
export const githubWebhookRouter = Router();
const configured = () => Boolean(env.GITHUB_APP_ID && env.GITHUB_APP_PRIVATE_KEY && env.GITHUB_WEBHOOK_SECRET);
const testAdapterEnabled = () => env.NODE_ENV !== "production" && !configured() && (env.GITHUB_TEST_ADAPTER_ENABLED || process.env.GITHUB_TEST_ADAPTER_ENABLED === "true");
const webhookSecret = () => process.env.GITHUB_WEBHOOK_SECRET || env.GITHUB_WEBHOOK_SECRET;
const adapterInstallationId = "900001";
const adapterRepository = { id: 90000101, fullName: "deployx-local/example-service", name: "example-service", private: false, defaultBranch: "main", htmlUrl: "https://github.com/deployx-local/example-service" };
function appJwt() {
  if (!env.GITHUB_APP_ID || !env.GITHUB_APP_PRIVATE_KEY) throw new Error("GitHub App credentials are not configured");
  const now = Math.floor(Date.now() / 1000), key = env.GITHUB_APP_PRIVATE_KEY.replace(/\\n/g, "\n");
  const unsigned = `${Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url")}.${Buffer.from(JSON.stringify({ iat: now - 30, exp: now + 540, iss: env.GITHUB_APP_ID })).toString("base64url")}`;
  const signer = createSign("RSA-SHA256"); signer.update(unsigned);
  return `${unsigned}.${signer.sign(key).toString("base64url")}`;
}
async function installationToken(id: string) {
  const response = await fetch(`https://api.github.com/app/installations/${encodeURIComponent(id)}/access_tokens`, { method: "POST", headers: { Authorization: `Bearer ${appJwt()}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" }, body: "{}" });
  if (!response.ok) throw new Error(`GitHub installation token request failed (${response.status})`);
  return (await response.json() as { token: string }).token;
}
async function gh(path: string, token: string, options: RequestInit = {}) {
  const response = await fetch(`https://api.github.com${path}`, { ...options, headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`GitHub API request failed (${response.status})`);
  return data as any;
}
githubRouter.get("/status", (_req, res) => res.json({ configured: configured(), testAdapter: testAdapterEnabled(), provider: configured() ? "github-app" : testAdapterEnabled() ? "local-test-adapter" : "unconfigured" }));
githubRouter.get("/install-url", requireRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN), async (req: AuthRequest, res, next) => {
  if (testAdapterEnabled() && !configured()) {
    try { await prisma.workspaceInstallation.upsert({ where: { workspaceId_installationId: { workspaceId: req.workspaceId!, installationId: adapterInstallationId } }, create: { workspaceId: req.workspaceId!, installationId: adapterInstallationId, createdBy: req.userId! }, update: {} }); }
    catch (e) { return next(e); }
    return res.json({ provider: "local-test-adapter", installationId: adapterInstallationId, label: "Local test adapter (no GitHub installation occurred)" });
  }
  if (!env.GITHUB_APP_SLUG) return res.status(503).json({ error: "GitHub App slug is not configured" });
  const state = jwt.sign({ purpose: "github-install", workspaceId: req.workspaceId }, env.JWT_SECRET, { subject: req.userId!, expiresIn: "10m" });
  res.json({ url: `https://github.com/apps/${encodeURIComponent(env.GITHUB_APP_SLUG)}/installations/new?state=${encodeURIComponent(state)}` });
});
githubCallbackRouter.get("/github/installation-callback", async (req, res, next) => {
  try {
    const state = jwt.verify(z.string().parse(req.query.state), env.JWT_SECRET) as jwt.JwtPayload;
    if (state.purpose !== "github-install" || typeof state.sub !== "string" || typeof state.workspaceId !== "string") return res.status(400).json({ error: "Invalid GitHub installation state" });
    const installationId = z.string().regex(/^\d+$/).parse(req.query.installation_id);
    const membership = await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: state.workspaceId, userId: state.sub } } });
    if (!membership) return res.status(403).json({ error: "Installation workspace access expired" });
    await prisma.workspaceInstallation.upsert({ where: { workspaceId_installationId: { workspaceId: state.workspaceId, installationId } }, create: { workspaceId: state.workspaceId, installationId, createdBy: state.sub }, update: { createdBy: state.sub } });
    res.redirect(`${env.FRONTEND_ORIGIN}/?github_installation=${encodeURIComponent(installationId)}`);
  } catch (e) { if (e instanceof jwt.JsonWebTokenError || e instanceof z.ZodError) return res.status(400).json({ error: "GitHub installation authorization could not be verified" }); next(e); }
});
async function authorizedInstallation(workspaceId: string, installationId: string) {
  const found = await prisma.workspaceInstallation.findUnique({ where: { workspaceId_installationId: { workspaceId, installationId } } });
  if (!found) throw Object.assign(new Error("GitHub installation is not linked to this workspace"), { status: 403 });
  if (testAdapterEnabled() && installationId === adapterInstallationId) return "local-test-adapter";
  return installationToken(installationId);
}
githubRouter.get("/repositories", async (req: AuthRequest, res, next) => {
  try {
    if (!configured() && !testAdapterEnabled()) return res.status(503).json({ error: "GitHub App credentials are not configured" });
    const installationId = z.string().regex(/^\d+$/).parse(req.query.installationId), token = await authorizedInstallation(req.workspaceId!, installationId);
    if (token === "local-test-adapter") return res.json({ provider: "local-test-adapter", repositories: [adapterRepository] });
    const data = await gh("/installation/repositories?per_page=100", token);
    res.json({ repositories: data.repositories.map((r: any) => ({ id: r.id, fullName: r.full_name, name: r.name, private: r.private, defaultBranch: r.default_branch, htmlUrl: r.html_url })) });
  } catch (e) { next(e); }
});
githubRouter.get("/repositories/:owner/:repo/branches", async (req: AuthRequest, res, next) => {
  try {
    if (!configured() && !testAdapterEnabled()) return res.status(503).json({ error: "GitHub App credentials are not configured" });
    const token = await authorizedInstallation(req.workspaceId!, z.string().regex(/^\d+$/).parse(req.query.installationId));
    if (token === "local-test-adapter") return res.json({ provider: "local-test-adapter", branches: [{ name: "main", sha: "d34db33fd34db33fd34db33fd34db33fd34db33f" }, { name: "develop", sha: "a11ce000a11ce000a11ce000a11ce000a11ce000" }] });
    const branches = await gh(`/repos/${encodeURIComponent(z.string().parse(req.params.owner))}/${encodeURIComponent(z.string().parse(req.params.repo))}/branches?per_page=100`, token);
    res.json({ branches: branches.map((b: any) => ({ name: b.name, sha: b.commit.sha })) });
  } catch (e) { next(e); }
});
githubRouter.get("/repositories/:owner/:repo/commits", async (req: AuthRequest, res, next) => {
  try {
    if (!configured() && !testAdapterEnabled()) return res.status(503).json({ error: "GitHub App credentials are not configured" });
    const token = await authorizedInstallation(req.workspaceId!, z.string().regex(/^\d+$/).parse(req.query.installationId));
    if (token === "local-test-adapter") return res.json({ provider: "local-test-adapter", commits: [{ sha: "d34db33fd34db33fd34db33fd34db33fd34db33f", message: "Local adapter sample commit", author: "DeployX Test Adapter", date: new Date(0).toISOString(), url: "" }] });
    const branch = typeof req.query.branch === "string" ? `&sha=${encodeURIComponent(z.string().parse(req.query.branch))}` : "";
    const commits = await gh(`/repos/${encodeURIComponent(z.string().parse(req.params.owner))}/${encodeURIComponent(z.string().parse(req.params.repo))}/commits?per_page=30${branch}`, token);
    res.json({ commits: commits.map((c: any) => ({ sha: c.sha, message: c.commit.message, author: c.commit.author?.name, date: c.commit.author?.date, url: c.html_url })) });
  } catch (e) { next(e); }
});
githubRouter.post("/connect", requireRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN, WorkspaceRole.DEVELOPER), async (req: AuthRequest, res, next) => {
  try {
    const input = z.object({ projectId: z.string().min(1), installationId: z.string().regex(/^\d+$/), repositoryId: z.number().int().positive(), fullName: z.string().regex(/^[\w.-]+\/[\w.-]+$/), defaultBranch: z.string().min(1).max(200) }).parse(req.body);
    const project = await prisma.project.findFirst({ where: { id: input.projectId, workspaceId: req.workspaceId! }, select: { id: true } });
    if (!project) return res.status(404).json({ error: "Project not found" });
    const usingAdapter = testAdapterEnabled() && input.installationId === adapterInstallationId && !configured();
    if (!configured() && !usingAdapter) return res.status(503).json({ error: "GitHub App credentials are not configured" });
    const token = await authorizedInstallation(req.workspaceId!, input.installationId);
    const repo = usingAdapter ? { id: adapterRepository.id, full_name: adapterRepository.fullName, html_url: adapterRepository.htmlUrl } : await gh(`/repositories/${input.repositoryId}`, token);
    if (repo.full_name.toLowerCase() !== input.fullName.toLowerCase() || Number(repo.id) !== input.repositoryId) return res.status(400).json({ error: "Repository does not match the selected installation repository" });
    let detectedFramework: string | undefined;
    try {
      if (usingAdapter) throw new Error("No remote contents in local adapter");
      const packageFile = await gh(`/repos/${repo.full_name}/contents/package.json`, token);
      const packageJson = JSON.parse(Buffer.from(packageFile.content, "base64").toString("utf8"));
      const dependencies = { ...packageJson.dependencies, ...packageJson.devDependencies };
      detectedFramework = dependencies.next ? "Next.js" : dependencies.vite ? "Vite" : dependencies.react ? "React" : dependencies.vue ? "Vue" : dependencies.svelte ? "Svelte" : undefined;
    } catch { /* package.json is optional and framework detection is best effort */ }
    const updated = await prisma.project.update({ where: { id: project.id }, data: { repositoryId: String(input.repositoryId), repositoryFullName: repo.full_name, repositoryProvider: usingAdapter ? "local-test-adapter" : "github", githubInstallationId: input.installationId, repositoryUrl: repo.html_url, defaultBranch: input.defaultBranch, detectedFramework }, select: { id: true, repositoryFullName: true, repositoryUrl: true, defaultBranch: true, detectedFramework: true } });
    await prisma.auditLog.create({ data: { userId: req.userId!, workspaceId: req.workspaceId!, projectId: project.id, action: "repository.connected", details: { fullName: repo.full_name, installationId: input.installationId } } });
    res.json({ project: updated });
  } catch (e) { next(e); }
});
githubRouter.delete("/connect/:projectId", requireRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN, WorkspaceRole.DEVELOPER), async (req: AuthRequest, res, next) => {
  try {
    const projectId = z.string().parse(req.params.projectId);
    const result = await prisma.project.updateMany({ where: { id: projectId, workspaceId: req.workspaceId! }, data: { repositoryId: null, repositoryFullName: null, repositoryProvider: null, githubInstallationId: null, repositoryUrl: null } });
    if (!result.count) return res.status(404).json({ error: "Project not found" });
    await prisma.auditLog.create({ data: { userId: req.userId!, workspaceId: req.workspaceId!, projectId, action: "repository.disconnected" } });
    res.status(204).send();
  } catch (e) { next(e); }
});
githubRouter.post("/webhook/:projectId/register", requireRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN, WorkspaceRole.DEVELOPER), async (req: AuthRequest, res, next) => {
  try {
    if (!configured() && !testAdapterEnabled()) return res.status(503).json({ error: "GitHub App credentials are not configured" });
    const projectId = z.string().parse(req.params.projectId), installationId = z.string().regex(/^\d+$/).parse(req.body.installationId);
    const project = await prisma.project.findFirst({ where: { id: projectId, workspaceId: req.workspaceId! }, select: { id: true, repositoryId: true, repositoryFullName: true, repositoryProvider: true, githubInstallationId: true } });
    if (!project?.repositoryId || !project.repositoryFullName) return res.status(400).json({ error: "Connect a GitHub repository first" });
    if (project.githubInstallationId !== installationId) return res.status(403).json({ error: "Webhook installation does not match the connected project installation" });
    const usingAdapter = testAdapterEnabled() && project.repositoryProvider === "local-test-adapter";
    if (!usingAdapter && !configured()) return res.status(503).json({ error: "GitHub App credentials are not configured" });
    if (!await prisma.workspaceInstallation.findUnique({ where: { workspaceId_installationId: { workspaceId: req.workspaceId!, installationId } } })) return res.status(403).json({ error: "GitHub installation is not linked to this workspace" });
    const [owner, repo] = project.repositoryFullName.split("/"), token = await authorizedInstallation(req.workspaceId!, installationId);
    if (token === "local-test-adapter") return res.status(201).json({ provider: "local-test-adapter", webhook: { id: "local-hook-1", active: true, events: ["push"] }, label: "No external webhook was registered" });
    const callback = `${env.API_PUBLIC_URL}/webhooks/github/${projectId}`;
    const hook = await gh(`/repos/${owner}/${repo}/hooks`, token, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "web", active: true, events: ["push"], config: { url: callback, content_type: "json", secret: env.GITHUB_WEBHOOK_SECRET, insecure_ssl: "0" } }) });
    res.status(201).json({ webhook: { id: hook.id, active: hook.active, events: hook.events } });
  } catch (e) { next(e); }
});
githubWebhookRouter.post("/:projectId", async (req: AuthRequest & { rawBody?: Buffer }, res, next) => {
  try {
    if (!verifyGithubSignature(req.rawBody || Buffer.alloc(0), req.header("x-hub-signature-256"), webhookSecret())) return res.status(401).json({ error: "Invalid webhook signature" });
    const projectId = z.string().parse(req.params.projectId), deliveryId = z.string().min(1).parse(req.header("x-github-delivery")), eventType = z.string().min(1).parse(req.header("x-github-event"));
    const project = await prisma.project.findFirst({ where: { id: projectId, repositoryProvider: { in: ["github", "local-test-adapter"] } }, select: { id: true, repositoryId: true, defaultBranch: true, environments: true } });
    if (!project) return res.status(404).json({ error: "Connected project not found" });
    const inserted = await prisma.repositoryEvent.createMany({ data: [{ deliveryId, eventType, payload: req.body, projectId }], skipDuplicates: true });
    const body = req.body as any;
    if (!inserted.count) {
      if (eventType === "push" && body.repository?.id === Number(project.repositoryId) && !body.deleted) {
        const branch = String(body.ref || "").replace(/^refs\/heads\//, ""), environment = project.environments.find(e => e.branchPattern && new RegExp(e.branchPattern).test(branch)) || project.environments.find(e => e.name === "development");
        if (environment) {
          const existing = await prisma.deployment.findFirst({ where: { projectId, environmentId: environment.id, branch, commitSha: body.after, status: "QUEUED" }, select: { id: true } });
          if (existing && !await deploymentQueue.getJob(existing.id)) await enqueueDeployment(existing.id);
        }
      }
      return res.json({ accepted: true, duplicate: true });
    }
    if (eventType === "push" && body.repository?.id === Number(project.repositoryId) && !body.deleted) {
      const branch = String(body.ref || "").replace(/^refs\/heads\//, ""), environment = project.environments.find(e => e.branchPattern && new RegExp(e.branchPattern).test(branch)) || project.environments.find(e => e.name === "development");
      if (environment) {
        const deployment = await prisma.$transaction(async tx => {
          const latest = await tx.deployment.aggregate({ where: { projectId }, _max: { version: true } });
          return tx.deployment.create({ data: { projectId, environmentId: environment.id, branch, commitSha: body.after, commitMessage: body.head_commit?.message, version: (latest._max.version ?? 0) + 1 } });
        });
        await enqueueDeployment(deployment.id);
      }
    }
    res.status(202).json({ accepted: true });
  } catch (e) { next(e); }
});
