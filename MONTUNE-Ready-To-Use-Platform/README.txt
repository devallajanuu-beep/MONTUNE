MONTUNE READY-TO-USE PLATFORM (v5 — Clean Real-User Package)
=============================================================

What Was Fixed in v5:
1. Removed all fake/sample channels ("Arjun Cinema Studio", "Meera Sonic Lab", "Pulse Daily Clips").
2. Restored full YouTube-style frontend + backend CSS (separate backend.css + style.css).
3. Users can register/sign in with their real name & @handle, publish real uploads, search other real MONTUNE users/uploaders by name or @handle, follow channels, see followed channels in the top circular avatar strip, and click any circle or uploader name to open that user's individual channel profile page.
4. Persistent JSON database (`backend/data/montune-db.json`) so real registered accounts, follows, and uploads stay saved.

How to Replace Old Files:
1. Delete all old files inside your `MONTUNE-Ready-To-Use-Platform` folder.
2. Copy everything from `MONTUNE-Ready-To-Use-Platform-v5` into `MONTUNE-Ready-To-Use-Platform`.
3. Double-click `START-MONTUNE.bat` to test locally, then push to GitHub (`main`).
