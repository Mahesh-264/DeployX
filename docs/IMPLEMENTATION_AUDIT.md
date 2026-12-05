# DeployX repository audit

Audit date: 2026-12-05

## Repository and runtime

The repository is an npm workspace with a React 18/Vite frontend and Express/TypeScript backend. Prisma uses PostgreSQL; BullMQ uses Redis. Docker Compose exposes PostgreSQL on host port 5433 and Redis on 6380. The frontend targets port 4100. Existing migrations initialize User, Project, Environment, and Deployment. The only existing automated test file validates registration inputs.

## Findings

| Area | Existing state / finding |
| --- | --- |
| Authentication | bcrypt password hashes and short-lived JWT bearer tokens; no refresh rotation, revocation, logout endpoint, profile editing, MFA, or membership roles. |
| Ownership | Project/deployment queries scope to authenticated user. There is no Workspace or membership model; the UI's “Personal workspace” is presentation only. |
| Projects | Create/list/detail/delete persisted in Postgres; create nests default environments atomically. No update/archive/search API before this audit; update is now supported. |
| Environments | Creation at project bootstrap only before this audit. Owner-scoped list/create endpoints are now available. No variables, encrypted secrets, environment access controls, or frontend management UI. |
| Deployments | Records are persisted and queued with a separate BullMQ worker. Worker intentionally fails closed and never executes repository code. Queue add failure is now reflected as a failed record; version allocation uses a serializable transaction. |
| GitHub/build/cloud | No GitHub App/OAuth/webhook, source checkout, build, container registry, AWS provider, Terraform, real health checks, rollback, or image lifecycle. No integration should be represented as connected. |
| Frontend | Auth and dashboard call the API and calculate the displayed counts from fetched records. Project creation reloads persisted data after success. Several sidebar items are visual only; environments, activity, integrations and observability are not complete pages. |
| Configuration | Backend previously defaulted to 4000 while UI targets 4100; sample DB and Redis URLs used container ports 5432/6379 instead of host ports 5433/6380. Defaults/examples are corrected. Frontend Vite type declarations were missing, blocking its build; added. |
| Security | Helmet, CORS origin restriction, rate limit, Zod input validation, bcrypt, owner filters, and a conservative worker boundary exist. Refresh revocation, CSRF/session design, RBAC, secrets encryption, webhook signature/replay controls, SSRF-safe runner dispatch, audit events, and hardened isolated runners remain absent. |
| Tests | Existing 3 validation tests pass. No database-backed integration, authorization, queue, frontend, E2E, or security tests exist. |

## Changes made during this audit

- Set backend default port to 4100 and Redis default to host port 6380.
- Corrected `.env.example` to use Postgres host port 5433, Redis 6380, and API port 4100.
- Added owner-scoped project patch and environment list/create APIs.
- Added consistent conflict responses for Prisma unique/FK conflicts and request IDs.
- Used serializable deployment version allocation and recorded queue failures as failed deployments.
- Added Vite client type declaration so the frontend type check/build succeeds.
- Removed destructive volume-reset instructions from the README.

## Data and migration safety

No schema changes were needed for the work above; therefore no migration was generated and existing records are untouched. The audit did not read or modify the local `backend/.env`. The workspace has no accessible `.git` metadata in the inspected root, so a repository diff could not be used to verify pre-existing user edits.

## Remaining priority

1. Add database-backed API tests for registration, project/environment ownership, project creation persistence, and deployment/queue failure behavior.
2. Add Workspace/WorkspaceMember and server-enforced roles before team features.
3. Implement refresh-token rotation/revocation and profile/logout flows.
4. Design encrypted secret storage and variable versioning.
5. Build a separately operated ephemeral runner with resource and network policy; do not run repository code in the API or expose a host Docker socket.
6. Implement GitHub App and signed webhooks, then registry/provider adapters and AWS/Terraform.
7. Add operational observability, deployment health gates, release rollback, CI security scans, and production runbooks.
