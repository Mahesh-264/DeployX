export const RUNNER_RESOURCE_POLICY = Object.freeze({
  cpuCores: 2,
  memoryMb: 4096,
  diskMb: 10240,
  timeoutSeconds: 1200,
  network: "deny-by-default" as const
});

/** Runner-reported stages stop at VERIFYING; success is a trusted health-verifier outcome. */
export type RunnerStage = "INITIALIZING" | "BUILDING" | "DEPLOYING" | "VERIFYING" | "FAILED" | "CANCELLED";
export type RunnerJobContract = {
  deploymentId: string;
  status: "INITIALIZING";
  attempt: number;
  project: { id: string; name: string; repositoryUrl: string | null; installCommand: string | null; buildCommand: string | null; outputDirectory: string | null; defaultBranch: string };
  environment: { id: string; name: string; type: string };
  branch: string;
  commitSha: string | null;
  commitMessage: string | null;
  resourcePolicy: typeof RUNNER_RESOURCE_POLICY;
  secretPolicy: string;
};

/** Return a clone-safe repository reference without URL credentials or query tokens. */
export function publicRepositoryReference(repositoryUrl: string | null) {
  if (!repositoryUrl) return null;
  try {
    const url = new URL(repositoryUrl);
    if (!["https:", "http:"].includes(url.protocol)) return null;
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch { return null; }
}
