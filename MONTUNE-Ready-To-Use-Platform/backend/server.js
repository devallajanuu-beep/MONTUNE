const express = require("express");
const cors = require("cors");
const multer = require("multer");
const crypto = require("crypto");
const nodemailer = require("nodemailer");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = Number(process.env.PORT) || 3000;

const ROOT_DIR = __dirname;
const DEFAULT_PERSISTENT_DIR = fs.existsSync("/var/data") ? "/var/data" : ROOT_DIR;
const PERSISTENT_BASE_DIR =
  String(process.env.PERSISTENT_DATA_DIR || "").trim() || DEFAULT_PERSISTENT_DIR;

const DATA_DIR = path.join(PERSISTENT_BASE_DIR, "data");
const UPLOAD_DIR = path.join(PERSISTENT_BASE_DIR, "uploads");
const DB_FILE = path.join(DATA_DIR, "montune-db.json");

const FRONTEND_DIR = fs.existsSync(path.join(ROOT_DIR, "frontend"))
  ? path.join(ROOT_DIR, "frontend")
  : path.join(ROOT_DIR, "..", "frontend");

const VIP_DIR = fs.existsSync(path.join(ROOT_DIR, "vip"))
  ? path.join(ROOT_DIR, "vip")
  : path.join(ROOT_DIR, "..", "vip");

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ============================================================================
// PERMANENT ADMIN GMAIL OTP & GOOGLE CLIENT CONFIG
// ============================================================================
const ADMIN_GMAIL_EMAIL = (
  process.env.ADMIN_GMAIL_EMAIL || "dxxxxxxxxn@gmail.com"
).trim().toLowerCase();

const GOOGLE_CLIENT_ID = String(process.env.GOOGLE_CLIENT_ID || "").trim();

const GMAIL_SMTP_USER = (
  process.env.GMAIL_SMTP_USER || process.env.SMTP_USER || ADMIN_GMAIL_EMAIL
).trim();

const GMAIL_APP_PASSWORD = (
  process.env.GMAIL_APP_PASSWORD || process.env.SMTP_PASS || ""
).trim();

const SESSION_SECRET =
  process.env.SESSION_SECRET || crypto.randomBytes(24).toString("hex");

function createGmailTransporter() {
  if (!GMAIL_SMTP_USER || !GMAIL_APP_PASSWORD) {
    return null;
  }
  return nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: GMAIL_SMTP_USER,
      pass: GMAIL_APP_PASSWORD
    }
  });
}

// ============================================================================
// INITIAL DATABASE SEED & ATOMIC SAVE
// ============================================================================
function createInitialDb() {
  return {
    users: [],
    media: [],
    liveStreams: [],
    auditLogs: [
      {
        id: "aud_init_1",
        actor: "SYSTEM",
        action: "WORKSPACE_READY",
        details: `MONTUNE ready. Permanent Gmail OTP target: ${ADMIN_GMAIL_EMAIL} | Data dir: ${DATA_DIR}`,
        createdAt: new Date().toISOString()
      }
    ]
  };
}

function loadDb() {
  if (!fs.existsSync(DB_FILE)) {
    const initial = createInitialDb();
    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2));
    return initial;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    return {
      users: Array.isArray(raw.users) ? raw.users : [],
      media: Array.isArray(raw.media) ? raw.media : [],
      liveStreams: Array.isArray(raw.liveStreams) ? raw.liveStreams : [],
      auditLogs: Array.isArray(raw.auditLogs) ? raw.auditLogs : []
    };
  } catch {
    const initial = createInitialDb();
    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2));
    return initial;
  }
}

