# Testing

Run from the repository root:

```powershell
npm test
npm run build
```

The suite contains registration validation tests plus dashboard aggregation tests. In the final verification pass, `npm test` passed (2 files, 7 tests), and `npm run build` passed for backend TypeScript and frontend TypeScript/Vite. The API health endpoint returned `{"status":"ok","service":"deployx-api"}`. Using the local demo account, the authenticated dashboard endpoint returned the current database summary (2 projects, 0 deployments) and returned the correct 7, 30, and 90 daily buckets for those ranges.

Unit tests cover zero projects, projects without deployments, successful outcomes, failed outcomes, and exclusion of active attempts from the success-rate denominator. The live data check covers an account with projects but no deployments. No disposable database fixtures were created for success/failure deployment rows; these were tested through the pure aggregation function to avoid inserting synthetic records into the user's database. Browser E2E and responsive visual tests were not run because the in-app browser host is unavailable. Redis lifecycle, vulnerability, and load tests are also absent.
