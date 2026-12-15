# Deployment & Operations Guide (`docs/DEPLOYMENT.md`)

## 1. Environments
- **Development:** Local Node.js (`v24+`) + Local MongoDB (`127.0.0.1:27017`) + Vite dev server (`:5173`) proxying `/api` to `:5000`.
- **Staging / Production:** Containerized via `backend/Dockerfile`, `frontend/Dockerfile`, and `docker-compose.yml` running MongoDB Replica Set (`rs0`) for native multi-document ACID transactions plus Redis for distributed caching/rate-limiting.

## 2. Environment Variables (`backend/.env.example`)
Never commit real `.env` secrets to GitHub or bundle secrets in `frontend/`.
- `MONGO_URI`: MongoDB connection string (`replicaSet=rs0` in staging/prod)
- `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`: 32+ char cryptographically random strings
- `PAYMENT_WEBHOOK_SECRET`: HMAC-SHA256 webhook verification key
- `DATA_ENCRYPTION_KEY`: 32+ char key for AES-256-GCM field encryption
- `OTP_MODE` / `PAYMENT_MODE` / `LENDER_MODE`: `mock`/`sandbox` in dev; `live` only when licensed credentials are configured

## 3. Backup, Recovery & Zero-Downtime Rollback
- **Automated Backups:** Schedule daily `mongodump --oplog --gzip` snapshots to encrypted object storage with 30-day retention and weekly restore drills.
- **Zero-Downtime Deploys:** Rolling container updates behind load balancer using `/health` readiness checks; additive schema migrations run before new app containers receive traffic.
- **Rollback:** Repoint load balancer / redeploy previous immutable Docker tag; never run destructive schema drops without verified backups.