function saveDb(db) {
  const tmpFile = `${DB_FILE}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2));
  fs.renameSync(tmpFile, DB_FILE);
}

function addAudit(db, actor, action, details) {
  db.auditLogs.unshift({
    id: "aud_" + crypto.randomBytes(5).toString("hex"),
    actor,
    action,
    details,
    createdAt: new Date().toISOString()
  });
  if (db.auditLogs.length > 300) {
    db.auditLogs = db.auditLogs.slice(0, 300);
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(":")) return false;
  const [salt, keyHex] = storedHash.split(":");
  const keyBuf = Buffer.from(keyHex, "hex");
  const derivedBuf = crypto.scryptSync(String(password), salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

function signToken(payloadObj) {
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  const sig = crypto
    .createHmac("sha256", SESSION_SECRET)
    .update(payloadB64)
    .digest("base64url");
  return `${payloadB64}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const [payloadB64, sig] = token.split(".");
  if (!payloadB64 || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", SESSION_SECRET)
    .update(payloadB64)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (!parsed.exp || Date.now() > Number(parsed.exp)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function extractBearerToken(req) {
  const authHeader = String(req.headers.authorization || "");
  if (authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }
  return "";
}

function issueAdminSession(email) {
  const expiresAt = Date.now() + 12 * 60 * 60 * 1000;
  const token = signToken({
    typ: "admin_otp",
    email: email.toLowerCase(),
    exp: expiresAt
  });
  return { token, expiresAt };
}

function issueUserSession(user) {
  const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const token = signToken({
    typ: "user_session",
    userId: user.id,
    email: user.email.toLowerCase(),
    exp: expiresAt
  });
  return { token, expiresAt };
}

const revokedTokens = new Set();

function requireAdminAuth(req, res, next) {
  const token = extractBearerToken(req);
  if (!token || revokedTokens.has(token)) {
    return res.status(401).json({
      error: "Admin session locked. Send and verify the 6-digit Gmail OTP first."
    });
  }
  const verified = verifyToken(token);
  if (!verified || verified.typ !== "admin_otp") {
    return res.status(401).json({
      error: "Admin session expired or invalid. Verify a fresh Gmail OTP."
    });
  }
  req.adminAuth = verified;
  next();
}

function requireUserAuth(req, res, next) {
  const token = extractBearerToken(req);
  if (!token || revokedTokens.has(token)) {
    return res.status(401).json({
      error: "Authentication required. Please sign in to continue."
    });
  }
  const verified = verifyToken(token);
  if (!verified || verified.typ !== "user_session") {
    return res.status(401).json({
      error: "Session expired or invalid. Please sign in again."
    });
  }
  const db = loadDb();
  const user = db.users.find(
    (u) => u.id === verified.userId && u.email.toLowerCase() === verified.email.toLowerCase()
  );
  if (!user) {
    return res.status(401).json({
      error: "Account session not found. Please sign in again."
    });
  }
  req.authUser = user;
  req.authToken = token;
  next();
}

function sanitizeUser(u) {
  return {
    id: u.id,
    name: u.name,
    channelName: u.channelName,
    email: u.email,
    authProvider: u.authProvider || "manual",
    bio: u.bio || "",
    avatarUrl: u.avatarUrl || "",
    likedMediaIds: Array.isArray(u.likedMediaIds) ? u.likedMediaIds : [],
    watchHistory: Array.isArray(u.watchHistory) ? u.watchHistory : [],
    points: Number(u.points || 0),
    claimedPoints: Number(u.claimedPoints || 0),
    settings: u.settings || { autoplay: true, spatialSonic: true, privateLikes: false },
    role: u.role || "creator",
    isVip: Boolean(u.isVip),
    vipTier: u.vipTier || "",
    vipSince: u.vipSince || null,
    strikes: Number(u.strikes || 0),
    suspended: Boolean(u.suspended),
    suspendedReason: u.suspendedReason || "",
    archived: Boolean(u.archived),
    archivedAt: u.archivedAt || null,
    followers: Number(u.followers || 0),
    createdAt: u.createdAt
  };
}

// ============================================================================
// WEBRTC SIGNALING STORE FOR GLOBAL MULTI-USER LIVE BROADCASTS
// ============================================================================
const liveWebRtcRooms = new Map();

function getOrCreateRoom(streamId) {
  if (!liveWebRtcRooms.has(streamId)) {
    liveWebRtcRooms.set(streamId, {
      hostOffer: null,
      offerVersion: 0,
      hostCandidates: [],
      lastHostHeartbeat: Date.now(),
      viewers: new Map()
    });
  }
  const room = liveWebRtcRooms.get(streamId);
  room.lastHostHeartbeat = Date.now();
  return room;
}

const pendingGmailOtps = new Map();

// ============================================================================
// MIDDLEWARE & STATIC FILES
// ============================================================================
app.set("trust proxy", 1);
app.use(
  cors({
    origin: true,
    credentials: true
  })
);
app.use(express.json({ limit: "25mb" }));
app.use(express.urlencoded({ extended: true }));
app.use("/uploads", express.static(UPLOAD_DIR));

app.get("/favicon.ico", (_req, res) => {
  res.status(204).end();
});

if (fs.existsSync(FRONTEND_DIR)) {
  app.use("/frontend", express.static(FRONTEND_DIR));
}
if (fs.existsSync(VIP_DIR)) {
  app.use("/vip", express.static(VIP_DIR));
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const safeExt = /^[a-z0-9.]+$/.test(ext) ? ext : "";
    cb(null, `montune_${Date.now()}_${crypto.randomBytes(4).toString("hex")}${safeExt}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 * 1024 }
});

// ============================================================================
// HEALTH & PUBLIC CONFIG
// ============================================================================
app.get("/api/health", (req, res) => {
  const baseUrl = `${req.protocol}://${req.get("host")}`;
  res.json({
    ok: true,
    service: "MONTUNE Backend Server",
    publicUrl: baseUrl,
    dataDir: DATA_DIR,
    adminOtpEmail: ADMIN_GMAIL_EMAIL,
    gmailSmtpConfigured: Boolean(GMAIL_SMTP_USER && GMAIL_APP_PASSWORD),
    googleClientConfigured: Boolean(GOOGLE_CLIENT_ID),
    timestamp: new Date().toISOString()
  });
});

// ============================================================================
// PERMANENT GMAIL OTP ADMIN AUTHENTICATION
// ============================================================================
app.post("/api/admin/auth/send-otp", async (req, res) => {
  const requestedEmail = String(req.body.email || ADMIN_GMAIL_EMAIL).trim().toLowerCase();

  if (requestedEmail !== ADMIN_GMAIL_EMAIL) {
    return res.status(403).json({
      error: `OTP delivery is strictly restricted to the permanent admin Gmail (${ADMIN_GMAIL_EMAIL}).`
    });
  }

  const transporter = createGmailTransporter();
  if (!transporter) {
    return res.status(503).json({
      error: `Gmail SMTP is not configured yet. Set GMAIL_SMTP_USER (${ADMIN_GMAIL_EMAIL}) and GMAIL_APP_PASSWORD in environment variables.`
    });
  }

  const code = String(crypto.randomInt(100000, 999999));
  const expiresAt = Date.now() + 5 * 60 * 1000;

  pendingGmailOtps.set(ADMIN_GMAIL_EMAIL, {
    code,
    expiresAt,
    attempts: 0
  });

  try {
    await transporter.sendMail({
      from: `"MONTUNE Security Vault" <${GMAIL_SMTP_USER}>`,
      to: ADMIN_GMAIL_EMAIL,
      subject: "Your MONTUNE Admin Login OTP Code",
      text: [
        `Your MONTUNE Executive Console one-time login code is: ${code}`,
        "",
        "This code expires in 5 minutes.",
        "If you did not request this code, ignore this email."
      ].join("\n"),
      html: `
        <div style="font-family:Arial,sans-serif;padding:20px;background:#0b0f19;color:#f8fafc;border-radius:10px;">
          <h2 style="margin-top:0;color:#f5b942;">MONTUNE Admin Login OTP</h2>
          <p>Use the 6-digit code below to unlock the MONTUNE Executive Console:</p>
          <div style="font-size:28px;font-weight:800;letter-spacing:6px;padding:12px 18px;background:#161d2e;border:1px solid #334155;border-radius:8px;display:inline-block;color:#38bdf8;">
            ${code}
          </div>
          <p style="color:#94a3b8;font-size:12px;margin-top:16px;">Expires in 5 minutes. Sent strictly to ${ADMIN_GMAIL_EMAIL}.</p>
        </div>
      `
    });

    const db = loadDb();
    addAudit(db, ADMIN_GMAIL_EMAIL, "ADMIN_OTP_SENT", `Sent 6-digit Gmail OTP to ${ADMIN_GMAIL_EMAIL}`);
    saveDb(db);

    return res.json({
      success: true,
      email: ADMIN_GMAIL_EMAIL,
      expiresInSeconds: 300,
      message: `6-digit verification code sent to ${ADMIN_GMAIL_EMAIL}. Check your Gmail inbox or Spam folder.`
    });
  } catch (err) {
    pendingGmailOtps.delete(ADMIN_GMAIL_EMAIL);
    return res.status(502).json({
      error: `Failed to send Gmail OTP: ${err.message}`
    });
  }
});

app.post("/api/admin/auth/verify-otp", (req, res) => {
  const email = String(req.body.email || ADMIN_GMAIL_EMAIL).trim().toLowerCase();
  const code = String(req.body.otp || "").trim();

  if (email !== ADMIN_GMAIL_EMAIL) {
    return res.status(403).json({
      error: `Only ${ADMIN_GMAIL_EMAIL} is authorized as the permanent admin account.`
    });
  }

  const record = pendingGmailOtps.get(ADMIN_GMAIL_EMAIL);
  if (!record) {
    return res.status(400).json({
      error: "No active OTP found. Click 'Send Gmail OTP' first."
    });
  }

  if (Date.now() > record.expiresAt) {
    pendingGmailOtps.delete(ADMIN_GMAIL_EMAIL);
    return res.status(400).json({
      error: "OTP expired after 5 minutes. Click 'Send Gmail OTP' for a new code."
    });
  }

  if (record.attempts >= 5) {
    pendingGmailOtps.delete(ADMIN_GMAIL_EMAIL);
    return res.status(429).json({
      error: "Too many invalid OTP attempts. Request a new code."
    });
  }

  if (code !== record.code) {
    record.attempts += 1;
    return res.status(401).json({
      error: `Invalid 6-digit OTP code (${5 - record.attempts} attempts remaining).`
    });
  }

  pendingGmailOtps.delete(ADMIN_GMAIL_EMAIL);
  const session = issueAdminSession(ADMIN_GMAIL_EMAIL);

  const db = loadDb();
  addAudit(db, ADMIN_GMAIL_EMAIL, "ADMIN_OTP_VERIFIED", "Admin unlocked Executive Console via Gmail OTP");
  saveDb(db);

  return res.json({
    success: true,
    email: ADMIN_GMAIL_EMAIL,
    token: session.token,
    expiresAt: session.expiresAt
  });
});

app.post("/api/admin/auth/logout", (req, res) => {
  const token = extractBearerToken(req);
  if (token) revokedTokens.add(token);
  res.json({ success: true });
});

// ============================================================================
// GOOGLE OAUTH VERIFICATION HELPER
// ============================================================================
async function verifyGoogleAccessToken(accessToken) {
  if (!accessToken || typeof accessToken !== "string") {
    throw new Error("Missing Google access token.");
  }

  if (GOOGLE_CLIENT_ID) {
    const infoRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`
    );
    const info = await infoRes.json().catch(() => ({}));
    if (!infoRes.ok || info.aud !== GOOGLE_CLIENT_ID) {
      throw new Error("Google token client ID mismatch.");
    }
  }

  const profileRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const profile = await profileRes.json().catch(() => ({}));

  if (!profileRes.ok || !profile.email) {
    throw new Error(profile.error_description || "Unable to fetch Google account profile.");
  }
  if (profile.email_verified === false) {
    throw new Error("Google account email is not verified.");
  }

  return {
    email: String(profile.email).trim().toLowerCase(),
    name: String(profile.name || profile.email.split("@")[0]).trim(),
    picture: String(profile.picture || "").trim()
  };
}

// ============================================================================
// USER AUTHENTICATION (GOOGLE OAUTH + MANUAL LOGIN / REGISTER)
// ============================================================================
app.post("/api/frontend/users/google-oauth", async (req, res) => {
  try {
    const accessToken = String(req.body.accessToken || "").trim();
    const googleProfile = await verifyGoogleAccessToken(accessToken);

    const db = loadDb();
    let user = db.users.find((u) => u.email.toLowerCase() === googleProfile.email);

    if (!user) {
      user = {
        id: "usr_" + crypto.randomBytes(4).toString("hex"),
        name: googleProfile.name,
        channelName: googleProfile.name,
        email: googleProfile.email,
        passwordHash: hashPassword(crypto.randomBytes(24).toString("hex")),
        authProvider: "google",
        bio: "Creator on MONTUNE",
        avatarUrl: googleProfile.picture || "",
        likedMediaIds: [],
        watchHistory: [],
        points: 0,
        claimedPoints: 0,
        settings: { autoplay: true, spatialSonic: true, privateLikes: false },
        role: "creator",
        isVip: false,
        vipTier: "",
        vipSince: null,
        strikes: 0,
        suspended: false,
        suspendedReason: "",
        archived: false,
        archivedAt: null,
        followers: 0,
        createdAt: new Date().toISOString()
      };
      db.users.unshift(user);
      addAudit(db, user.email, "USER_GOOGLE_SIGNUP", `Signed up via Google as "${user.channelName}"`);
    } else if (user.archived) {
      return res.status(403).json({
        error: `Account for "${user.channelName}" is archived and locked from sign-in.`
      });
    } else if (user.suspended) {
      return res.status(403).json({
        error: `Channel "${user.channelName}" is suspended (${user.suspendedReason || "Admin Strike"}).`
      });
    } else if (!user.avatarUrl && googleProfile.picture) {
      user.avatarUrl = googleProfile.picture;
    }

    saveDb(db);
    const session = issueUserSession(user);
    return res.json({
      success: true,
      token: session.token,
      expiresAt: session.expiresAt,
      user: sanitizeUser(user)
    });
  } catch (err) {
    return res.status(401).json({
      error: err?.message || "Google sign-in failed."
    });
  }
});

app.post("/api/frontend/users/login", (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");

  if (!email || !password) {
    return res.status(400).json({ error: "Email and password are required." });
  }

  const db = loadDb();
  const user = db.users.find((u) => u.email.toLowerCase() === email);

  if (!user || !verifyPassword(password, user.passwordHash)) {
    return res.status(401).json({ error: "Invalid email or password." });
  }

  if (user.archived) {
    return res.status(403).json({
      error: `Account for "${user.channelName}" is archived and locked from sign-in.`
    });
  }

  if (user.suspended) {
    return res.status(403).json({
      error: `Channel "${user.channelName}" is suspended (${user.suspendedReason || "Admin Strike"}).`
    });
  }

  const session = issueUserSession(user);
  return res.json({
    success: true,
    token: session.token,
    expiresAt: session.expiresAt,
    user: sanitizeUser(user)
  });
});

app.post("/api/frontend/users/register", (req, res) => {
  const name = String(req.body.name || "").trim();
  const channelName = String(req.body.channelName || name).trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");

  if (!name || !email || password.length < 6) {
    return res.status(400).json({
      error: "Name, email, and a password of at least 6 characters are required."
    });
  }

  const db = loadDb();
  const existing = db.users.find((u) => u.email.toLowerCase() === email);
  if (existing) {
    return res.status(409).json({
      error: "An account with this email already exists. Switch to Manual Login."
    });
  }

  const user = {
    id: "usr_" + crypto.randomBytes(4).toString("hex"),
    name,
    channelName: channelName || name,
    email,
    passwordHash: hashPassword(password),
    authProvider: "manual",
    bio: "Creator on MONTUNE",
    avatarUrl: "",
    likedMediaIds: [],
    watchHistory: [],
    points: 0,
    claimedPoints: 0,
    settings: { autoplay: true, spatialSonic: true, privateLikes: false },
    role: "creator",
    isVip: false,
    vipTier: "",
    vipSince: null,
    strikes: 0,
    suspended: false,
    suspendedReason: "",
    archived: false,
    archivedAt: null,
    followers: 0,
    createdAt: new Date().toISOString()
  };

  db.users.unshift(user);
  addAudit(db, user.email, "USER_REGISTER", `Registered manual account "${user.channelName}"`);
  saveDb(db);

  const session = issueUserSession(user);
  return res.status(201).json({
    success: true,
    token: session.token,
    expiresAt: session.expiresAt,
    user: sanitizeUser(user)
  });
});

app.get("/api/frontend/users/me", requireUserAuth, (req, res) => {
  return res.json({ user: sanitizeUser(req.authUser) });
});

app.post("/api/frontend/users/logout", (req, res) => {
  const token = extractBearerToken(req);
  if (token) revokedTokens.add(token);
  res.json({ success: true });
});

app.post("/api/frontend/users/profile", requireUserAuth, upload.single("avatarFile"), (req, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.authUser.id);
  if (!user) return res.status(404).json({ error: "User not found." });

  if (req.body.name !== undefined && String(req.body.name).trim()) {
    user.name = String(req.body.name).trim();
  }
  if (req.body.channelName !== undefined && String(req.body.channelName).trim()) {
    user.channelName = String(req.body.channelName).trim();
  }
  if (req.body.bio !== undefined) {
    user.bio = String(req.body.bio).trim();
  }

  user.settings = {
    autoplay:
      req.body.autoplay !== undefined
        ? req.body.autoplay === true || req.body.autoplay === "true"
        : user.settings?.autoplay ?? true,
    spatialSonic:
      req.body.spatialSonic !== undefined
        ? req.body.spatialSonic === true || req.body.spatialSonic === "true"
        : user.settings?.spatialSonic ?? true,
    privateLikes:
      req.body.privateLikes !== undefined
        ? req.body.privateLikes === true || req.body.privateLikes === "true"
        : user.settings?.privateLikes ?? false
  };

  if (req.body.isVip !== undefined) {
    const wantsVip = req.body.isVip === true || req.body.isVip === "true";
    user.isVip = wantsVip;
    if (wantsVip && !user.vipTier) {
      user.vipTier = "VIP CREATOR";
      user.vipSince = user.vipSince || new Date().toISOString();
    } else if (!wantsVip) {
      user.vipTier = "";
    }
  }

  if (req.file) {
    user.avatarUrl = `/uploads/${req.file.filename}`;
  }

  db.media.forEach((m) => {
    if (m.uploaderEmail === user.email) {
      m.channelName = user.channelName;
    }
  });

  addAudit(db, user.email, "USER_PROFILE_UPDATED", `Updated profile/settings for "${user.channelName}"`);
  saveDb(db);

  return res.json({ success: true, user: sanitizeUser(user) });
});

// ============================================================================
// WATCH HISTORY ENDPOINTS
// ============================================================================
app.post("/api/frontend/history", requireUserAuth, (req, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.authUser.id);
  if (!user) return res.status(404).json({ error: "User not found." });

  const mediaId = String(req.body.mediaId || "").trim();
  const kind = String(req.body.kind || "media").trim();
  const title = String(req.body.title || "").trim();
  const channelName = String(req.body.channelName || "").trim();
  const mediaUrl = String(req.body.mediaUrl || "").trim();
  const progressSeconds = Number(req.body.progressSeconds || 0);

  if (!mediaId && !title) {
    return res.status(400).json({ error: "mediaId or title is required." });
  }

  let resolvedTitle = title;
  let resolvedChannel = channelName;
  let resolvedUrl = mediaUrl;
  let resolvedType = kind;

  if (mediaId) {
    const mediaItem = db.media.find((m) => m.id === mediaId);
    if (mediaItem) {
      mediaItem.views = Number(mediaItem.views || 0) + 1;
      resolvedTitle = resolvedTitle || mediaItem.title;
      resolvedChannel = resolvedChannel || mediaItem.channelName || mediaItem.uploaderName || "Creator";
      resolvedUrl = resolvedUrl || mediaItem.mediaUrl || "";
      resolvedType = mediaItem.type || kind;
    }
  }

  user.watchHistory = Array.isArray(user.watchHistory) ? user.watchHistory : [];
  user.watchHistory = user.watchHistory.filter(
    (entry) => !(entry.mediaId && mediaId && entry.mediaId === mediaId)
  );

  user.watchHistory.unshift({
    id: "hist_" + crypto.randomBytes(4).toString("hex"),
    mediaId,
    kind: resolvedType,
    title: resolvedTitle || "Untitled Release",
    channelName: resolvedChannel || "Creator",
    mediaUrl: resolvedUrl,
    progressSeconds: Number.isFinite(progressSeconds) ? Math.max(0, Math.floor(progressSeconds)) : 0,
    watchedAt: new Date().toISOString()
  });

  if (user.watchHistory.length > 100) {
    user.watchHistory = user.watchHistory.slice(0, 100);
  }

  saveDb(db);
  return res.json({
    success: true,
    watchHistory: user.watchHistory
  });
});

app.get("/api/frontend/history", requireUserAuth, (req, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.authUser.id);
  if (!user) return res.status(404).json({ error: "User not found." });

  return res.json({
    watchHistory: Array.isArray(user.watchHistory) ? user.watchHistory : []
  });
});

app.delete("/api/frontend/history", requireUserAuth, (req, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.authUser.id);
  if (!user) return res.status(404).json({ error: "User not found." });

  user.watchHistory = [];
  saveDb(db);
  return res.json({ success: true, watchHistory: [] });
});

// ============================================================================
// POINTS SYSTEM (WATCH AD = 40 PTS, TASK = 50 PTS, VIP EXCHANGE = 250 PTS)
// ============================================================================
app.post("/api/frontend/points/watch-ad", requireUserAuth, (req, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.authUser.id);
  if (!user) return res.status(404).json({ error: "User not found." });

  const adTitle = String(req.body.adTitle || "Sponsored Ad").trim();
  user.points = Number(user.points || 0) + 40;
  user.claimedPoints = Number(user.claimedPoints || 0);

  addAudit(db, user.email, "POINTS_AD_EARNED", `Earned 40 points for watching "${adTitle}"`);
  saveDb(db);

  return res.json({
    success: true,
    earned: 40,
    points: user.points,
    claimedPoints: user.claimedPoints,
    isVip: Boolean(user.isVip),
    user: sanitizeUser(user)
  });
});

app.post("/api/frontend/points/complete-task", requireUserAuth, (req, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.authUser.id);
  if (!user) return res.status(404).json({ error: "User not found." });

  const taskName = String(req.body.taskName || "Creator Task").trim();
  user.points = Number(user.points || 0) + 50;
  user.claimedPoints = Number(user.claimedPoints || 0);

  addAudit(db, user.email, "POINTS_TASK_EARNED", `Earned 50 points for completing "${taskName}"`);
  saveDb(db);

  return res.json({
    success: true,
    earned: 50,
    points: user.points,
    claimedPoints: user.claimedPoints,
    isVip: Boolean(user.isVip),
    user: sanitizeUser(user)
  });
});

app.post("/api/frontend/points/redeem-vip", requireUserAuth, (req, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.authUser.id);
  if (!user) return res.status(404).json({ error: "User not found." });

  const currentPoints = Number(user.points || 0);
  if (currentPoints < 250) {
    return res.status(400).json({
      error: `You need 250 points to claim VIP membership. Current balance: ${currentPoints} points.`
    });
  }

  user.points = currentPoints - 250;
  user.claimedPoints = Number(user.claimedPoints || 0) + 250;
  user.isVip = true;
  if (!user.vipTier) {
    user.vipTier = "VIP CREATOR";
  }
  if (!user.vipSince) {
    user.vipSince = new Date().toISOString();
  }

  addAudit(
    db,
    user.email,
    "VIP_REDEEMED_WITH_POINTS",
    `Exchanged 250 points for VIP membership (Total claimed: ${user.claimedPoints})`
  );
  saveDb(db);

  return res.json({
    success: true,
    redeemedPoints: 250,
    points: user.points,
    claimedPoints: user.claimedPoints,
    isVip: Boolean(user.isVip),
    vipTier: user.vipTier,
    user: sanitizeUser(user)
  });
});

// ============================================================================
// FRONTEND FEED, UPLOAD, LIKES & VIP DIRECTORY
// ============================================================================
app.get("/api/frontend/feed", requireUserAuth, (_req, res) => {
  const db = loadDb();
  const visibleMedia = db.media.filter((m) => !m.hiddenByAdmin);
  const creators = db.users
    .filter((u) => !u.archived)
    .map((u) => ({
      id: u.id,
      name: u.name,
      channelName: u.channelName,
      email: u.email,
      avatarUrl: u.avatarUrl || "",
      isVip: Boolean(u.isVip),
      vipTier: u.vipTier || "",
      strikes: Number(u.strikes || 0),
      suspended: Boolean(u.suspended),
      suspendedReason: u.suspendedReason || "",
      followers: Number(u.followers || 0)
    }));
  res.json({ media: visibleMedia, creators });
});

app.post("/api/frontend/media", requireUserAuth, upload.single("mediaFile"), (req, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.authUser.id);
  if (!user) return res.status(404).json({ error: "User not found." });

  if (user.suspended || user.archived) {
    return res.status(403).json({
      error: `Channel "${user.channelName}" is suspended (${user.suspendedReason || "Admin Strike"}).`
    });
  }

  const title = String(req.body.title || "").trim();
  const description = String(req.body.description || "").trim();
  const rawType = String(req.body.type || "auto").trim().toLowerCase();
  const durationSeconds = Number(req.body.durationSeconds || 30);

  if (!title) return res.status(400).json({ error: "Title is required." });
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return res.status(400).json({ error: "Duration must be greater than 0 seconds." });
  }
  if (durationSeconds > 7200) {
    return res.status(400).json({ error: "Video duration cannot exceed 2 hours (7200 seconds)." });
  }

  let resolvedType = rawType;
  if (rawType === "auto") {
    resolvedType = durationSeconds < 90 ? "short" : "video";
  }
  if (resolvedType === "short" && durationSeconds >= 90) {
    return res.status(400).json({ error: "Pulse Shorts must be shorter than 90 seconds." });
  }
  if (!["video", "short", "music"].includes(resolvedType)) {
    resolvedType = "video";
  }

  const newItem = {
    id: "med_" + crypto.randomBytes(4).toString("hex"),
    title,
    description,
    type: resolvedType,
    durationSeconds,
    mediaUrl: req.file ? `/uploads/${req.file.filename}` : "",
    uploaderName: user.name,
    channelName: user.channelName,
    uploaderEmail: user.email,
    views: 0,
    likes: 0,
    hiddenByAdmin: false,
    createdAt: new Date().toISOString()
  };

  db.media.unshift(newItem);
  addAudit(db, user.email, "MEDIA_PUBLISHED", `Published ${resolvedType} "${title}" (${durationSeconds}s)`);
  saveDb(db);

  res.status(201).json({ success: true, media: newItem });
});

app.post("/api/frontend/media/:id/like", requireUserAuth, (req, res) => {
  const db = loadDb();
  const item = db.media.find((m) => m.id === req.params.id);
  if (!item) return res.status(404).json({ error: "Media item not found." });

  const user = db.users.find((u) => u.id === req.authUser.id);
  let likedMediaIds = Array.isArray(user?.likedMediaIds) ? [...user.likedMediaIds] : [];
  const alreadyLiked = likedMediaIds.includes(item.id);

  if (alreadyLiked) {
    likedMediaIds = likedMediaIds.filter((id) => id !== item.id);
    item.likes = Math.max(0, Number(item.likes || 0) - 1);
  } else {
    likedMediaIds.push(item.id);
    item.likes = Number(item.likes || 0) + 1;
  }

  if (user) {
    user.likedMediaIds = likedMediaIds;
  }

  saveDb(db);
  res.json({
    success: true,
    likes: item.likes,
    liked: !alreadyLiked,
    likedMediaIds
  });
});

app.get("/api/vip/members", requireUserAuth, (_req, res) => {
  const db = loadDb();
  const vipMembers = db.users
    .filter((u) => u.isVip && !u.archived)
    .map((u) => ({
      id: u.id,
      name: u.name,
      channelName: u.channelName,
      email: u.email,
      vipTier: u.vipTier || "VIP CREATOR",
      vipSince: u.vipSince || u.createdAt,
      suspended: Boolean(u.suspended),
      uploadsCount: db.media.filter((m) => m.uploaderEmail === u.email && !m.hiddenByAdmin).length
    }));
  res.json({ vipMembers });
});

// ============================================================================
// LIVE STREAMS & WEBRTC SIGNALING ENDPOINTS
// ============================================================================
app.get("/api/frontend/live", requireUserAuth, (_req, res) => {
  const db = loadDb();
  const activeStreams = db.liveStreams
    .filter((s) => s.status === "live")
    .map((s) => {
      const room = liveWebRtcRooms.get(s.id);
      const viewerCount = room ? 1 + room.viewers.size : Number(s.viewers || 1);
      return {
        ...s,
        viewers: viewerCount,
        hasHostOffer: Boolean(room && room.hostOffer)
      };
    });
  res.json({ streams: activeStreams });
});

app.post("/api/frontend/live/start", requireUserAuth, (req, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.authUser.id);
  if (!user) return res.status(404).json({ error: "User not found." });

  if (user.suspended || user.archived) {
    return res.status(403).json({
      error: `Channel "${user.channelName}" is suspended and cannot go live.`
    });
  }

  db.liveStreams.forEach((s) => {
    if (s.hostEmail === user.email && s.status === "live") {
      s.status = "ended";
      s.endedAt = new Date().toISOString();
      liveWebRtcRooms.delete(s.id);
    }
  });

  const title = String(req.body.title || `${user.channelName} Live Broadcast`).trim();
  const category = String(req.body.category || "Live Broadcast").trim();

  const streamId = "live_" + crypto.randomBytes(4).toString("hex");
  const stream = {
    id: streamId,
    title,
    category,
    hostName: user.name,
    channelName: user.channelName,
    hostEmail: user.email,
    isVip: Boolean(user.isVip),
    status: "live",
    viewers: 1,
    likes: 0,
    chat: [
      {
        id: "msg_" + crypto.randomBytes(3).toString("hex"),
        author: "MONTUNE Live",
        text: `${user.channelName} started "${title}"`,
        createdAt: new Date().toISOString()
      }
    ],
    startedAt: new Date().toISOString()
  };

  liveWebRtcRooms.set(streamId, {
    hostOffer: null,
    offerVersion: 0,
    hostCandidates: [],
    lastHostHeartbeat: Date.now(),
    viewers: new Map()
  });

  db.liveStreams.unshift(stream);
  addAudit(db, user.email, "LIVE_STREAM_STARTED", `Started live stream "${title}" (${streamId})`);
  saveDb(db);

  res.status(201).json({ success: true, stream });
});

app.post("/api/frontend/live/:id/signal/host-offer", requireUserAuth, (req, res) => {
  const room = getOrCreateRoom(req.params.id);
  room.hostOffer = req.body.offer;
  room.offerVersion = (room.offerVersion || 0) + 1;
  room.hostCandidates = [];
  for (const [, vEntry] of room.viewers.entries()) {
    vEntry.answer = null;
    vEntry.viewerCandidates = [];
    vEntry.hostToViewerCandidates = [];
  }
  res.json({ success: true, offerVersion: room.offerVersion });
});

app.post("/api/frontend/live/:id/signal/host-to-viewer-candidate", requireUserAuth, (req, res) => {
  const room = getOrCreateRoom(req.params.id);
  const viewerId = String(req.body.viewerId || "").trim();
  const cand = req.body.candidate;
  if (!cand) return res.json({ success: true });

  const alreadyInRoom = room.hostCandidates.some(
    (c) => JSON.stringify(c) === JSON.stringify(cand)
  );
  if (!alreadyInRoom) {
    room.hostCandidates.push(cand);
  }

  if (viewerId && room.viewers.has(viewerId)) {
    const vEntry = room.viewers.get(viewerId);
    vEntry.hostToViewerCandidates.push(cand);
  } else {
    for (const [, vEntry] of room.viewers.entries()) {
      vEntry.hostToViewerCandidates.push(cand);
    }
  }
  res.json({ success: true });
});

app.get("/api/frontend/live/:id/signal/host-poll", requireUserAuth, (req, res) => {
  const room = getOrCreateRoom(req.params.id);
  const viewersPayload = [];
  for (const [viewerId, vEntry] of room.viewers.entries()) {
    viewersPayload.push({
      viewerId,
      answer: vEntry.answer || null,
      viewerCandidates: vEntry.viewerCandidates.splice(0, vEntry.viewerCandidates.length)
    });
  }
  res.json({ viewers: viewersPayload });
});

app.post("/api/frontend/live/:id/signal/viewer-join", requireUserAuth, (req, res) => {
  const room = getOrCreateRoom(req.params.id);
  const viewerId = String(req.body.viewerId || "").trim();
  if (!viewerId) return res.status(400).json({ error: "viewerId required" });

  if (!room.viewers.has(viewerId)) {
    room.viewers.set(viewerId, {
      answer: null,
      viewerCandidates: [],
      hostToViewerCandidates: [...room.hostCandidates]
    });
  }

  res.json({
    success: true,
    hostOffer: room.hostOffer,
    offerVersion: room.offerVersion || 1,
    hostCandidates: room.hostCandidates
  });
});

app.post("/api/frontend/live/:id/signal/viewer-answer", requireUserAuth, (req, res) => {
  const room = getOrCreateRoom(req.params.id);
  const viewerId = String(req.body.viewerId || "").trim();
  let vEntry = room.viewers.get(viewerId);
  if (!vEntry && viewerId) {
    vEntry = {
      answer: null,
      viewerCandidates: [],
      hostToViewerCandidates: [...room.hostCandidates]
    };
    room.viewers.set(viewerId, vEntry);
  }
  if (vEntry && req.body.answer) {
    vEntry.answer = req.body.answer;
  }
  res.json({ success: true });
});

app.post("/api/frontend/live/:id/signal/viewer-candidate", requireUserAuth, (req, res) => {
  const room = getOrCreateRoom(req.params.id);
  const viewerId = String(req.body.viewerId || "").trim();
  let vEntry = room.viewers.get(viewerId);
  if (!vEntry && viewerId) {
    vEntry = {
      answer: null,
      viewerCandidates: [],
      hostToViewerCandidates: [...room.hostCandidates]
    };
    room.viewers.set(viewerId, vEntry);
  }
  if (vEntry && req.body.candidate) {
    vEntry.viewerCandidates.push(req.body.candidate);
  }
  res.json({ success: true });
});

app.get("/api/frontend/live/:id/signal/viewer-poll", requireUserAuth, (req, res) => {
  const room = getOrCreateRoom(req.params.id);
  const viewerId = String(req.query.viewerId || "").trim();
  const vEntry = room.viewers.get(viewerId);
  const candidates = vEntry
    ? vEntry.hostToViewerCandidates.splice(0, vEntry.hostToViewerCandidates.length)
    : [...room.hostCandidates];
  res.json({
    candidates,
    hostOffer: room.hostOffer,
    offerVersion: room.offerVersion || 1,
    hostCandidates: room.hostCandidates
  });
});

app.post("/api/frontend/live/:id/react", requireUserAuth, (req, res) => {
  const db = loadDb();
  const stream = db.liveStreams.find((s) => s.id === req.params.id);
  if (!stream) return res.status(404).json({ error: "Live stream not found." });
  stream.likes = Number(stream.likes || 0) + 1;
  saveDb(db);
  res.json({ success: true, likes: stream.likes });
});

app.post("/api/frontend/live/:id/chat", requireUserAuth, (req, res) => {
  const db = loadDb();
  const stream = db.liveStreams.find((s) => s.id === req.params.id);
  if (!stream) return res.status(404).json({ error: "Live stream not found." });

  const text = String(req.body.text || "").trim();
  if (!text) return res.status(400).json({ error: "Message text cannot be empty." });

  const author = req.authUser.channelName || req.authUser.name || "Creator";

  stream.chat = Array.isArray(stream.chat) ? stream.chat : [];
  stream.chat.push({
    id: "msg_" + crypto.randomBytes(3).toString("hex"),
    author,
    text,
    createdAt: new Date().toISOString()
  });
  if (stream.chat.length > 120) {
    stream.chat = stream.chat.slice(-120);
  }
  saveDb(db);
  res.json({ success: true, chat: stream.chat });
});

app.post("/api/frontend/live/:id/end", requireUserAuth, (req, res) => {
  const db = loadDb();
  const stream = db.liveStreams.find((s) => s.id === req.params.id);
  if (!stream) return res.status(404).json({ error: "Live stream not found." });

  if (stream.hostEmail !== req.authUser.email) {
    return res.status(403).json({
      error: "Only the stream host can end this broadcast."
    });
  }

  stream.status = "ended";
  stream.endedAt = new Date().toISOString();
  liveWebRtcRooms.delete(stream.id);
  addAudit(db, req.authUser.email, "LIVE_STREAM_ENDED", `Ended live stream "${stream.title}"`);
  saveDb(db);
  res.json({ success: true });
});

// ============================================================================
// ADMIN EXECUTIVE CONSOLE ENDPOINTS (PROTECTED BY GMAIL OTP TOKEN)
// ============================================================================
app.get("/api/admin/overview", requireAdminAuth, (_req, res) => {
  const db = loadDb();
  const totalViews = db.media.reduce((sum, m) => sum + Number(m.views || 0), 0);
  const totalLikes = db.media.reduce((sum, m) => sum + Number(m.likes || 0), 0);
  const vipCount = db.users.filter((u) => u.isVip && !u.archived).length;
  const suspendedCount = db.users.filter((u) => u.suspended).length;
  const activeLiveCount = db.liveStreams.filter((s) => s.status === "live").length;

  res.json({
    adminEmail: ADMIN_GMAIL_EMAIL,
    dataDir: DATA_DIR,
    stats: {
      totalUsers: db.users.length,
      totalMedia: db.media.length,
      totalViews,
      totalLikes,
      vipCount,
      suspendedCount,
      activeLiveCount
    },
    users: db.users.map(sanitizeUser),
    media: db.media,
    liveStreams: db.liveStreams,
    auditLogs: db.auditLogs
  });
});

app.post("/api/admin/users/:id/strike", requireAdminAuth, (req, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: "User not found." });

  const reason = String(req.body.reason || "Policy violation strike by Admin").trim();
  user.strikes = Number(user.strikes || 0) + 1;
  if (user.strikes >= 3) {
    user.suspended = true;
    user.suspendedReason = reason;
  }

  addAudit(
    db,
    ADMIN_GMAIL_EMAIL,
    "ADMIN_STRIKE_ISSUED",
    `Strike #${user.strikes} on "${user.channelName}" (${user.email}): ${reason}`
  );
  saveDb(db);
  res.json({ success: true, user: sanitizeUser(user) });
});

app.post("/api/admin/users/:id/suspend", requireAdminAuth, (req, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: "User not found." });

  const suspend = Boolean(req.body.suspend);
  const reason = String(req.body.reason || "Suspended by Admin").trim();
  user.suspended = suspend;
  user.suspendedReason = suspend ? reason : "";
  if (!suspend && user.strikes >= 3) {
    user.strikes = 2;
  }

  addAudit(
    db,
    ADMIN_GMAIL_EMAIL,
    suspend ? "ADMIN_CHANNEL_SUSPENDED" : "ADMIN_CHANNEL_RESTORED",
    `${suspend ? "Suspended" : "Restored"} "${user.channelName}" (${user.email}) — ${reason}`
  );
  saveDb(db);
  res.json({ success: true, user: sanitizeUser(user) });
});

