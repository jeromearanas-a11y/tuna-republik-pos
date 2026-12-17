TR Discount — stand-alone app at https://tr-discount.vercel.app (Vercel project "tr-discount", prj_I5ZIgeCZbdxCue7qyPvpXiQdLE04).
Since 2026-11-26 (dpl_CsQ5vYTQQ7zuvtyDfJfoHENsjN1q) it has its OWN code and no longer loads the POS website's code:
POS updates do not change it. It works on the same live data as the POS (Supabase pos4_docs + private bucket id-photos):
reads orders / users / config, writes orders (ID photos, reviews) and config (branchExtra). The Facebook / Messenger box was removed on 2026-11-26 (dpl_9RcUKhHU91bCWBTENV7SkuAJFVhh).
Summary per branch and ID Summary were removed on 2026-11-26 (dpl_Ck3pNcPAwBHhGdBXmurXHD8V8Mgv): the page is now
Branch / + Add branch / Refresh and the Add ID photo box.
Review ID photos list added on 2026-11-26 (dpl_E7x4PoxB1BQgL6n3ccK6PTbYJMM6): tabs To review / Rejected / Approved / All
(with counts, choice kept in localStorage trd.rvf), 30 rows at a time, thumbnail + Review/View opens the photo window;
Approve / Reject (reason needed) closes the window after saving.
Cleared order slips (POS patch464, order.cleared) are hidden since 2026-12-18 (dpl_DAR3o49CrwG3CnZWFpXPHuiLGcLZ): not listed or
counted, no photo or review can be saved on them; they come back when the Administrator restores them in the POS.

Files
- app.tmpl.html  the app (HTML + CSS + JS in one file). __KEY__ is the POS's public Supabase anon key.
- build.py       app.tmpl.html -> index.html (fills the key from ../app/cloud4.js).
- index.html     built page (deployed). logo.jpg = default Tuna Republik logo (Settings logo is used if set).
- vercel.json    static site; /idphotos redirects to /. robots noindex. supabase.js is ../app/supabase.js (same file, sha cde32431…).
- deploy.py      deploy with the saved Vercel CLI login (token was expired on 2026-11-26; that deploy went through the Vercel MCP).

Sign-in: 1) device = POS staff account (Supabase email/password, checked with rpc pos2_me);
2) person = POS username + password from Settings › Users (PBKDF2 like the POS). Roles: Administrator / Head Office
approve-reject (Review ID photos list); Head Office / Accounting see all branches; others their own branch;
Kitchen / FB Loan / users without Reports cannot open it. Saving = read the latest record, change it, write it back.
The POS website redirects its /idphotos here (POS vercel.json). The POS's own TR Discount page code (idp*) still exists
inside the POS (Reports › TR Discount) but its links to this site were removed in patch280.
