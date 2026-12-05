import { Worker } from "bullmq";
import { connection } from "./queue";
import { prisma } from "./db";
import { getExecutionProviderReadiness } from "./executionProvider";
import { RUNNER_OFFLINE_SECONDS, writeDeploymentLog } from "./runnerLifecycle";

/**
 * Control-plane queue consumer only. It never starts a shell, Docker, or repository
 * code. Registered isolated agents claim deployments through the authenticated
 * runner protocol. Until a remote isolated provider is configured, rows remain
 * QUEUED with a truthful waiting reason.
 */
const worker = new Worker("deployments", async job => {
  const { deploymentId } = job.data as { deploymentId?: string };
  if (!deploymentId) throw new Error("Malformed deployment queue payload");
  const deployment = await prisma.deployment.findUnique({ where: { id: deploymentId }, include: { project: { select: { workspaceId: true } } } });
  if (!deployment || deployment.status !== "QUEUED") return;

  const provider = getExecutionProviderReadiness();
  const secureProviderAvailable = provider.available && provider.executesUntrustedCode;
  const onlineRunner = secureProviderAvailable
    ? await prisma.runner.findFirst({
        where: {
          workspaceId: deployment.project.workspaceId,
          status: { in: ["ONLINE", "BUSY"] },
          disabledAt: null,
          lastHeartbeatAt: { gte: new Date(Date.now() - RUNNER_OFFLINE_SECONDS * 1000) },
          OR: [{ projectId: null }, { projectId: deployment.projectId }]
        }, select: { id: true }
      })
    : null;
  const waitingReason = !secureProviderAvailable
    ? "No secure execution provider is configured; no repository code was executed."
    : onlineRunner
      ? "An isolated runner is online; waiting for authenticated job claim."
      : "No online isolated runner is available; deployment remains queued.";
  const changed = await prisma.deployment.updateMany({ where: { id: deployment.id, status: "QUEUED" }, data: { waitingReason } });
  if (changed.count) await writeDeploymentLog(deployment.id, null, "WARN", waitingReason);
}, { connection, concurrency: 4, stalledInterval: 30000, maxStalledCount: 2 });

worker.on("stalled", jobId => {
  // BullMQ will put stalled work back in its queue. The database is deliberately
  // left in its last confirmed state until a runner renews its lease or recovery
  // requeues an expired runner claim.
  console.warn(`Deployment queue job stalled: ${jobId}`);
});
worker.on("failed", (job, err) => console.error(`Deployment queue job failed: ${job?.id ?? "unknown"} (${err.name})`));
worker.on("error", err => console.error(`Deployment worker error (${err.name})`));

console.log("DeployX control-plane queue worker started; repository execution remains fail-closed.");

async function shutdown() {
  await worker.close();
  await connection.quit();
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
