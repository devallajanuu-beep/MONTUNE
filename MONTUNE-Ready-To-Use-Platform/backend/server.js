require("dotenv").config();
const fs = require("fs");
const path = require("path");
const express = require("express");
const cors = require("cors");
const nodemailer = require("nodemailer");
const crypto = require("crypto");
const multer = require("multer");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: "15mb" }));
app.use(express.urlencoded({ extended: true }));

// SECURITY LOCK: Block public access to sensitive backend files, .env, and raw database JSON
app.use((req, res, next) => {
  const blocked = [".env", "server.js", "package.json", "package-lock.json", "/data", "montune-db.json"];
  const lower = req.path.toLowerCase();
  if (blocked.some((item) => lower.includes(item))) {
    return res.status(403).json({ error: "Access Denied: Protected System File" });
  }
  next();
});

const UPLOAD_DIR = path.join(__dirname, "uploads");
const MEDIA_UPLOAD_DIR = path.join(UPLOAD_DIR, "media");
const AVATAR_UPLOAD_DIR = path.join(UPLOAD_DIR, "avatars");
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "montune-db.json");
const ENV_FILE = path.join(__dirname, ".env");

[UPLOAD_DIR, MEDIA_UPLOAD_DIR, AVATAR_UPLOAD_DIR, DATA_DIR].forEach((dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

app.use("/uploads/media", express.static(MEDIA_UPLOAD_DIR));
app.use("/uploads/avatars", express.static(AVATAR_UPLOAD_DIR));

// Serve only safe console/VIP UI assets (never server.js or .env)
app.get(["/admin.css", "/style.css"], (req, res) => res.sendFile(path.join(__dirname, "style.css")));
app.get(["/admin.js", "/script.js"], (req, res) => res.sendFile(path.join(__dirname, "script.js")));
app.get("/vip.css", (req, res) => res.sendFile(path.join(__dirname, "vip.css")));
app.get("/vip.js", (req, res) => res.sendFile(path.join(__dirname, "vip.js")));

const FRONTEND_DIR = path.resolve(__dirname, "..", "frontend");
if (fs.existsSync(FRONTEND_DIR)) {
  app.use("/frontend", express.static(FRONTEND_DIR));
}

const PERMANENT_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "devallajan@gmail.com").trim().toLowerCase();
const BREVO_SENDER_EMAIL = (process.env.BREVO_SENDER_EMAIL || PERMANENT_ADMIN_EMAIL).trim().toLowerCase();
const BREVO_SENDER_NAME = (process.env.BREVO_SENDER_NAME || "MONTUNE").trim();

function normalizeAppPassword(raw) {
  if (typeof raw !== "string") return "";
  return raw.replace(/[^a-zA-Z0-9]/g, "").trim();
}

function isValidAppPassword(pw) {
  return typeof pw === "string" && /^[a-zA-Z0-9]{16}$/.test(pw);
}

function getAppPassword() {
  if (process.env.EMAIL_APP_PASSWORD) {
    const envPass = normalizeAppPassword(process.env.EMAIL_APP_PASSWORD);
    if (isValidAppPassword(envPass)) return envPass;
  }
  if (fs.existsSync(ENV_FILE)) {
    const raw = fs.readFileSync(ENV_FILE, "utf8");
    const match = raw.match(/^EMAIL_APP_PASSWORD=(.*)$/m);
    if (match && match[1]) {
      return normalizeAppPassword(match[1]);
    }
  }
  return "";
}

function saveAppPasswordToEnv(newPass) {
  const clean = normalizeAppPassword(newPass);
  const content = [
    `PORT=${PORT}`,
    `ADMIN_EMAIL=${PERMANENT_ADMIN_EMAIL}`,
    `EMAIL_USER=${PERMANENT_ADMIN_EMAIL}`,
    `EMAIL_APP_PASSWORD=${clean}`
  ].join("\n") + "\n";

  try {
    fs.writeFileSync(ENV_FILE, content, "utf8");
  } catch (err) {
    console.warn("[ENV Write Warning]", err.message);
  }

  process.env.EMAIL_USER = PERMANENT_ADMIN_EMAIL;
  process.env.EMAIL_APP_PASSWORD = clean;
}

function getBrevoApiKey() {
  const raw = (process.env.BREVO_API_KEY || "").trim();
  return raw || "";
}

function createGmailTransporter(appPassword) {
  return nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 587,
    secure: false,
    requireTLS: true,
    auth: {
      user: PERMANENT_ADMIN_EMAIL,
      pass: appPassword
    },
    connectionTimeout: 20000,
    greetingTimeout: 15000,
    socketTimeout: 25000
  });
}

function classifyMailerError(err) {
  const code = (err && err.code) || "MAIL_ERROR";
  const responseCode = err && err.responseCode;
  const rawMessage = (err && (err.response || err.message)) || "Unknown mail error";

  if (responseCode === 535 || /535|Invalid login|Username and Password not accepted/i.test(rawMessage)) {
    return {
      status: 401,
      needGmailSetup: true,
      error: "Gmail rejected the App Password. Re-enter a valid 16-character Google App Password below.",
      detail: rawMessage
    };
  }

  if (["ETIMEDOUT", "ECONNECTION", "ESOCKET", "ECONNREFUSED", "ENETUNREACH"].includes(code)) {
    return {
      status: 503,
      needGmailSetup: false,
      error: `Could not connect to mail server (${code}). Check outbound network/firewall settings and retry.`,
      detail: rawMessage
    };
  }

  return {
    status: 500,
    needGmailSetup: false,
    error: `Email delivery failed (${code}): ${rawMessage}`,
    detail: rawMessage
  };
}

