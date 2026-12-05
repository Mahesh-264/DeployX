import { Queue } from "bullmq";
import IORedis from "ioredis";
import { env } from "./config";

export const connection = new IORedis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true
});

export const deploymentQueue = new Queue("deployments", {
  connection,
  defaultJobOptions: {
    attempts: 2,
    backoff: { type: "exponential", delay: 3000 },
    removeOnComplete: 500,
    removeOnFail: 1000
  }
});

/** Ensure one pending wake-up exists for a deployment without duplicating active work. */
export async function enqueueDeployment(deploymentId: string) {
  const existing = await deploymentQueue.getJob(deploymentId);
  if (existing) {
    const state = await existing.getState();
    if (["waiting", "delayed", "active", "waiting-children"].includes(state)) return existing;
    await existing.remove();
  }
  return deploymentQueue.add("deploy", { deploymentId }, { jobId: deploymentId });
}
