# Expected local output

## Login page
A dark DeployX sign-in page with the DeployX mark, email/password fields, sign-in and account creation.

Seeded demo credentials:
- `demo@deployx.local`
- `DeployX-Demo-2026!`

## Dashboard
After login, the workspace displays:
- Total project count
- Deployment request count
- Confirmed successful deployments
- Failed deployment requests
- Project list and environments
- Recent deployment activity
- Getting-started checklist
- API and queue status indicators

## Seeded sample project
- Name: Storefront API
- Repository URL: `https://github.com/example/storefront-api` (illustrative URL only; not connected)
- Branch: `main`
- Environments: development, staging, production

## Deployment request behavior
1. Click Deploy on a project.
2. Choose an environment and branch.
3. Queue deployment.
4. Worker accepts and records the request.
5. In the starter configuration, the worker safely fails closed because no isolated runner is enabled.

The UI should show a failed deployment record and a message explaining that a trusted runner must be configured. This is not a successful application deployment.