// Password hashing helpers (salted scryptSync)
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(":")) return false;
  const [salt, originalHex] = storedHash.split(":");
  const derivedBuf = crypto.scryptSync(String(password), salt, 64);
  const originalBuf = Buffer.from(originalHex, "hex");
  if (derivedBuf.length !== originalBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, originalBuf);
}

function sanitizeUser(user) {
  if (!user) return null;
  const { passwordHash, ...safe } = user;
  return safe;
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    if (file.fieldname === "avatarFile") return cb(null, AVATAR_UPLOAD_DIR);
    return cb(null, MEDIA_UPLOAD_DIR);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || "");
    cb(null, `${Date.now()}-${crypto.randomBytes(4).toString("hex")}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 * 1024 }
});

function loadDb() {
  if (!fs.existsSync(DB_FILE)) {
    const initial = {
      users: [],
      media: [],
      liveStreams: [],
      auditLogs: [
        {
          id: "log_init",
          time: new Date().toISOString(),
          actor: "SYSTEM",
          action: "PLATFORM_INITIALIZED",
          detail: "MONTUNE Platform Ready"
        }
      ]
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2), "utf8");
    return initial;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    parsed.users = parsed.users || [];
    parsed.media = parsed.media || [];
    parsed.liveStreams = parsed.liveStreams || [];
    parsed.auditLogs = parsed.auditLogs || [];
    return parsed;
  } catch {
    return { users: [], media: [], liveStreams: [], auditLogs: [] };
  }
}

function saveDb(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), "utf8");
}

function addAudit(db, actor, action, detail) {
  db.auditLogs.unshift({
    id: "log_" + crypto.randomBytes(4).toString("hex"),
    time: new Date().toISOString(),
    actor,
    action,
    detail
  });
  if (db.auditLogs.length > 200) db.auditLogs.length = 200;
}

const adminSessions = new Map();
const userSessions = new Map();
const emailOtpStore = new Map();

function issueUserSession(user) {
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
  userSessions.set(token, { email: user.email, userId: user.id, expiresAt });
  return { token, expiresAt };
}

function getValidUserSession(req) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return null;
  const session = userSessions.get(token);
  if (!session || Date.now() > session.expiresAt) {
    userSessions.delete(token);
    return null;
  }
  return { ...session, token };
}

function getValidAdminSession(req) {
  const token = (req.headers.authorization || "").replace("Bearer ", "").trim();
  const session = adminSessions.get(token);
  if (!session || Date.now() > session.expiresAt) {
    if (token) adminSessions.delete(token);
    return null;
  }
  return session;
}

function requireAdmin(req, res, next) {
  const session = getValidAdminSession(req);
  if (!session) {
    return res.status(401).json({ error: "Admin login required." });
  }
  req.admin = session;
  next();
}

async function sendOtpEmail(appPass, overrideBrevoKey = "") {
  const otp = crypto.randomInt(100000, 999999).toString();
  const brevoApiKey = (overrideBrevoKey || getBrevoApiKey()).trim();
  let deliveryMethod = "GMAIL_SMTP";

  const subject = "MONTUNE Backend Console — 6-Digit Login OTP";
  const text = `Your MONTUNE Backend Console OTP is ${otp}. Valid for 5 minutes.`;
  const html = `
    <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:480px;margin:0 auto;padding:26px;border-radius:14px;background:#090b10;border:1px solid #43351b;color:#f5f2eb;">
      <div style="font-size:11px;letter-spacing:2px;color:#d4af37;font-weight:700;">MONTUNE EXECUTIVE SECURITY</div>
      <h2 style="margin:10px 0 12px;color:#ffffff;">Admin Login OTP</h2>
      <p style="color:#b8b2a6;font-size:14px;">Enter this 6-digit code in your MONTUNE Backend Console:</p>
      <div style="margin:18px 0;padding:16px;background:#141822;border:1px solid #d4af37;border-radius:10px;text-align:center;font-size:32px;font-weight:800;letter-spacing:8px;color:#ffe08a;">
        ${otp}
      </div>
      <p style="color:#8c8578;font-size:12px;">Valid for 5 minutes. Delivered strictly to your email inbox.</p>
    </div>
  `;

  if (brevoApiKey) {
    deliveryMethod = "BREVO_API";
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        accept: "application/json",
        "api-key": brevoApiKey,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        sender: {
          name: BREVO_SENDER_NAME,
          email: BREVO_SENDER_EMAIL
        },
        to: [
          {
            email: PERMANENT_ADMIN_EMAIL,
            name: "MONTUNE Admin"
          }
        ],
        subject,
        htmlContent: html,
        textContent: text
      })
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const err = new Error(payload?.message || `Brevo API HTTP ${response.status}`);
      err.code = `BREVO_${response.status}`;
      err.response = JSON.stringify(payload);
      throw err;
    }
  } else {
    const transporter = createGmailTransporter(appPass);
    await transporter.verify();
    await transporter.sendMail({
      from: `"MONTUNE Security" <${PERMANENT_ADMIN_EMAIL}>`,
      to: PERMANENT_ADMIN_EMAIL,
      subject,
      text,
      html
    });
  }

  emailOtpStore.set(PERMANENT_ADMIN_EMAIL, {
    otp,
    expiresAt: Date.now() + 5 * 60 * 1000,
    attempts: 0
  });

  const db = loadDb();
  addAudit(db, PERMANENT_ADMIN_EMAIL, `OTP_SENT_${deliveryMethod}`, "6-digit OTP delivered to admin inbox");
  saveDb(db);
}

app.get("/api/health", (req, res) => {
  const pass = getAppPassword();
  const brevoConfigured = Boolean(getBrevoApiKey());
  res.json({
    ok: true,
    permanentAdmin: PERMANENT_ADMIN_EMAIL,
    brevoConnected: brevoConfigured,
    gmailConnected: brevoConfigured || isValidAppPassword(pass)
  });
});

app.post("/api/admin/connect-gmail", async (req, res) => {
  const brevoKey = (req.body.brevoApiKey || "").trim();
  const appPassword = normalizeAppPassword(req.body.appPassword || "");

  if (!brevoKey && !isValidAppPassword(appPassword)) {
    return res.status(400).json({
      needGmailSetup: true,
      error: `Enter a valid 16-character Google App Password (received ${appPassword.length} characters after removing spaces) or configure BREVO_API_KEY.`
    });
  }

  try {
    await sendOtpEmail(appPassword, brevoKey);
    if (isValidAppPassword(appPassword)) {
      saveAppPasswordToEnv(appPassword);
    }
    return res.json({ success: true, gmailConnected: true, expiresInSeconds: 300 });
  } catch (err) {
    const info = classifyMailerError(err);
    console.error("[Connect Mail Error]", info.detail);
    return res.status(info.status).json({
      needGmailSetup: info.needGmailSetup,
      error: info.error
    });
  }
});

app.post("/api/admin/send-email-otp", async (req, res) => {
  const email = (req.body.email || PERMANENT_ADMIN_EMAIL).trim().toLowerCase();
  if (email !== PERMANENT_ADMIN_EMAIL) {
    return res.status(403).json({ error: `Restricted to ${PERMANENT_ADMIN_EMAIL}` });
  }

  const brevoConfigured = Boolean(getBrevoApiKey());
  const inlinePass = normalizeAppPassword(req.body.appPassword || "");
  const appPass = isValidAppPassword(inlinePass) ? inlinePass : getAppPassword();

  if (!brevoConfigured && !isValidAppPassword(appPass)) {
    return res.status(400).json({
      needGmailSetup: true,
      error: "Add BREVO_API_KEY in Render Environment or paste a 16-character Gmail App Password to activate OTP delivery."
    });
  }

  try {
    await sendOtpEmail(appPass);
    if (isValidAppPassword(inlinePass)) {
      saveAppPasswordToEnv(inlinePass);
    }
    return res.json({ success: true, expiresInSeconds: 300 });
  } catch (err) {
    const info = classifyMailerError(err);
    console.error("[Send OTP Error]", info.detail);
    return res.status(info.status).json({
      needGmailSetup: info.needGmailSetup,
      error: info.error
    });
  }
});

app.post("/api/admin/verify-email-otp", (req, res) => {
  const email = (req.body.email || PERMANENT_ADMIN_EMAIL).trim().toLowerCase();
  const otp = (req.body.otp || "").trim();
  if (email !== PERMANENT_ADMIN_EMAIL) return res.status(403).json({ error: "Unauthorized email." });

  const record = emailOtpStore.get(email);
  if (!record) return res.status(400).json({ error: "Click 'Send Gmail OTP' first." });
  if (Date.now() > record.expiresAt) {
    emailOtpStore.delete(email);
    return res.status(400).json({ error: "OTP expired. Click 'Send Gmail OTP' again." });
  }
  if (record.otp !== otp) {
    record.attempts += 1;
    if (record.attempts >= 5) {
      emailOtpStore.delete(email);
      return res.status(429).json({ error: "Too many invalid attempts. Request a new OTP." });
    }
    return res.status(401).json({ error: "Incorrect 6-digit OTP." });
  }

  emailOtpStore.delete(email);
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = Date.now() + 8 * 60 * 60 * 1000;
  adminSessions.set(token, { email, createdAt: Date.now(), expiresAt });

  const db = loadDb();
  addAudit(db, email, "ADMIN_LOGIN", "Admin unlocked console via OTP");
  saveDb(db);
  res.json({ success: true, token, email, expiresAt });
});

app.post("/api/admin/logout", (req, res) => {
  const token = (req.headers.authorization || "").replace("Bearer ", "").trim();
  adminSessions.delete(token);
  res.json({ success: true });
});

// =========================================================
// INDIVIDUAL USER CREDENTIALS & SESSIONS (Sign Up / Login)
// =========================================================
app.post("/api/frontend/users/register", (req, res) => {
  const name = (req.body.name || "").trim();
  const channelName = (req.body.channelName || name || "").trim();
  const email = (req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const isVip = Boolean(req.body.isVip);
  const vipTier = isVip ? (req.body.vipTier || "Gold VIP").trim() : "";

  if (!email) return res.status(400).json({ error: "Email address is required." });
  if (password.length < 6) {
    return res.status(400).json({ error: "Create a password of at least 6 characters for your account." });
  }

  const db = loadDb();
  const existing = db.users.find((u) => u.email === email);
  if (existing) {
    return res.status(409).json({
      error: "An account with this email already exists. Switch to Login and enter your password."
    });
  }

  const derivedName = name || email.split("@")[0];
  const user = {
    id: "usr_" + crypto.randomBytes(4).toString("hex"),
    name: derivedName,
    channelName: channelName || derivedName,
    email,
    passwordHash: hashPassword(password),
    bio: "Creator on MONTUNE",
    avatarUrl: "",
    likedMediaIds: [],
    settings: {
      autoplay: true,
      spatialSonic: true,
      privateLikes: false
    },
    role: "creator",
    isVip,
    vipTier,
    vipSince: isVip ? new Date().toISOString() : null,
    strikes: 0,
    suspended: false,
    suspendedReason: "",
    followers: 0,
    createdAt: new Date().toISOString()
  };

  db.users.unshift(user);
  addAudit(db, email, "USER_REGISTERED", `Created individual account "${user.channelName}"`);
  saveDb(db);

  const session = issueUserSession(user);
  return res.json({
    success: true,
    token: session.token,
    expiresAt: session.expiresAt,
    user: sanitizeUser(user)
  });
});

app.post("/api/frontend/users/login", (req, res) => {
  const email = (req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");

  if (!email || !password) {
    return res.status(400).json({ error: "Email address and password are required to login." });
  }

  const db = loadDb();
  const user = db.users.find((u) => u.email === email);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return res.status(401).json({ error: "Invalid email or password." });
  }

  if (user.suspended) {
    return res.status(403).json({
      error: `Channel "${user.channelName}" is suspended (${user.suspendedReason || "Admin Strike"}).`
    });
  }

  user.likedMediaIds = user.likedMediaIds || [];
  user.settings = user.settings || { autoplay: true, spatialSonic: true, privateLikes: false };

  const session = issueUserSession(user);
  addAudit(db, email, "USER_LOGIN", `Authenticated session for "${user.channelName}"`);
  saveDb(db);

  return res.json({
    success: true,
    token: session.token,
    expiresAt: session.expiresAt,
    user: sanitizeUser(user)
  });
});

app.post("/api/frontend/users/logout", (req, res) => {
  const session = getValidUserSession(req);
  if (session) userSessions.delete(session.token);
  res.json({ success: true });
});

app.get("/api/frontend/users/me", (req, res) => {
  const session = getValidUserSession(req);
  if (!session) return res.status(401).json({ error: "Not logged in." });
  const db = loadDb();
  const user = db.users.find((u) => u.email === session.email);
  if (!user) return res.status(404).json({ error: "Account not found." });
  return res.json({ success: true, user: sanitizeUser(user) });
});

// Update Creator Profile Photo, Channel Details & Settings (Requires Individual Session Token)
app.post("/api/frontend/users/profile", upload.single("avatarFile"), (req, res) => {
  const session = getValidUserSession(req);
  if (!session) {
    return res.status(401).json({ error: "Please login with your account credentials to update your profile." });
  }

  const db = loadDb();
  const user = db.users.find((u) => u.email === session.email);
  if (!user) return res.status(404).json({ error: "Creator account not found." });

  if (req.body.name) user.name = req.body.name.trim();
  if (req.body.channelName) user.channelName = req.body.channelName.trim();
  if (typeof req.body.bio === "string") user.bio = req.body.bio.trim();
  if (typeof req.body.isVip !== "undefined") {
    const nextVip = req.body.isVip === "true" || req.body.isVip === true;
    user.isVip = nextVip;
    if (nextVip && !user.vipTier) user.vipTier = "Gold VIP";
    if (nextVip && !user.vipSince) user.vipSince = new Date().toISOString();
  }

  user.settings = {
    autoplay: req.body.autoplay === "true" || req.body.autoplay === true,
    spatialSonic: req.body.spatialSonic === "true" || req.body.spatialSonic === true,
    privateLikes: req.body.privateLikes === "true" || req.body.privateLikes === true
  };

  if (req.file) {
    user.avatarUrl = `/uploads/avatars/${req.file.filename}`;
  }

  db.media.forEach((m) => {
    if (m.uploaderEmail === user.email) {
      m.channelName = user.channelName;
      m.uploaderName = user.name;
    }
  });

  addAudit(db, user.email, "PROFILE_UPDATED", `Updated profile/settings for "${user.channelName}"`);
  saveDb(db);
  res.json({ success: true, user: sanitizeUser(user) });
});

// Frontend Feed (Excludes sensitive password hashes)
app.get("/api/frontend/feed", (req, res) => {
  const db = loadDb();
  const suspendedEmails = new Set(db.users.filter((u) => u.suspended).map((u) => u.email));
  res.json({
    media: db.media.filter((m) => !suspendedEmails.has(m.uploaderEmail)),
    creators: db.users.filter((u) => !suspendedEmails.has(u.email)).map(sanitizeUser)
  });
});

// Frontend Media Publish (Requires Individual Session Token)
app.post("/api/frontend/media", upload.single("mediaFile"), (req, res) => {
  const session = getValidUserSession(req);
  if (!session) {
    return res.status(401).json({ error: "Login required to publish videos, shorts, or Sonic tracks." });
  }

  const title = (req.body.title || "").trim();
  const description = (req.body.description || "").trim();
  const durationSeconds = Number(req.body.durationSeconds || 0);
  const requestedType = (req.body.type || "auto").trim().toLowerCase();
  let mediaUrl = (req.body.mediaUrl || "").trim();
  let mimeType = "";

  if (req.file) {
    mediaUrl = `/uploads/media/${req.file.filename}`;
    mimeType = req.file.mimetype || "";
  }

  if (!title) return res.status(400).json({ error: "Title is required." });
  if (durationSeconds <= 0 || durationSeconds > 7200) {
    return res.status(400).json({ error: "Duration must be between 1s and 7200s (2 hours)." });
  }

  const db = loadDb();
  const uploader = db.users.find((u) => u.email === session.email);
  if (!uploader) return res.status(404).json({ error: "Creator account not found." });
  if (uploader.suspended) {
    return res.status(403).json({
      error: `Upload blocked: "${uploader.channelName}" is suspended (${uploader.suspendedReason || "Admin Strike"}).`
    });
  }

  let type = "video";
  if (requestedType === "music" || mimeType.startsWith("audio/")) type = "music";
  else if (requestedType === "short" || durationSeconds < 90) type = "short";

  const item = {
    id: "med_" + crypto.randomBytes(4).toString("hex"),
    title,
    description,
    type,
    durationSeconds,
    mediaUrl,
    mimeType,
    uploaderId: uploader.id,
    uploaderName: uploader.name,
    channelName: uploader.channelName,
    uploaderEmail: uploader.email,
    views: 0,
    likes: 0,
    createdAt: new Date().toISOString()
  };

  db.media.unshift(item);
  addAudit(db, uploader.email, "MEDIA_UPLOADED", `${type.toUpperCase()}: "${title}"`);
  saveDb(db);
  res.json({ success: true, item });
});

// Toggle Like & Sync with Logged-In Creator's Liked Library
app.post("/api/frontend/media/:id/like", (req, res) => {
  const db = loadDb();
  const item = db.media.find((m) => m.id === req.params.id);
  if (!item) return res.status(404).json({ error: "Media not found." });

  const session = getValidUserSession(req);
  let likedMediaIds = null;

  if (session) {
    const user = db.users.find((u) => u.email === session.email);
    if (user) {
      user.likedMediaIds = user.likedMediaIds || [];
      const idx = user.likedMediaIds.indexOf(item.id);
      if (idx >= 0) {
        user.likedMediaIds.splice(idx, 1);
        item.likes = Math.max(0, (item.likes || 0) - 1);
      } else {
        user.likedMediaIds.push(item.id);
        item.likes = (item.likes || 0) + 1;
      }
      likedMediaIds = user.likedMediaIds;
    }
  } else {
    item.likes = (item.likes || 0) + 1;
  }

  item.views = (item.views || 0) + 1;
  saveDb(db);
  res.json({ success: true, likes: item.likes, likedMediaIds });
});

// Strict Removal Rule: Only original uploader (with valid session) OR logged-in Admin can remove
app.delete("/api/media/:id", (req, res) => {
  const db = loadDb();
  const idx = db.media.findIndex((m) => m.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: "Media not found." });

  const mediaItem = db.media[idx];
  const adminSession = getValidAdminSession(req);
  const userSession = getValidUserSession(req);

  const isAdmin = Boolean(adminSession);
  const isOriginalUploader = Boolean(userSession && userSession.email === mediaItem.uploaderEmail);

  if (!isAdmin && !isOriginalUploader) {
    return res.status(403).json({
      error: "Only the original uploader or the logged-in admin can remove this item."
    });
  }

  const [removed] = db.media.splice(idx, 1);
  if (removed.mediaUrl && removed.mediaUrl.startsWith("/uploads/media/")) {
    const diskPath = path.join(__dirname, removed.mediaUrl.replace(/^\//, ""));
    if (fs.existsSync(diskPath)) fs.unlinkSync(diskPath);
  }
  addAudit(db, isAdmin ? adminSession.email : userSession.email, "MEDIA_REMOVED", `Removed "${removed.title}"`);
  saveDb(db);
  res.json({ success: true });
});

// VIP Members API
app.get("/api/vip/members", (req, res) => {
  const db = loadDb();
  const vipMembers = db.users
    .filter((u) => u.isVip && !u.suspended)
    .map((u) => ({
      id: u.id,
      name: u.name,
      channelName: u.channelName,
      avatarUrl: u.avatarUrl || "",
      vipTier: u.vipTier || "Gold VIP",
      vipSince: u.vipSince || u.createdAt,
      followers: u.followers || 0,
      uploadsCount: db.media.filter((m) => m.uploaderEmail === u.email).length
    }));
  res.json({ vipMembers });
});

// =========================================================
// LIVE STREAMING (YouTube / Facebook Live Style)
// =========================================================
app.get("/api/frontend/live", (req, res) => {
  const db = loadDb();
  db.liveStreams = db.liveStreams || [];
  const active = db.liveStreams.filter((s) => s.status === "live");
  res.json({ streams: active });
});

app.post("/api/frontend/live/start", (req, res) => {
  const session = getValidUserSession(req);
  if (!session) {
    return res.status(401).json({ error: "Login required before going live." });
  }

  const title = (req.body.title || "").trim();
  const category = (req.body.category || "Live Broadcast").trim();
  if (!title) {
    return res.status(400).json({ error: "Stream title is required." });
  }

  const db = loadDb();
  const user = db.users.find((u) => u.email === session.email);
  if (!user) return res.status(404).json({ error: "Creator account not found." });
  if (user.suspended) {
    return res.status(403).json({ error: `Channel "${user.channelName}" is suspended.` });
  }

  db.liveStreams = db.liveStreams || [];
  db.liveStreams.forEach((s) => {
    if (s.hostEmail === user.email && s.status === "live") {
      s.status = "ended";
      s.endedAt = new Date().toISOString();
    }
  });

  const stream = {
    id: "live_" + crypto.randomBytes(4).toString("hex"),
    title,
    category,
    hostName: user.name,
    channelName: user.channelName,
    hostEmail: user.email,
    hostAvatar: user.avatarUrl || "",
    isVip: Boolean(user.isVip),
    viewers: 1,
    likes: 0,
    status: "live",
    startedAt: new Date().toISOString(),
    chat: [
      {
        id: "msg_welcome",
        author: "MONTUNE Live",
        text: `${user.channelName} is now LIVE! Say hello in chat.`,
        time: new Date().toISOString()
      }
    ]
  };

  db.liveStreams.unshift(stream);
  addAudit(db, user.email, "LIVE_STARTED", `Started live broadcast: "${title}"`);
  saveDb(db);
  res.json({ success: true, stream });
});

app.post("/api/frontend/live/:id/end", (req, res) => {
  const db = loadDb();
  db.liveStreams = db.liveStreams || [];
  const stream = db.liveStreams.find((s) => s.id === req.params.id);
  if (!stream) return res.status(404).json({ error: "Live stream not found." });

  const adminSession = getValidAdminSession(req);
  const userSession = getValidUserSession(req);
  if (!adminSession && (!userSession || stream.hostEmail !== userSession.email)) {
    return res.status(403).json({ error: "Only the broadcaster or admin can end this stream." });
  }

  stream.status = "ended";
  stream.endedAt = new Date().toISOString();
  addAudit(
    db,
    adminSession ? adminSession.email : userSession.email,
    "LIVE_ENDED",
    `Ended live stream: "${stream.title}"`
  );
  saveDb(db);
  res.json({ success: true });
});

app.post("/api/frontend/live/:id/chat", (req, res) => {
  const session = getValidUserSession(req);
  if (!session) {
    return res.status(401).json({ error: "Login required to send live chat messages." });
  }

  const db = loadDb();
  db.liveStreams = db.liveStreams || [];
  const stream = db.liveStreams.find((s) => s.id === req.params.id && s.status === "live");
  if (!stream) return res.status(404).json({ error: "Stream is offline." });

  const user = db.users.find((u) => u.email === session.email);
  const author = (user?.channelName || session.email.split("@")[0]).slice(0, 40);
  const text = (req.body.text || "").trim().slice(0, 240);
  if (!text) return res.status(400).json({ error: "Message cannot be empty." });

  const msg = {
    id: "msg_" + crypto.randomBytes(3).toString("hex"),
    author,
    text,
    time: new Date().toISOString()
  };
  stream.chat.push(msg);
  if (stream.chat.length > 100) stream.chat.shift();
  saveDb(db);
  res.json({ success: true, chat: stream.chat });
});

app.post("/api/frontend/live/:id/react", (req, res) => {
  const db = loadDb();
  db.liveStreams = db.liveStreams || [];
  const stream = db.liveStreams.find((s) => s.id === req.params.id && s.status === "live");
  if (!stream) return res.status(404).json({ error: "Stream is offline." });

  stream.likes = (stream.likes || 0) + 1;
  saveDb(db);
  res.json({ success: true, likes: stream.likes });
});

// Admin-Only Endpoints
app.get("/api/admin/overview", requireAdmin, (req, res) => {
  const db = loadDb();
  res.json({
    metrics: {
      registeredUsers: db.users.length,
      totalMedia: db.media.length,
      videos: db.media.filter((m) => m.type === "video").length,
      shorts: db.media.filter((m) => m.type === "short").length,
      music: db.media.filter((m) => m.type === "music").length,
      vipCount: db.users.filter((u) => u.isVip).length,
      suspendedCount: db.users.filter((u) => u.suspended).length
    },
    users: db.users.map(sanitizeUser),
    media: db.media,
    auditLogs: db.auditLogs
  });
});

app.get("/api/admin/users/search", requireAdmin, (req, res) => {
  const q = (req.query.q || "").trim().toLowerCase();
  const db = loadDb();
  const pool = db.users.map(sanitizeUser);
  if (!q) return res.json({ users: pool });
  const users = pool.filter((u) => {
    const status = u.suspended ? "suspended" : "active";
    const vip = u.isVip ? `vip ${(u.vipTier || "").toLowerCase()}` : "standard";
    return (
      u.id.toLowerCase().includes(q) ||
      u.name.toLowerCase().includes(q) ||
      (u.channelName || "").toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      status.includes(q) ||
      vip.includes(q)
    );
  });
  res.json({ users });
});

app.post("/api/admin/users/:id/strike", requireAdmin, (req, res) => {
  const reason = (req.body.reason || "Policy Violation Strike").trim();
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: "User not found." });
  if (user.email === PERMANENT_ADMIN_EMAIL) {
    return res.status(400).json({ error: "Cannot strike the permanent owner account." });
  }

  user.strikes = (user.strikes || 0) + 1;
  user.suspended = true;
  user.suspendedReason = reason;

  addAudit(db, req.admin.email, "CHANNEL_STRIKE_SUSPENDED", `Strike #${user.strikes} -> Suspended "${user.channelName}"`);
  saveDb(db);
  res.json({ success: true, user: sanitizeUser(user) });
});

