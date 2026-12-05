import { createHmac, randomUUID } from "node:crypto";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/db";
import { connection, deploymentQueue } from "../src/queue";
import { env } from "../src/config";

describe("workspace-scoped platform API integration", () => {
  let baseUrl = "";
  const userIds: string[] = [];
  const queueJobIds: string[] = [];
  const testSecret = "integration-webhook-secret";
  const previousAdapterFlag = process.env.GITHUB_TEST_ADAPTER_ENABLED;
  const previousWebhookSecret = process.env.GITHUB_WEBHOOK_SECRET;
  let server: ReturnType<typeof app.listen> | undefined;
  beforeAll(async () => {
    process.env.GITHUB_TEST_ADAPTER_ENABLED = "true";
    process.env.GITHUB_WEBHOOK_SECRET = testSecret;
    server = app.listen(0);
    await new Promise<void>(resolve => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    const cleanupErrors: unknown[] = [];
    try {
      // Find jobs from this test's users even when an assertion failed before the
      // normal queueJobIds.push() bookkeeping point.
      const deployments = userIds.length
        ? await prisma.deployment.findMany({
            where: { project: { ownerId: { in: userIds } } },
            select: { id: true }
          })
        : [];
      const ids = new Set([...queueJobIds, ...deployments.map(deployment => deployment.id)]);
      for (const jobId of ids) {
        try { await (await deploymentQueue.getJob(jobId))?.remove(); }
        catch (error) { cleanupErrors.push(error); }
      }
      if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    } catch (error) {
      cleanupErrors.push(error);
    } finally {
      if (server) {
        try { await new Promise<void>(resolve => server!.close(() => resolve())); }
        catch (error) { cleanupErrors.push(error); }
      }
      // Queue receives a shared IORedis client, so closing the Queue alone does
      // not close that client. Close both to avoid leaking Redis handles.
      try { await deploymentQueue.close(); }
      catch (error) { cleanupErrors.push(error); }
      try { if (connection.status !== "end") await connection.quit(); }
      catch (error) { cleanupErrors.push(error); }
      try { await prisma.$disconnect(); }
      catch (error) { cleanupErrors.push(error); }
      if (previousAdapterFlag === undefined) delete process.env.GITHUB_TEST_ADAPTER_ENABLED;
      else process.env.GITHUB_TEST_ADAPTER_ENABLED = previousAdapterFlag;
      if (previousWebhookSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
      else process.env.GITHUB_WEBHOOK_SECRET = previousWebhookSecret;
    }
    if (cleanupErrors.length) throw new AggregateError(cleanupErrors, "Integration test cleanup failed");
  }, 20000);

  async function request(path: string, options: RequestInit = {}, token?: string, workspaceId?: string) {
    const headers = new Headers(options.headers);
    headers.set("Content-Type", "application/json");
    if (token) headers.set("Authorization", `Bearer ${token}`);
    if (workspaceId) headers.set("X-Workspace-Id", workspaceId);
    return fetch(`${baseUrl}${path}`, { ...options, headers });
  }
  async function register(suffix: string) {
    const response = await request("/api/auth/register", { method: "POST", body: JSON.stringify({ name: `Integration ${suffix}`, email: `${suffix}-${randomUUID()}@deployx.test`, password: "secure-integration-password" }) });
    expect(response.status).toBe(201);
    const result = await response.json() as any;
    userIds.push(result.user.id);
    const workspaces = await request("/api/workspaces", {}, result.token);
    return { token: result.token as string, workspace: (await workspaces.json() as any).workspaces[0] };
  }

  it("enforces workspace roles/isolation, persists project/environment changes, and processes signed pushes once", async () => {
    const owner = await register("owner");
    const outsider = await register("outsider");
    const extraWorkspaceResponse = await request("/api/workspaces", { method: "POST", body: JSON.stringify({ name: "Secondary integration workspace" }) }, owner.token, owner.workspace.id);
    expect(extraWorkspaceResponse.status).toBe(201);
    const extraWorkspace = (await extraWorkspaceResponse.json() as any).workspace;
    expect(extraWorkspace.role).toBe("OWNER");
    const noAuth = await request("/api/projects");
    expect(noAuth.status).toBe(401);

    const projectResponse = await request("/api/projects", { method: "POST", body: JSON.stringify({ name: "Lifecycle API project", repositoryUrl: "https://github.com/deployx-local/example-service", defaultBranch: "main" }) }, owner.token, owner.workspace.id);
    expect(projectResponse.status).toBe(201);
    const project = (await projectResponse.json() as any).project;
    const prod = project.environments.find((e: any) => e.type === "PRODUCTION");
    const dev = project.environments.find((e: any) => e.type === "DEVELOPMENT");

    const isolated = await request(`/api/projects/${project.id}`, {}, outsider.token, outsider.workspace.id);
    expect(isolated.status).toBe(404);
    const crossUpdate = await request(`/api/projects/${project.id}`, { method: "PATCH", body: JSON.stringify({ name: "Stolen project" }) }, outsider.token, outsider.workspace.id);
    expect(crossUpdate.status).toBe(404);
    const crossEnvironmentRead = await request(`/api/projects/${project.id}/environments/${project.environments[0].id}/variables`, {}, outsider.token, outsider.workspace.id);
    expect(crossEnvironmentRead.status).toBe(404);

    const added = await request(`/api/workspaces/${owner.workspace.id}/members`, { method: "POST", body: JSON.stringify({ email: (await prisma.user.findUnique({ where: { id: outsider.workspace.ownerId }, select: { email: true } }))!.email, role: "VIEWER" }) }, owner.token, owner.workspace.id);
    expect(added.status).toBe(201);
    const viewProject = await request(`/api/projects/${project.id}`, {}, outsider.token, owner.workspace.id);
    expect(viewProject.status).toBe(200);
    const viewerCreate = await request("/api/projects", { method: "POST", body: JSON.stringify({ name: "No permission" }) }, outsider.token, owner.workspace.id);
    expect(viewerCreate.status).toBe(403);
    const productionDenied = await request(`/api/projects/${project.id}/environments/${prod.id}/variables`, { method: "PUT", body: JSON.stringify({ key: "PROD_KEY", value: "private-value", secret: true }) }, outsider.token, owner.workspace.id);
    expect(productionDenied.status).toBe(403);
    expect((await request(`/api/projects/${project.id}/environments/${prod.id}/variables`, {}, outsider.token, owner.workspace.id)).status).toBe(200);
    expect((await request(`/api/projects/${project.id}/environments/${dev.id}/variables`, { method: "PUT", body: JSON.stringify({ key: "DEV_KEY", value: "private-value", secret: true }) }, outsider.token, owner.workspace.id)).status).toBe(403);
    expect((await request(`/api/workspaces/${owner.workspace.id}/members/${outsider.workspace.ownerId}`, { method: "PATCH", body: JSON.stringify({ role: "DEVELOPER" }) }, owner.token, owner.workspace.id)).status).toBe(200);
    expect((await request(`/api/projects/${project.id}/environments/${prod.id}/variables`, { method: "PUT", body: JSON.stringify({ key: "PROD_KEY", value: "developer-denied", secret: true }) }, outsider.token, owner.workspace.id)).status).toBe(403);
    expect((await request("/api/projects", { method: "POST", body: JSON.stringify({ name: "Developer project" }) }, outsider.token, owner.workspace.id)).status).toBe(201);
    expect((await request("/api/deployments", { method: "POST", body: JSON.stringify({ projectId: project.id, environmentId: prod.id, branch: "main" }) }, outsider.token, owner.workspace.id)).status).toBe(403);
    expect((await request(`/api/workspaces/${owner.workspace.id}/members/${outsider.workspace.ownerId}`, { method: "PATCH", body: JSON.stringify({ role: "ADMIN" }) }, owner.token, owner.workspace.id)).status).toBe(200);
    expect((await request(`/api/projects/${project.id}/environments/${prod.id}/variables`, { method: "PUT", body: JSON.stringify({ key: "PROD_KEY", value: "admin-prod-secret", secret: true }) }, outsider.token, owner.workspace.id)).status).toBe(200);
    const adminDeployment = await request("/api/deployments", { method: "POST", body: JSON.stringify({ projectId: project.id, environmentId: prod.id, branch: "main" }) }, outsider.token, owner.workspace.id);
    expect(adminDeployment.status).toBe(202);
    queueJobIds.push((await adminDeployment.json() as any).deployment.id);

    const createCustom = await request(`/api/projects/${project.id}/environments`, { method: "POST", body: JSON.stringify({ name: "preview", type: "CUSTOM", branchPattern: "^preview/" }) }, owner.token, owner.workspace.id);
    expect(createCustom.status).toBe(201);
    const customEnv = (await createCustom.json() as any).environment;
    const saveSecret = await request(`/api/projects/${project.id}/environments/${dev.id}/variables`, { method: "PUT", body: JSON.stringify({ key: "API_TOKEN", value: "super-secret-test-value", secret: true }) }, owner.token, owner.workspace.id);
    expect(saveSecret.status).toBe(200);
    const saveSecretJson = await saveSecret.json() as any;
    expect(JSON.stringify(saveSecretJson)).not.toContain("super-secret-test-value");
    const persisted = await prisma.environmentVariable.findUnique({ where: { environmentId_key: { environmentId: dev.id, key: "API_TOKEN" } } });
    expect(persisted?.encryptedValue).not.toContain("super-secret-test-value");
    expect(persisted?.encryptedValue.startsWith("v2:")).toBe(true);
    const masked = await request(`/api/projects/${project.id}/environments/${dev.id}/variables`, {}, owner.token, owner.workspace.id);
    expect(JSON.stringify(await masked.json())).not.toContain("super-secret-test-value");
    const versionList = await request(`/api/projects/${project.id}/environments/${dev.id}/versions`, {}, owner.token, owner.workspace.id);
    expect((await versionList.json() as any).versions.length).toBeGreaterThan(1);
    const snapshot = await request(`/api/projects/${project.id}/environments/${dev.id}/versions/2`, {}, owner.token, owner.workspace.id);
    expect(JSON.stringify(await snapshot.json())).not.toContain("super-secret-test-value");

    const priorRing = process.env.ENVIRONMENT_ENCRYPTION_KEYS;
    const priorActiveKeyId = process.env.ENVIRONMENT_ENCRYPTION_KEY_ID;
    const ring = JSON.parse(priorRing || env.ENVIRONMENT_ENCRYPTION_KEYS || "{}");
    ring["integration-next"] = Buffer.alloc(32, 19).toString("base64");
    process.env.ENVIRONMENT_ENCRYPTION_KEYS = JSON.stringify(ring);
    process.env.ENVIRONMENT_ENCRYPTION_KEY_ID = "integration-next";
    try {
      const rotation = await request(`/api/workspaces/${owner.workspace.id}/encryption/rotate`, { method: "POST" }, owner.token, owner.workspace.id);
      expect(rotation.status).toBe(200);
      expect((await rotation.json() as any).keyId).toBe("integration-next");
      const rotated = await prisma.environmentVariable.findUnique({ where: { environmentId_key: { environmentId: dev.id, key: "API_TOKEN" } } });
      expect(rotated?.encryptedValue.startsWith("v2:integration-next:")).toBe(true);
    } finally {
      if (priorRing === undefined) delete process.env.ENVIRONMENT_ENCRYPTION_KEYS; else process.env.ENVIRONMENT_ENCRYPTION_KEYS = priorRing;
      if (priorActiveKeyId === undefined) delete process.env.ENVIRONMENT_ENCRYPTION_KEY_ID; else process.env.ENVIRONMENT_ENCRYPTION_KEY_ID = priorActiveKeyId;
    }
    expect((await request(`/api/projects/${project.id}/environments/${dev.id}/variables/API_TOKEN`, { method: "DELETE" }, owner.token, owner.workspace.id)).status).toBe(204);
    expect(await prisma.environmentVariable.findUnique({ where: { environmentId_key: { environmentId: dev.id, key: "API_TOKEN" } } })).toBeNull();
    expect((await request(`/api/projects/${project.id}/environments/${dev.id}/variables`, { method: "PUT", body: JSON.stringify({ key: "CONFIG_MODE", value: "safe-config", secret: false }) }, owner.token, owner.workspace.id)).status).toBe(200);
    const configurationRead = await request(`/api/projects/${project.id}/environments/${dev.id}/variables`, {}, owner.token, owner.workspace.id);
    expect((await configurationRead.json() as any).variables.find((v: any) => v.key === "CONFIG_MODE").value).toBe("safe-config");
    const snapshot4 = await request(`/api/projects/${project.id}/environments/${dev.id}/versions/4`, {}, owner.token, owner.workspace.id);
    expect((await snapshot4.json() as any).snapshot.variables.find((v: any) => v.key === "CONFIG_MODE").value).toBe("safe-config");

    const edit = await request(`/api/projects/${project.id}`, { method: "PATCH", body: JSON.stringify({ name: "Lifecycle API project updated", installCommand: "npm ci", buildCommand: "npm run build", outputDirectory: "dist" }) }, owner.token, owner.workspace.id);
    expect(edit.status).toBe(200);
    const refreshed = await request(`/api/projects/${project.id}`, {}, owner.token, owner.workspace.id);
    const persistedProject = (await refreshed.json() as any).project;
    expect(persistedProject.buildCommand).toBe("npm run build");
    expect(persistedProject.installCommand).toBe("npm ci");
    const archived = await request(`/api/projects/${project.id}/archive`, { method: "POST" }, owner.token, owner.workspace.id);
    expect(archived.status).toBe(200);
    expect((await (await request("/api/projects/archived", {}, owner.token, owner.workspace.id)).json() as any).projects.some((p: any) => p.id === project.id)).toBe(true);
    expect((await request(`/api/projects/${project.id}/restore`, { method: "POST" }, owner.token, owner.workspace.id)).status).toBe(200);

    const adapterInstall = await request("/api/github/install-url", {}, owner.token, owner.workspace.id);
    const installInfo = await adapterInstall.json() as any;
    expect(installInfo.provider).toBe("local-test-adapter");
    expect(installInfo.label).toContain("no GitHub installation occurred");
    expect((await request(`/api/github/repositories?installationId=${installInfo.installationId}`, {}, outsider.token, outsider.workspace.id)).status).toBe(403);
    const repositories = await request(`/api/github/repositories?installationId=${installInfo.installationId}`, {}, owner.token, owner.workspace.id);
    const repo = (await repositories.json() as any).repositories[0];
    const connected = await request("/api/github/connect", { method: "POST", body: JSON.stringify({ projectId: project.id, installationId: installInfo.installationId, repositoryId: repo.id, fullName: repo.fullName, defaultBranch: repo.defaultBranch }) }, owner.token, owner.workspace.id);
    expect(connected.status).toBe(200);
    expect((await connected.json() as any).project.repositoryFullName).toBe(repo.fullName);
    const branches = await request(`/api/github/repositories/deployx-local/example-service/branches?installationId=${installInfo.installationId}`, {}, owner.token, owner.workspace.id);
    expect((await branches.json() as any).branches.map((b: any) => b.name)).toContain("main");
    const commits = await request(`/api/github/repositories/deployx-local/example-service/commits?installationId=${installInfo.installationId}&branch=main`, {}, owner.token, owner.workspace.id);
    expect((await commits.json() as any).commits.length).toBeGreaterThan(0);
    const hook = await request(`/api/github/webhook/${project.id}/register`, { method: "POST", body: JSON.stringify({ installationId: installInfo.installationId }) }, owner.token, owner.workspace.id);
    expect((await hook.json() as any).provider).toBe("local-test-adapter");

    const body = Buffer.from(JSON.stringify({ ref: "refs/heads/main", after: "d34db33fd34db33fd34db33fd34db33fd34db33f", deleted: false, repository: { id: repo.id }, head_commit: { message: "test push" } }));
    const signature = `sha256=${createHmac("sha256", testSecret).update(body).digest("hex")}`;
    const delivery = randomUUID();
    const webhook = (sig: string, deliveryId = delivery) => request(`/webhooks/github/${project.id}`, { method: "POST", body, headers: { "Content-Type": "application/json", "X-Hub-Signature-256": sig, "X-GitHub-Delivery": deliveryId, "X-GitHub-Event": "push" } });
    expect((await webhook("sha256=invalid")).status).toBe(401);
    expect(await prisma.repositoryEvent.findUnique({ where: { deliveryId: delivery } })).toBeNull();
    expect((await webhook(signature)).status).toBe(202);
    const duplicate = await webhook(signature);
    expect(duplicate.status).toBe(200);
    expect((await duplicate.json() as any).duplicate).toBe(true);
    expect(await prisma.repositoryEvent.count({ where: { deliveryId: delivery } })).toBe(1);
    const triggeredDeployment = await prisma.deployment.findFirst({ where: { projectId: project.id, commitSha: "d34db33fd34db33fd34db33fd34db33fd34db33f" } });
    expect(triggeredDeployment).toBeTruthy();
    const queuedJob = await deploymentQueue.getJob(triggeredDeployment!.id);
    expect(queuedJob?.data).toEqual({ deploymentId: triggeredDeployment!.id });
    queueJobIds.push(triggeredDeployment!.id);
    const audit = await request("/api/audit", {}, outsider.token, owner.workspace.id);
    const auditEvents = (await audit.json() as any).events;
    expect(auditEvents.some((e: any) => e.action === "environment.secret.rotated")).toBe(true);
    expect(auditEvents.some((e: any) => e.action === "environment.variable.deleted")).toBe(true);

    const disposable = await request("/api/projects", { method: "POST", body: JSON.stringify({ name: "Delete lifecycle project" }) }, owner.token, owner.workspace.id);
    const disposableId = (await disposable.json() as any).project.id;
    expect((await request(`/api/projects/${disposableId}`, { method: "DELETE" }, owner.token, owner.workspace.id)).status).toBe(204);
    expect(await prisma.project.findUnique({ where: { id: disposableId } })).toBeNull();
    expect(await prisma.auditLog.count({ where: { workspaceId: owner.workspace.id, action: "project.deleted", details: { path: ["projectId"], equals: disposableId } } })).toBe(1);

    await request(`/api/workspaces/${owner.workspace.id}/members/${outsider.workspace.ownerId}`, { method: "DELETE" }, owner.token, owner.workspace.id);
    const outsiderCannotUseWorkspacePath = await request(`/api/workspaces/${owner.workspace.id}/members`, {}, outsider.token, outsider.workspace.id);
    expect(outsiderCannotUseWorkspacePath.status).toBe(403);
    expect(customEnv.type).toBe("CUSTOM");
  }, 20000);
});
