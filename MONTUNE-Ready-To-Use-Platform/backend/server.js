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
app.get("/vip.css", (req, res) => res.sendFile(path.join(__dirname, "vip.css")));
app.get("/vip.js", (req, res) => res.sendFile(path.join(__dirname, "vip.js")));

// Single-file embedded Backend Console enhancement script (/admin.js)
app.get("/admin.js", (req, res) => {
  res.type("application/javascript").send(`
(function () {
  const TOKEN_KEY = "montune_admin_token";
  const state = { token: localStorage.getItem(TOKEN_KEY) || "", overview: null };

  function getHeaders(extra = {}) {
    const headers = { ...extra };
    if (state.token) headers.Authorization = "Bearer " + state.token;
    return headers;
  }

  function formatDuration(sec) {
    const n = Number(sec || 0);
    const m = Math.floor(n / 60);
    const s = Math.floor(n % 60);
    return m + ":" + String(s).padStart(2, "0");
  }

  function ensureModal() {
    let modal = document.getElementById("montuneAdminInspectorModal");
    if (modal) return modal;
    modal = document.createElement("div");
    modal.id = "montuneAdminInspectorModal";
    modal.style.cssText = "position:fixed;inset:0;background:rgba(4,6,12,0.82);backdrop-filter:blur(6px);display:none;align-items:center;justify-content:center;z-index:9999;padding:16px;";
    modal.innerHTML = \`
      <div style="width:100%;max-width:760px;max-height:88vh;overflow:auto;background:#101420;border:1px solid #2e3750;border-radius:14px;padding:20px;color:#f5f2eb;box-shadow:0 20px 60px rgba(0,0,0,0.65);">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:1px solid #232a3d;padding-bottom:12px;margin-bottom:16px;">
          <h3 id="montuneInspectorTitle" style="margin:0;font-size:18px;color:#ffe08a;">Inspector</h3>
          <button type="button" id="montuneInspectorClose" style="background:#1c2234;color:#fff;border:1px solid #394463;border-radius:8px;padding:6px 12px;cursor:pointer;">Close</button>
        </div>
        <div id="montuneInspectorBody"></div>
      </div>
    \`;
    document.body.appendChild(modal);
    const close = () => { modal.style.display = "none"; document.getElementById("montuneInspectorBody").innerHTML = ""; };
    document.getElementById("montuneInspectorClose").addEventListener("click", close);
    modal.addEventListener("click", (e) => { if (e.target === modal) close(); });
    return modal;
  }

  async function openWatchVideo(mediaId) {
    const res = await fetch("/api/admin/media/" + encodeURIComponent(mediaId), { headers: getHeaders() });
    const data = await res.json();
    if (!res.ok || !data.media) return alert(data.error || "Unable to load media.");
    const item = data.media;
    const uploader = data.uploader;
    const modal = ensureModal();
    document.getElementById("montuneInspectorTitle").textContent = "Watch Media — " + item.title;
    const player = item.mediaUrl
      ? (item.type === "music" || (item.mimeType || "").startsWith("audio/")
          ? '<audio controls autoplay src="' + item.mediaUrl + '" style="width:100%;margin-bottom:12px;"></audio>'
          : '<video controls autoplay src="' + item.mediaUrl + '" style="width:100%;max-height:420px;background:#000;border-radius:10px;margin-bottom:12px;"></video>')
      : '<p style="color:#b8b2a6;">No media file URL attached.</p>';
    document.getElementById("montuneInspectorBody").innerHTML = player + \`
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;background:#161b2b;padding:12px;border-radius:10px;font-size:13px;">
        <div><strong>Type:</strong> \${item.type || "video"}</div>
        <div><strong>Duration:</strong> \${formatDuration(item.durationSeconds)}</div>
        <div><strong>Views:</strong> \${item.views || 0}</div>
        <div><strong>Likes:</strong> \${item.likes || 0}</div>
        <div><strong>Channel:</strong> \${item.channelName || item.uploaderName || "Creator"}</div>
        <div><strong>Email:</strong> \${item.uploaderEmail || "-"}</div>
      </div>
      \${item.description ? '<p style="margin-top:12px;color:#d6d0c4;font-size:14px;">' + item.description + '</p>' : ""}
      \${uploader ? '<div style="margin-top:14px;"><button type="button" data-inspect-user="' + uploader.id + '" style="background:#d4af37;color:#0b0e17;font-weight:700;border:none;border-radius:8px;padding:8px 14px;cursor:pointer;">Inspect Uploader Profile (' + (uploader.channelName || uploader.name) + ')</button></div>' : ""}
    \`;
    modal.style.display = "flex";
  }

  async function openWatchProfile(userId) {
    const res = await fetch("/api/admin/users/" + encodeURIComponent(userId) + "/profile", { headers: getHeaders() });
    const data = await res.json();
    if (!res.ok || !data.user) return alert(data.error || "Unable to load profile.");
    const u = data.user;
    const uploads = Array.isArray(data.uploads) ? data.uploads : [];
    const modal = ensureModal();
    document.getElementById("montuneInspectorTitle").textContent = "Creator Profile — " + (u.channelName || u.name);
    const uploadsHtml = uploads.length
      ? uploads.map((m) => \`
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 10px;background:#161b2b;border-radius:8px;margin-bottom:8px;">
            <div>
              <div style="font-weight:600;color:#fff;">\${m.title}</div>
              <div style="font-size:12px;color:#a5aec4;">\${(m.type || "video").toUpperCase()} • \${formatDuration(m.durationSeconds)} • \${m.views || 0} views</div>
            </div>
            <button type="button" data-watch-media="\${m.id}" style="background:#26314d;color:#ffe08a;border:1px solid #445582;border-radius:6px;padding:6px 10px;cursor:pointer;">Watch</button>
          </div>
        \`).join("")
      : '<p style="color:#a5aec4;font-size:13px;">No uploads from this channel yet.</p>';
    document.getElementById("montuneInspectorBody").innerHTML = \`
      <div style="margin-bottom:14px;">
        <div style="font-size:17px;font-weight:700;color:#fff;">\${u.channelName || u.name}</div>
        <div style="font-size:13px;color:#b8b2a6;">\${u.name} • \${u.email}</div>
        <div style="font-size:12px;color:#d4af37;margin-top:4px;">
          \${u.suspended ? "SUSPENDED (" + (u.suspendedReason || "Admin Strike") + ")" : "ACTIVE"} • Strikes: \${u.strikes || 0} • Followers: \${u.followers || 0} • Uploads: \${uploads.length}
        </div>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px;">
        \${u.role !== "owner" ? '<button type="button" data-strike-user="' + u.id + '" style="background:#7f1d1d;color:#fecaca;border:1px solid #b91c1c;border-radius:8px;padding:7px 12px;cursor:pointer;">Strike Channel</button>' : ""}
        \${(u.suspended || (u.strikes || 0) > 0) ? '<button type="button" data-unstrike-user="' + u.id + '" style="background:#14532d;color:#bbf7d0;border:1px solid #16a34a;border-radius:8px;padding:7px 12px;cursor:pointer;">Unstrike Channel</button>' : ""}
      </div>
      <h4 style="margin:0 0 8px;font-size:14px;color:#ffe08a;">Uploaded Videos & Media (\${uploads.length})</h4>
      <div>\${uploadsHtml}</div>
    \`;
    modal.style.display = "flex";
  }

  async function strikeUser(userId) {
    const reason = prompt("Enter strike reason (optional):", "Policy Violation Strike");
    if (reason === null) return;
    const res = await fetch("/api/admin/users/" + encodeURIComponent(userId) + "/strike", {
      method: "POST",
      headers: getHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ reason })
    });
    const data = await res.json();
    if (!res.ok) return alert(data.error || "Strike failed.");
    await refreshOverview();
  }

  async function unstrikeUser(userId) {
    const res = await fetch("/api/admin/users/" + encodeURIComponent(userId) + "/unstrike", {
      method: "POST",
      headers: getHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ resetStrikes: true })
    });
    const data = await res.json();
    if (!res.ok) return alert(data.error || "Unstrike failed.");
    await refreshOverview();
  }

  function enhanceTables() {
    if (!state.overview) return;
    const mediaList = Array.isArray(state.overview.media) ? state.overview.media : [];
    const userList = Array.isArray(state.overview.users) ? state.overview.users : [];
    document.querySelectorAll("table").forEach((table) => {
      const headers = Array.from(table.querySelectorAll("th")).map((th) => (th.textContent || "").trim().toLowerCase());
      const rows = Array.from(table.querySelectorAll("tbody tr"));
      if (headers.some((h) => h.includes("uploader") || h.includes("type"))) {
        rows.forEach((tr) => {
          if (tr.dataset.montuneEnhanced) return;
          const text = (tr.textContent || "").toLowerCase();
          const m = mediaList.find((x) => (x.title && text.includes(x.title.toLowerCase())) || (x.id && text.includes(x.id.toLowerCase())));
          if (!m || !tr.lastElementChild) return;
          tr.dataset.montuneEnhanced = "1";
          const btn = document.createElement("button");
          btn.type = "button";
          btn.dataset.watchMedia = m.id;
          btn.textContent = "Watch";
          btn.style.cssText = "margin-right:6px;padding:4px 9px;border-radius:6px;border:1px solid #475569;background:#1e293b;color:#ffe08a;cursor:pointer;font-size:12px;";
          tr.lastElementChild.prepend(btn);
        });
      }
      if (headers.some((h) => h.includes("strikes") || h.includes("channel") || h.includes("controls"))) {
        rows.forEach((tr) => {
          if (tr.dataset.montuneUserEnhanced) return;
          const text = (tr.textContent || "").toLowerCase();
          const u = userList.find((x) => (x.email && text.includes(x.email.toLowerCase())) || (x.channelName && text.includes(x.channelName.toLowerCase())));
          if (!u || !tr.lastElementChild) return;
          tr.dataset.montuneUserEnhanced = "1";
          const pBtn = document.createElement("button");
          pBtn.type = "button";
          pBtn.dataset.inspectUser = u.id;
          pBtn.textContent = "Profile";
          pBtn.style.cssText = "margin-right:6px;padding:4px 9px;border-radius:6px;border:1px solid #475569;background:#1e293b;color:#f8fafc;cursor:pointer;font-size:12px;";
          tr.lastElementChild.prepend(pBtn);
          if (u.suspended || (u.strikes || 0) > 0) {
            const unBtn = document.createElement("button");
            unBtn.type = "button";
            unBtn.dataset.unstrikeUser = u.id;
            unBtn.textContent = "Unstrike";
            unBtn.style.cssText = "margin-right:6px;padding:4px 9px;border-radius:6px;border:1px solid #16a34a;background:#14532d;color:#bbf7d0;cursor:pointer;font-size:12px;";
            tr.lastElementChild.prepend(unBtn);
          } else if (u.role !== "owner") {
            const stBtn = document.createElement("button");
            stBtn.type = "button";
            stBtn.dataset.strikeUser = u.id;
            stBtn.textContent = "Strike";
            stBtn.style.cssText = "margin-right:6px;padding:4px 9px;border-radius:6px;border:1px solid #dc2626;background:#7f1d1d;color:#fecaca;cursor:pointer;font-size:12px;";
            tr.lastElementChild.prepend(stBtn);
          }
        });
      }
    });
  }

  async function refreshOverview() {
    if (!state.token) return;
    const res = await fetch("/api/admin/overview", { headers: getHeaders() });
    if (res.status === 401) { localStorage.removeItem(TOKEN_KEY); state.token = ""; return; }
    const data = await res.json();
    if (res.ok) { state.overview = data; setTimeout(enhanceTables, 50); }
  }

  document.addEventListener("click", async (e) => {
    if (e.target?.dataset?.watchMedia) { e.preventDefault(); await openWatchVideo(e.target.dataset.watchMedia); }
    else if (e.target?.dataset?.inspectUser) { e.preventDefault(); await openWatchProfile(e.target.dataset.inspectUser); }
    else if (e.target?.dataset?.strikeUser) { e.preventDefault(); await strikeUser(e.target.dataset.strikeUser); }
    else if (e.target?.dataset?.unstrikeUser) { e.preventDefault(); await unstrikeUser(e.target.dataset.unstrikeUser); }
  });

  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const response = await origFetch.apply(this, args);
    try {
      const url = typeof args[0] === "string" ? args[0] : (args[0]?.url || "");
      if (url.includes("/api/admin/verify-email-otp") && response.ok) {
        const json = await response.clone().json().catch(() => null);
        if (json?.token) { state.token = json.token; localStorage.setItem(TOKEN_KEY, json.token); setTimeout(refreshOverview, 120); }
      } else if (url.includes("/api/admin/logout") && response.ok) {
        state.token = ""; localStorage.removeItem(TOKEN_KEY);
      } else if (url.includes("/api/admin/overview") && response.ok) {
        const json = await response.clone().json().catch(() => null);
        if (json) { state.overview = json; setTimeout(enhanceTables, 50); }
      }
    } catch (_) {}
    return response;
  };

  window.addEventListener("DOMContentLoaded", () => { ensureModal(); if (state.token) refreshOverview(); });
})();
  `);
});

