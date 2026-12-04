const express = require("express");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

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

app.use("/frontend", express.static(frontendDir));
app.use("/uploads", express.static(uploadsDir));

// Direct static fallbacks so stylesheets and scripts load reliably everywhere
app.get("/backend.css", (_req, res) => res.sendFile(path.join(frontendDir, "backend.css")));
app.get("/style.css", (_req, res) => res.sendFile(path.join(frontendDir, "style.css")));
app.get("/script.js", (_req, res) => res.sendFile(path.join(frontendDir, "script.js")));
app.get("/admin", (_req, res) => res.sendFile(path.join(frontendDir, "admin.html")));
app.get("/vip", (_req, res) => res.sendFile(path.join(frontendDir, "vip.html")));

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
  const { id, name, handle, accent, bio } = req.body || {};
  if (!name || !handle) {
    return res.status(400).json({ error: "Name and @handle are required" });
  }
  const db = readDb();
  const cleanHandle = handle.startsWith("@") ? handle.trim() : `@${handle.trim()}`;
  let user =
    (id && db.users.find((u) => u.id === id)) ||
    db.users.find((u) => u.handle.toLowerCase() === cleanHandle.toLowerCase());

  if (user) {
    user.name = String(name).trim();
    user.handle = cleanHandle;
    user.accent = String(accent || "indigo");
    user.bio = String(bio || "").trim();
  } else {
    user = {
      id: "usr_" + Date.now(),
      name: String(name).trim(),
      handle: cleanHandle,
      accent: String(accent || "indigo"),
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
  const actor = String((req.body && req.body.actorId) || "guest");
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
  const author = String((req.body && req.body.author) || "Viewer").trim();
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

app.delete("/api/uploads/:id", (req, res) => {
  const db = readDb();
  db.uploads = db.uploads.filter((u) => u.id !== req.params.id);
  writeDb(db);
  res.json({ ok: true });
});

app.post("/api/reset", (_req, res) => {
  writeDb({ ...defaultDb });
  res.json({ ok: true });
});

app.get("/", (_req, res) => {
  res.redirect("/frontend");
});

app.listen(PORT, () => {
  console.log(`MONTUNE Backend Console : http://localhost:${PORT}/admin`);
  console.log(`MONTUNE VIP Lounge      : http://localhost:${PORT}/vip`);
  console.log(`MONTUNE Frontend        : http://localhost:${PORT}/frontend`);
});