app.post("/api/admin/users/:id/unsuspend", requireAdmin, (req, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: "User not found." });
  user.suspended = false;
  user.suspendedReason = "";
  addAudit(db, req.admin.email, "CHANNEL_UNSUSPENDED", `Reinstated "${user.channelName}"`);
  saveDb(db);
  res.json({ success: true, user: sanitizeUser(user) });
});

app.post("/api/admin/users/:id/vip", requireAdmin, (req, res) => {
  const isVip = Boolean(req.body.isVip);
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: "User not found." });
  user.isVip = isVip;
  user.vipTier = isVip ? (req.body.vipTier || "Diamond VIP") : "";
  if (isVip && !user.vipSince) user.vipSince = new Date().toISOString();
  addAudit(db, req.admin.email, isVip ? "VIP_GRANTED" : "VIP_REVOKED", `${user.channelName}`);
  saveDb(db);
  res.json({ success: true, user: sanitizeUser(user) });
});

app.get(["/", "/admin"], (req, res) => res.sendFile(path.join(__dirname, "admin.html")));
app.get(["/vip", "/vip-members"], (req, res) => res.sendFile(path.join(__dirname, "vip.html")));
app.get(["/frontend", "/frontend/"], (req, res) => {
  if (fs.existsSync(path.join(FRONTEND_DIR, "index.html"))) {
    return res.sendFile(path.join(FRONTEND_DIR, "index.html"));
  }
  res.status(404).send("Frontend index.html not found.");
});