// Single-file embedded Frontend Channel Profile Exhibit script (/script.js)
app.get("/script.js", (req, res) => {
  res.type("application/javascript").send(`
(function () {
  const CURRENT_USER_KEY = "montune_current_user";
  let currentCreator = null;
  try { const saved = localStorage.getItem(CURRENT_USER_KEY); if (saved) currentCreator = JSON.parse(saved); } catch (_) {}

  function formatDuration(sec) {
    const n = Number(sec || 0);
    const m = Math.floor(n / 60);
    const s = Math.floor(n % 60);
    return m + ":" + String(s).padStart(2, "0");
  }

  function ensureExhibitSection() {
    let section = document.getElementById("montuneChannelExhibit");
    if (section) return section;
    section = document.createElement("section");
    section.id = "montuneChannelExhibit";
    section.style.cssText = "margin:24px 0;padding:20px;border-radius:16px;background:#101522;border:1px solid #28324d;color:#f5f2eb;display:none;";
    (document.querySelector("main") || document.body).appendChild(section);
    return section;
  }

  async function openChannelExhibit(channelIdOrEmail) {
    if (!channelIdOrEmail) return;
    const section = ensureExhibitSection();
    section.style.display = "block";
    section.innerHTML = '<p style="color:#b8b2a6;margin:0;">Loading channel profile exhibit...</p>';

    const res = await fetch("/api/frontend/channels/" + encodeURIComponent(channelIdOrEmail));
    const data = await res.json();
    if (!res.ok || !data.channel) {
      section.innerHTML = '<p style="color:#fca5a5;margin:0;">' + (data.error || "Channel not found.") + '</p>';
      return;
    }

    const ch = data.channel;
    const stats = data.stats || { followersCount: 0, uploadsCount: 0, videosCount: 0, shortsCount: 0 };
    const uploads = Array.isArray(data.uploads) ? data.uploads : [];
    const followerEmails = Array.isArray(ch.followerEmails) ? ch.followerEmails : [];
    const viewerEmail = (currentCreator?.email || "").trim().toLowerCase();
    const isFollowing = Boolean(viewerEmail && followerEmails.includes(viewerEmail));
    const isOwnChannel = Boolean(viewerEmail && viewerEmail === (ch.email || "").toLowerCase());

    const videosHtml = uploads.length
      ? '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:14px;margin-top:14px;">' +
        uploads.map((m) => \`
          <div style="background:#161d30;border:1px solid #2b3654;border-radius:12px;padding:12px;">
            \${m.mediaUrl && (m.type === "video" || m.type === "short")
              ? '<video src="' + m.mediaUrl + '" controls preload="metadata" style="width:100%;height:140px;object-fit:cover;border-radius:8px;background:#000;margin-bottom:8px;"></video>'
              : '<div style="height:140px;border-radius:8px;background:#0c101b;display:flex;align-items:center;justify-content:center;color:#d4af37;font-weight:700;margin-bottom:8px;">' + (m.type || "MEDIA").toUpperCase() + '</div>'
            }
            <div style="font-weight:700;font-size:15px;color:#ffffff;">\${m.title}</div>
            <div style="font-size:12px;color:#a5aec4;margin-top:4px;">\${(m.type || "video").toUpperCase()} • \${formatDuration(m.durationSeconds)} • \${m.views || 0} views</div>
            \${m.description ? '<p style="font-size:12px;color:#cbd5e1;margin:6px 0 0;">' + m.description + '</p>' : ""}
          </div>
        \`).join("") + '</div>'
      : '<p style="color:#a5aec4;margin-top:10px;">This channel has not uploaded any videos yet.</p>';

    section.innerHTML = \`
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px;border-bottom:1px solid #222b42;padding-bottom:16px;">
        <div>
          <h2 style="margin:0;font-size:20px;color:#ffffff;">\${ch.channelName || ch.name} \${ch.isVip ? '<span style="background:#3b2f13;color:#ffe08a;border:1px solid #d4af37;border-radius:999px;padding:2px 9px;font-size:11px;">★ ' + (ch.vipTier || "VIP") + '</span>' : ""}</h2>
          <div style="font-size:13px;color:#cbd5e1;margin-top:4px;">
            <strong>\${stats.followersCount}</strong> Followers • <strong>\${stats.uploadsCount}</strong> Uploaded Videos (\${stats.videosCount} Cinema, \${stats.shortsCount} Shorts)
          </div>
          <p style="font-size:13px;color:#94a3b8;margin:6px 0 0;">\${ch.bio || "Creator on MONTUNE"}</p>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          \${!isOwnChannel ? '<button type="button" id="montuneFollowChannelBtn" style="padding:9px 16px;border-radius:999px;border:1px solid #d4af37;background:' + (isFollowing ? "#1e293b" : "#d4af37") + ';color:' + (isFollowing ? "#ffe08a" : "#0b0e17") + ';font-weight:700;cursor:pointer;">' + (isFollowing ? "Following ✓" : "Follow Channel") + '</button>' : ""}
          <button type="button" id="montuneCloseExhibitBtn" style="padding:8px 12px;border-radius:8px;border:1px solid #334155;background:#1e293b;color:#e2e8f0;cursor:pointer;">Hide Profile</button>
        </div>
      </div>
      <div style="margin-top:14px;">
        <h3 style="margin:0;font-size:16px;color:#ffe08a;">Uploaded Videos & Releases (\${uploads.length})</h3>
        \${videosHtml}
      </div>
    \`;

    section.scrollIntoView({ behavior: "smooth", block: "nearest" });
    document.getElementById("montuneFollowChannelBtn")?.addEventListener("click", async () => {
      const activeEmail = currentCreator?.email || prompt("Enter your email to follow this channel:");
      if (!activeEmail) return;
      const fRes = await fetch("/api/frontend/channels/" + encodeURIComponent(ch.id) + "/follow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ followerEmail: activeEmail })
      });
      const fData = await fRes.json();
      if (!fRes.ok) return alert(fData.error || "Follow failed.");
      await openChannelExhibit(ch.id);
    });
    document.getElementById("montuneCloseExhibitBtn")?.addEventListener("click", () => { section.style.display = "none"; });
  }

  async function renderDirectoryStrip() {
    const res = await fetch("/api/frontend/feed").catch(() => null);
    if (!res || !res.ok) return;
    const data = await res.json();
    const creators = Array.isArray(data.creators) ? data.creators : [];
    if (!creators.length) return;
    let bar = document.getElementById("montuneCreatorChannelsBar");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "montuneCreatorChannelsBar";
      bar.style.cssText = "display:flex;flex-wrap:wrap;gap:10px;margin:14px 0;";
      (document.querySelector("main") || document.body).prepend(bar);
    }
    bar.innerHTML = creators.map((c) => \`
      <button type="button" data-open-channel="\${c.id}" style="display:inline-flex;align-items:center;gap:8px;padding:7px 12px;border-radius:999px;background:#151c2e;border:1px solid #2b3654;color:#f8fafc;cursor:pointer;font-size:12px;">
        <strong style="color:#ffe08a;">\${c.channelName || c.name}</strong>
        <span>\${c.followers || 0} followers</span>
        <span>• \${c.uploadsCount || 0} videos</span>
      </button>
    \`).join("");
  }

  document.addEventListener("click", (e) => {
    const channelId = e.target?.closest("[data-open-channel]")?.dataset?.openChannel;
    if (channelId) { e.preventDefault(); openChannelExhibit(channelId); }
  });

  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const response = await origFetch.apply(this, args);
    try {
      const url = typeof args[0] === "string" ? args[0] : (args[0]?.url || "");
      if ((url.includes("/api/frontend/users/register") || url.includes("/api/frontend/users/profile")) && response.ok) {
        const json = await response.clone().json().catch(() => null);
        if (json?.user) { currentCreator = json.user; localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(json.user)); setTimeout(renderDirectoryStrip, 80); }
      } else if (url.includes("/api/frontend/media") && response.ok) {
        setTimeout(renderDirectoryStrip, 80);
      }
    } catch (_) {}
    return response;
  };

  window.addEventListener("DOMContentLoaded", () => { ensureExhibitSection(); renderDirectoryStrip(); });
})();
  `);
});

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
    secure: false, // STARTTLS on port 587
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

