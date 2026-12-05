CREATE TYPE "WorkspaceRole" AS ENUM ('OWNER', 'ADMIN', 'DEVELOPER', 'VIEWER');

CREATE TABLE "Workspace" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "ownerId" TEXT NOT NULL,
  CONSTRAINT "Workspace_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Workspace_ownerId_idx" ON "Workspace"("ownerId");
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "WorkspaceMember" (
  "id" TEXT NOT NULL,
  "role" "WorkspaceRole" NOT NULL DEFAULT 'DEVELOPER',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "userId" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  CONSTRAINT "WorkspaceMember_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkspaceMember_workspaceId_userId_key" ON "WorkspaceMember"("workspaceId", "userId");
CREATE INDEX "WorkspaceMember_userId_createdAt_idx" ON "WorkspaceMember"("userId", "createdAt");
ALTER TABLE "WorkspaceMember" ADD CONSTRAINT "WorkspaceMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceMember" ADD CONSTRAINT "WorkspaceMember_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "WorkspaceInstallation" (
  "id" TEXT NOT NULL,
  "installationId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "workspaceId" TEXT NOT NULL,
  "createdBy" TEXT NOT NULL,
  CONSTRAINT "WorkspaceInstallation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkspaceInstallation_workspaceId_installationId_key" ON "WorkspaceInstallation"("workspaceId", "installationId");
CREATE INDEX "WorkspaceInstallation_installationId_idx" ON "WorkspaceInstallation"("installationId");
ALTER TABLE "WorkspaceInstallation" ADD CONSTRAINT "WorkspaceInstallation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "Workspace" ("id", "name", "createdAt", "updatedAt", "ownerId")
SELECT 'ws_' || md5(u."id"), u."name" || '''s workspace', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, u."id" FROM "User" u;
INSERT INTO "WorkspaceMember" ("id", "role", "createdAt", "userId", "workspaceId")
SELECT 'wm_' || md5(u."id"), 'OWNER', CURRENT_TIMESTAMP, u."id", 'ws_' || md5(u."id") FROM "User" u;

ALTER TABLE "Project" ADD COLUMN "workspaceId" TEXT;
UPDATE "Project" p SET "workspaceId" = 'ws_' || md5(p."ownerId");
ALTER TABLE "Project" ALTER COLUMN "workspaceId" SET NOT NULL;
CREATE INDEX "Project_workspaceId_updatedAt_idx" ON "Project"("workspaceId", "updatedAt");
ALTER TABLE "Project" ADD CONSTRAINT "Project_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "EnvironmentConfigVersion" (
  "id" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "snapshot" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "environmentId" TEXT NOT NULL,
  CONSTRAINT "EnvironmentConfigVersion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "EnvironmentConfigVersion_environmentId_version_key" ON "EnvironmentConfigVersion"("environmentId", "version");
CREATE INDEX "EnvironmentConfigVersion_environmentId_createdAt_idx" ON "EnvironmentConfigVersion"("environmentId", "createdAt");
ALTER TABLE "EnvironmentConfigVersion" ADD CONSTRAINT "EnvironmentConfigVersion_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AuditLog" ADD COLUMN "workspaceId" TEXT;
UPDATE "AuditLog" a SET "workspaceId" = p."workspaceId" FROM "Project" p WHERE a."projectId" = p.id;
UPDATE "AuditLog" a SET "workspaceId" = (a."details"->>'workspaceId') WHERE a."workspaceId" IS NULL AND a."details" ? 'workspaceId';
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "AuditLog_workspaceId_createdAt_idx" ON "AuditLog"("workspaceId", "createdAt");
