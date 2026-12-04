const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_EMAIL = "devallajan@gmail.com";

app.use(express.json({ limit: "25mb" }));

const frontendDir = path.join(__dirname, "..", "frontend");
const dataDir = path.join(__dirname, "data");
const uploadsDir = path.join(__dirname, "uploads");
const dbPath = path.join(dataDir, "montune-db.json");

fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(uploadsDir, { recursive: true });

const defaultDb = {
  users: [],
  uploads: [],
  follows: [],
  watchLater: [],
  history: []
};

const otpStore = new Map();
const adminTokens = new Map();

function readDb() {
  try {
    if (!fs.existsSync(dbPath)) {
      fs.writeFileSync(dbPath, JSON.stringify(defaultDb, null, 2));
      return { ...defaultDb };
    }
    const parsed = JSON.parse(fs.readFileSync(dbPath, "utf8"));
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      uploads: Array.isArray(parsed.uploads) ? parsed.uploads : [],
      follows: Array.isArray(parsed.follows) ? parsed.follows : [],
      watchLater: Array.isArray(parsed.watchLater) ? parsed.watchLater : [],
      history: Array.isArray(parsed.history) ? parsed.history : []
    };
  } catch {
    return { ...defaultDb };
  }
}

function writeDb(db) {
  fs.writeFileSync(dbPath, JSON.stringify(db, null, 2));
}

function isValidAdmin(req) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token || !adminTokens.has(token)) return false;
  const session = adminTokens.get(token);
  if (Date.now() > session.expiresAt) {
    adminTokens.delete(token);
    return false;
  }
  return session.email === ADMIN_EMAIL;
}

app.use("/frontend", express.static(frontendDir));
app.use("/uploads", express.static(uploadsDir));

app.get("/backend.css", (_req, res) => res.sendFile(path.join(frontendDir, "backend.css")));
app.get("/style.css", (_req, res) => res.sendFile(path.join(frontendDir, "style.css")));
app.get("/script.js", (_req, res) => res.sendFile(path.join(frontendDir, "script.js")));

app.get("/admin", (_req, res) => {
  res.sendFile(path.join(frontendDir, "admin.html"));
});

app.get("/frontend", (_req, res) => {
  res.sendFile(path.join(frontendDir, "index.html"));
});

app.get("/", (_req, res) => {
  res.redirect("/frontend");
});

app.post("/api/admin/request-otp", (req, res) => {
  const email = String((req.body && req.body.email) || "").trim().toLowerCase();
  if (email !== ADMIN_EMAIL) {
    return res.status(403).json({
      error: "Access denied. Only devallajan@gmail.com is authorized for the Admin tab."
    });
  }

  const code = String(Math.floor(100000 + Math.random() * 900000));
  const expiresAt = Date.now() + 5 * 60 * 1000;
  otpStore.set(email, { code, expiresAt });

  console.log(`[MONTUNE ADMIN OTP] Sent to ${email}: ${code} (expires in 5 minutes)`);
  res.json({
    ok: true,
    message: `OTP dispatched to ${ADMIN_EMAIL}. Check server logs or use preview code below.`,
    devOtpPreview: code
  });
});

app.post("/api/admin/verify-otp", (req, res) => {
  const email = String((req.body && req.body.email) || "").trim().toLowerCase();
  const code = String((req.body && req.body.otp) || "").trim();

  if (email !== ADMIN_EMAIL) {
    return res.status(403).json({ error: "Unauthorized email for Admin access." });
  }

  const record = otpStore.get(email);
  if (!record || Date.now() > record.expiresAt) {
    return res.status(400).json({ error: "OTP expired or not requested. Request a new OTP." });
  }
  if (record.code !== code) {
    return res.status(401).json({ error: "Invalid OTP code." });
  }

  otpStore.delete(email);
  const token = crypto.randomBytes(24).toString("hex");
  adminTokens.set(token, { email, expiresAt: Date.now() + 24 * 60 * 60 * 1000 });

  res.json({ ok: true, token, adminEmail: email });
});

app.get("/api/admin/session", (req, res) => {
  res.json({ authorized: isValidAdmin(req), adminEmail: ADMIN_EMAIL });
});

app.get("/api/state", (_req, res) => {
  res.json(readDb());
});

app.post("/api/upload-file", express.raw({ type: "*/*", limit: "100mb" }), (req, res) => {
  if (!req.body || !req.body.length) {
    return res.status(400).json({ error: "Empty file payload" });
  }
  const rawName = decodeURIComponent(req.headers["x-file-name"] || "media.mp4");
  const safeBase = rawName.replace(/[^a-zA-Z0-9._-]/g, "_");
  const filename = `${Date.now()}_${safeBase}`;
  fs.writeFileSync(path.join(uploadsDir, filename), req.body);
  res.status(201).json({ url: `/uploads/${filename}` });
});

app.post("/api/users", (req, res) => {
  const { id, name, handle, role, accent, bio } = req.body || {};
  if (!name || !handle) {
    return res.status(400).json({ error: "Name and @handle are required" });
  }
  const cleanRole = role === "viewer" ? "viewer" : "creator";
  const db = readDb();
  const cleanHandle = handle.startsWith("@") ? handle.trim() : `@${handle.trim()}`;

  let user =
    (id && db.users.find((u) => u.id === id)) ||
    db.users.find((u) => u.handle.toLowerCase() === cleanHandle.toLowerCase());

  if (user) {
    user.name = String(name).trim();
    user.handle = cleanHandle;
    user.role = cleanRole;
    user.accent = String(accent || "aurora");
    user.bio = String(bio || "").trim();
  } else {
    user = {
      id: "usr_" + Date.now(),
      name: String(name).trim(),
      handle: cleanHandle,
      role: cleanRole,
      accent: String(accent || "aurora"),
      bio: String(bio || "").trim(),
      createdAt: new Date().toISOString()
    };
    db.users.push(user);
  }
  writeDb(db);
  res.json({ user, users: db.users });
});

