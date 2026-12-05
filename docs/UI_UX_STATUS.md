# UI/UX and screen status

## Screens backed by current APIs

- **Overview:** account welcome, totals and status counts aggregated from PostgreSQL, a database-backed 7/30/90-day activity chart, latest five persisted requests, and truthful runner/API availability labels. Success rate excludes active and cancelled attempts. Empty activity uses a no-data panel rather than zero-height sample bars. Summary data refreshes every 30 seconds and through the top-bar/chart refresh controls. Metric cards navigate to their detail pages and expose explanatory tooltips.
- **Projects:** searchable portfolio with grid/list controls, actual repositories/branches/environments, latest request time, project creation, and open/deploy actions.
- **Project workspace:** distinct overview, deployment, repository, build, environment, and settings tabs. Settings persist through the project PATCH endpoint; delete requires confirmation. Build data is explicitly unavailable.
- **Deployments:** status summary, search/status filters, event timeline, commit and server timestamps, persisted errors, and details navigation.
- **Deployment details:** API-fetched request fields, status, persisted log and error, duration, copy-log action, and four-second polling while the record is queued/running. Retry, cancellation, stage history, images, targets, health checks, and rollback are unavailable and not presented as working actions.
- **Environments:** environment records grouped by their configured class; project tabs allow creating environment records. Secrets, branch mapping, targets, resource settings, and environment health are not implemented.
- **Activity:** searchable/status-filtered timeline of persisted deployment records. Other audit event types do not exist in the current schema.
- **Documentation:** searchable, bundled local setup/API/deployment guides with a working copy action.
- **Settings:** account fields from `/api/auth/me`; read-only where no update endpoint exists.
- **Integrations, build infrastructure, observability:** dedicated capability/status views state what is unavailable. No integration is represented as connected and no telemetry is invented.

The runner status opens a setup guide and links to the bundled runner documentation. It explains isolation prerequisites and the missing adapter. It does not accept a runner URL or secret because the backend has no secure connection/validation flow yet.

## Interaction and responsive behavior

Project create/edit/environment create/deployment request actions call the backend; mutations refresh server data. Project deletion has a destructive confirmation. Search and filters operate on fetched records. The portfolio supports grid/list layout. The small-screen sidebar remains icon-navigable, and portfolio/detail layouts collapse into one column.

## Verification limits

TypeScript and production builds pass. Unit tests cover empty-account counts, projects without deployments, successful outcomes and failed outcomes. A browser visual pass was attempted, but the in-app browser host was unavailable; database-backed UI actions and responsive rendering were not exercised in a browser during this pass.
