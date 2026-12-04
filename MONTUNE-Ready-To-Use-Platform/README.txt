MONTUNE v9 — Redesigned Creative Stage & 16-Digit Email Key Backend Console
===========================================================================

How YouTube vs. MONTUNE Works:
- On YouTube, regular viewers NEVER see a public Admin tab on the homepage. Creators/Admins open a separate Studio/Console URL.
- In MONTUNE v9, the public Frontend (/frontend) has NO Admin button on the page at all.
- Only you can open the Backend Console at: http://localhost:3000/console (or press Ctrl+Shift+M on the frontend).

16-Digit Key Email Dispatch to devallajan@gmail.com:
1. Open http://localhost:3000/console
2. Click "Dispatch 16-Digit Key to devallajan@gmail.com".
3. A 16-digit numeric access key (formatted XXXX-XXXX-XXXX-XXXX) is generated and emailed via SMTP (if SMTP_PASS is set in .env) or logged directly in your server terminal.
4. Paste or enter the 16-digit code to unlock the Backend Console.

Quick Start:
- Double-click START-MONTUNE.bat (or run `npm install` then `npm start`).
