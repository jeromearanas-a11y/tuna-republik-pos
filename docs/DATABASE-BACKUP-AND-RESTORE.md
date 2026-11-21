# Database backup and restore

All POS data is in one table, `public.pos4_docs` (one row per record: `collection`, `id`, `data` JSON, `updated_at`).
Who may use it is in `public.app_accounts`; staff passwords are in Supabase Auth (`auth.users`).

## Three layers of backup

| Layer | What | When | Kept | Protects against |
|---|---|---|---|---|
| **1. In-database snapshots** (`pos_backup` schema) | full copy of `pos4_docs` + `app_accounts`, with row count and MD5 fingerprint | automatic, every day 03:00 Manila (pg_cron job `pos-backup-daily`); also by hand any time | daily: 14 days; manual/before-restore: 60 days | wrong edits, deleted records, a bad update — fastest restore (minutes, from the SQL editor) |
| **2. Off-site daily export** (GitHub repo `tuna-republik-pos-db-backups`) | `pg_dump` of the whole `public` schema, POS data as CSV, sign-in accounts, fingerprint | automatic, every day 03:30 Manila (GitHub Actions) — **after the owner adds the `SUPABASE_DB_URL` secret** | forever (each day is a git commit) | losing the Supabase project or account |
| **3. In-app file** (*Save data → Full backup (.json)*, Head Office) | every record, users and settings in one JSON file | by hand | wherever you save it | an extra copy you hold yourself |

Plus: every device that uses "Share this device" keeps an offline copy of all data in its browser (`tr4.cache`), so a
working tablet is also an emergency copy — do not clear its browser data during an incident.

Backups only READ production. The only records any backup job deletes are old *snapshots* in `pos_backup`.

---

## A. Take a backup now

**In-database snapshot** — Supabase dashboard → SQL Editor:
```sql
select pos_backup.take_snapshot('before price update');   -- returns the snapshot id
select * from pos_backup.snapshot_list;                    -- all snapshots, newest first, with counts per collection
```

**Off-site export** — GitHub → `tuna-republik-pos-db-backups` → Actions → *Daily database backup* → **Run workflow**.

**In-app file** — POS (signed in as Head Office) → *Save data* → **Save backup (.json)**. Keep the file private (it holds password hashes).

## B. Check a backup (never touches live data)

```sql
select * from pos_backup.verify_snapshot(1);
```
Three rows: `snapshot intact` (rows still match the fingerprint taken at backup time), `test restore (scratch table)`
(copied into a temporary table that disappears afterwards, fingerprint compared again), and how the snapshot differs
from live data now. Both checks must say `ok = true`.

Every off-site run restores its export into an empty throw-away PostgreSQL database and compares the fingerprint
before it saves anything; a failed check means no commit and a red run (GitHub e-mails the owner).

## C. Restore records from an in-database snapshot (most common)

Use this after records were deleted or changed by mistake.

