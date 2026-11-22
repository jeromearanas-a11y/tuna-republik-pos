# Files & Prompts — deployment, operations and testing report

Module: Tuna Republik Group centralized File Management + AI Prompt Library.
Live: **https://tuna-republik-pos-app.vercel.app/files** (also linked from the POS: Dashboard and Admin module headers, "Files & Prompts ↗", website with live sync only).
Deployed: 2026-11-21 as patch level 190, Vercel production `dpl_ASnABGqtBpKFnUButY9dKdDGFTLH`.
Rollback target (previous production): `dpl_BaZM32Ay4Bkf8coFDEE9aeEE4YU1` (patch 189).

## 1. What was built

| Area | Where |
|---|---|
| Page | `files.html` (layout, POS design tokens, light/dark) + `app/files.js` (all logic). Reuses `app/supabase.js` (supabase-js 2.45.4) already on the site. |
| Route | `vercel.json`: rewrite `/files` → `/files.html`, redirect `/files/` → `/files`, build copies `files.html`. |
| POS link | `app/patch190.txt` (one hunk in `modHead`): "Files & Prompts ↗" button on Dashboard + Admin headers when `cloud()`. Loader stage `upto(190)` SHA-256 `5505ebb3…f232`. |
| Database | Supabase project "Tuna Republik" (`bkecnvjjwotbpretrcxm`), migrations `trfm_01` … `trfm_06` (see §3). |
| Files | Private Storage bucket `tr-documents` (50 MB per file; PDF, DOC/DOCX, XLS/XLSX, CSV, TXT, PPT/PPTX, JPG, PNG, WEBP, GIF, ZIP). One folder per document: `<document id>/v<n>-<time>-<name>`. |

### A. Prompt Library
Create, edit, duplicate, archive/unarchive, delete · department + category + tags · search (title, description, tags, text; every word must match) · one-click Copy (counts uses, feeds "Recently used") · personal favorites · full revision history with Restore (restoring creates a new version, nothing is overwritten) · created/updated date and person on every card.

### B. File Management
Upload one or many files with company, department, branch, category, tags, description · search + filters (company, department, branch, category, status, archived) · Preview (images, PDF, text in the page; Word .docx and Excel/CSV in a sandboxed frame using pinned mammoth 1.6.0 / SheetJS 0.18.5 from cdnjs) · Download through a 2-minute signed link · new versions with "what changed" note and full version history (every version stays downloadable) · approvals (editor uploads wait; managers/approvers approve or reject) · archive (managers) · delete for good (administrators only; removes every stored version) · uploader, date, size and version recorded by the database, size measured by Storage.

### E. Dashboard
Saved prompts · documents · storage used (all versions, against the 1 GB free-plan storage) · recent uploads · recently used prompts · documents by department · pending approvals.

### Admin
People & permissions (email, name, role, departments, can-approve, on/off) · departments, document categories, prompt categories · audit log (latest 300) · backup notes.

## 2. Security model

* **Own sign-in per person.** The page uses its own Supabase session (`localStorage` key `trfm.sb.auth`), separate from the shared POS device account (`tr4.sb.auth`), so a POS counter device never grants file access. Sign-up needs email confirmation (Supabase default, on); an account without a row in `user_permissions` sees a "No access yet" screen and gets nothing from the database.
* **Roles** (`user_permissions.role`): viewer < editor < manager < admin < super_admin. Departments: `all_departments` or a list; everyone also sees company-wide items (department empty). `can_approve` lets an editor/viewer approve.
* **Row-level security on all 10 tables**, anon has no grants. Helpers in schema `private` (not exposed by the API): `tr_role, tr_active, tr_is_admin, tr_can_manage, tr_can_edit, tr_can_approve, tr_dept_ok, tr_name, tr_object_info, tr_path_used`.
* **Files:** bucket is private; read only through signed URLs, and only when the person can see a document version that uses that path (department + approval rules carry over automatically). Upload only for editors+, only into a UUID folder; the database refuses a document record unless the file exists in Storage **and** belongs to the caller; paths must sit in the document's own folder (check constraints). Delete: administrators, or the uploader for their own file that no document uses (failed-upload cleanup).
* **Triggers:** version history (prompts) and versions (documents) are written by the database; only approvers can set approved/rejected; only managers can archive; only a super admin can create/change administrators; every insert/update/delete on prompts, documents, versions and permissions goes to `audit_logs` together with preview/download/copy/restore events.
* No secret keys in the page: it uses the public anon key only (same as the POS). No service-role key is used anywhere.

