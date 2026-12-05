import { randomUUID } from "node:crypto";
import { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/db";
import { connection, deploymentQueue } from "../src/queue";
import { createRunnerCredential, hashRunnerCredential } from "../src/runnerSecurity";
import { installProtocolTestProvider } from "../src/executionProvider";

describe("secure runner control plane integration", () => {
  let baseUrl = "";
  let server: ReturnType<typeof app.listen> | undefined;
  const userIds: string[] = [];
  const queueJobIds = new Set<string>();
  let resetTestProvider: (() => void) | undefined;
  const previousKey = process.env.ENVIRONMENT_ENCRYPTION_KEY;
  const testSecret = "runner-test-environment-secret";

  beforeAll(async () => {
    resetTestProvider = installProtocolTestProvider();
    process.env.ENVIRONMENT_ENCRYPTION_KEY = Buffer.alloc(32, 29).toString("base64");
    server = app.listen(0);
    await new Promise<void>(resolve => server!.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    const cleanupErrors: unknown[] = [];
    try {
      const deployments = userIds.length ? await prisma.deployment.findMany({ where: { project: { ownerId: { in: userIds } } }, select: { id: true } }) : [];
      for (const jobId of new Set([...queueJobIds, ...deployments.map(item => item.id)])) {
        try { await (await deploymentQueue.getJob(jobId))?.remove(); } catch (error) { cleanupErrors.push(error); }
      }
      if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    } catch (error) { cleanupErrors.push(error); }
    finally {
      if (server) try { await new Promise<void>(resolve => server!.close(() => resolve())); } catch (error) { cleanupErrors.push(error); }
      try { await deploymentQueue.close(); } catch (error) { cleanupErrors.push(error); }
      try { if (connection.status !== "end") await connection.quit(); } catch (error) { cleanupErrors.push(error); }
      try { await prisma.$disconnect(); } catch (error) { cleanupErrors.push(error); }
      resetTestProvider?.();
      if (previousKey === undefined) delete process.env.ENVIRONMENT_ENCRYPTION_KEY;
      else process.env.ENVIRONMENT_ENCRYPTION_KEY = previousKey;
    }
    if (cleanupErrors.length) throw new AggregateError(cleanupErrors, "Runner integration test cleanup failed");
  }, 20000);

  async function request(path: string, options: RequestInit = {}, token?: string, workspaceId?: string) {
    const headers = new Headers(options.headers);
    headers.set("Content-Type", "application/json");
    if (token) headers.set("Authorization", `Bearer ${token}`);
    if (workspaceId) headers.set("X-Workspace-Id", workspaceId);
    return fetch(`${baseUrl}${path}`, { ...options, headers });
  }
  async function registerUser(name: string) {
    const response = await request("/api/auth/register", { method: "POST", body: JSON.stringify({ name, email: `${randomUUID()}@runner-test.deployx`, password: "secure-runner-integration-password" }) });
    expect(response.status).toBe(201);
    const result = await response.json() as any;
    userIds.push(result.user.id);
    const workspaces = await request("/api/workspaces", {}, result.token);
    return { token: result.token as string, user: result.user as { id: string; email: string }, workspace: (await workspaces.json() as any).workspaces[0] };
  }

  it("authenticates runners, claims once, enforces lifecycle/cancellation, redacts logs and retries safely", async () => {
    const owner = await registerUser("Runner Owner");
    const outsider = await registerUser("Runner Outsider");
    const outsiderProjectResponse = await request("/api/projects", { method: "POST", body: JSON.stringify({ name: "Outsider project" }) }, outsider.token, outsider.workspace.id);
    const outsiderProject = (await outsiderProjectResponse.json() as any).project;
    const projectResponse = await request("/api/projects", { method: "POST", body: JSON.stringify({ name: "Runner contract project", repositoryUrl: "https://example.test/repo.git" }) }, owner.token, owner.workspace.id);
    expect(projectResponse.status).toBe(201);
    const project = (await projectResponse.json() as any).project;
    const dev = project.environments.find((item: any) => item.type === "DEVELOPMENT");
    await request(`/api/projects/${project.id}/environments/${dev.id}/variables`, { method: "PUT", body: JSON.stringify({ key: "RUNNER_TEST_SECRET", value: testSecret, secret: true }) }, owner.token, owner.workspace.id);

    const runnerToken = createRunnerCredential();
    const runnerResponse = await request("/api/runners", { method: "POST", body: JSON.stringify({ name: "isolated-agent", credential: runnerToken }) }, owner.token, owner.workspace.id);
    expect(runnerResponse.status).toBe(201);
    const createdRunner = (await runnerResponse.json() as any);
    const runnerId = createdRunner.runner.id as string;
    expect(runnerToken).toMatch(/^dxr_/);
    expect(JSON.stringify(createdRunner)).not.toContain(runnerToken);
    expect(await prisma.runner.findUnique({ where: { id: runnerId }, select: { credentialHash: true } })).toEqual({ credentialHash: hashRunnerCredential(runnerToken) });
    expect((await request("/api/runners", { method: "POST", body: JSON.stringify({ name: "cross-workspace-agent", projectId: outsiderProject.id, credential: createRunnerCredential() }) }, owner.token, owner.workspace.id)).status).toBe(404);
    await request(`/api/workspaces/${owner.workspace.id}/members`, { method: "POST", body: JSON.stringify({ email: outsider.user.email, role: "VIEWER" }) }, owner.token, owner.workspace.id);
    expect((await request("/api/runners", { method: "POST", body: JSON.stringify({ name: "viewer-agent", credential: createRunnerCredential() }) }, outsider.token, owner.workspace.id)).status).toBe(403);
    const list = await request("/api/runners", {}, owner.token, owner.workspace.id);
    expect(JSON.stringify(await list.json())).not.toContain(runnerToken);
    expect((await (await request("/api/runners", {}, outsider.token, outsider.workspace.id)).json() as any).runners).toHaveLength(0);
    expect((await request("/api/runner-agent/heartbeat", { method: "POST" })).status).toBe(401);
    expect((await request("/api/runner-agent/heartbeat", { method: "POST", headers: { "X-Runner-Token": "dxr_invalid" } })).status).toBe(401);
    expect((await (await request("/api/runners", {}, owner.token, owner.workspace.id)).json() as any).runners.find((item: any) => item.id === runnerId).status).toBe("OFFLINE");
    expect((await request("/api/runner-agent/heartbeat", { method: "POST", headers: { "X-Runner-Token": runnerToken } })).status).toBe(200);
    expect((await (await request("/api/runners", {}, owner.token, owner.workspace.id)).json() as any).runners.find((item: any) => item.id === runnerId).status).toBe("ONLINE");

    const createDeployment = async () => {
      const response = await request("/api/deployments", { method: "POST", body: JSON.stringify({ projectId: project.id, environmentId: dev.id, branch: "main" }) }, owner.token, owner.workspace.id);
      expect(response.status).toBe(202);
      const deployment = (await response.json() as any).deployment;
      queueJobIds.add(deployment.id);
      return deployment as { id: string; status: string };
    };
    const completeDeployment = await createDeployment();
    const initialQueueJob = await deploymentQueue.getJob(completeDeployment.id);
    expect(initialQueueJob?.data).toEqual({ deploymentId: completeDeployment.id });
    const priorNodeEnv = process.env.NODE_ENV;
    const priorProviderSetting = process.env.RUNNER_EXECUTION_PROVIDER;
    process.env.NODE_ENV = "production";
    process.env.RUNNER_EXECUTION_PROVIDER = "remote-isolated";
    let productionClaim: Response;
    try { productionClaim = await request("/api/runner-agent/claim", { method: "POST", headers: { "X-Runner-Token": runnerToken } }); }
    finally {
      if (priorNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = priorNodeEnv;
      if (priorProviderSetting === undefined) delete process.env.RUNNER_EXECUTION_PROVIDER;
      else process.env.RUNNER_EXECUTION_PROVIDER = priorProviderSetting;
    }
    expect(productionClaim.status).toBe(503);
    const claimResponse = await request("/api/runner-agent/claim", { method: "POST", headers: { "X-Runner-Token": runnerToken } });
    expect(claimResponse.status).toBe(200);
    const claim = (await claimResponse.json() as any).job;
    expect(claim).toMatchObject({ deploymentId: completeDeployment.id, status: "INITIALIZING", attempt: 1 });
    expect(claim).not.toHaveProperty("environmentVariables");
    expect(claim.resourcePolicy).toMatchObject({ cpuCores: 2, memoryMb: 4096, diskMb: 10240, timeoutSeconds: 1200, network: "deny-by-default" });
    expect((await prisma.deployment.findUnique({ where: { id: completeDeployment.id } }))?.status).toBe("INITIALIZING");
    expect((await (await request("/api/runners", {}, owner.token, owner.workspace.id)).json() as any).runners.find((item: any) => item.id === runnerId).status).toBe("BUSY");

    const secondToken = createRunnerCredential();
    const secondRunnerResponse = await request("/api/runners", { method: "POST", body: JSON.stringify({ name: "second-agent", credential: secondToken }) }, owner.token, owner.workspace.id);
    expect(secondRunnerResponse.status).toBe(201);
    expect((await request("/api/runner-agent/claim", { method: "POST", headers: { "X-Runner-Token": secondToken } })).status).toBe(200);
    const noDuplicateJob = (await (await request("/api/runner-agent/claim", { method: "POST", headers: { "X-Runner-Token": secondToken } })).json() as any);
    expect(noDuplicateJob.job).toBeNull();

    const transition = (status: string, token = runnerToken, deploymentId = completeDeployment.id, reason?: string) => request(`/api/runner-agent/jobs/${deploymentId}/status`, { method: "PATCH", headers: { "X-Runner-Token": token }, body: JSON.stringify({ status, ...(reason ? { reason } : {}) }) });
    expect((await transition("VERIFYING")).status).toBe(409);
    expect((await transition("BUILDING")).status).toBe(200);
    const logResponse = await request(`/api/runner-agent/jobs/${completeDeployment.id}/logs`, { method: "POST", headers: { "X-Runner-Token": runnerToken }, body: JSON.stringify({ entries: [{ level: "INFO", message: `Loaded ${testSecret} and token=runner-sensitive-value` }] }) });
    expect(logResponse.status).toBe(201);
    const logs = await request(`/api/deployments/${completeDeployment.id}/logs`, {}, owner.token, owner.workspace.id);
    expect(logs.status).toBe(200);
    const logsBody = JSON.stringify(await logs.json());
    expect(logsBody).not.toContain(testSecret);
    expect(logsBody).not.toContain("runner-sensitive-value");
    expect((await request(`/api/deployments/${completeDeployment.id}/logs`, {}, outsider.token, outsider.workspace.id)).status).toBe(404);
    expect((await transition("DEPLOYING")).status).toBe(200);
    expect((await transition("VERIFYING")).status).toBe(200);
    const unverifiedSuccess = await transition("SUCCESS");
    expect(unverifiedSuccess.status).toBe(409);
    expect(JSON.stringify(await unverifiedSuccess.json())).toContain("health check");
    expect((await prisma.deployment.findUnique({ where: { id: completeDeployment.id } }))?.status).toBe("VERIFYING");
    expect((await transition("FAILED", runnerToken, completeDeployment.id, "No independent health verifier is available")).status).toBe(200);

    const cancelDeployment = await createDeployment();
    const cancelClaim = await request("/api/runner-agent/claim", { method: "POST", headers: { "X-Runner-Token": runnerToken } });
    expect((await cancelClaim.json() as any).job.deploymentId).toBe(cancelDeployment.id);
    const cancel = await request(`/api/deployments/${cancelDeployment.id}/cancel`, { method: "POST" }, owner.token, owner.workspace.id);
    expect((await cancel.json() as any).cancellationRequested).toBe(true);
    const heartbeat = await request("/api/runner-agent/heartbeat", { method: "POST", headers: { "X-Runner-Token": runnerToken } });
    expect((await heartbeat.json() as any).activeJob.cancellationRequested).toBe(true);
    const ack = await request(`/api/runner-agent/jobs/${cancelDeployment.id}/cancelled`, { method: "POST", headers: { "X-Runner-Token": runnerToken } });
    expect((await ack.json() as any).status).toBe("CANCELLED");

    const stalled = await createDeployment();
    expect((await (await request("/api/runner-agent/claim", { method: "POST", headers: { "X-Runner-Token": runnerToken } })).json() as any).job.deploymentId).toBe(stalled.id);
    await prisma.deployment.update({ where: { id: stalled.id }, data: { leaseExpiresAt: new Date(Date.now() - 1000) } });
    const recovered = await request("/api/runner-agent/claim", { method: "POST", headers: { "X-Runner-Token": runnerToken } });
    expect((await recovered.json() as any).job).toMatchObject({ deploymentId: stalled.id, status: "INITIALIZING", attempt: 2 });
    await prisma.deployment.update({ where: { id: stalled.id }, data: { leaseExpiresAt: new Date(Date.now() - 1000) } });
    await request("/api/runner-agent/claim", { method: "POST", headers: { "X-Runner-Token": runnerToken } });
    await prisma.deployment.update({ where: { id: stalled.id }, data: { leaseExpiresAt: new Date(Date.now() - 1000) } });
    await request("/api/runner-agent/claim", { method: "POST", headers: { "X-Runner-Token": runnerToken } });
    expect((await prisma.deployment.findUnique({ where: { id: stalled.id } }))?.status).toBe("FAILED");

    const retry1 = await request(`/api/deployments/${stalled.id}/retry`, { method: "POST", body: JSON.stringify({ idempotencyKey: "runner-test-retry-001" }) }, owner.token, owner.workspace.id);
    expect(retry1.status).toBe(202);
    const retryDeployment = (await retry1.json() as any).deployment;
    queueJobIds.add(retryDeployment.id);
    const retry2 = await request(`/api/deployments/${stalled.id}/retry`, { method: "POST", body: JSON.stringify({ idempotencyKey: "runner-test-retry-001" }) }, owner.token, owner.workspace.id);
    expect(retry2.status).toBe(200);
    expect((await retry2.json() as any).deployment.id).toBe(retryDeployment.id);
    expect(await deploymentQueue.getJob(retryDeployment.id)).toBeTruthy();

    await request(`/api/runners/${runnerId}`, { method: "DELETE" }, owner.token, owner.workspace.id);
    expect((await request("/api/runner-agent/heartbeat", { method: "POST", headers: { "X-Runner-Token": runnerToken } })).status).toBe(401);
  }, 20000);
});
