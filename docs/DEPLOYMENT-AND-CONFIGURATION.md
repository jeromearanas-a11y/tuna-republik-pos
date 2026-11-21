# Deployment and configuration

## What runs where

| Piece | Where | Notes |
|---|---|---|
| Website (the POS) | Vercel project **tuna-republik-pos-app** (`prj_tw2xkf4nXXJ83FGX7QJo3UFmly8u`, team `team_6uUJBwB5MYzOEawG3ATxOMYd`, "tri-902f") | https://tuna-republik-pos-app.vercel.app — also `/order` (customer QR ordering), `/online` (Online Orders POS), `/commissary` (Commissary POS), `/apply` |
| Shared data + staff sign-in | Supabase project **Tuna Republik** (`bkecnvjjwotbpretrcxm`, Singapore ap-southeast-1, free plan, PostgreSQL 17) | Table `public.pos4_docs`; also used by other Tuna Republik apps (`pos2_*`, `pos3_*`, `hris_*`, `map_docs`) — don't change their tables |
| Source code | GitHub **jeromearanas-a11y/tuna-republik-pos** (private) | this repository |
| Database backups | GitHub **jeromearanas-a11y/tuna-republik-pos-db-backups** (private) + `pos_backup` schema inside the database | kept apart from the code on purpose |
| Local working copy | `~/Documents/000 Claude AI/TRI/web-deploy` | this folder |

## How the website is built

There is no build tool. Vercel runs `vercel.json`'s build command, which only copies files:

```
mkdir -p dist && cp -R index.html app sw.js dist/
```

- `index.html` is a small **loader**. In the browser it downloads `app/p01.txt … p12.txt` (the original app, split in 12
  parts), applies `app/patch.txt, patch2.txt … patchN.txt` in order (exact find/replace changes), and checks the result's
  SHA-256 against its `STAGES` list. The newest stage that checks out is shown; if none does, the unpatched app loads.
  The loader keeps the last 4 stages, so a broken newest patch automatically falls back to the previous one.
- Before the app starts the loader adds `app/supabase.js` (supabase-js 2.45.4) and `app/cloud4.js` (live sync + sign-in).
- `sw.js` is a self-removing service worker that clears an old offline cache on devices that had it. Keep it deployed.
- `vercel.json` also holds the redirects/rewrites for `/order`, `/online`, `/commissary`, `/apply`. **Every deploy must keep them.**
- `CHANGELOG.txt` says what each patch changed.

## Making a change (the safe order)

1. **Recovery point first**: `sh scripts/checkpoint.sh "before patch190: <what>"` (commits, tags, pushes to GitHub).
   Optional for data-changing updates: `select pos_backup.take_snapshot('before patch190');` in the Supabase SQL editor.
2. Make the next patch: `python3 make_patch.py 189 <WANT_189>` → writes `app/patch190.txt` and prints `WANT_190`.
   (make_patch.py needs the artifact build and base parts; see the comments at its top.)
3. Add a new top `STAGES` line in `index.html` (`upto(190)` + `WANT_190`) and drop the oldest so 4 remain;
   add a line to `CHANGELOG.txt`.
4. Check: `python3 scripts/build_full.py --verify` must say "MATCHES the live loader".
5. Deploy to Vercel (production), then verify the live files: every local file's SHA-1 must equal the live one
   (`curl -s https://tuna-republik-pos-app.vercel.app/<file> | shasum`).
6. **Record it**: `sh scripts/checkpoint.sh "patch190 live" dpl_XXXXXXXX` (tags `prod-p190`, appends `docs/RELEASES.log`, pushes).

Never deploy without step 1: the last working version must always have a recovery point.

## Ways to deploy

- **Vercel MCP / Claude** (used so far): `create_deployment` with the files, reusing unchanged files by SHA-1.
  Inline file data must not contain `\u` escapes (the connector decodes them and the checksum changes).
- **deploy.py** (`python3 deploy.py`): uploads the files with a Vercel CLI token from `~/.vercel/auth.json`.
  That saved token had expired by 2026-11-17; run `vercel login` (Vercel CLI) to renew it before using this path.
  Note: deploy.py only lists `index.html`, `vercel.json` and `app/p01–p12`; extend its `files` list to all of `app/` and `sw.js` before relying on it.
- **Vercel dashboard**: Deployments → pick a deployment → *Promote to Production* / *Instant Rollback* (no files needed).

## Configuration that lives outside this repository (set by hand in dashboards)

| Setting | Where | Value / note |
|---|---|---|
| Production domain | Vercel → Project → Domains | `tuna-republik-pos-app.vercel.app` |
| Deployment protection | Vercel → Project → Settings | team URLs (`*-tri-902f.vercel.app`) answer with Vercel SSO; the production domain is public |
| Environment variables | Vercel → Project → Settings → Environment Variables | **none** (checked 2026-11-21) |
| Auth redirect URLs | Supabase → Authentication → URL Configuration | must include `https://tuna-republik-pos-app.vercel.app` (password-reset links) |
| Staff accounts | Supabase → Authentication → Users **and** table `public.app_accounts` | a person needs both |
| Daily DB snapshot job | Supabase → Integrations → Cron (`pos-backup-daily`, 19:00 UTC) | created by `db/migrations/20261121_pos_backup_daily_snapshots.sql` |
| Off-site backup secret | GitHub → tuna-republik-pos-db-backups → Settings → Secrets → `SUPABASE_DB_URL` | owner adds it; see that repo's README |

## Other copies of the POS (not the website)

- Claude artifact "Tuna Republik" (https://claude.ai/artifact/P4TWmzRyMg7HMzgPpdkDjq) — its data lives in the artifact's own
  store, not in Supabase. Its versions are kept by claude.ai. Use the app's *Save data → Full backup* there to keep a copy of its data.
- `TRI/artifact-publish/tuna-republik.html`, `TRI/tuna-republik-pos-app/` — older local builds (not part of this repo).
