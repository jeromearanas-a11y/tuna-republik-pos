# Tuna Republik POS — website source (PRIVATE)

The restaurant POS served at https://tuna-republik-pos-app.vercel.app (Local Ordering, Online Ordering, Kitchen, Cashier,
Commissary, Finance / FB Loan, Dashboard, Setup). Static site on Vercel; shared data and staff sign-in on Supabase.

| Folder / file | What |
|---|---|
| `index.html` | loader: joins `app/p01–p12.txt`, applies `app/patch*.txt`, checks SHA-256, starts the app |
| `app/` | the app parts, the patches, `cloud4.js` (live sync), `supabase.js` (library) |
| `CHANGELOG.txt` | what every patch changed |
| `vercel.json`, `sw.js` | hosting config (routes for /order, /online, /commissary, /apply), retired service worker |
| `db/` | database structure (`schema/`), customer-ordering functions (`pos4_pub.sql`), migrations |
| `scripts/build_full.py` | rebuild the full app at any patch level and check it against the live loader |
| `scripts/checkpoint.sh` | make a recovery point (commit + tag + push) — run before and after every deploy |
| `make_patch.py`, `deploy.py` | patch generator, Vercel upload script |
| `docs/` | **recovery manual**, backup & restore, deployment & configuration, integrations & env, logs |

Start with [docs/RECOVERY-MANUAL.md](docs/RECOVERY-MANUAL.md) when something is wrong.

Database backups are deliberately **not** in this repository: see the private repo
`tuna-republik-pos-db-backups` and [docs/DATABASE-BACKUP-AND-RESTORE.md](docs/DATABASE-BACKUP-AND-RESTORE.md).
No secrets are stored here ([docs/INTEGRATIONS-AND-ENVIRONMENT.md](docs/INTEGRATIONS-AND-ENVIRONMENT.md)).
