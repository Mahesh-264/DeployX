# API reference

Base URL: `http://localhost:4100`. Authenticated routes accept `Authorization: Bearer <JWT>`. Responses are JSON; failures use `{ "error": string }`, with validation details on 400. Responses include an `X-Request-Id` header.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | `/health` | Public | Liveness check |
| POST | `/api/auth/register` | Public | Register; accepts name, email, password (12+ chars) |
| POST | `/api/auth/login` | Public | Authenticate; returns user and bearer token |
| GET | `/api/auth/me` | Auth | Current user |
| PATCH | `/api/auth/me` | Auth | Update profile |
| POST | `/api/auth/change-password` | Auth | Change password after verifying current password |
| GET | `/api/workspaces` | Auth | List workspace memberships and roles |
| POST | `/api/workspaces` | Auth | Create workspace and assign caller as Owner |
| GET | `/api/workspaces/:workspaceId/members` | Workspace member | List members |
| POST | `/api/workspaces/:workspaceId/members` | Owner/Admin | Add an existing account as Admin/Developer/Viewer |
| PATCH | `/api/workspaces/:workspaceId/members/:userId` | Owner/Admin | Change member role; only Owner may grant Admin |
| DELETE | `/api/workspaces/:workspaceId/members/:userId` | Owner/Admin | Remove member; Owner cannot be removed |
| POST | `/api/workspaces/:workspaceId/encryption/rotate` | Owner | Re-encrypt workspace secrets and snapshots with the active key |
| GET | `/api/dashboard?range=7d` | Auth | Database-derived project/deployment counts, daily deployment activity, and five latest deployment records; ranges: `7d`, `30d`, `90d` |
| GET | `/api/projects` | Auth | List current user's projects with environments/latest deployment |
| POST | `/api/projects` | Auth | Create project and default environments |
| GET | `/api/projects/:projectId` | Auth | Project details and latest 20 deployments |
| PATCH | `/api/projects/:projectId` | Auth | Update supplied name, description, repository URL, or default branch |
| DELETE | `/api/projects/:projectId` | Auth | Delete owned project and cascaded records |
| POST | `/api/projects/:projectId/archive` | Auth | Archive a project |
| POST | `/api/projects/:projectId/restore` | Auth | Restore an archived project |
| GET | `/api/projects/:projectId/activity` | Auth | Project audit and deployment history |
| GET | `/api/projects/:projectId/environments` | Auth | List owned project's environments |
| POST | `/api/projects/:projectId/environments` | Auth | Create an environment (`name`, `type`, optional branchPattern) |
| PATCH | `/api/projects/:projectId/environments/:environmentId` | Auth | Update environment and increment configuration version |
| GET | `/api/projects/:projectId/environments/:environmentId/variables` | Auth | List variable keys and secret flags; values are never returned |
| PUT | `/api/projects/:projectId/environments/:environmentId/variables` | Auth | Save or rotate a variable (`key`, `value`, `secret`) |
| DELETE | `/api/projects/:projectId/environments/:environmentId/variables/:key` | Auth | Delete a variable |
| GET | `/api/projects/:projectId/environments/:environmentId/versions` | Workspace member | List saved configuration versions |
| GET | `/api/projects/:projectId/environments/:environmentId/versions/:version` | Workspace member | Retrieve a snapshot with secret values masked |
| GET | `/api/github/status` | Auth | Report whether GitHub App credentials are configured |
| GET | `/api/github/install-url` | Auth | Create a short lived installation state and GitHub install URL |
| GET | `/api/github/repositories?installationId=...` | Auth | List repositories accessible to an installation |
| GET | `/api/github/repositories/:owner/:repo/branches?installationId=...` | Auth | Fetch branches from GitHub |
| GET | `/api/github/repositories/:owner/:repo/commits?installationId=...` | Auth | Fetch commits from GitHub |
| POST | `/api/github/connect` | Auth | Validate and attach an installation repository to a project |
| DELETE | `/api/github/connect/:projectId` | Auth | Disconnect a project repository |
| POST | `/api/github/webhook/:projectId/register` | Auth | Register a push subscription in GitHub |
| POST | `/webhooks/github/:projectId` | GitHub HMAC | Verify, deduplicate, persist, and queue push events |
| GET | `/api/audit` | Auth | List current user's audit events |
| GET | `/api/deployments` | Auth | List current user's deployment records |
| POST | `/api/deployments` | Auth | Persist and queue a deployment request |
| GET | `/api/deployments/:deploymentId` | Auth | Read an owned deployment |
| POST | `/api/deployments/:deploymentId/cancel` | Workspace Developer+ (Owner/Admin for production) | Cancel queued work or request a safe pre-deploy runner cancellation |
| POST | `/api/deployments/:deploymentId/retry` | Workspace Developer+ (Owner/Admin for production) | Retry a failed deployment with an idempotency key |
| GET | `/api/deployments/:deploymentId/logs` | Workspace member | Read timestamped, redacted runner log lines |
| GET | `/api/runners` | Workspace member | Runner availability without credentials |
| POST | `/api/runners` | Owner/Admin | Register an agent using a client-generated credential; the API never returns it |
| DELETE | `/api/runners/:runnerId` | Owner/Admin | Revoke an agent credential |
| POST | `/api/runner-agent/heartbeat` | Runner credential | Renew runner heartbeat and active lease |
| POST | `/api/runner-agent/claim` | Runner credential | Production returns 503 until a secure execution provider is installed in code; environment flags do not enable claims |
| PATCH | `/api/runner-agent/jobs/:deploymentId/status` | Assigned runner credential | Report ordered lifecycle stage or failure; runner `SUCCESS` reports are rejected pending independent health verification |
| POST | `/api/runner-agent/jobs/:deploymentId/logs` | Assigned runner credential | Append structured, redacted logs |
| POST | `/api/runner-agent/jobs/:deploymentId/cancelled` | Assigned runner credential | Acknowledge pending safe cancellation |

Project creation body: `{ "name": "service", "description": "...", "repositoryUrl": "https://github.com/org/repo", "defaultBranch": "main" }`. Environment types are `DEVELOPMENT`, `STAGING`, and `PRODUCTION`. Deployment creation requires `projectId`, `environmentId`; `branch` defaults to `main`. A repository URL is required to queue a request, but does not imply GitHub authorization or source access.

Protected API calls use the selected workspace in `X-Workspace-Id` (omitting it selects the caller's first membership). Roles are Owner, Admin, Developer, Viewer; only Owner/Admin can mutate production configuration or deploy to production. Environment secrets require a valid `ENVIRONMENT_ENCRYPTION_KEYS` JSON key ring and active `ENVIRONMENT_ENCRYPTION_KEY_ID`. GitHub requests require a configured GitHub App; setting `GITHUB_TEST_ADAPTER_ENABLED=true` in non-production enables clearly labeled local fixtures without making real GitHub calls. MFA, refresh/logout, pagination, and OpenAPI UI are not implemented.
