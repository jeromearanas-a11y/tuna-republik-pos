# System recovery manual — Tuna Republik POS

Start here when something is wrong. Find the situation, follow the steps, then write a line in `docs/BACKUP-LOG.md`.

**Golden rules**
1. Make a recovery point before you change anything: code → `sh scripts/checkpoint.sh "…"`; data → `select pos_backup.take_snapshot('…');`.
2. Never overwrite the last working version without one. Never delete live records to "clean up" during a restore.
3. Keep a working tablet as it is (do not clear its browser data): it holds an offline copy of all data.

| # | Situation | Go to |
|---|---|---|
| 1 | The website shows an error / blank page / looks broken after an update | [1. Roll back the website](#1-roll-back-the-website) |
| 2 | Records were deleted or changed by mistake (menu, orders, stock, loans…) | [2. Put data back](#2-put-data-back) |
| 3 | The local folder or this Mac is lost | [3. Get the source back](#3-get-the-source-back) |
| 4 | Need an older version of the app (to compare or re-deploy) | [4. Any older version](#4-any-older-version) |
| 5 | Vercel project deleted / account lost | [5. Re-host the website](#5-re-host-the-website) |
| 6 | Supabase project lost or unrecoverable | [6. Rebuild the database](#6-rebuild-the-database) |
| 7 | Staff can't sign in | [7. Sign-in problems](#7-sign-in-problems) |

---

### 1. Roll back the website
Fastest (1 minute, no files needed): Vercel dashboard → *tuna-republik-pos-app* → **Deployments** → the last good one
(see `docs/RELEASES.log` for which deployment is which patch) → ⋯ → **Instant Rollback** / *Promote to Production*.

From the source instead: `git checkout prod-p188` (any `prod-p…` tag) → deploy that folder → `git checkout main`.

Also built in: the loader keeps the last 4 versions; if the newest patch does not check out, it already falls back by itself.

### 2. Put data back
See `docs/DATABASE-BACKUP-AND-RESTORE.md` section C (in-database snapshot: minutes) or D (off-site copy).
Always do the dry run first and read the counts.

### 3. Get the source back
```bash
git clone https://github.com/jeromearanas-a11y/tuna-republik-pos.git
cd tuna-republik-pos && python3 scripts/build_full.py --verify    # must say MATCHES the live loader
```
Offline copy: `~/Documents/000 Claude AI/Backups/source-code/*.bundle` → `git clone <file>.bundle tuna-republik-pos`.

### 4. Any older version
- Tagged production releases: `git tag -l 'prod-*'`, then `git checkout prod-pNNN`.
- Any patch level, even from before git: `python3 scripts/build_full.py 150` → `dist/tuna-republik-p150.html` (the whole app as it
  was after patch150). Every level 1…189 was checked to build on 2026-11-21.
- Vercel keeps every past deployment (Deployments list).

### 5. Re-host the website
1. Vercel → New Project (no Git), name `tuna-republik-pos-app`.
2. Deploy this repository's `index.html`, `vercel.json`, `sw.js`, `app/` (Vercel CLI: `vercel deploy --prod` from the repo folder,
   after `vercel login`). `vercel.json` already contains the build command and the `/order`, `/online`, `/commissary`, `/apply` routes.
3. If the address changed: add it in Supabase → Authentication → URL Configuration, and print new customer QR codes
   (Online Ordering → QR codes).
4. Check every file: `curl -s <site>/<file> | shasum` equals the local `shasum <file>`.

### 6. Rebuild the database
`docs/DATABASE-BACKUP-AND-RESTORE.md` section E. Then on each device: sign in again (*Share this device*).

### 7. Sign-in problems
- The person must exist in Supabase → Authentication → Users **and** in table `public.app_accounts` (same e-mail).
- Forgot password: the sign-in box has *Forgot password?*; the reset link must open the website (Supabase → Authentication → URL Configuration).
- POS-level users (username + password inside the POS) are records in collection `users`; restore them like any data (section 2).

---

## Where everything is

| What | Location |
|---|---|
| Source (private) | https://github.com/jeromearanas-a11y/tuna-republik-pos |
| Database backups (private) | https://github.com/jeromearanas-a11y/tuna-republik-pos-db-backups |
| Local source | `~/Documents/000 Claude AI/TRI/web-deploy` |
| Local source bundles | `~/Documents/000 Claude AI/Backups/source-code/` |
| Live site | https://tuna-republik-pos-app.vercel.app |
| Hosting | Vercel team tri-902f, project tuna-republik-pos-app |
| Database | Supabase project "Tuna Republik" (bkecnvjjwotbpretrcxm) |
| Deploy/config details | `docs/DEPLOYMENT-AND-CONFIGURATION.md` |
| Keys and integrations (no secrets) | `docs/INTEGRATIONS-AND-ENVIRONMENT.md` |
| What was backed up / restored, when | `docs/BACKUP-LOG.md`, `docs/RELEASES.log`, `backup-log.csv` in the backup repo |
