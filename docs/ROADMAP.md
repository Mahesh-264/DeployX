# DeployX implementation roadmap

## Included in this starter
- Account registration and login (bcrypt password hashing, JWT)
- Owner-scoped project CRUD
- Default development, staging and production environments
- Deployment request creation and queueing
- Deployment history and status persistence
- Dark control-plane dashboard and project/deployment dialogs
- Health endpoint, input validation, rate limiting, Helmet headers
- PostgreSQL/Redis local infrastructure, Prisma schema and seed data
- Basic validation tests and setup documentation

## Remaining before a production deployment platform
1. GitHub App installation flow, webhook signature verification, repository permissions and commit metadata.
2. Isolated build runner service; buildpacks or Docker build in ephemeral VMs.
3. Artifact registry integration (AWS ECR), immutable digest storage and SBOM/provenance.
4. AWS deployment adapters with IAM role assumption and least privilege.
5. Deployment health gates, progressive delivery, rollback and approval policies.
6. Signed runner callbacks and live log streaming (SSE/WebSocket).
7. Audit log, RBAC/teams, MFA, session revocation and secret manager integration.
8. Prometheus metrics, Loki logs, alerting, backups, migrations and operational runbooks.
9. End-to-end tests, dependency scanning, SAST/DAST and load testing.

Do not advertise the remaining items as implemented until they are built and tested.
# Roadmap

## Stabilization (completed in current pass)

- Align API/frontend and Compose host ports.
- Restore frontend TypeScript/Vite build.
- Add owner-scoped project update and environment create/list endpoints.
- Persist queue submission failures and serialize deployment version allocation.
- Document the audit, local setup, API, runner boundary, security gaps, and verification results.

## Core platform

- Add Workspace and WorkspaceMember records with server-side Owner/Admin/Developer/Viewer permissions.
- Add refresh-token rotation/revocation and profile/logout management.
- Add archive/restore, project activity, environment UI, and encrypted/versioned environment variables.
- Add database-backed authorization and persistence tests.

## Integrations and releases

- Implement GitHub App installation and signed, replay-protected webhooks.
- Define isolated build runner contract and local disposable runner; never run repository code in the API process.
- Persist build/deployment stages, logs, releases, callbacks, health checks, cancellation, and rollback.
- Add registry abstraction then ECR and explicit AWS deployment targets.

## Operations and production readiness

- Add infrastructure-as-code with explicit cost approval and least privilege.
- Add observability, alerts, backups/restore drills, CI vulnerability scans, and browser E2E coverage.
- Complete threat modeling and security/performance review before production use.
