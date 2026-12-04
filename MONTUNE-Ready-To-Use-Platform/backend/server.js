const express = require("express");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

const frontendDir = path.join(__dirname, "..", "frontend");
const dataDir = path.join(__dirname, "data");
const dbPath = path.join(dataDir, "montune-db.json");

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

function readDb() {
  try {
    if (!fs.existsSync(dbPath)) {
      const initial = { users: [], uploads: [], follows: [] };
      fs.writeFileSync(dbPath, JSON.stringify(initial, null, 2));
      return initial;
    }
    const parsed = JSON.parse(fs.readFileSync(dbPath, "utf8"));
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      uploads: Array.isArray(parsed.uploads) ? parsed.uploads : [],
      follows: Array.isArray(parsed.follows) ? parsed.follows : []
    };
  } catch {
    return { users: [], uploads: [], follows: [] };
  }
}

function writeDb(db) {
  fs.writeFileSync(dbPath, JSON.stringify(db, null, 2));
}

app.use("/frontend", express.static(frontendDir));

app.get("/admin", (_req, res) => {
  res.sendFile(path.join(frontendDir, "admin.html"));
});

app.get("/vip", (_req, res) => {
  res.sendFile(path.join(frontendDir, "vip.html"));
});

// Full real platform state (users/channels, uploads, follows)
app.get("/api/state", (_req, res) => {
  res.json(readDb());
});

// Create or update a real MONTUNE user channel
app.post("/api/users", (req, res) => {
  const { id, name, handle, bio } = req.body || {};
  if (!name || !handle) {
    return res.status(400).json({ error: "Name and @handle are required" });
  }

  const db = readDb();
  const cleanHandle = handle.startsWith("@") ? handle : `@${handle}`;
  let user =
    (id && db.users.find((u) => u.id === id)) ||
    db.users.find((u) => u.handle.toLowerCase() === cleanHandle.toLowerCase());

  if (user) {
    user.name = String(name).trim();
    user.handle = cleanHandle.trim();
    user.bio = String(bio || "").trim();
  } else {
    user = {
      id: "usr_" + Date.now(),
      name: String(name).trim(),
      handle: cleanHandle.trim(),
      bio: String(bio || "").trim(),
      createdAt: new Date().toISOString()
    };
    db.users.push(user);
  }

  writeDb(db);
  res.json({ user, users: db.users });
});

// Toggle follow between two real MONTUNE users
app.post("/api/follow", (req, res) => {
  const { followerId, targetUserId } = req.body || {};
  if (!followerId || !targetUserId || followerId === targetUserId) {
    return res.status(400).json({ error: "Valid followerId and targetUserId required" });
  }

  const db = readDb();
  const idx = db.follows.findIndex(
    (f) => f.followerId === followerId && f.targetUserId === targetUserId
  );

  if (idx >= 0) {
    db.follows.splice(idx, 1);
  } else {
    db.follows.push({ followerId, targetUserId, createdAt: new Date().toISOString() });
  }

  writeDb(db);
  res.json({ follows: db.follows });
});

// Publish a real upload to a user's channel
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
    duration: String(duration || "03:00").trim(),
    mediaUrl: String(mediaUrl || "").trim(),
    description: String(description || "").trim(),
    views: 0,
    createdAt: new Date().toISOString()
  };

  db.uploads.unshift(item);
  writeDb(db);
  res.status(201).json({ item, uploads: db.uploads });
});

// Increment view count
app.post("/api/uploads/:id/view", (req, res) => {
  const db = readDb();
  const item = db.uploads.find((u) => u.id === req.params.id);
  if (!item) return res.status(404).json({ error: "Not found" });
  item.views = (item.views || 0) + 1;
  writeDb(db);
  res.json(item);
});

// Delete upload
app.delete("/api/uploads/:id", (req, res) => {
  const db = readDb();
  db.uploads = db.uploads.filter((u) => u.id !== req.params.id);
  writeDb(db);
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