app.post("/api/admin/users/:id/vip", requireAdminAuth, (req, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: "User not found." });

  const isVip = Boolean(req.body.isVip);
  const tier = String(req.body.vipTier || "VIP CREATOR").trim();
  user.isVip = isVip;
  user.vipTier = isVip ? tier : "";
  if (isVip && !user.vipSince) {
    user.vipSince = new Date().toISOString();
  }

  addAudit(
    db,
    ADMIN_GMAIL_EMAIL,
    isVip ? "ADMIN_VIP_GRANTED" : "ADMIN_VIP_REVOKED",
    `${isVip ? `Granted ${tier}` : "Revoked VIP"} for "${user.channelName}" (${user.email})`
  );
  saveDb(db);
  res.json({ success: true, user: sanitizeUser(user) });
});

// Archive & lock user record instead of permanently deleting user data
app.delete("/api/admin/users/:id", requireAdminAuth, (req, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: "User not found." });

  user.archived = true;
  user.archivedAt = new Date().toISOString();
  user.suspended = true;
  user.suspendedReason = user.suspendedReason || "Archived & protected from deletion by Admin";

  addAudit(
    db,
    ADMIN_GMAIL_EMAIL,
    "ADMIN_USER_ARCHIVED",
    `Archived and preserved user record for "${user.channelName}" (${user.email})`
  );
  saveDb(db);
  res.json({
    success: true,
    archived: true,
    message: "User record is protected and archived rather than permanently deleted.",
    user: sanitizeUser(user)
  });
});

