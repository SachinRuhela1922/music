# Architecture & Implementation Plan

## 1. System overview

```
┌─────────────────────────┐      ┌──────────────────────────┐
│ mobile/  (Expo / RN)    │      │ admin/  (React + Vite)   │
│ User music app          │      │ Admin dashboard (/admin) │
│ iOS · Android · (web)   │      │ Deployed on Vercel       │
└───────────┬─────────────┘      └────────────┬─────────────┘
            │  HTTPS / JSON (JWT bearer)       │ JWT bearer + httpOnly refresh cookie
            ▼                                  ▼
┌──────────────────────────────────────────────────────────────┐
│ backend/  Node.js + Express (Render / VPS)                    │
│  auth · RBAC · songs · search · playlists · uploads · stream  │
│  services/storage → StorageManager (pools 2 Cloudinary accts) │
│  jobs/ → deletion queue, upload retry, storage reconciliation │
└──────┬───────────────────────────┬───────────────────────────┘
       │ Mongoose                  │ Cloudinary SDK (per-call credentials ×2)
       ▼                           ▼
 MongoDB Atlas            ┌─────────────────┐  ┌─────────────────┐
 (metadata only,          │ Cloudinary 1    │  │ Cloudinary 2    │
  never audio bytes)      │ own quota + CDN │  │ own quota + CDN │
                          └─────────────────┘  └─────────────────┘
```

* **Audio never passes through MongoDB.** The backend uploads to Cloudinary (chunked) and stores only
  the mapping (`storageAccountId`, `bucketName` = cloud name, `objectKey` = public_id, `publicUrl`) in `mediaAssets`.
* **Playback**: the client asks `GET /api/songs/:id/stream`. The backend looks up the song's
  *permanent* account mapping and returns either the public CDN URL (public music) or a
  signed URL (private music, `authenticated` delivery). Cloudinary's CDN serves HTTP Range requests,
  so seeking works without downloading the whole file.
* **Two Cloudinary accounts are independent.** There is no shared quota. `StorageManager` holds one
  provider per account (credentials passed on every SDK call, never the global config), tracks usage
  per account in `storageAccounts` (Cloudinary Admin API `usage` + our own bytes-since-snapshot
  estimate), and picks the target account itself: Account 1 first, Account 2 once Account 1 reaches its
  threshold, never an unhealthy account. A Super Admin can pin an account; a pinned account that fails
  makes the upload fail instead of silently going elsewhere.
* **Deletion queue** (`deletionQueue`): deletes always target the asset's recorded account and are retried
  with exponential backoff; objects uploaded but not recorded are queued for removal (no orphans).

## 2. Repository layout

```
music/
  backend/    Express API (ES modules)
    src/config  src/controllers  src/routes  src/models  src/middleware
    src/services/{storage,audio,upload,analytics}  src/utils  src/jobs  src/validators
    scripts/    one-off CLI scripts (seed super admin, …)
    test/       node:test + supertest + in-memory MongoDB
  admin/      React + Vite + Tailwind + TanStack Query + React Router (base path /admin)
  mobile/     Expo (React Native, JavaScript) + Expo Router + TanStack Query
  docs/
```

The prompt's `frontend/` is `mobile/` because the user app is React Native/Expo.

## 3. Key technology decisions

| Concern | Choice | Why |
|---|---|---|
| Password hashing | `bcryptjs` (cost 12) | Pure JS, no native build issues on Windows/Render |
| Tokens | Access JWT (15 min) + rotating refresh token (30 days, stored **hashed** in `sessions`) | Revocable sessions, reuse detection |
| Admin refresh token | httpOnly, Secure, SameSite cookie scoped to `/api/admin/auth` | Keeps the long-lived token away from JS on the web |
| Mobile refresh token | Returned in the body, stored in `expo-secure-store` | Keychain/Keystore on device |
| Validation | `zod` | One schema for body/query/params |
| Admin RBAC | Permission map per role (`super_admin`, `music_manager`, `content_moderator`, `viewer`) | Routes check permissions, not role names |
| Mobile audio (Phase 5) | `expo-audio` (SDK 58): `setAudioModeAsync({ shouldPlayInBackground: true, interruptionMode: "doNotMix" })` + `player.setActiveForLockScreen()` | First-party; background playback, lock-screen/notification controls. Needs a **development build** (config plugin adds the Android foreground service and iOS `audio` background mode), not Expo Go |
| Mobile downloads (Phase 5) | `expo-file-system` download resumables + local index | Resumable downloads, offline library |
| Pagination | Cursor (`_id`/sort-key based), default 15 items | Stable infinite scroll, no skip scans |
| Search (Phase 4) | MongoDB text indexes + prefix (anchored regex on normalized fields) for suggestions; Atlas Search optional | No full collection scan per keystroke |

## 4. Collections

`users`, `admins`, `sessions` (refresh tokens), `auditLogs`, `songs`, `artists`, `albums`,
`playlists`, `categories`, `genres`, `listeningHistory`, `downloads`, `favorites`,
`uploadJobs`, `uploadHistory`, `storageAccounts`, `systemSettings`, `deletionQueue`, `mediaAssets`.

## 5. Phases

| Phase | Scope | Status |
|---|---|---|
| 1 | Repo setup, env validation, MongoDB connection, Express hardening (helmet, CORS, rate limits), user auth, admin auth + RBAC, admin management, audit log, admin app login and shell, Expo app auth | **Done** |
| 2 | `StorageManager` over two Cloudinary accounts: connection tests, usage tracking, automatic/manual account selection, failover, upload (with duplicate + content validation) and queued delete, admin Storage screen | **Done** (live-verified on Cloudinary account 1) |
| 3 | Admin dashboard stats, song management (add with audio + cover, edit, replace files, publish, bulk delete/publish) | **Done**. Still to do: bulk/ZIP upload, Excel/CSV import |
| 4 | Expo app: home feed, cursor pagination, search, albums/artists | **Done** |
| 5 | Player (expo-audio), streaming, queue, playlists, favorites, background playback, downloads | **Done** (background audio and downloads need an EAS dev build) |
| 6 | Analytics aggregations, security review, performance work, tests, deployment (Vercel, Render, EAS) | |

Every phase ends with API tests, DB checks, and (from Phase 2) a real Cloudinary upload/playback check.

Storage provider history: Cloudflare R2 was the original plan; it was replaced by Cloudinary (2 accounts)
at the owner's request on 2026-12-07. The provider interface (`ping`, `usage`, `upload`, `destroy`, `url`)
keeps another provider possible later.
