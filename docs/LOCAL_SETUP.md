# Local setup (Windows)

Prerequisites: Node 20.11+, npm 10+, and Docker Desktop with Compose.

From PowerShell in the repository root:

```powershell
Copy-Item .env.example backend/.env
# Edit backend/.env and replace JWT_SECRET with a random value of 32+ characters.
docker compose up -d
npm install
npm run db:generate
npm run db:migrate -- --name init
npm run db:seed
```

Run each process in its own terminal:

```powershell
npm run dev -w backend
npm run dev -w frontend
npm run worker -w backend
```

Open `http://localhost:5173`; the API health endpoint is `http://localhost:4100/health`. Compose maps PostgreSQL to `localhost:5433` and Redis to `localhost:6380`. Prisma/worker commands run from the backend workspace and load `backend/.env`.

Demo seed credentials: `demo@deployx.local` / `DeployX-Demo-2026!`. Use only for local development; the seed is intentionally a known demo credential.

Use `docker compose down` to stop services while retaining named volumes. Do not use `docker compose down -v` if the local database or queue data matters. The root `.env.example` is for local setup; do not commit `backend/.env`.
