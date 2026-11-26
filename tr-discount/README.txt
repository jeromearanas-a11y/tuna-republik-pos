TR Discount website: https://tr-discount.vercel.app (Vercel project "tr-discount", prj_I5ZIgeCZbdxCue7qyPvpXiQdLE04).
It has no app code of its own: / redirects to /idphotos, which is an external rewrite to the POS site's index.html,
and /app/* + /sw.js are proxied to the POS. So it always runs the current POS build, and idpOnly() (path /idphotos)
shows only the TR Discount page. Redeploy only if this vercel.json changes (files: vercel.json + robots.txt).
The POS site redirects its own /idphotos to this site (POS vercel.json, patch266).
Device sign-in ("Share this device") is per website, so each device signs in once here.
First deploy: dpl_8NHWWrnCRBqjU1s8kfAiqBiBkoC2 (2026-11-26).
