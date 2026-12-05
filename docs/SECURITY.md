# Security status

## Current controls

- bcrypt password hashing (cost 12) and JWT verification.
- Authenticated project and deployment reads are filtered by user ownership.
- Zod validates request bodies; Helmet, explicit CORS origin, and API rate limiting are enabled.
- Secrets are not returned by current project/environment APIs.
- Deployment worker refuses to execute repository code and does not call arbitrary webhook URLs.

## Gaps before production

JWTs are not refreshable or revocable; there is no logout/revocation store, MFA, Workspace RBAC, audit trail, encrypted environment secret store, CSRF/session design, or login-specific abuse controls. No signed webhook/replay protection or SSRF-safe runner dispatch exists. Build isolation, TLS ingress, backup/restore drills, dependency scanning, and operational alerting must be supplied before production use.

Never put production secrets in `.env.example`, client bundles, build logs, or repository code. Rotate local demo credentials before sharing a deployment. Do not enable arbitrary outbound runner callbacks.
