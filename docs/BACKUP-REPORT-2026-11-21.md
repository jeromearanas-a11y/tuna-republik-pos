# Backup and recovery set-up report — 2026-11-21

System: Tuna Republik POS website (https://tuna-republik-pos-app.vercel.app), Vercel project tuna-republik-pos-app,
Supabase project "Tuna Republik" (bkecnvjjwotbpretrcxm). Production at the time: patch189, `dpl_BaZM32Ay4Bkf8coFDEE9aeEE4YU1`.

## Status per requirement

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | Complete source-code backup | **Done, verified** | Git repo of the deploy folder; all 205 files equal to the live site (SHA-1). Offline copy `Backups/source-code/tuna-republik-pos-2026-11-21-p189.bundle` (+ `.sha256`). |
| 2 | PRIVATE GitHub repository | **Done** | `jeromearanas-a11y/tuna-republik-pos` (private) for code; `jeromearanas-a11y/tuna-republik-pos-db-backups` (private) for data. |
| 3 | Version control and commit history | **Done** | Baseline commit tagged `prod-p189`; `scripts/checkpoint.sh` commits + tags + pushes (tested: tag `cp-20261121-0956`). History before today is the 189 patch files, each level rebuildable. |
| 4 | Every major update restorable | **Done, verified** | `prod-pNNN` tags + `docs/RELEASES.log` (deployment ids for instant rollback in Vercel); `scripts/build_full.py N` rebuilds any level 1…189 (all 189 checked; 186 and 189 match the live loader's SHA-256); the loader itself falls back to the previous 3 versions. |
| 5 | Automatic daily database backups | **Done (in-database); off-site needs 2 manual steps** | pg_cron job `pos-backup-daily`, 03:00 Manila, keeps 14 days (manual snapshots 60). Off-site GitHub Actions job (03:30 Manila) is written and committed locally; see "Still needs manual setup". |
| 6 | Database export and restore procedure | **Done (documented); in-DB restore verified** | `docs/DATABASE-BACKUP-AND-RESTORE.md` (take, check, restore from snapshot, from off-site copy, into a new project). |
| 7 | Configuration and deployment documentation | **Done** | `docs/DEPLOYMENT-AND-CONFIGURATION.md`, `db/schema/pos4_schema.sql`, `vercel.json` in the repo. |
| 8 | API integrations and env vars, no secrets | **Done** | `docs/INTEGRATIONS-AND-ENVIRONMENT.md`. Repo scanned: the only key in the code is the public anon key (role `anon`, shipped to browsers by design). Vercel has no env vars. |
| 9 | System recovery manual | **Done** | `docs/RECOVERY-MANUAL.md` (7 situations, step by step). |
| 10 | Verify the backup can be restored | **Done for source and in-database backups; off-site pending its first run** | See tests below. |

## Restore tests run

1. Fresh `git clone` from GitHub → rebuild → SHA-256 `e3c24708…` = live loader; 205/205 files equal to the live site.
2. Clone from the offline bundle → same result.
3. Database snapshot #1 (215 POS rows, md5 `a1e36cc00a301decb46caeb9c523f154` = live): `verify_snapshot(1)` — intact; restore into a scratch table gives identical rows.
4. Real restore path: inside a transaction, one record was changed, `restore_pos4(1, '{shifts}', false)` put it back (fingerprint returned to `a1e36cc0…`, recovery point taken first), then the whole transaction was rolled back. Live data checked unchanged afterwards (same fingerprint, no test marks).

## Rules followed

- No production record was deleted. Backup jobs only read production; the only deletions are old snapshots in `pos_backup`.
- Source and database backups are separate (two repositories; `*.dump`/`*.sql.gz` ignored in the source repo; separate local folders).
- Backup history: git history (code), `pos_backup.snapshot_list` (database), `backup-log.csv` (off-site), `docs/BACKUP-LOG.md` (manual actions).
- Recovery point before overwriting: `checkpoint.sh` before/after deploys; `restore_pos4` snapshots live data before it writes.

## Still needs manual setup (owner)

1. **Give the GitHub login permission to add workflows** (one browser confirmation):
   `gh auth refresh -h github.com -s workflow` — then the off-site workflow commit can be pushed and its self-test run.
2. **Add the database secret** to `tuna-republik-pos-db-backups`: `gh secret set SUPABASE_DB_URL --repo jeromearanas-a11y/tuna-republik-pos-db-backups`
   (Session pooler connection string with the database password; steps in that repo's README). Then run the workflow once
   and check it is green: that is the first off-site backup and its restore test.
3. Optional: Supabase Pro plan adds Supabase's own daily backups / point-in-time recovery (the free plan has none). The layers
   above do not depend on it.
4. Optional: renew the Vercel CLI login (`vercel login`) if you want `deploy.py` to work; extend its file list first (see deployment doc).
5. The Claude-artifact copy of the POS keeps its data in claude.ai, not Supabase: use its *Save data → Full backup* if you still use it.

## Note

Another session wrote `db/migrations/20261121_trfm_0*.sql` (the "Files & Prompts" module, same Supabase project) into this folder
during the set-up; they were committed with the rest. They contain no secrets.