app.listen(PORT, () => {
  console.log(`MONTUNE Backend Console : http://localhost:${PORT}/admin`);
  console.log(`MONTUNE VIP Lounge      : http://localhost:${PORT}/vip`);
  console.log(`MONTUNE Frontend        : http://localhost:${PORT}/frontend`);
});
// =========================================================
// GLOBAL LIVE WEBRTC SIGNALING (Host <-> Viewers Worldwide)
// =========================================================
const liveSignalingMap = new Map(); // streamId -> { hostOffer, hostCandidates, viewers: Map(viewerId -> { answer, hostCandidates, viewerCandidates }) }

function getOrCreateSignaling(streamId) {
  if (!liveSignalingMap.has(streamId)) {
    liveSignalingMap.set(streamId, {
      hostOffer: null,
      hostCandidates: [],
      viewers: new Map()
    });
  }
  return liveSignalingMap.get(streamId);
}

app.post("/api/frontend/live/:id/signal/host-offer", (req, res) => {
  const session = getValidUserSession(req);
  if (!session) return res.status(401).json({ error: "Login required." });

  const db = loadDb();
  const stream = (db.liveStreams || []).find((s) => s.id === req.params.id && s.status === "live");
  if (!stream) return res.status(404).json({ error: "Live stream not found." });
  if (stream.hostEmail !== session.email) {
    return res.status(403).json({ error: "Only the stream host can publish an offer." });
  }

  const sig = getOrCreateSignaling(stream.id);
  sig.hostOffer = req.body.offer || null;
  sig.hostCandidates = [];
  res.json({ success: true });
});