## 3. Database migrations (Supabase `supabase_migrations.schema_migrations`)

| Version | Name | Content |
|---|---|---|
| 20261121011431 | trfm_01_core_tables | 10 tables, indexes, RLS on, `private.*` permission helpers (applied earlier on 2026-11-21) |
| 20261121011511 | trfm_02_policies_triggers_rpcs | policies, triggers, audit, RPCs `tr_me, tr_dashboard, tr_prompt_used, tr_log_event, tr_create_document, tr_add_document_version`, bucket `tr-documents` + Storage policies |
| 20261121011523 | trfm_03_seed_reference_data | 10 departments, 8 prompt categories, 10 document categories, owner account as super_admin |
| (this session) | trfm_04_hardening_and_backups | path-in-own-folder checks, FK indexes, `trfm_backup` schema + daily pg_cron job |
| (this session) | trfm_05_upload_checks | upload RPCs verify the stored file + owner, record Storage's real size/type, take company |
| (this session) | trfm_06_orphan_cleanup | uploader may read/delete their own unattached file |

SQL for 04–06 is in `db/migrations/`. To print 01–03: `select name, statements from supabase_migrations.schema_migrations where name like 'trfm%' order by version;`
All migrations are additive: no existing table, row or policy of the POS, HRIS, map or Online Order apps was changed.

## 4. Backups and restore

* Before the change: `pos_backup.take_snapshot('manual: before trfm_04 files & prompts module')` (all POS data, 215 rows).
* Daily 03:10 Manila (`cron` job `trfm-backup-daily`): `trfm_backup.take_snapshot('daily')` copies all 10 module tables + the stored-file list into `trfm_backup.rows`; daily copies kept 14 days, any copy 60 days. First snapshot: id 1, "manual: trfm_04 installed".
* Manual snapshot: `select trfm_backup.take_snapshot('before <change>');`
* List: `select id, taken_at, reason, counts from trfm_backup.snapshots order by id desc;`
* Restore one prompt (example):
  ```sql
  insert into public.prompts select * from jsonb_populate_record(null::public.prompts,
    (select row_data from trfm_backup.rows where snapshot_id = <id> and table_name = 'prompts' and row_data->>'id' = '<prompt id>'))
  on conflict (id) do nothing;
  ```
  Same pattern for any table (`prompt_versions`, `documents`, `document_versions`, …); restore parents before children.
* File bytes live in Supabase Storage (not in the database copy). Nothing in the app overwrites a stored file: every version is a new object. Only "Delete for good" (administrators) removes files.
* Site rollback: Vercel → project tuna-republik-pos-app → Deployments → `dpl_BaZM32Ay4Bkf8coFDEE9aeEE4YU1` → Promote / Instant Rollback. The database objects can stay; nothing in the POS reads them.

## 5. Onboarding people

1. Admin › People & permissions › Add person: email, name, role, departments.
2. The person opens `/files` → Create account (same email) → opens the confirmation email → signs in.
3. Status changes from "Not signed up yet" to "Active" once they sign in.

Supabase › Authentication › URL Configuration › Redirect URLs should include `https://tuna-republik-pos-app.vercel.app/files` so confirmation and password-reset links return to this page (not verifiable through the tools used; without it the links land on the Site URL).

## 6. Test report (2026-11-21)