// Multer storage for video/audio uploads and profile avatars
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
  limits: { fileSize: 2 * 1024 * 1024 * 1024 } // Up to 2GB for 2-hour Cinema uploads
});

function normalizeUserRecord(u) {
  return {
    ...u,
    bio: u.bio || "Creator on MONTUNE",
    avatarUrl: u.avatarUrl || "",
    likedMediaIds: Array.isArray(u.likedMediaIds) ? u.likedMediaIds : [],
    followerEmails: Array.isArray(u.followerEmails) ? u.followerEmails : [],
    followers: typeof u.followers === "number" ? u.followers : (Array.isArray(u.followerEmails) ? u.followerEmails.length : 0),
    settings: u.settings || { autoplay: true, spatialSonic: true, privateLikes: false },
    strikes: typeof u.strikes === "number" ? u.strikes : 0,
    suspended: Boolean(u.suspended),
    suspendedReason: u.suspendedReason || ""
  };
}

function loadDb() {
  if (!fs.existsSync(DB_FILE)) {
    const initial = {
      users: [
        {
          id: "usr_owner_01",
          name: "MONTUNE Founder",
          channelName: "MONTUNE Official",
          email: PERMANENT_ADMIN_EMAIL,
          bio: "Official MONTUNE Founder & Creator Stage",
          avatarUrl: "",
          likedMediaIds: [],
          followerEmails: [],
          settings: {
            autoplay: true,
            spatialSonic: true,
            privateLikes: false
          },
          role: "owner",
          isVip: true,
          vipTier: "Founder Sovereign",
          vipSince: new Date().toISOString(),
          strikes: 0,
          suspended: false,
          suspendedReason: "",
          followers: 1250,
          createdAt: new Date().toISOString()
        }
      ],
      media: [],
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
    parsed.users = (parsed.users || []).map(normalizeUserRecord);
    parsed.media = parsed.media || [];
    parsed.auditLogs = parsed.auditLogs || [];
    return parsed;
  } catch {
    return { users: [], media: [], auditLogs: [] };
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
const emailOtpStore = new Map();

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

// Verify App Password or Brevo key before saving & sending OTP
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

// Frontend Creator Registration / Sign In
app.post("/api/frontend/users/register", (req, res) => {
  const name = (req.body.name || "").trim();
  const channelName = (req.body.channelName || name || "MONTUNE Creator").trim();
  const email = (req.body.email || "").trim().toLowerCase();
  const isVip = Boolean(req.body.isVip);
  const vipTier = isVip ? (req.body.vipTier || "Gold VIP").trim() : "";

  if (!email) return res.status(400).json({ error: "Email address is required." });

  const db = loadDb();
  let user = db.users.find((u) => u.email === email);
  if (user) {
    if (user.suspended) {
      return res.status(403).json({
        error: `Channel "${user.channelName}" is suspended (${user.suspendedReason || "Admin Strike"}).`
      });
    }
    user = normalizeUserRecord(user);
    return res.json({ success: true, user });
  }

  const derivedName = name || email.split("@")[0];
  user = normalizeUserRecord({
    id: "usr_" + crypto.randomBytes(4).toString("hex"),
    name: derivedName,
    channelName: channelName || derivedName,
    email,
    bio: "Creator on MONTUNE",
    avatarUrl: "",
    likedMediaIds: [],
    followerEmails: [],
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
  });

  db.users.unshift(user);
  addAudit(db, email, "USER_REGISTERED", `Joined frontend as "${user.channelName}"`);
  saveDb(db);
  res.json({ success: true, user });
});

// Update Creator Profile Photo, Channel Details & YouTube-Style Settings
app.post("/api/frontend/users/profile", upload.single("avatarFile"), (req, res) => {
  const email = (req.body.email || "").trim().toLowerCase();
  if (!email) return res.status(400).json({ error: "Email is required." });

  const db = loadDb();
  const user = db.users.find((u) => u.email === email);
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
    if (m.uploaderEmail === email) {
      m.channelName = user.channelName;
      m.uploaderName = user.name;
    }
  });

  addAudit(db, email, "PROFILE_UPDATED", `Updated profile/settings for "${user.channelName}"`);
  saveDb(db);
  res.json({ success: true, user });
});

// Individual Creator Channel Profile Exhibit (Followers, Upload Count, Uploaded Videos)
app.get("/api/frontend/channels/:id", (req, res) => {
  const db = loadDb();
  const creator = db.users.find((u) => u.id === req.params.id || u.email === decodeURIComponent(req.params.id));
  if (!creator) return res.status(404).json({ error: "Channel not found." });

  const normalized = normalizeUserRecord(creator);
  const channelMedia = db.media.filter((m) => m.uploaderEmail === normalized.email || m.uploaderId === normalized.id);
  const videos = channelMedia.filter((m) => m.type === "video");
  const shorts = channelMedia.filter((m) => m.type === "short");
  const music = channelMedia.filter((m) => m.type === "music");
  const totalViews = channelMedia.reduce((acc, item) => acc + (item.views || 0), 0);

  res.json({
    channel: {
      id: normalized.id,
      name: normalized.name,
      channelName: normalized.channelName,
      email: normalized.email,
      bio: normalized.bio,
      avatarUrl: normalized.avatarUrl,
      role: normalized.role,
      isVip: normalized.isVip,
      vipTier: normalized.vipTier,
      followers: normalized.followers,
      followerEmails: normalized.followerEmails,
      suspended: normalized.suspended,
      suspendedReason: normalized.suspendedReason,
      strikes: normalized.strikes,
      createdAt: normalized.createdAt
    },
    stats: {
      followersCount: normalized.followers,
      uploadsCount: channelMedia.length,
      videosCount: videos.length,
      shortsCount: shorts.length,
      musicCount: music.length,
      totalViews
    },
    uploads: channelMedia,
    videos
  });
});

// Follow / Unfollow a Channel on Frontend
app.post("/api/frontend/channels/:id/follow", (req, res) => {
  const followerEmail = (req.body?.followerEmail || "").trim().toLowerCase();
  if (!followerEmail) {
    return res.status(400).json({ error: "Sign in with your email to follow channels." });
  }

  const db = loadDb();
  const target = db.users.find((u) => u.id === req.params.id || u.email === decodeURIComponent(req.params.id));
  if (!target) return res.status(404).json({ error: "Channel not found." });

  const normalized = normalizeUserRecord(target);
  if (normalized.email === followerEmail) {
    return res.status(400).json({ error: "You cannot follow your own channel." });
  }

  const followersSet = new Set(normalized.followerEmails);
  let following = false;
  if (followersSet.has(followerEmail)) {
    followersSet.delete(followerEmail);
    following = false;
  } else {
    followersSet.add(followerEmail);
    following = true;
  }

  target.followerEmails = Array.from(followersSet);
  target.followers = target.followerEmails.length;
  saveDb(db);

  res.json({
    success: true,
    following,
    followersCount: target.followers,
    followerEmails: target.followerEmails
  });
});

// Frontend Feed
app.get("/api/frontend/feed", (req, res) => {
  const db = loadDb();
  const suspendedEmails = new Set(db.users.filter((u) => u.suspended).map((u) => u.email));
  const uploadCountsByEmail = {};
  db.media.forEach((m) => {
    uploadCountsByEmail[m.uploaderEmail] = (uploadCountsByEmail[m.uploaderEmail] || 0) + 1;
  });

  const creators = db.users
    .filter((u) => !suspendedEmails.has(u.email))
    .map((u) => ({
      ...normalizeUserRecord(u),
      uploadsCount: uploadCountsByEmail[u.email] || 0
    }));

  res.json({
    media: db.media.filter((m) => !suspendedEmails.has(m.uploaderEmail)),
    creators
  });
});

// Frontend Media Publish (Supports real multipart file upload + JSON fallback)
app.post("/api/frontend/media", upload.single("mediaFile"), (req, res) => {
  const uploaderEmail = (req.body.uploaderEmail || "").trim().toLowerCase();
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

  if (!uploaderEmail || !title) return res.status(400).json({ error: "Uploader email and title are required." });
  if (durationSeconds <= 0 || durationSeconds > 7200) {
    return res.status(400).json({ error: "Duration must be between 1s and 7200s (2 hours)." });
  }

  const db = loadDb();
  const uploader = db.users.find((u) => u.email === uploaderEmail);
  if (!uploader) return res.status(404).json({ error: "Sign in on the frontend first." });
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

// Toggle Like & Sync with Creator's Liked Sonic / Video Library
app.post("/api/frontend/media/:id/like", (req, res) => {
  const db = loadDb();
  const item = db.media.find((m) => m.id === req.params.id);
  if (!item) return res.status(404).json({ error: "Media not found." });

  const email = (req.body?.email || "").trim().toLowerCase();
  let likedMediaIds = null;

  if (email) {
    const user = db.users.find((u) => u.email === email);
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
    } else {
      item.likes = (item.likes || 0) + 1;
    }
  } else {
    item.likes = (item.likes || 0) + 1;
  }

  item.views = (item.views || 0) + 1;
  saveDb(db);
  res.json({ success: true, likes: item.likes, likedMediaIds });
});

// Strict Removal Rule: Only original uploader OR logged-in Admin can remove
app.delete("/api/media/:id", (req, res) => {
  const db = loadDb();
  const idx = db.media.findIndex((m) => m.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: "Media not found." });

  const mediaItem = db.media[idx];
  const adminSession = getValidAdminSession(req);
  const requesterEmail = (req.headers["x-uploader-email"] || req.body?.uploaderEmail || "").trim().toLowerCase();

  const isAdmin = Boolean(adminSession);
  const isOriginalUploader = Boolean(requesterEmail && requesterEmail === mediaItem.uploaderEmail);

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
  addAudit(db, isAdmin ? adminSession.email : requesterEmail, "MEDIA_REMOVED", `Removed "${removed.title}"`);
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

// Admin-Only Endpoints
app.get("/api/admin/overview", requireAdmin, (req, res) => {
  const db = loadDb();
  const usersWithCounts = db.users.map((u) => ({
    ...normalizeUserRecord(u),
    uploadsCount: db.media.filter((m) => m.uploaderEmail === u.email).length
  }));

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
    users: usersWithCounts,
    media: db.media,
    auditLogs: db.auditLogs
  });
});

app.get("/api/admin/users/:id/profile", requireAdmin, (req, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: "User not found." });

  const normalized = normalizeUserRecord(user);
  const uploads = db.media.filter((m) => m.uploaderEmail === normalized.email || m.uploaderId === normalized.id);
  res.json({
    user: normalized,
    uploads
  });
});