1. Find the snapshot from before the problem: `select id, taken_manila, reason, collections from pos_backup.snapshot_list;`
2. **Dry run** (changes nothing):
   ```sql
   select * from pos_backup.restore_pos4(12);                          -- all collections
   select * from pos_backup.restore_pos4(12, array['menu','olmenu']);  -- only some collections
   ```
   Per collection: `to_add` (missing now, will come back), `to_put_back` (changed since, will get the snapshot's version),
   `same`, `only_in_live` (created after the snapshot — **left alone**).
3. Restore for real (prefer a quiet hour; staff edits to those records made after the snapshot are replaced):
   ```sql
   select * from pos_backup.restore_pos4(12, array['menu','olmenu'], false);
   ```
   It **first takes a new snapshot** (`recovery_point` column), so the restore itself can be undone with
   `select * from pos_backup.restore_pos4(<recovery_point>, array['menu','olmenu'], false);`.
   It never deletes live records. Open devices receive the restored records within seconds (live sync / 30-second catch-up).
4. Write what you did in `docs/BACKUP-LOG.md`.

## D. Restore from the off-site backup into the existing project

Use this when the in-database snapshots are too new or gone.

1. Pick the day: in `tuna-republik-pos-db-backups`, `git log --oneline -- latest`, then download `latest/pos4_docs.csv`
   from that commit (GitHub → commit → Browse files), or `git checkout <commit> -- latest/`.
2. SQL Editor: make a recovery point, and a table to load into:
   ```sql
   select pos_backup.take_snapshot('before restore from off-site backup');
   create table pos_backup.csv_import (collection text, id text, data jsonb, updated_at timestamptz);
   ```
3. Load the CSV into `pos_backup.csv_import` (needs `psql`: `brew install libpq`):
   ```bash
   psql "$SUPABASE_DB_URL" -c "\copy pos_backup.csv_import from 'pos4_docs.csv' with (format csv, header true)"
   ```
4. Turn it into a snapshot, check it against that day's `fingerprint.txt`, then restore as in C:
   ```sql
   insert into pos_backup.snapshots (reason) values ('off-site backup of YYYY-MM-DD') returning id;      -- say 40
   insert into pos_backup.pos4_docs select 40, collection, id, data, updated_at from pos_backup.csv_import;
   update pos_backup.snapshots set pos4_rows = (select count(*) from pos_backup.pos4_docs where snapshot_id = 40),
          pos4_md5 = pos_backup.fp_pos4_snapshot(40) where id = 40;
   select pos4_rows, pos4_md5 from pos_backup.snapshots where id = 40;   -- must equal pos4_rows / pos4_md5 in fingerprint.txt
   select * from pos_backup.restore_pos4(40);                            -- dry run, then add: , null, false
   drop table pos_backup.csv_import;
   ```

## E. Rebuild everything in a NEW Supabase project (the project is lost)

1. Create a Supabase project (region Singapore). Note its URL and anon key (Project Settings → API).
2. Restore the structure and all data (the new project's `public` schema must be empty):
   ```bash
   psql "$NEW_DB_URL" -v ON_ERROR_STOP=0 -f latest/public_schema_and_data.sql
   ```
   (or rebuild only the POS from this repo: `db/schema/pos4_schema.sql`, then `db/pos4_pub.sql`, then load `pos4_docs.csv` /
   `app_accounts.csv` with `\copy`).
3. Sign-ins: `psql "$NEW_DB_URL" -f latest/auth_users.sql` keeps everyone's password. If it is refused (Supabase Auth
   version differences), create the staff users again (Authentication → Users → Add user) and have them use *Forgot password*.
4. `alter publication supabase_realtime add table public.pos4_docs;` and run `db/migrations/20261121_pos_backup_daily_snapshots.sql`.
5. Authentication → URL Configuration: add `https://tuna-republik-pos-app.vercel.app`.
6. Point the website at the new project: in `app/cloud4.js` replace the project URL and the anon key; checkpoint; deploy (see
   DEPLOYMENT-AND-CONFIGURATION.md). Update the secret `SUPABASE_DB_URL` in the backup repo.
7. Check: compare `select count(*) from public.pos4_docs` and `select pos_backup.fp_pos4_live()` with the backup's `fingerprint.txt`;
   sign in on one device and open Orders, Menu, Commissary.

## F. In-app import (*Save data → Import*)

Merge-only: records whose id already exists are left alone, so an import can never overwrite or delete live data.
Users and settings are not imported (they hold password hashes and the shared look); restore those via C/D.

## Fingerprint

Everywhere (in-database snapshots, off-site `fingerprint.txt`, restore tests) the POS fingerprint is
`md5(string_agg(collection || '/' || id || '=' || data::text, E'\n' order by collection, id))` over `pos4_docs`.
Same rows with the same data ⇒ same fingerprint, so any two backups (or a backup and live data) can be compared exactly.
