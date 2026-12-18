# Helix AI

Infrastructure monitoring portfolio project by Ravi Yadav. React/Vite frontend, Node.js/Express API, MongoDB Atlas storage.

## What changed in this release

- A separate MongoDB collection, `helix_demo_logs`, stores exactly **4,000 synthetic events** for five services: payments, authentication, inventory, notifications and API gateway (800 each).
- GET `/api/demo/logs` lazily seeds the collection on its first request, then randomly samples **one stored event per service** per request. Stable IDs and upserts make initialization repeatable; the original logs and incidents collections are neither cleared nor overwritten.
- Demo playback refreshes every five seconds (configurable), without new database inserts after initialization and without a local log simulator. The frontend maintains a session-local rolling history of 50 replayed events and 12 latency snapshot points.
- Updated dashboard: five service cards, data-source indicator, totals, sampled severity counts and latency, charts, searchable/filterable log table, pagination, event details, connection/loading/error handling, pause/resume and manual refresh.
- Switch to **API mode** to read latest stored records from existing `/api/logs` and incidents from `/api/incidents`. API mode uses polling, not WebSockets. The default tenant is `demo-tenant` to keep the portfolio view limited to sample data.
- AI diagnosis, anomaly detection and authentication are **not implemented** by this release. Demo events do not create incidents. The displayed log severity is an event level, not a claim about service health. Original synthetic event timestamps are retained; refresh timestamps show playback time.

## Update your existing GitHub project (Windows)

1. Make sure your current working changes are saved. Extract the ZIP to a separate folder.
2. Copy the contents of the extracted `Helix_ai-main` folder over your **existing** Helix_ai repository. Do not replace its `.git` directory, personal config files or `.env.local`. The ZIP contains no secrets, no `.git` and no installed dependencies.
3. Open PowerShell in the existing repository and test:

   ```powershell
   cd backend
   npm ci
   npm test
   cd ../frontend
   npm ci
   npm run lint
   npm run build
   cd ..
   git status
   ```

4. Review the changes before committing. Stage only the intended files:

   ```powershell
   git add README.md backend frontend
   git commit -m "Add Helix AI demo playback and monitoring dashboard"
   git push origin main
   ```

   Existing untracked secrets should never be committed. Check `git status` before and after staging. A previously tracked secret must be removed from Git separately.

## Render backend

Use the existing Render Node web service. No second instance or background worker is needed.

| Setting | Value |
| --- | --- |
| Root Directory | `backend` |
| Build Command | `npm ci` |
| Start Command | `npm start` |
| Health Check Path | `/health` |

Environment:

- `DATABASE_URL`: existing MongoDB Atlas connection string (server-only).
- `FRONTEND_URL`: `https://helix-ai-sand.vercel.app` (no trailing slash).
- `NODE_ENV`: `production`.

Allow the service's outbound addresses in MongoDB Atlas. After deployment, open `https://helix-ai-ueig.onrender.com/api/demo/logs`. The first request may take a while if the instance is asleep or the collection needs initialization. A successful response has `poolSize: 4000`, `count: 5`, `services: [...]` and `logs: [...]`. Opening it again returns another random sample. Subsequent requests do not insert new records. You can check the `helix_demo_logs` collection in Atlas.

## Vercel frontend

Use your existing Vercel project (Vite, root `frontend`, build `npm run build`, output `dist`, install `npm ci`).

| Build environment variable | Value |
| --- | --- |
| `VITE_API_URL` | `https://helix-ai-ueig.onrender.com` |
| `VITE_DEMO_MODE` | `true` (default when omitted) |
| `VITE_LIVE_TENANT_ID` | `demo-tenant` (default) |

The Demo/API switch is also available in the UI and the active choice is retained for the browser session. Rebuild/redeploy Vercel after changing a VITE variable. Keep credentials and API keys out of VITE variables.

Deploy the backend first (or wait for both automatic builds), then visit `https://helix-ai-sand.vercel.app`. Hard refresh if the old page is cached. The five cards should change after each successful rotation. A random sample can occasionally repeat an individual event.

Render can still sleep when idle, so the first request may take longer. Playback only happens while the dashboard is open and unpaused; no permanently running simulator is required.

## Local development

Node 24 is recommended (matches the existing Render runtime and Vite's supported Node versions). Configure backend `config/config.env` (ignored by Git) with a development MongoDB connection string and optional frontend origin. Frontend `.env.example` documents settings; copy to `.env.local` if needed.

```powershell
cd backend
npm ci
npm start
```

In a separate terminal:

```powershell
cd frontend
npm ci
npm run dev
```

Open the Vite URL. The standalone `backend/log-simulator.js` remains available for testing ingestion in API mode, but it is optional for Demo mode.

## API reference

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/health` | Process health |
| GET | `/api/demo/logs` | Five randomly sampled demo records; pool size 4,000 |
| GET | `/api/logs?tenantId=demo-tenant&limit=50&page=1` | Existing log query with pagination and optional `level`, `agentname` filters |
| POST | `/api/logs` | Existing log ingestion |
| GET | `/api/incidents?tenantId=demo-tenant` | Existing incident records |

**Security:** the existing APIs have no authentication or tenant authorization. CORS is not access control. Use synthetic data only and do not ingest customer logs or credentials until authenticated ingestion and tenant-scoped access are implemented. API mode is a data-source switch for development, not a production access-control mechanism.

## Verification

- `cd backend; npm test`: seed size, stable IDs, service distribution, mocked database initialization/read-only sampling, Express response and CORS.
- `cd frontend; npm run lint; npm run build`: React lint and production build.

Tests use synthetic data and mocked database operations; they do not connect to your credentials or change the hosted deployment.
- Local Chromium smoke test against mocked HTTP responses: rendering, five service cards, 5-second polling, pause/resume, manual refresh, search, event details, API mode and mobile overflow check. The hosted APIs and a live MongoDB deployment still require verification after pushing to GitHub.
