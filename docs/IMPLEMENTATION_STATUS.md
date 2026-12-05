# Implementation status

## Implemented and runnable locally
- React + TypeScript dark dashboard and purpose-built screen views (overview, projects, project workspace, deployments/details, environments, activity, documentation, settings)
- Registration, login, current-user endpoint and JWT bearer auth
- bcrypt password hashing
- Owner-scoped project listing, creation, detail and deletion
- Automatic development/staging/production environments
- Deployment request creation and persistent status history
- Redis/BullMQ queue and separate worker process
- Worker fail-closed behavior (no unsafe local shell/Docker execution)
- Health endpoint, Helmet, CORS allowlist, API rate limiting, Zod validation
- Prisma schema, demo seed and validation unit tests
- Project update endpoint and owner-scoped environment list/create endpoints
- Correct local ports in backend defaults and `.env.example` (4100 / 5433 / 6380)
- Serializable deployment version allocation and explicit queue-failure persistence
- Request ID response header and standardized unique/FK conflict responses
- Frontend TypeScript/Vite build fix
- Persisted-data charts, portfolio grid/list and search, deployment filters/timeline/details with active-status polling, environment grouping/creation, searchable bundled guides, toasts, responsive navigation
- Explicitly unavailable views for integrations, build telemetry, and observability where providers are not configured

## Not implemented yet
- GitHub App OAuth/installation and signed webhook processing
- Repository cloning or build execution
- Docker image building, ECR publishing and AWS deployment
- Real rollback and deployment health gates
- Runner callbacks, live streaming logs, metrics and alerting
- Team RBAC, MFA, secrets manager and full audit event trail
- Workspace model/membership, refresh-token rotation/revocation, profile/logout UI
- Environment variable/secret management and project archive/restore
- Real integration and end-to-end test coverage

The current implementation is a secure local control-plane foundation, not a complete production deployment platform. The deployment worker deliberately marks requests failed because no trusted isolated runner is implemented/configured. Refer to `IMPLEMENTATION_AUDIT.md` and `ROADMAP.md` for details.

These are intentionally identified as future engineering work, not represented as working features.
