# DeployX

**A deployment control-plane starter built with React, TypeScript, Express, PostgreSQL, Prisma, Redis and BullMQ.**

DeployX brings projects, environments and release requests into one developer workspace. This repository is a runnable foundation for a larger deployment platform.

> Security boundary: the included deployment worker is deliberately fail-closed. It queues and records deployment requests, but does not run untrusted repository code or claim that an application has been deployed. An isolated build/deployment runner is required before real deployments can be enabled.

## Prerequisites

- Node.js 20.11+ and npm 10+
- Docker Desktop (or Docker Engine) with Compose
- Git

## Quick start (Windows PowerShell)

1. Extract the folder and open a terminal in `DeployX`.
2. Copy environment configuration:

   ```powershell
   Copy-Item .env.example .env
   Copy-Item .env backend/.env
   ```

3. Start PostgreSQL and Redis:

   ```powershell
   docker compose up -d
   docker compose ps
   ```

4. Install workspace dependencies:

   ```powershell
   npm install
   ```

5. Generate Prisma client and apply the first migration:

   ```powershell
   npm run db:generate
   npm run db:migrate -- --name init
   ```

6. (Optional) Add sample workspace data:

   ```powershell
   npm run db:seed
   ```

7. Start API and frontend in separate terminals:

   Terminal A:
   ```powershell
   npm run dev -w backend
   ```

   Terminal B:
   ```powershell
   npm run dev -w frontend
   ```

8. Start the queue worker in a third terminal:

   ```powershell
   npm run worker -w backend
   ```

9. Open **http://localhost:5173**.

## Demo account

After running the seed command:

- Email: `demo@deployx.local`
- Password: `DeployX-Demo-2026!`

Change or remove this demo account before sharing any environment. Never use the demo credentials in production.

## Environment variables

The backend workspace reads `backend/.env` (copied from the root example above). Prisma CLI and the seed script also read that file. Keep both copies in sync if you edit them. At minimum, set:

- `DATABASE_URL`
- `REDIS_URL`
- `JWT_SECRET` (generate a unique random secret of at least 32 characters)
- `FRONTEND_ORIGIN`
- `PORT`
- `ENVIRONMENT_ENCRYPTION_KEYS` and `ENVIRONMENT_ENCRYPTION_KEY_ID` (required for production; use a managed key ring, details in `docs/SECRET_KEY_MANAGEMENT.md`)
- `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_SLUG`, and `GITHUB_WEBHOOK_SECRET` (required for GitHub App operations)
- `API_PUBLIC_URL` (public API origin used when registering GitHub webhooks)
- `GITHUB_TEST_ADAPTER_ENABLED=true` (optional, non-production local fixtures; never reports a real GitHub connection)

Example secure secret generation in PowerShell:

```powershell
$bytes = New-Object byte[] 48
[System.Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
[Convert]::ToBase64String($bytes)
```

Paste the result as `JWT_SECRET` in `.env`.

## Useful commands

```powershell
npm run dev
npm run build
npm test
npm run db:generate
npm run db:migrate -- --name your_migration_name
npm run db:seed
npm run worker -w backend
docker compose logs -f postgres
docker compose logs -f redis
docker compose down
```

Do not use `docker compose down -v`; it deletes the PostgreSQL and Redis data volumes.

## API overview

Base URL: `http://localhost:4100`

- `GET /health` — liveness check
- `POST /api/auth/register` — create account
- `POST /api/auth/login` — sign in
- `GET /api/auth/me` — current account (Bearer token)
- `GET /api/workspaces` and `POST /api/workspaces` — list/create workspaces
- `/api/workspaces/:workspaceId/members` — role-based member management (Owner, Admin, Developer, Viewer)
- `GET /api/projects` — list projects in the selected workspace
- `POST /api/projects` — create project and default environments
- `GET /api/projects/:projectId` — project detail
- `POST /api/projects/:projectId/archive` and `/restore` — archive or restore a project
- `GET /api/projects/:projectId/activity` — project audit and deployment history
- `GET /api/projects/archived` — list archived projects
- `GET /api/projects/:projectId/environments/:environmentId/versions` — list configuration snapshots
- `GET|PUT /api/projects/:projectId/environments/:environmentId/variables` — manage masked variables and encrypted secrets
- `GET /api/github/status`, `/install-url`, `/repositories` — GitHub App setup and repository discovery
- `POST /api/github/connect` — connect a validated GitHub repository
- `POST /api/github/webhook/:projectId/register` — register push webhook
- `POST /webhooks/github/:projectId` — verify and process signed push webhook deliveries
- `GET /api/audit` — list selected workspace audit events
- `DELETE /api/projects/:projectId` — delete owned project
- `GET /api/deployments` — list owned deployment records
- `POST /api/deployments` — queue a deployment request
- `GET /api/deployments/:deploymentId` — deployment detail

Authenticated endpoints require:

```http
Authorization: Bearer <JWT>
```

Workspace scoped requests accept `X-Workspace-Id: <workspace-id>`. Production configuration changes and deployment requests require the Owner or Admin role. See `docs/API_REFERENCE.md` for endpoint details.

## Tests and quality

```powershell
npm test
npm run build
```

The test suite currently covers input validation. Add integration tests against a disposable PostgreSQL/Redis environment before production use.

## Current behavior of deployment requests

A deployment request is persisted and queued. The control-plane worker records why it is waiting and never launches repository code locally. Authenticated external runner agents can claim a job only when `RUNNER_EXECUTION_PROVIDER=remote-isolated` is configured. The repository does not include a sandbox implementation; leave this setting as `none` until a separately operated provider enforces the policy in `docs/BUILD_RUNNERS.md`. Never interpret a queued request or runner attestation as an independently health-checked live application.

## Production readiness checklist

- [ ] Replace demo secrets and credentials
- [ ] Put API behind HTTPS ingress and configure strict CORS
- [ ] Add MFA, session revocation and workspace RBAC
- [ ] Use a managed secret store; never persist plaintext secrets
- [ ] Implement isolated ephemeral build workers
- [x] Verify GitHub webhook signatures
- [ ] Add SSRF protection and signed runner callbacks
- [ ] Use least-privilege cloud roles and short-lived credentials
- [ ] Add backups, restore drills, alerting and operational runbooks
- [ ] Run security review, dependency scanning and load tests

## License

For learning and portfolio development. Add a license before external distribution.
