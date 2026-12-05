# Troubleshooting

- API health: open `http://localhost:4100/health`.
- Frontend: `http://localhost:5173`.
- PostgreSQL host port: `5433`; Redis host port: `6380`.
- If the API rejects configuration at startup, check `backend/.env` for a PostgreSQL URL, Redis URL, a 32+ character JWT secret, and `PORT=4100`.
- If a deployment becomes `FAILED`, inspect its persisted `errorMessage` and `log`; the starter has no real runner and fails closed by design.
- Start dependencies with `docker compose up -d`; inspect with `docker compose ps` and `docker compose logs postgres` / `docker compose logs redis`.
- Preserve local records with `docker compose down` (without `-v`).
