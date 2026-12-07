# Music Platform

An ad-free music streaming platform with three parts:

| Folder | What | Stack |
|---|---|---|
| `backend/` | REST API | Node.js, Express 5, MongoDB (Mongoose 9), JWT, Cloudinary (2 accounts) |
| `admin/` | Admin dashboard, served at `/admin` | React 19, Vite, Tailwind 4, TanStack Query, React Router |
| `mobile/` | User music app (iOS, Android, web) | Expo SDK 58, Expo Router, TanStack Query |

Architecture and the phase plan are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Status

- **Phase 1 is done.** It covers project setup, MongoDB, the hardened API, user auth, admin auth with RBAC, admin management, audit logs, the admin shell, and mobile auth plus settings.
- **Phase 2 is done.** Storage runs on two separate Cloudinary accounts: health checks, usage tracking, automatic or manual account selection, failover, upload with validation and duplicate checks, a delete queue, and the admin Storage screen.
- Phases 3–6 are next: song management, bulk/Excel upload, catalogue, player, downloads, analytics.

## Prerequisites

- Node.js 20+ (developed on Node 24)
- A MongoDB Atlas cluster (free tier is fine for development)
- Two Cloudinary accounts (the free plan works). Use a separate sign-up for each.

## Setup

### 1. Backend

```bash
cd backend
npm install
cp .env.example .env      # then fill in the values (see "Configuration" below)
npm run seed:admin        # creates the first Super Admin; asks for the password with hidden input
npm run dev               # http://localhost:4000  (health check: /api/health)
npm test                  # integration tests against an in-memory MongoDB
```

You can try the API without Atlas. `npm run dev:memory` runs it against a throwaway in-memory database, which is wiped on exit. Set `SMOKE_ADMIN_EMAIL` and `SMOKE_ADMIN_PASSWORD` in your shell to seed a Super Admin. Add `--fake-storage` (`node scripts/devMemoryServer.js --fake-storage`) to use two in-memory fake storage accounts, which lets you try the Storage screen without Cloudinary keys.

### 2. Admin dashboard

```bash
cd admin
npm install
npm run dev               # http://localhost:5174/admin  (proxies /api to :4000)
```

### 3. Mobile app

```bash
cd mobile
npm install
npx expo start            # scan the QR code with Expo Go, or press w for web
```

In development the app calls the backend on the same host as the Expo dev server, port 4000. A phone on the same Wi-Fi works with no extra config. Allow inbound port 4000 in Windows Firewall if the phone can't connect.
For web (`w`), add `http://localhost:8081` to `CORS_ORIGINS`.

## Configuration

All secrets go in `backend/.env`, which git ignores. **Never commit them or paste them into chat.**

