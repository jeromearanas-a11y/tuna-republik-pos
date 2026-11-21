# Backup and restore log

Every backup set-up change, manual backup, restore and restore test goes here (newest at the bottom).
Automatic daily backups log themselves: `select * from pos_backup.snapshot_list;` (database) and `backup-log.csv`
(off-site repo), so they are not repeated here.

| Date (Manila) | What | Result | By |
|---|---|---|---|
| 2026-11-21 09:4x | Source: git repository created; baseline = live production patch189 (`dpl_BaZM32Ay…`), all 205 files equal to the live site by SHA-1; tag `prod-p189`; pushed to private GitHub `tuna-republik-pos` | OK | Claude |
| 2026-11-21 09:4x | Source: every patch level 1…189 rebuilt from the repo; level 189 SHA-256 `e3c24708…` = live loader WANT_189 | OK | Claude |
| 2026-11-21 09:48 | Database: migration `pos_backup_daily_snapshots` applied (schema `pos_backup`, pg_cron job `pos-backup-daily` 19:00 UTC); snapshot #1 "initial backup" = 215 POS rows, 1 account, md5 `a1e36cc00a301decb46caeb9c523f154` (= live) | OK | Claude |
| 2026-11-21 09:48 | Database: `verify_snapshot(1)` — snapshot intact, scratch-table restore identical (215 rows, same md5) | OK | Claude |
| 2026-11-21 09:49 | Database: real restore test inside a rolled-back transaction — changed the `shifts` record, `restore_pos4(1, '{shifts}', false)` put it back (fingerprint back to `a1e36cc0…`, recovery point taken first); transaction rolled back, live data unchanged afterwards | OK | Claude |
| 2026-11-21 09:54 | Source: offline bundle `Backups/source-code/tuna-republik-pos-2026-11-21-p189.bundle`; restore test from GitHub clone and from bundle — both rebuild to WANT_189, 205/205 files equal to live | OK | Claude |
| 2026-11-21 09:56 | Source: `scripts/checkpoint.sh` tested (tag `cp-20261121-0956`, pushed) | OK | Claude |
| 2026-11-21 | Off-site DB backup repo `tuna-republik-pos-db-backups` created (private); workflow waiting for `workflow` scope + `SUPABASE_DB_URL` secret | PENDING owner | Claude |
| 2026-11-21 21:07 | Source: recovery point for live patch190 (Files & Prompts, `dpl_ASnABGqt…`): rebuild matches live loader; tags `prod-p190` + `cp-20261121-2107` pushed; offline bundle `Backups/source-code/tuna-republik-pos-2026-11-21-p190.bundle` cloned and verified | OK | Claude |