| Test | Method | Result |
|---|---|---|
| Permissions (34 checks): editor in own dept only, other dept refused; edit → 2 versions; record without file refused; editor upload = pending with Storage-measured size; editor cannot approve/archive/repoint file; editor sees only own permission row, no audit log; viewer sees dept prompt, not pending doc/file, cannot create/edit, can copy + favorite; manager approves (approver recorded), cannot delete; viewer then reads approved file; admin upload auto-approved; admin cannot create admin (super admin only); admin reads audit log; dashboard totals; viewer blocked from Finance doc + file; editor cannot delete others' prompt, can delete own; outsider (signed in, no row) sees nothing, `tr_me` null; anon blocked | SQL as `authenticated` with temporary identities in one transaction that always rolls back | **34/34 pass**; database left unchanged (0 test users/rows) |
| Every screen and dialog renders (dashboard, prompts, files, approvals, admin ×4, edit, history, details, upload, permissions), no script errors, HTML in titles escaped | Browser, offline copy with a fake data client | Pass |
| Search sends one filter per word, focus stays in the search box; tags normalized; delete removes stored files before the record | Same | Pass |
| Script syntax | JavaScriptCore `checkSyntax` | Pass |
| Patch chain rebuilds to the loader's checksum at level 190 | `scripts/build_full.py --verify` | Pass |
| Deployed bytes = local files (209 files) | `list_deployment_files` + live `curl` SHA-1 | Pass |
| Live POS loads patch 190, no update warnings, live sync on; `/`, `/commissary`, `/order` 200; `/files` 200, `/files/` → 307 `/files` | Live, read-only | Pass |
| Live sign-in page renders, no console errors | Live, read-only | Pass |
| **Not yet done:** live upload → preview → download → new version → search → delete with a real signed-in account; copy-to-clipboard on a real device; files still there after refresh / sign-out / redeploy | Needs the owner's sign-in on `/files` (passwords are never typed by Claude) | Pending |

Security advisor after the change: no new warnings for this module beyond the expected ones (`tr_me`, `tr_log_event`, `tr_prompt_used` are security-definer RPCs that check access inside; backup tables intentionally have no API policies). Existing project-wide note: leaked-password protection is off (Supabase › Authentication › Passwords).

## 7. Data import (2026-11-21)

* **Prompts:** 177 prompts imported by SQL after snapshot `trfm_backup.take_snapshot('manual: before importing 177 prompts')`:
  175 POS change requests from the user's own messages, 16–20 Nov 2026 (source: `TRI/prompt-library/prompt-library-v2.html`, the curated Prompt Library artifact), plus the two full specs pasted on 21 Nov (Files & Prompts, Backup & Recovery).
  Department IT & Systems, category POS Development, tags `pos` + POS module (fb loan, commissary, settings…), original dates kept, owner = Jerome Aranas, 18 favorites (the 16 starred in the artifact + both specs). One audit row (`action = import`).
  Check: md5 of all bodies sorted (`collate "C"`) = `7e56002fc92f30726798870fcc3bbc02`, same as the source.
* **Documents (2026-11-22):** 40 files from the owner's `000 Claude AI` folder, 130,403,768 bytes, all approved, uploaded by Jerome Aranas:
  Marketing › Menus & Recipes 22 (`21 New Menu`), Marketing › Photos & Media 15 (`Tunny` 13 + loose photo + logo), Finance & Accounting › Other 1 (`Digital payment`), IT & Systems › Reports 2 (prompt-library.xlsx, backup-log.csv).
  Method (approved by the owner after browser uploads did not reach the site): a temporary Edge Function `trfm-import-once` issued one-time signed upload links (token-protected, 40-minute expiry, `<uuid>/v1-<name>` paths only); files were PUT from the Mac; records were inserted by SQL with sizes/types read from Storage, after snapshot `manual: before importing 40 documents`. The function was then redeployed as a stub that only answers 410 "disabled" (there is no delete tool; delete it in Supabase › Edge Functions if wanted).
  Check: 40 documents = 40 versions = 40 stored objects, 0 orphans, 0 size mismatches.
* **Prompt clean-up (2026-11-22, owner's request "review same prompt"):** snapshot `manual: before archiving 14 duplicate prompts and retitling 88`, then (as the owner, so history/audit show Jerome Aranas):
  archived 14 repeated or replaced prompts (the later version kept): cut-off "rename Stock & productions", repeated "Review & Approval", "new Loan Application", early user Level/Role/password prompts, "move to right side" (changed to left), 3 photo prompts aimed at the wrong screen, 2 extra "fix bugs/deploy", "separate Online order POS", "add minimize option";
  retitled 88 prompts that shared 21 short titles to "Screen — what to do" (text unchanged; each retitle is version 2 in History).
  Result: 177 prompts, 163 live with 163 distinct titles, 14 archived (restorable via Show › Archived); body checksum unchanged.