app.post("/api/follow", (req, res) => {
  const { followerId, targetUserId } = req.body || {};
  if (!followerId || !targetUserId || followerId === targetUserId) {
    return res.status(400).json({ error: "Valid followerId and targetUserId required" });
  }
  const db = readDb();
  const idx = db.follows.findIndex(
    (f) => f.followerId === followerId && f.targetUserId === targetUserId
  );
  if (idx >= 0) db.follows.splice(idx, 1);
  else db.follows.push({ followerId, targetUserId, createdAt: new Date().toISOString() });
  writeDb(db);
  res.json({ follows: db.follows });
});

app.post("/api/uploads", (req, res) => {
  const { userId, title, category, duration, mediaUrl, description } = req.body || {};
  if (!userId || !title) {
    return res.status(400).json({ error: "userId and title are required" });
  }
  const db = readDb();
  const author = db.users.find((u) => u.id === String(userId));
  if (!author) {
    return res.status(404).json({ error: "Account not found" });
  }
  if (author.role === "viewer") {
    return res.status(403).json({
      error: "Manual Viewers can watch, follow, like, and comment, but only Creators can upload releases."
    });
  }

  const item = {
    id: "vid_" + Date.now(),
    userId: String(userId),
    title: String(title).trim(),
    category: String(category || "cinema"),
    duration: String(duration || "03:30").trim(),
    mediaUrl: String(mediaUrl || "").trim(),
    description: String(description || "").trim(),
    views: 0,
    likes: [],
    comments: [],
    createdAt: new Date().toISOString()
  };
  db.uploads.unshift(item);
  writeDb(db);
  res.status(201).json({ item, uploads: db.uploads });
});

app.post("/api/uploads/:id/view", (req, res) => {
  const db = readDb();
  const item = db.uploads.find((u) => u.id === req.params.id);
  if (!item) return res.status(404).json({ error: "Not found" });
  item.views = (item.views || 0) + 1;
  writeDb(db);
  res.json(item);
});

app.post("/api/uploads/:id/like", (req, res) => {
  const db = readDb();
  const item = db.uploads.find((u) => u.id === req.params.id);
  if (!item) return res.status(404).json({ error: "Not found" });
  const actor = String((req.body && req.body.actorId) || "manual-viewer");
  item.likes = Array.isArray(item.likes) ? item.likes : [];
  const idx = item.likes.indexOf(actor);
  if (idx >= 0) item.likes.splice(idx, 1);
  else item.likes.push(actor);
  writeDb(db);
  res.json(item);
});

app.post("/api/uploads/:id/comments", (req, res) => {
  const db = readDb();
  const item = db.uploads.find((u) => u.id === req.params.id);
  if (!item) return res.status(404).json({ error: "Not found" });
  const text = String((req.body && req.body.text) || "").trim();
  const author = String((req.body && req.body.author) || "Manual Viewer").trim();
  if (!text) return res.status(400).json({ error: "Comment text required" });
  item.comments = Array.isArray(item.comments) ? item.comments : [];
  item.comments.unshift({ id: "cmt_" + Date.now(), author, text, createdAt: new Date().toISOString() });
  writeDb(db);
  res.status(201).json(item);
});

app.post("/api/watch-later", (req, res) => {
  const uploadId = String((req.body && req.body.uploadId) || "");
  if (!uploadId) return res.status(400).json({ error: "uploadId required" });
  const db = readDb();
  const idx = db.watchLater.indexOf(uploadId);
  if (idx >= 0) db.watchLater.splice(idx, 1);
  else db.watchLater.unshift(uploadId);
  writeDb(db);
  res.json({ watchLater: db.watchLater });
});

app.post("/api/history", (req, res) => {
  const uploadId = String((req.body && req.body.uploadId) || "");
  if (!uploadId) return res.status(400).json({ error: "uploadId required" });
  const db = readDb();
  db.history = db.history.filter((id) => id !== uploadId);
  db.history.push(uploadId);
  if (db.history.length > 100) db.history = db.history.slice(-100);
  writeDb(db);
  res.json({ history: db.history });
});

app.delete("/api/admin/uploads/:id", (req, res) => {
  if (!isValidAdmin(req)) {
    return res.status(401).json({ error: "Admin OTP verification required." });
  }
  const db = readDb();
  db.uploads = db.uploads.filter((u) => u.id !== req.params.id);
  writeDb(db);
  res.json({ ok: true, uploads: db.uploads });
});

app.delete("/api/admin/users/:id", (req, res) => {
  if (!isValidAdmin(req)) {
    return res.status(401).json({ error: "Admin OTP verification required." });
  }
  const db = readDb();
  db.users = db.users.filter((u) => u.id !== req.params.id);
  db.follows = db.follows.filter((f) => f.followerId !== req.params.id && f.targetUserId !== req.params.id);
  writeDb(db);
  res.json({ ok: true, users: db.users });
});

app.post("/api/admin/reset", (req, res) => {
  if (!isValidAdmin(req)) {
    return res.status(401).json({ error: "Admin OTP verification required." });
  }
  writeDb({ ...defaultDb });
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`MONTUNE Frontend Tab : http://localhost:${PORT}/frontend`);
  console.log(`MONTUNE Admin Tab    : http://localhost:${PORT}/admin (OTP -> ${ADMIN_EMAIL})`);
});