app.get("/api/admin/media/:id", requireAdmin, (req, res) => {
  const db = loadDb();
  const item = db.media.find((m) => m.id === req.params.id);
  if (!item) return res.status(404).json({ error: "Media not found." });
  const uploader = db.users.find((u) => u.email === item.uploaderEmail || u.id === item.uploaderId) || null;
  res.json({ media: item, uploader: uploader ? normalizeUserRecord(uploader) : null });
});

app.get("/api/admin/users/search", requireAdmin, (req, res) => {
  const q = (req.query.q || "").trim().toLowerCase();
  const db = loadDb();
  const enriched = db.users.map((u) => ({
    ...normalizeUserRecord(u),
    uploadsCount: db.media.filter((m) => m.uploaderEmail === u.email).length
  }));
  if (!q) return res.json({ users: enriched });
  const users = enriched.filter((u) => {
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
  res.json({ success: true, user });
});

function handleUnstrikeOrUnsuspend(req, res) {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: "User not found." });

  const resetStrikes = req.body?.resetStrikes !== false;
  user.suspended = false;
  user.suspendedReason = "";
  if (resetStrikes) {
    user.strikes = 0;
  }

  addAudit(db, req.admin.email, "CHANNEL_UNSTRUCK", `Unstruck & reinstated "${user.channelName}" (strikes=${user.strikes})`);
  saveDb(db);
  res.json({ success: true, user });
}

app.post("/api/admin/users/:id/unstrike", requireAdmin, handleUnstrikeOrUnsuspend);
app.post("/api/admin/users/:id/unsuspend", requireAdmin, handleUnstrikeOrUnsuspend);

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
  res.json({ success: true, user });
});

app.get(["/", "/admin"], (req, res) => res.sendFile(path.join(__dirname, "admin.html")));
app.get(["/vip", "/vip-members"], (req, res) => res.sendFile(path.join(__dirname, "vip.html")));
app.get("/frontend", (req, res) => {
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