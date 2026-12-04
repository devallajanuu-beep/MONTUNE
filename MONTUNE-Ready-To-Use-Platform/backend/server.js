const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

const frontendDir = path.join(__dirname, "..", "frontend");
app.use("/frontend", express.static(frontendDir));

app.get("/admin", (_req, res) => {
  res.sendFile(path.join(frontendDir, "admin.html"));
});

app.get("/vip", (_req, res) => {
  res.sendFile(path.join(frontendDir, "vip.html"));
});

const channels = [
  {
    id: "ch_arjun",
    name: "Arjun Cinema Studio",
    handle: "@arjuncinema",
    bio: "Indie short films, 4K visual stories & soundscapes on MONTUNE.",
    bannerGradient: "linear-gradient(120deg, #ff3b5c, #6c5ce7)",
    followers: 1420
  },
  {
    id: "ch_meera",
    name: "Meera Sonic Lab",
    handle: "@meerasonic",
    bio: "Spatial audio tracks, synth sessions & late-night beats.",
    bannerGradient: "linear-gradient(120deg, #00b894, #0984e3)",
    followers: 980
  },
  {
    id: "ch_pulse",
    name: "Pulse Daily Clips",
    handle: "@pulsedaily",
    bio: "Fast vertical Pulse Shorts under 90 seconds every day.",
    bannerGradient: "linear-gradient(120deg, #e17055, #d63031)",
    followers: 2310
  }
];

let uploads = [
  {
    id: "vid_1",
    title: "Midnight Monsoon in Hyderabad (4K Cinema)",
    category: "cinema",
    duration: "14:22",
    views: 4820,
    channelId: "ch_arjun",
    description: "Shot across old city streets with ambient rain audio."
  },
  {
    id: "vid_2",
    title: "Analog Synth Rain Session",
    category: "music",
    duration: "04:15",
    views: 1930,
    channelId: "ch_meera",
    description: "Spatial stereo mix recorded live."
  },
  {
    id: "vid_3",
    title: "60-Second Street Chai Timelapse",
    category: "shorts",
    duration: "00:58",
    views: 8450,
    channelId: "ch_pulse",
    description: "Quick vertical Pulse Short."
  },
  {
    id: "vid_4",
    title: "Neon Highway Drive — Extended Cut",
    category: "cinema",
    duration: "28:10",
    views: 3190,
    channelId: "ch_arjun",
    description: "Full-length night drive cinema release."
  }
];

app.get("/api/channels", (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  if (!q) return res.json(channels);
  const filtered = channels.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.handle.toLowerCase().includes(q) ||
      (c.bio && c.bio.toLowerCase().includes(q))
  );
  res.json(filtered);
});

app.get("/api/channels/:id", (req, res) => {
  const channel = channels.find((c) => c.id === req.params.id);
  if (!channel) return res.status(404).json({ error: "Channel not found" });
  const channelUploads = uploads.filter((u) => u.channelId === channel.id);
  res.json({ channel, uploads: channelUploads });
});

app.post("/api/channels/:id/follow", (req, res) => {
  const channel = channels.find((c) => c.id === req.params.id);
  if (!channel) return res.status(404).json({ error: "Channel not found" });
  const follow = Boolean(req.body && req.body.follow);
  channel.followers = Math.max(0, channel.followers + (follow ? 1 : -1));
  res.json({ id: channel.id, followers: channel.followers, following: follow });
});

app.get("/api/uploads", (req, res) => {
  const channelId = String(req.query.channelId || "").trim();
  const list = channelId ? uploads.filter((u) => u.channelId === channelId) : uploads;
  res.json(list);
});

app.post("/api/uploads", (req, res) => {
  const { title, channelId, category, duration, description } = req.body || {};
  if (!title || !channelId) {
    return res.status(400).json({ error: "title and channelId are required" });
  }
  const item = {
    id: "vid_" + Date.now(),
    title: String(title),
    channelId: String(channelId),
    category: String(category || "cinema"),
    duration: String(duration || "02:00"),
    description: String(description || ""),
    views: 1
  };
  uploads.unshift(item);
  res.status(201).json(item);
});

app.delete("/api/uploads/:id", (req, res) => {
  uploads = uploads.filter((u) => u.id !== req.params.id);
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