app.post("/api/frontend/live/:id/signal/host-candidate", (req, res) => {
  const session = getValidUserSession(req);
  if (!session) return res.status(401).json({ error: "Login required." });

  const sig = getOrCreateSignaling(req.params.id);
  if (req.body.candidate) {
    sig.hostCandidates.push(req.body.candidate);
  }
  res.json({ success: true });
});

app.post("/api/frontend/live/:id/signal/viewer-join", (req, res) => {
  const db = loadDb();
  const stream = (db.liveStreams || []).find((s) => s.id === req.params.id && s.status === "live");
  if (!stream) return res.status(404).json({ error: "Live stream is offline." });

  const viewerId = (req.body.viewerId || "").trim() || "vw_" + crypto.randomBytes(4).toString("hex");
  const sig = getOrCreateSignaling(stream.id);
  if (!sig.viewers.has(viewerId)) {
    sig.viewers.set(viewerId, {
      answer: null,
      toViewerCandidates: [],
      viewerCandidates: []
    });
    stream.viewers = Math.max(1, (stream.viewers || 1) + 1);
    saveDb(db);
  }

  res.json({
    success: true,
    viewerId,
    hostOffer: sig.hostOffer,
    hostCandidates: sig.hostCandidates
  });
});

app.post("/api/frontend/live/:id/signal/viewer-answer", (req, res) => {
  const viewerId = (req.body.viewerId || "").trim();
  if (!viewerId) return res.status(400).json({ error: "viewerId required." });

  const sig = getOrCreateSignaling(req.params.id);
  const vEntry = sig.viewers.get(viewerId);
  if (!vEntry) return res.status(404).json({ error: "Viewer session not found." });

  vEntry.answer = req.body.answer || null;
  res.json({ success: true });
});

