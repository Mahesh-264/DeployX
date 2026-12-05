ALTER TYPE "DeploymentStatus" ADD VALUE IF NOT EXISTS 'INITIALIZING';
ALTER TYPE "DeploymentStatus" ADD VALUE IF NOT EXISTS 'BUILDING';
ALTER TYPE "DeploymentStatus" ADD VALUE IF NOT EXISTS 'DEPLOYING';
ALTER TYPE "DeploymentStatus" ADD VALUE IF NOT EXISTS 'VERIFYING';
ALTER TYPE "DeploymentStatus" ADD VALUE IF NOT EXISTS 'SUCCESS';

CREATE TYPE "RunnerStatus" AS ENUM ('ONLINE', 'BUSY', 'OFFLINE', 'DISABLED');
CREATE TYPE "DeploymentLogLevel" AS ENUM ('INFO', 'WARN', 'ERROR');

ALTER TABLE "Deployment"
  ADD COLUMN "waitingReason" TEXT,
  ADD COLUMN "failureCode" TEXT,
  ADD COLUMN "attempt" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "runnerId" TEXT,
  ADD COLUMN "leaseExpiresAt" TIMESTAMP(3),
  ADD COLUMN "cancellationRequestedAt" TIMESTAMP(3),
  ADD COLUMN "retryKey" TEXT;

CREATE TABLE "Runner" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "credentialHash" TEXT NOT NULL,
  "status" "RunnerStatus" NOT NULL DEFAULT 'OFFLINE',
  "lastHeartbeatAt" TIMESTAMP(3),
  "disabledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "projectId" TEXT,
  CONSTRAINT "Runner_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DeploymentLog" (
  "id" TEXT NOT NULL,
  "deploymentId" TEXT NOT NULL,
  "runnerId" TEXT,
  "level" "DeploymentLogLevel" NOT NULL DEFAULT 'INFO',
  "message" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DeploymentLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Runner_credentialHash_key" ON "Runner"("credentialHash");
CREATE INDEX "Runner_workspaceId_status_lastHeartbeatAt_idx" ON "Runner"("workspaceId", "status", "lastHeartbeatAt");
CREATE INDEX "Runner_projectId_status_idx" ON "Runner"("projectId", "status");
CREATE UNIQUE INDEX "Deployment_retryKey_key" ON "Deployment"("retryKey");
CREATE INDEX "Deployment_status_leaseExpiresAt_createdAt_idx" ON "Deployment"("status", "leaseExpiresAt", "createdAt");
CREATE INDEX "DeploymentLog_deploymentId_createdAt_idx" ON "DeploymentLog"("deploymentId", "createdAt");

ALTER TABLE "Runner" ADD CONSTRAINT "Runner_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Runner" ADD CONSTRAINT "Runner_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Deployment" ADD CONSTRAINT "Deployment_runnerId_fkey" FOREIGN KEY ("runnerId") REFERENCES "Runner"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "DeploymentLog" ADD CONSTRAINT "DeploymentLog_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES "Deployment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DeploymentLog" ADD CONSTRAINT "DeploymentLog_runnerId_fkey" FOREIGN KEY ("runnerId") REFERENCES "Runner"("id") ON DELETE SET NULL ON UPDATE CASCADE;