| Variable | Where to get it |
|---|---|
| `MONGODB_URI` | Atlas → your cluster → **Connect** → Drivers. Create a database user with *readWrite* on your DB only, and add your IP (or Render's) to **Network Access**. |
| `JWT_ACCESS_SECRET`, `JWT_ADMIN_ACCESS_SECRET` | Two **different** random values: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `CORS_ORIGINS` | Browser origins allowed to call the API, e.g. your Vercel admin URL. Native apps don't need an entry. |
| `TRUST_PROXY` | `true` on Render/behind a reverse proxy |
| `ADMIN_COOKIE_CROSS_SITE` | `true` when admin and API are on different sites (e.g. `*.vercel.app` + `*.onrender.com`). Requires HTTPS. |
| `CLOUDINARY_ACCOUNT_{1,2}_CLOUD_NAME`, `_API_KEY`, `_API_SECRET` | For **each** Cloudinary account: Console → **Settings → API Keys**. The cloud name is at the top of the Console dashboard. Paste them into `backend/.env` yourself. |
| `CLOUDINARY_ACCOUNT_{1,2}_THRESHOLD_PERCENT` | Uploads move to the next account when this one reaches this share of its plan credits (default 85). |
| `CLOUDINARY_ACCOUNT_{1,2}_CAPACITY_GB` | Optional extra budget of your own per account. |
| `UPLOAD_MAX_AUDIO_MB` | Max audio size the API accepts (Free plan limit: 100 MB). |

Frontend env (no secrets ever): `admin/.env` → `VITE_API_URL`, `mobile/.env` → `EXPO_PUBLIC_API_URL`. Both are empty in development.

## API

| Method | Path | Auth |
|---|---|---|
| GET | `/api/health` | — |
| POST | `/api/auth/register`, `/login`, `/refresh`, `/logout` | — |
| GET/PATCH | `/api/auth/me` | user |
| POST | `/api/auth/change-password` | user |
| POST | `/api/admin/auth/login`, `/refresh` (cookie + `X-Requested-With: admin-app`), `/logout` | — |
| GET | `/api/admin/auth/me` | admin |
| POST | `/api/admin/auth/change-password` | admin |
| GET | `/api/admin/overview` | `dashboard:view` |
| GET/POST | `/api/admin/admins` | `admins:manage` |
| PATCH | `/api/admin/admins/:id` | `admins:manage` |
| GET | `/api/admin/audit-logs?limit&cursor` | `audit:view` |
| GET | `/api/admin/storage` (accounts, usage, settings, totals) | `storage:view` |
| POST | `/api/admin/storage/accounts/:accountId/test`, `/api/admin/storage/refresh` | `storage:view` |
| PATCH | `/api/admin/storage/settings` (`autoSelect`, `manualAccountId`) | `storage:manage` |
| POST | `/api/admin/storage/uploads` (multipart `file`, optional `accountId` for Super Admin) | `music:write` |
| GET | `/api/admin/storage/uploads?status` (history) | `storage:view` |
| GET / DELETE | `/api/admin/storage/assets`, `/assets/:id` | `music:view` / `music:delete` |
| GET / POST | `/api/admin/storage/deletions`, `/deletions/:id/retry` | `storage:view` / `storage:manage` |

Roles → permissions are defined in `backend/src/config/roles.js`.

## Security notes

- Passwords are hashed with bcrypt (cost 12). Login is timing-safe for unknown emails.
- Access tokens last 15 minutes. User and admin tokens use separate secrets and audiences, so neither works on the other API.
- Refresh tokens rotate on every use and are stored only as SHA-256 hashes. Reusing an old token revokes that session.
- Admin access checks the session on every request, so logout, a role change or disabling an admin takes effect immediately.
- An admin account locks after repeated failed logins. Every admin login and action is audit-logged.
- Also in place: Helmet headers, a CORS allow-list, rate limits (stricter on auth), a 1 MB JSON body limit, and Zod validation on all input.

## Android APK + over-the-air updates (EAS)

The app is linked to EAS (`mobile/eas.json`, `app.json` → `updates`, `runtimeVersion: appVersion`).

| Task | Command (in `mobile/`) |
|---|---|
| Build an installable APK | `npm run build:apk` |
| Push JS/UI changes to installed APKs (no reinstall) | `npm run update:apk -- --message "what changed"` |

- Installed APKs check for updates on launch and when brought back to the foreground; when one is downloaded the app shows **"A new version is ready · Restart"**.
- Rebuild the APK (and bump `version` in `app.json`) only when native code changes: adding/upgrading a native package or changing plugins/permissions. Everything else ships with `update:apk`.
- The APK talks to the API at `expo.extra.apiUrl` in `app.json` (currently the PC's LAN address, so the phone must be on the same Wi‑Fi and the PC's firewall must allow port 4000). Change it to the deployed HTTPS URL once the backend is hosted, then rebuild.
- Background playback and lock-screen controls work in the APK; Expo Go does not support them.

## Bulk upload (admin)

Admin → **Bulk Upload**: drop many files or a whole folder. Each file is stored in Cloudinary (automatic account selection) and becomes a song: title / artist / album / cover / genre from the file's tags, else from the file name (`Artist - Title.mp3`). Optional defaults (artist, album, genre, language, publish, allow download) apply to the whole batch. Three uploads run in parallel with per-file progress, pause/resume, cancel and retry; files already in the catalogue show as "Already added".