app.post("/api/admin/media/:id/visibility", requireAdminAuth, (req, res) => {
  const db = loadDb();
  const item = db.media.find((m) => m.id === req.params.id);
  if (!item) return res.status(404).json({ error: "Media item not found." });

  item.hiddenByAdmin = Boolean(req.body.hidden);
  addAudit(
    db,
    ADMIN_GMAIL_EMAIL,
    item.hiddenByAdmin ? "ADMIN_MEDIA_HIDDEN" : "ADMIN_MEDIA_RESTORED",
    `${item.hiddenByAdmin ? "Hid" : "Restored"} "${item.title}"`
  );
  saveDb(db);
  res.json({ success: true, media: item });
});

app.delete("/api/media/:id", requireUserAuth, (req, res) => {
  const db = loadDb();
  const idx = db.media.findIndex((m) => m.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: "Media item not found." });

  const item = db.media[idx];
  if (item.uploaderEmail !== req.authUser.email) {
    return res.status(403).json({
      error: "Only the original uploader can remove this release."
    });
  }

  db.media.splice(idx, 1);
  if (item.mediaUrl && item.mediaUrl.startsWith("/uploads/")) {
    const filePath = path.join(UPLOAD_DIR, path.basename(item.mediaUrl));
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
      } catch (_) {}
    }
  }

  addAudit(db, req.authUser.email, "MEDIA_DELETED_BY_OWNER", `Removed "${item.title}"`);
  saveDb(db);
  res.json({ success: true });
});