app.post("/api/frontend/live/:id/signal/viewer-candidate", (req, res) => {
  const viewerId = (req.body.viewerId || "").trim();
  const vEntry = getOrCreateSignaling(req.params.id).viewers.get(viewerId);
  if (vEntry && req.body.candidate) {
    vEntry.viewerCandidates.push(req.body.candidate);
  }
  res.json({ success: true });
});

app.get("/api/frontend/live/:id/signal/host-poll", (req, res) => {
  const session = getValidUserSession(req);
  if (!session) return res.status(401).json({ error: "Login required." });

  const sig = getOrCreateSignaling(req.params.id);
  const viewerAnswers = [];
  for (const [viewerId, entry] of sig.viewers.entries()) {
    if (entry.answer || entry.viewerCandidates.length) {
      viewerAnswers.push({
        viewerId,
        answer: entry.answer,
        viewerCandidates: entry.viewerCandidates.splice(0, entry.viewerCandidates.length)
      });
      if (entry.answer) entry.answer = null;
    }
  }
  res.json({ success: true, viewers: viewerAnswers });
});

app.post("/api/frontend/live/:id/signal/host-to-viewer-candidate", (req, res) => {
  const session = getValidUserSession(req);
  if (!session) return res.status(401).json({ error: "Login required." });

  const viewerId = (req.body.viewerId || "").trim();
  const vEntry = getOrCreateSignaling(req.params.id).viewers.get(viewerId);
  if (vEntry && req.body.candidate) {
    vEntry.toViewerCandidates.push(req.body.candidate);
  }
  res.json({ success: true });
});

