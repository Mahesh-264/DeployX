# Deployment engine

The current engine records deployment requests in PostgreSQL and enqueues a BullMQ job. A separate worker claims the job, stores `RUNNING`, then fails it with an explicit message unless a real runner exists. This is intentional fail-closed behavior; a queued request is not a deployed release.

The API checks that the project belongs to the authenticated user and the selected environment belongs to that project. Deployment versions are allocated in a serializable transaction. Queue submission failures update the persisted deployment to `FAILED` rather than leaving an apparently queued record.

## Not yet available

No repository checkout, commit verification, build/test stages, image build/push, provider dispatch, health check, real-time status channel, release record, or rollback exists. `deploymentWebhookUrl` is not called: arbitrary outbound webhook dispatch would introduce SSRF and authentication risks. Do not configure it expecting execution.

## Intended safe extension

Use a separately operated ephemeral runner interface. Dispatch a short-lived, scoped job credential; authenticate callbacks; enforce job idempotency; persist stage transitions and logs; and require health verification before promoting a release. The API process must never execute repository scripts or expose its Docker socket to builds.
