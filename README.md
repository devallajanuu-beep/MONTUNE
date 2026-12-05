# MONTUNE — Boutique Cinema, Shorts & Sound Stage

## Final Folder Structure
```text
MONTUNE/
├── .env
├── .env.example
├── .gitignore
├── package.json
├── README.md
├── backend/
│   ├── server.js
│   └── uploads/
│       └── .gitkeep
└── frontend/
    ├── index.html
    ├── admin.html
    ├── style.css
    └── script.js
```

## Step 1: Configure `.env` Locally & on Render
1. Locally: Open `.env` in the root `MONTUNE/` folder and replace `your16letterapppassword` with your actual 16-letter Google App Password (no spaces).
2. On Render: Go to **Environment** in your Render Dashboard. If you previously added a secret file named `OTP.env`, delete it or rename it to `.env` (or add the 3 keys directly under **Environment Variables**):

```env
PORT=3000
GMAIL_USER=devallajan@gmail.com
GMAIL_APP_PASSWORD=your16letterapppassword
```

## Step 2: Install Dependencies & Push to GitHub
```dos
npm install
git add -A
git commit -m "Rebuild MONTUNE from scratch with separate frontend/backend and direct Gmail OTP"
git push
```