app.delete("/api/admin/media/:id", requireAdminAuth, (req, res) => {
  const db = loadDb();
  const idx = db.media.findIndex((m) => m.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: "Media item not found." });

  const [removed] = db.media.splice(idx, 1);
  if (removed.mediaUrl && removed.mediaUrl.startsWith("/uploads/")) {
    const filePath = path.join(UPLOAD_DIR, path.basename(removed.mediaUrl));
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
      } catch (_) {}
    }
  }

  addAudit(db, ADMIN_GMAIL_EMAIL, "ADMIN_MEDIA_DELETED", `Permanently deleted "${removed.title}"`);
  saveDb(db);
  res.json({ success: true });
});

app.post("/api/admin/live/:id/terminate", requireAdminAuth, (req, res) => {
  const db = loadDb();
  const stream = db.liveStreams.find((s) => s.id === req.params.id);
  if (!stream) return res.status(404).json({ error: "Live stream not found." });

  stream.status = "terminated";
  stream.endedAt = new Date().toISOString();
  liveWebRtcRooms.delete(stream.id);
  addAudit(db, ADMIN_GMAIL_EMAIL, "ADMIN_LIVE_TERMINATED", `Terminated live stream "${stream.title}"`);
  saveDb(db);
  res.json({ success: true });
});

app.get("/", (_req, res) => {
  const adminHtml = path.join(ROOT_DIR, "index.html");
  if (fs.existsSync(adminHtml)) {
    return res.sendFile(adminHtml);
  }
  const altAdminHtml = path.join(ROOT_DIR, "..", "index.html");
  if (fs.existsSync(altAdminHtml)) {
    return res.sendFile(altAdminHtml);
  }
  res.status(200).send("MONTUNE Backend Server is running.");
});

// Return JSON 404 for unmatched /api/* routes instead of HTML
app.use("/api", (req, res) => {
  res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
});

app.use((err, _req, res, _next) => {
  if (err && err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ error: "File exceeds the 2 GB upload limit." });
  }
  res.status(500).json({ error: err?.message || "Internal server error." });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`MONTUNE Backend Server listening on port ${PORT}`);
  console.log(`Data Directory: ${DATA_DIR}`);
  console.log(`Permanent Gmail OTP Admin Target: ${ADMIN_GMAIL_EMAIL}`);
});