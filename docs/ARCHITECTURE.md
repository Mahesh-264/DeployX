# DeployX architecture

DeployX is designed as a deployment control plane. The current starter implements the control-plane foundation:
- React/TypeScript dashboard
- Express API with JWT authentication
- PostgreSQL persistence through Prisma
- Redis + BullMQ deployment request queue
- Worker lifecycle and deployment audit records

## Deployment execution boundary

The included worker is intentionally fail-closed. It records and validates deployment requests but does not execute arbitrary repository code, invoke Docker, or call a user-provided webhook. This is deliberate: a build runner executes untrusted code and must not share the API host, host Docker socket, database credentials, or cloud administrator credentials.

A production runner should be a separately operated service with:
1. Ephemeral isolated VM or microVM per build.
2. No host Docker socket mounted into untrusted jobs.
3. Short-lived, narrowly scoped AWS credentials.
4. CPU, memory, disk, process and wall-clock limits.
5. Network egress allowlists and metadata-service protection.
6. Signed runner callbacks; verify signatures and replay windows.
7. Immutable image digests and provenance/attestation.
8. Secret masking and no secret exposure to untrusted pull requests.

## Suggested production topology

Browser -> TLS ingress -> API -> PostgreSQL
                           |
                           +-> Redis/BullMQ -> Orchestrator -> isolated runner pool
                           |
                           +-> audit/event stream -> observability stack

The browser never receives cloud credentials. The API stores only references to secrets in a dedicated secret manager; do not store plaintext deployment secrets in application tables.
# Architecture (current implementation)

```mermaid
flowchart LR
  Browser[React + Vite UI] -->|Bearer JWT / REST| API[Express API :4100]
  API --> DB[(PostgreSQL :5433)]
  API --> Q[(Redis :6380 / BullMQ)]
  Q --> W[Deployment worker]
  W --> DB
  W -. no runner configured .-> Fail[Persist FAILED; no code executed]
```

The API owns authentication, ownership filtering, request validation, persistence, and queue submission. The worker is a separate process. It intentionally does not execute source code, build images, or invoke arbitrary project webhooks. The browser is served by Vite on port 5173 in development. Current persistence models and API limitations are described in `DATABASE_SCHEMA.md` and `API_REFERENCE.md`.
