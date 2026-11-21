# API integrations and environment variables

No secret is stored in this repository. Values marked *public* are shipped to every visitor's browser by design;
values marked *secret* are listed by name and location only.

## Environment variables

| Name | Used by | Kind | Where it is set |
|---|---|---|---|
| *(none)* | website | — | The Vercel project has **no** environment variables (checked 2026-11-21). The site is static; its two settings are constants in `app/cloud4.js` (below). |
| `SUPABASE_DB_URL` | GitHub Actions in **tuna-republik-pos-db-backups** | **secret** (contains the database password) | GitHub → that repo → Settings → Secrets and variables → Actions. Added by the owner; never commit it. |
| Vercel CLI token | `deploy.py` (optional) | **secret** | `~/.vercel/auth.json` on the owner's Mac, created by `vercel login`. Not in the repo. |

## Integrations

### Supabase (database, sign-in, live sync)
- **Project URL** (*public*): `https://bkecnvjjwotbpretrcxm.supabase.co` — constant in `app/cloud4.js`.
- **Anon / publishable key** (*public*, role `anon`): constant in `app/cloud4.js`. It only lets a browser call the API;
  every POS row is protected by row-level security (`is_pos_account()`: signed-in e-mail must be in `app_accounts`).
  Customers without sign-in can only use the `pos4_pub_*` functions (menu, photos, payment QR, place order, order status).
- **Service-role key** (*secret*): not used anywhere in the POS. Never put it in the website.
- **Database password** (*secret*): only for backups (`SUPABASE_DB_URL`). Supabase → Project Settings → Database.
- **Auth**: e-mail + password (Supabase Auth). Password reset e-mails redirect to the website origin.
- **Realtime**: `public.pos4_docs` is in the `supabase_realtime` publication; devices also catch up every 30 s by `updated_at`.
- **Library**: `app/supabase.js` = supabase-js 2.45.4 (vendored copy, SHA-1 `cde32431…`).

### Vercel (hosting)
- Team `team_6uUJBwB5MYzOEawG3ATxOMYd`, project `prj_tw2xkf4nXXJ83FGX7QJo3UFmly8u` (IDs, not secrets).
- Deployments are made by API (Claude's Vercel connector or `deploy.py`); there is no Git integration, so a push to GitHub
  does **not** deploy. That is deliberate: a deploy is always a separate, checked step.

### GitHub (source + backups)
- `jeromearanas-a11y/tuna-republik-pos` (private): source. `jeromearanas-a11y/tuna-republik-pos-db-backups` (private): data backups.
- Local `gh` login is the owner's (token in the macOS keychain). Adding workflow files needs the `workflow` scope
  (`gh auth refresh -h github.com -s workflow`).

### Customer payments (no payment API)
- Online Ordering shows the shop's own GCash / Maya / QR Ph / bank / GrabPay / ShopeePay details and QR images
  (collection `payqr` in the database). Customers pay in their own app and type the reference number; staff confirm by hand.
  There is no payment-gateway account, key or webhook.

### Browser-only features (no keys)
- Printing (receipts, slips), PDF and Excel/CSV export, photo resize — all done in the browser.