app.get("/api/frontend/live/:id/signal/viewer-poll", (req, res) => {
  const viewerId = (req.query.viewerId || "").trim();
  const sig = getOrCreateSignaling(req.params.id);
  const vEntry = sig.viewers.get(viewerId);
  if (!vEntry) return res.json({ success: true, candidates: [] });

  const candidates = vEntry.toViewerCandidates.splice(0, vEntry.toViewerCandidates.length);
  res.json({ success: true, hostOffer: sig.hostOffer, candidates });
});function requireUserSession(req, res, next) {
  const session = getValidUserSession(req);
  if (!session) {
    return res.status(401).json({
      error: "Authentication required. Please sign in with your individual account credentials."
    });
  }
  const db = loadDb();
  const user = db.users.find((u) => u.email === session.email);
  if (!user) {
    userSessions.delete(session.token);
    return res.status(401).json({ error: "Account session invalid." });
  }
  if (user.suspended) {
    return res.status(403).json({
      error: `Account "${user.channelName}" is suspended (${user.suspendedReason || "Admin Strike"}).`
    });
  }
  req.userSession = session;
  req.currentUser = user;
  next();
}

app.get("/api/frontend/feed", requireUserSession, (req, res) => {
  const db = loadDb();
  const suspendedEmails = new Set(db.users.filter((u) => u.suspended).map((u) => u.email));
  const activeCreators = db.users
    .filter((u) => !suspendedEmails.has(u.email))
    .map(sanitizeUser);

  res.json({
    account: sanitizeUser(req.currentUser),
    media: db.media.filter((m) => !suspendedEmails.has(m.uploaderEmail)),
    creators: activeCreators
  });
});

