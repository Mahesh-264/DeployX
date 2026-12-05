import axios from "axios";

export type User = { id: string; name: string; email: string };
export type Workspace = { id: string; name: string; ownerId: string; role: "OWNER" | "ADMIN" | "DEVELOPER" | "VIEWER" };
export type Environment = { id: string; name: string; type: string; createdAt: string };
export type Deployment = {
  id: string; status: string; branch: string; version: number; createdAt: string;
  startedAt?: string | null; finishedAt?: string | null; commitSha?: string | null;
  commitMessage?: string | null; log?: string; errorMessage?: string | null; projectId: string;
  waitingReason?: string | null; failureCode?: string | null; attempt?: number; runnerId?: string | null;
  cancellationRequestedAt?: string | null;
  project?: { id?: string; name: string }; environment?: Environment;
};
export type Runner = { id: string; name: string; status: "ONLINE" | "BUSY" | "OFFLINE" | "DISABLED"; projectId?: string | null; project?: { id: string; name: string } | null; lastHeartbeatAt?: string | null; createdAt: string };
export type Project = {
  id: string; name: string; description?: string | null; repositoryUrl?: string | null;
  defaultBranch: string; createdAt: string; updatedAt: string; environments: Environment[];
  deployments: Deployment[];
  installCommand?: string | null; buildCommand?: string | null; outputDirectory?: string | null; detectedFramework?: string | null;
  repositoryProvider?: string | null; githubInstallationId?: string | null;
  repositoryFullName?: string | null;
};
export type DashboardData = {
  range: "7d" | "30d" | "90d";
  stats: {
    projectCount: number; totalDeployments: number; activeDeployments: number;
    successfulDeployments: number; failedDeployments: number; completedDeployments: number; successRate: number | null;
  };
  activity: { date: string; count: number }[];
  recentDeployments: Deployment[];
};

export const dashboardApi = {
  get: async (range: DashboardData["range"]) => (await api.get<DashboardData>("/api/dashboard", { params: { range } })).data
};

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "http://localhost:4100",
  headers: { "Content-Type": "application/json" }
});

api.interceptors.request.use(config => {
  const token = localStorage.getItem("deployx_token");
  if (token) config.headers.Authorization = `Bearer ${token}`;
  const workspaceId = localStorage.getItem("deployx_workspace");
  if (workspaceId) config.headers["X-Workspace-Id"] = workspaceId;
  return config;
});
