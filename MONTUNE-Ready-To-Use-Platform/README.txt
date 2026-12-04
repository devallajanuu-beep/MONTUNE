MONTUNE READY-TO-USE PLATFORM (v6 — Professional Original Design & Fixed Backend CSS)
======================================================================================

What Was Updated in v6:
1. Original, Clean MONTUNE Identity: Inspired by video-platform workflows (search creators, circular followed channels strip, dedicated channel profiles, category filtering) without copying YouTube's layout or adding unnecessary sidebars/clutter.
2. Fixed Backend CSS Loading: `admin.html` (`/admin`) and `vip.html` (`/vip`) now load `/frontend/backend.css` reliably on both local Node.js and Render, and `/backend.css` is also mapped directly in `server.js` as a fallback.
3. Real-User Only Database: `backend/data/montune-db.json` starts clean with zero sample channels.

How to Replace Old Files:
1. Delete all old files inside your `MONTUNE-Ready-To-Use-Platform` folder (keep `.git` in your parent repo folder).
2. Copy everything from `MONTUNE-Ready-To-Use-Platform-v6` into `MONTUNE-Ready-To-Use-Platform`.
3. Run `START-MONTUNE.bat` to verify locally, then push to GitHub (`main`).