app.get("/api/frontend/live", requireUserSession, (req, res) => {
  const db = loadDb();
  db.liveStreams = db.liveStreams || [];
  res.json({ streams: db.liveStreams.filter((s) => s.status === "live") });
});

const liveSignalingMap = new Map();

function getOrCreateSignaling(streamId) {
  if (!liveSignalingMap.has(streamId)) {
    liveSignalingMap.set(streamId, {
      hostOffer: null,
      hostCandidates: [],
      viewers: new Map()
    });
  }
  return liveSignalingMap.get(streamId);
}

app.post("/api/frontend/live/:id/signal/host-offer", requireUserSession, (req, res) => {
  const db = loadDb();
  const stream = (db.liveStreams || []).find((s) => s.id === req.params.id && s.status === "live");
  if (!stream) return res.status(404).json({ error: "Live stream not found." });
  if (stream.hostEmail !== req.currentUser.email) {
    return res.status(403).json({ error: "Only the stream host can publish an offer." });
  }
  const sig = getOrCreateSignaling(stream.id);
  sig.hostOffer = req.body.offer || null;
  sig.hostCandidates = [];
  res.json({ success: true });
});

app.post("/api/frontend/live/:id/signal/host-candidate", requireUserSession, (req, res) => {
  const sig = getOrCreateSignaling(req.params.id);
  if (req.body.candidate) sig.hostCandidates.push(req.body.candidate);
  res.json({ success: true });
});

app.post("/api/frontend/live/:id/signal/viewer-join", requireUserSession, (req, res) => {
  const db = loadDb();
  const stream = (db.liveStreams || []).find((s) => s.id === req.params.id && s.status === "live");
  if (!stream) return res.status(404).json({ error: "Live stream is offline." });

  const viewerId = (req.body.viewerId || "").trim() || "vw_" + crypto.randomBytes(4).toString("hex");
  const sig = getOrCreateSignaling(stream.id);
  if (!sig.viewers.has(viewerId)) {
    sig.viewers.set(viewerId, { answer: null, toViewerCandidates: [], viewerCandidates: [] });
    stream.viewers = Math.max(1, (stream.viewers || 1) + 1);
    saveDb(db);
  }
  res.json({
    success: true,
    viewerId,
    hostOffer: sig.hostOffer,
    hostCandidates: sig.hostCandidates
  });
});

app.post("/api/frontend/live/:id/signal/viewer-answer", requireUserSession, (req, res) => {
  const viewerId = (req.body.viewerId || "").trim();
  const vEntry = getOrCreateSignaling(req.params.id).viewers.get(viewerId);
  if (!vEntry) return res.status(404).json({ error: "Viewer session not found." });
  vEntry.answer = req.body.answer || null;
  res.json({ success: true });
});

app.post("/api/frontend/live/:id/signal/viewer-candidate", requireUserSession, (req, res) => {
  const viewerId = (req.body.viewerId || "").trim();
  const vEntry = getOrCreateSignaling(req.params.id).viewers.get(viewerId);
  if (vEntry && req.body.candidate) vEntry.viewerCandidates.push(req.body.candidate);
  res.json({ success: true });
});

app.get("/api/frontend/live/:id/signal/host-poll", requireUserSession, (req, res) => {
  const sig = getOrCreateSignaling(req.params.id);
  const viewerAnswers = [];
  for (const [viewerId, entry] of sig.viewers.entries()) {
    if (entry.answer || entry.viewerCandidates.length) {
      viewerAnswers.push({
        viewerId,
        answer: entry.answer,
        viewerCandidates: entry.viewerCandidates.splice(0, entry.viewerCandidates.length)
      });
      if (entry.answer) entry.answer = null;
    }
  }
  res.json({ success: true, viewers: viewerAnswers });
});

app.post("/api/frontend/live/:id/signal/host-to-viewer-candidate", requireUserSession, (req, res) => {
  const viewerId = (req.body.viewerId || "").trim();
  const vEntry = getOrCreateSignaling(req.params.id).viewers.get(viewerId);
  if (vEntry && req.body.candidate) vEntry.toViewerCandidates.push(req.body.candidate);
  res.json({ success: true });
});

app.get("/api/frontend/live/:id/signal/viewer-poll", requireUserSession, (req, res) => {
  const viewerId = (req.query.viewerId || "").trim();
  const sig = getOrCreateSignaling(req.params.id);
  const vEntry = sig.viewers.get(viewerId);
  if (!vEntry) return res.json({ success: true, candidates: [] });
  const candidates = vEntry.toViewerCandidates.splice(0, vEntry.toViewerCandidates.length);
  res.json({ success: true, hostOffer: sig.hostOffer, candidates });
});
