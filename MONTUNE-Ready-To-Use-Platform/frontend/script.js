const API_BASE = window.location.origin.startsWith("http")
  ? window.location.origin
  : "http://localhost:3000";

let mediaList = [];
let activeCreators = [];
let vipDirectory = [];
let currentFilter = "all";
let sonicSubFilter = "all";
let searchTerm = "";
let pulseIdx = 0;
let activeTheaterMedia = null;

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtTime(sec) {
  const s = Math.round(Number(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`
    : `${m}:${String(r).padStart(2, "0")}`;
}

function resolveAssetUrl(url) {
  if (!url) return "";
  if (url.startsWith("http") || url.startsWith("blob:")) return url;
  return `${API_BASE}${url.startsWith("/") ? "" : "/"}${url}`;
}

function isGoogleChrome() {
  const ua = navigator.userAgent || "";
  return /Chrome/.test(ua) && /Google Inc/.test(navigator.vendor || "") && !/Edg|OPR|Brave/.test(ua);
}

async function assistChromeEmailAutofill() {
  const emailInput = document.getElementById("accEmail");
  const hint = document.getElementById("chromeAutofillBadge");

  if (!isGoogleChrome()) {
    hint.classList.add("hidden");
    return;
  }

  hint.classList.remove("hidden");
  emailInput.focus();

  // Request saved Chrome credential if available
  if (navigator.credentials && navigator.credentials.get) {
    try {
      const cred = await navigator.credentials.get({ password: true, mediation: "optional" });
      if (cred && cred.id && cred.id.includes("@")) {
        emailInput.value = cred.id;
        if (!document.getElementById("accName").value) {
          const base = cred.id.split("@")[0];
          document.getElementById("accName").value = base;
          document.getElementById("accChannel").value = base;
        }
      }
    } catch (_) {
      // Fall back to Chrome's native email autofill dropdown
    }
  }
}

function getUser() {
  try {
    return JSON.parse(localStorage.getItem("montune_creator_user") || "null");
  } catch {
    return null;
  }
}

function setUser(user) {
  if (!user) localStorage.removeItem("montune_creator_user");
  else localStorage.setItem("montune_creator_user", JSON.stringify(user));
}

function getFollowing() {
  try {
    return JSON.parse(localStorage.getItem("montune_circle_following") || "[]");
  } catch {
    return [];
  }
}

function toggleFollow(email) {
  const user = getUser();
  if (!user) {
    openAuthModal();
    return;
  }
  const list = getFollowing();
  const i = list.indexOf(email);
  if (i >= 0) list.splice(i, 1);
  else list.push(email);
  localStorage.setItem("montune_circle_following", JSON.stringify(list));
  renderEverything();
}

function openModal(id) {
  document.getElementById(id).classList.remove("hidden");
}

function closeModal(id) {
  document.getElementById(id).classList.add("hidden");
}

function openAuthModal() {
  openModal("accountModal");
  assistChromeEmailAutofill();
}

function openProfileOrAuth() {
  const user = getUser();
  if (!user) {
    openAuthModal();
    return;
  }
  document.getElementById("setDisplayName").value = user.name || "";
  document.getElementById("setChannelName").value = user.channelName || "";
  document.getElementById("setBio").value = user.bio || "";
  document.getElementById("setAutoplay").checked = user.settings?.autoplay ?? true;
  document.getElementById("setSpatialSonic").checked = user.settings?.spatialSonic ?? true;
  document.getElementById("setPrivateLikes").checked = user.settings?.privateLikes ?? false;
  document.getElementById("setVipStatus").checked = Boolean(user.isVip);
  document.getElementById("settingsStatus").textContent = "";

  const prevImg = document.getElementById("settingsAvatarPreview");
  const prevFallback = document.getElementById("settingsAvatarFallback");
  if (user.avatarUrl) {
    prevImg.src = resolveAssetUrl(user.avatarUrl);
    prevImg.classList.remove("hidden");
    prevFallback.classList.add("hidden");
  } else {
    prevImg.classList.add("hidden");
    prevFallback.classList.remove("hidden");
    prevFallback.textContent = (user.channelName || user.name || "M").charAt(0).toUpperCase();
  }

  openModal("profileSettingsModal");
}

function openUploadFlow() {
  if (!getUser()) openAuthModal();
  else openModal("publishModal");
}

function navigateView(viewName) {
  document.querySelectorAll(".rail-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === viewName);
  });
  document.querySelectorAll(".stage-view").forEach((v) => {
    v.classList.toggle("active", v.id === "view-" + viewName);
  });
  if (viewName === "pulse") renderPulse();
  if (viewName === "sonic") renderSonic();
  if (viewName === "circle") renderCircle();
  if (viewName === "vip") renderVipView();
  if (viewName === "studio") renderStudio();
}

function updateAccountHeader() {
  const user = getUser();
  const label = document.getElementById("headerAccountLabel");
  const img = document.getElementById("headerAvatarImg");
  const badge = document.getElementById("headerAvatarInitial");

  if (!user) {
    label.textContent = "Sign In";
    img.classList.add("hidden");
    badge.classList.remove("hidden");
    badge.textContent = "M";
    return;
  }

  label.textContent = `${user.channelName}${user.isVip ? " ★" : ""}`;
  if (user.avatarUrl) {
    img.src = resolveAssetUrl(user.avatarUrl);
    img.classList.remove("hidden");
    badge.classList.add("hidden");
  } else {
    img.classList.add("hidden");
    badge.classList.remove("hidden");
    badge.textContent = (user.channelName || "M").charAt(0).toUpperCase();
  }
}

function buildTile(item) {
  const user = getUser();
  const following = getFollowing().includes(item.uploaderEmail);
  const canRemove = user && user.email === item.uploaderEmail;
  const isLiked = user && (user.likedMediaIds || []).includes(item.id);
  const glyph = item.type === "music" ? "♫" : item.type === "short" ? "⚡" : "◈";
  const resolvedMedia = resolveAssetUrl(item.mediaUrl);
  const hasVideoPreview = resolvedMedia && item.type !== "music";

  return `
    <article class="media-tile">
      <div class="tile-cover" onclick="launchTheater('${esc(item.id)}')">
        <span class="type-tag">${esc(item.type)}</span>
        ${
          hasVideoPreview
            ? `<video src="${esc(resolvedMedia)}#t=0.5" preload="metadata" muted></video>`
            : `<span>${glyph}</span>`
        }
        <span class="time-tag">${fmtTime(item.durationSeconds)}</span>
      </div>
      <div class="tile-info">
        <h3 class="tile-title" onclick="launchTheater('${esc(item.id)}')">${esc(item.title)}</h3>
        <div class="tile-creator">${esc(item.channelName)} • ${item.views || 0} plays</div>
        <div class="tile-footer">
          <button type="button" class="btn-glass" onclick="toggleFollow('${esc(item.uploaderEmail)}')">
            ${following ? "In Circle ✓" : "+ Follow"}
          </button>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn-glass" onclick="applaudMedia('${esc(item.id)}')">
              ${isLiked ? "♥" : "♡"} ${item.likes || 0}
            </button>
            ${
              canRemove
                ? `<button type="button" class="btn-crimson" onclick="removeMyUpload('${esc(item.id)}')">Remove</button>`
                : ""
            }
          </div>
        </div>
      </div>
    </article>`;
}

function renderDiscover() {
  const grid = document.getElementById("discoverGrid");
  const user = getUser();
  const filtered = mediaList.filter((m) => {
    const matchSearch =
      !searchTerm ||
      m.title.toLowerCase().includes(searchTerm) ||
      (m.description || "").toLowerCase().includes(searchTerm) ||
      (m.channelName || "").toLowerCase().includes(searchTerm);
    if (!matchSearch) return false;
    if (currentFilter === "all") return true;
    if (currentFilter === "liked") {
      return user && (user.likedMediaIds || []).includes(m.id);
    }
    return m.type === currentFilter;
  });

  grid.innerHTML = filtered.length
    ? filtered.map(buildTile).join("")
    : '<p class="muted">No releases match this filter yet. Click <strong>+ Create / Upload</strong> to upload your first Video, Pulse Short, or Sonic track!</p>';
}

function renderPulse() {
  const viewport = document.getElementById("pulseViewport");
  const shorts = mediaList.filter((m) => m.type === "short");
  if (!shorts.length) {
    viewport.innerHTML = '<p class="muted">No Pulse Shorts (&lt; 90s) published yet.</p>';
    return;
  }
  if (pulseIdx >= shorts.length) pulseIdx = 0;
  if (pulseIdx < 0) pulseIdx = shorts.length - 1;

  const s = shorts[pulseIdx];
  const user = getUser();
  const canRemove = user && user.email === s.uploaderEmail;
  const mediaSrc = resolveAssetUrl(s.mediaUrl);

  viewport.innerHTML = `
    <div class="pulse-frame">
      <div>
        <span class="type-tag" style="position:static;display:inline-block;margin-bottom:10px;">PULSE • ${s.durationSeconds}s</span>
        <h3 style="margin:0 0 6px;font-size:20px;">${esc(s.title)}</h3>
        <p class="muted">${esc(s.description || "")}</p>
      </div>
      ${
        mediaSrc
          ? `<video src="${esc(mediaSrc)}" controls autoplay loop playsinline style="width:100%;max-height:52%;border-radius:14px;background:#000;"></video>`
          : ""
      }
      <div>
        <div style="font-weight:700;margin-bottom:10px;">@${esc(s.channelName)}</div>
        <div class="theater-btns">
          <button type="button" class="btn-glass" onclick="applaudMedia('${esc(s.id)}')">♥ ${s.likes || 0}</button>
          <button type="button" class="btn-gold-pill" onclick="toggleFollow('${esc(s.uploaderEmail)}')">Follow</button>
          ${canRemove ? `<button type="button" class="btn-crimson" onclick="removeMyUpload('${esc(s.id)}')">Remove</button>` : ""}
        </div>
      </div>
    </div>`;
}

function renderSonic() {
  const grid = document.getElementById("sonicGrid");
  const user = getUser();
  let tracks = mediaList.filter((m) => m.type === "music");
  if (sonicSubFilter === "liked") {
    const likedSet = new Set(user?.likedMediaIds || []);
    tracks = tracks.filter((t) => likedSet.has(t.id));
  }
  grid.innerHTML = tracks.length
    ? tracks.map(buildTile).join("")
    : '<p class="muted">No Sonic music tracks in this list yet. Upload an audio track or like Sonic releases!</p>';
}

function renderCircle() {
  const followed = getFollowing();
  document.getElementById("circleCountPill").textContent = `${followed.length} Following`;
  const grid = document.getElementById("circleGrid");
  const items = mediaList.filter((m) => followed.includes(m.uploaderEmail));
  grid.innerHTML = items.length
    ? items.map(buildTile).join("")
    : '<p class="muted">Follow uploaders to curate their Cinema, Pulse Shorts, and Sonic releases here.</p>';
}

function renderVipView() {
  const grid = document.getElementById("vipDirectoryGrid");
  grid.innerHTML = vipDirectory.length
    ? vipDirectory
        .map(
          (v) => `
          <div class="vip-tile">
            <div style="color:#fde68a;font-size:11px;font-weight:800;">★ ${esc(v.vipTier)}</div>
            <h3 style="margin:6px 0 4px;">${esc(v.channelName)}</h3>
            <div class="muted">${esc(v.name)} • ${v.uploadsCount} releases</div>
          </div>`
        )
        .join("")
    : '<p class="muted">No active VIP Subscription Members yet.</p>';
}

function renderStudio() {
  const box = document.getElementById("studioDashboard");
  const user = getUser();
  if (!user) {
    box.innerHTML = `
      <h2 style="margin:0 0 8px;">Creator Profile &amp; Channel Settings</h2>
      <p class="muted" style="margin-bottom:14px;">Sign in to customize your profile photo, channel bio, Sonic likes, and playback settings.</p>
      <button type="button" class="btn-gold-pill" onclick="openAuthModal()">Sign In Now</button>`;
    return;
  }
  const mine = mediaList.filter((m) => m.uploaderEmail === user.email);
  const applause = mine.reduce((sum, m) => sum + (m.likes || 0), 0);
  const likedCount = (user.likedMediaIds || []).length;

  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:16px;">
      <div style="display:flex;align-items:center;gap:16px;">
        <div class="profile-avatar-circle">
          ${
            user.avatarUrl
              ? `<img src="${esc(resolveAssetUrl(user.avatarUrl))}" alt="Avatar" />`
              : `<span>${esc((user.channelName || "M").charAt(0).toUpperCase())}</span>`
          }
        </div>
        <div>
          <h2 style="margin:0 0 4px;">${esc(user.channelName)} ${user.isVip ? "★" : ""}</h2>
          <div class="muted">${esc(user.name)} (${esc(user.email)})</div>
          <div class="muted" style="margin-top:4px;">${esc(user.bio || "Creator on MONTUNE")}</div>
        </div>
      </div>
      <div style="display:flex;gap:10px;">
        <button type="button" class="btn-gold-pill" onclick="openProfileOrAuth()">⚙ Edit Profile Photo &amp; Settings</button>
        <button type="button" class="btn-glass" onclick="openUploadFlow()">+ Upload Media</button>
      </div>
    </div>
    <div style="margin-top:20px;display:flex;gap:24px;flex-wrap:wrap;font-size:14px;padding-top:16px;border-top:1px solid var(--border);">
      <span><strong>${mine.length}</strong> Releases</span>
      <span><strong>${user.followers || 0}</strong> Followers</span>
      <span><strong>${applause}</strong> Total Likes Received</span>
      <span><strong>${likedCount}</strong> Saved Sonic &amp; Video Likes</span>
    </div>`;
}

window.launchTheater = function (id) {
  const item = mediaList.find((m) => m.id === id);
  if (!item) return;
  activeTheaterMedia = item;
  const user = getUser();

  document.getElementById("theaterTitle").textContent = item.title;
  document.getElementById("theaterCreator").textContent = item.channelName;
  document.getElementById("theaterMeta").textContent = ` • ${item.type.toUpperCase()} • ${fmtTime(item.durationSeconds)}`;
  document.getElementById("theaterLikes").textContent = item.likes || 0;
  document.getElementById("theaterDesc").textContent = item.description || "No description added.";

  const screen = document.getElementById("theaterScreen");
  const resolved = resolveAssetUrl(item.mediaUrl);
  if (resolved && item.type === "music") {
    screen.innerHTML = `<audio controls autoplay src="${esc(resolved)}"></audio>`;
  } else if (resolved) {
    screen.innerHTML = `<video controls autoplay src="${esc(resolved)}"></video>`;
  } else {
    screen.innerHTML = `<div style="text-align:center;">
      <div style="font-size:46px;margin-bottom:10px;">${item.type === "music" ? "♫" : "◈"}</div>
      <div>Playing <strong>${esc(item.title)}</strong> (${fmtTime(item.durationSeconds)})</div>
    </div>`;
  }

  document.getElementById("theaterLikeBtn").onclick = () => applaudMedia(item.id);
  document.getElementById("theaterFollowBtn").onclick = () => toggleFollow(item.uploaderEmail);

  const remBtn = document.getElementById("theaterRemoveBtn");
  if (user && user.email === item.uploaderEmail) {
    remBtn.classList.remove("hidden");
    remBtn.onclick = () => removeMyUpload(item.id);
  } else {
    remBtn.classList.add("hidden");
  }

  openModal("theaterModal");
};

window.applaudMedia = async function (id) {
  const user = getUser();
  const res = await fetch(`${API_BASE}/api/frontend/media/${encodeURIComponent(id)}/like`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: user?.email || "" })
  }).catch(() => null);

  if (res && res.ok) {
    const data = await res.json();
    if (user && Array.isArray(data.likedMediaIds)) {
      user.likedMediaIds = data.likedMediaIds;
      setUser(user);
    }
  }
  await syncAllData();
  if (activeTheaterMedia && activeTheaterMedia.id === id) {
    const updated = mediaList.find((m) => m.id === id);
    if (updated) document.getElementById("theaterLikes").textContent = updated.likes || 0;
  }
};

window.removeMyUpload = async function (id) {
  const user = getUser();
  if (!user) return;
  const res = await fetch(`${API_BASE}/api/media/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { "x-uploader-email": user.email }
  });
  const data = await res.json();
  if (!res.ok) {
    alert(data.error || "Only the original uploader or admin can remove this item.");
    return;
  }
  closeModal("theaterModal");
  await syncAllData();
};

// Auto-fill title & duration when selecting a local video or audio file
document.getElementById("pubFile").addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  document.getElementById("pubFileLabel").textContent = file.name;
  const titleInput = document.getElementById("pubTitle");
  if (!titleInput.value.trim()) {
    titleInput.value = file.name.replace(/\.[^/.]+$/, "");
  }
  const url = URL.createObjectURL(file);
  const probe = document.createElement(file.type.startsWith("audio/") ? "audio" : "video");
  probe.preload = "metadata";
  probe.onloadedmetadata = () => {
    if (probe.duration && isFinite(probe.duration)) {
      const secs = Math.min(7200, Math.max(1, Math.round(probe.duration)));
      document.getElementById("pubDuration").value = secs;
    }
    URL.revokeObjectURL(url);
  };
  probe.src = url;
});

document.getElementById("accountForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = document.getElementById("accError");
  err.textContent = "";

  const res = await fetch(`${API_BASE}/api/frontend/users/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: document.getElementById("accName").value.trim(),
      channelName: document.getElementById("accChannel").value.trim(),
      email: document.getElementById("accEmail").value.trim(),
      isVip: document.getElementById("accVip").checked,
      vipTier: "Gold VIP"
    })
  });
  const data = await res.json();
  if (!res.ok) {
    err.textContent = data.error || "Sign-in failed.";
    return;
  }
  setUser(data.user);
  updateAccountHeader();
  closeModal("accountModal");
  await syncAllData();
});

// Live preview when user picks a new profile avatar photo
document.getElementById("settingsAvatarInput").addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const img = document.getElementById("settingsAvatarPreview");
  img.src = URL.createObjectURL(file);
  img.classList.remove("hidden");
  document.getElementById("settingsAvatarFallback").classList.add("hidden");
});

document.getElementById("profileSettingsForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = getUser();
  if (!user) return;

  const formData = new FormData();
  formData.append("email", user.email);
  formData.append("name", document.getElementById("setDisplayName").value.trim());
  formData.append("channelName", document.getElementById("setChannelName").value.trim());
  formData.append("bio", document.getElementById("setBio").value.trim());
  formData.append("autoplay", document.getElementById("setAutoplay").checked);
  formData.append("spatialSonic", document.getElementById("setSpatialSonic").checked);
  formData.append("privateLikes", document.getElementById("setPrivateLikes").checked);
  formData.append("isVip", document.getElementById("setVipStatus").checked);

  const avatarFile = document.getElementById("settingsAvatarInput").files[0];
  if (avatarFile) formData.append("avatarFile", avatarFile);

  const res = await fetch(`${API_BASE}/api/frontend/users/profile`, {
    method: "POST",
    body: formData
  });
  const data = await res.json();
  if (res.ok && data.user) {
    setUser(data.user);
    updateAccountHeader();
    closeModal("profileSettingsModal");
    await syncAllData();
  }
});

document.getElementById("logoutCreatorBtn").addEventListener("click", () => {
  setUser(null);
  updateAccountHeader();
  closeModal("profileSettingsModal");
  renderEverything();
});

document.getElementById("publishForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const err = document.getElementById("pubError");
  err.textContent = "";
  const user = getUser();
  if (!user) {
    closeModal("publishModal");
    openAuthModal();
    return;
  }

  const durationSeconds = Number(document.getElementById("pubDuration").value);
  if (durationSeconds > 7200) {
    err.textContent = "Videos cannot exceed 2 hours (7200 seconds).";
    return;
  }

  const formData = new FormData();
  formData.append("uploaderEmail", user.email);
  formData.append("title", document.getElementById("pubTitle").value.trim());
  formData.append("description", document.getElementById("pubDesc").value.trim());
  formData.append("type", document.getElementById("pubType").value);
  formData.append("durationSeconds", String(durationSeconds));

  const fInput = document.getElementById("pubFile");
  if (fInput.files && fInput.files[0]) {
    formData.append("mediaFile", fInput.files[0]);
  }

  const wrap = document.getElementById("uploadProgressWrap");
  const fill = document.getElementById("uploadProgressFill");
  const btn = document.getElementById("pubSubmitBtn");
  wrap.classList.remove("hidden");
  btn.disabled = true;

  const xhr = new XMLHttpRequest();
  xhr.open("POST", `${API_BASE}/api/frontend/media`);
  xhr.upload.onprogress = (ev) => {
    if (ev.lengthComputable) {
      fill.style.width = `${Math.round((ev.loaded / ev.total) * 100)}%`;
    }
  };
  xhr.onload = async () => {
    wrap.classList.add("hidden");
    fill.style.width = "0%";
    btn.disabled = false;
    if (xhr.status >= 400) {
      try {
        err.textContent = JSON.parse(xhr.responseText).error || "Upload blocked.";
      } catch {
        err.textContent = "Upload blocked.";
      }
      return;
    }
    document.getElementById("publishForm").reset();
    document.getElementById("pubFileLabel").textContent = "Select Video or Audio File from Device";
    closeModal("publishModal");
    await syncAllData();
  };
  xhr.onerror = () => {
    wrap.classList.add("hidden");
    btn.disabled = false;
    err.textContent = "Network error while uploading.";
  };
  xhr.send(formData);
});

function renderEverything() {
  renderDiscover();
  renderPulse();
  renderSonic();
  renderCircle();
  renderVipView();
  renderStudio();
}

async function syncAllData() {
  const notice = document.getElementById("globalNotice");
  try {
    const [feedRes, vipRes] = await Promise.all([
      fetch(`${API_BASE}/api/frontend/feed`),
      fetch(`${API_BASE}/api/vip/members`)
    ]);
    const feed = await feedRes.json();
    const vip = await vipRes.json();

    mediaList = feed.media || [];
    activeCreators = feed.creators || [];
    vipDirectory = vip.vipMembers || [];

    const user = getUser();
    if (user && !activeCreators.find((c) => c.email === user.email)) {
      notice.classList.remove("hidden");
      notice.textContent = "Your channel is currently suspended due to an admin strike.";
    } else {
      notice.classList.add("hidden");
    }
    renderEverything();
  } catch {
    notice.classList.remove("hidden");
    notice.textContent = "Start the backend server (node server.js) to sync live uploads and VIP members.";
  }
}

document.querySelectorAll(".rail-btn[data-view]").forEach((btn) => {
  btn.addEventListener("click", () => navigateView(btn.dataset.view));
});

document.querySelectorAll(".f-pill").forEach((pill) => {
  pill.addEventListener("click", () => {
    document.querySelectorAll(".f-pill").forEach((p) => p.classList.remove("active"));
    pill.classList.add("active");
    currentFilter = pill.dataset.filter;
    renderDiscover();
  });
});

document.getElementById("sonicAllBtn").addEventListener("click", () => {
  sonicSubFilter = "all";
  document.getElementById("sonicAllBtn").className = "btn-gold-pill";
  document.getElementById("sonicLikedBtn").className = "btn-glass";
  renderSonic();
});

document.getElementById("sonicLikedBtn").addEventListener("click", () => {
  sonicSubFilter = "liked";
  document.getElementById("sonicLikedBtn").className = "btn-gold-pill";
  document.getElementById("sonicAllBtn").className = "btn-glass";
  renderSonic();
});

document.getElementById("omniSearchInput").addEventListener("input", (e) => {
  searchTerm = e.target.value.trim().toLowerCase();
  renderDiscover();
});

document.getElementById("accountTriggerBtn").addEventListener("click", openProfileOrAuth);
document.getElementById("topPublishBtn").addEventListener("click", openUploadFlow);
document.getElementById("railPublishBtn").addEventListener("click", openUploadFlow);
document.getElementById("pulsePrevBtn").addEventListener("click", () => {
  pulseIdx -= 1;
  renderPulse();
});
document.getElementById("pulseNextBtn").addEventListener("click", () => {
  pulseIdx += 1;
  renderPulse();
});

updateAccountHeader();
syncAllData();
(function attachSessionSyncAndEsc() {
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    document.querySelectorAll(".modal-backdrop:not(.hidden)").forEach((modal) => {
      modal.classList.add("hidden");
    });
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      syncAllData();
    }
  });
})();
// =========================================================
// LIVE STREAMING LOGIC (YouTube / Facebook Live Style)
// =========================================================
let liveStreams = [];
let activeLiveStream = null;
let localMediaStream = null;
let livePollTimer = null;
let liveClockTimer = null;
let liveSecondsElapsed = 0;

function openGoLiveFlow() {
  if (!getUser()) {
    openAuthModal();
    return;
  }
  document.getElementById("goLiveError").textContent = "";
  openModal("goLiveModal");
}

function formatLiveClock(secs) {
  const m = String(Math.floor(secs / 60)).padStart(2, "0");
  const s = String(secs % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function renderLiveChat(messages) {
  const feed = document.getElementById("liveChatFeed");
  if (!feed) return;
  feed.innerHTML = (messages || [])
    .map(
      (m) => `
      <div class="live-chat-msg">
        <strong>${esc(m.author)}:</strong>
        <span>${esc(m.text)}</span>
      </div>`
    )
    .join("");
  feed.scrollTop = feed.scrollHeight;
}

function renderLiveGrid() {
  const grid = document.getElementById("liveStreamsGrid");
  if (!grid) return;
  if (!liveStreams.length) {
    grid.innerHTML =
      '<p class="muted">No creators are live right now. Click <strong>● Go Live</strong> to start the first broadcast!</p>';
    return;
  }

  grid.innerHTML = liveStreams
    .map(
      (s) => `
      <article class="media-tile">
        <div class="tile-cover" onclick="watchLiveStream('${esc(s.id)}')">
          <span class="type-tag" style="background:#ef4444;color:#fff;">● LIVE</span>
          <span style="font-size:36px;">📡</span>
          <span class="time-tag">${esc(s.category)}</span>
        </div>
        <div class="tile-info">
          <h3 class="tile-title" onclick="watchLiveStream('${esc(s.id)}')">${esc(s.title)}</h3>
          <div class="tile-creator">${esc(s.channelName)} ${s.isVip ? "★" : ""} • ${s.viewers || 1} watching</div>
          <div class="tile-footer">
            <button type="button" class="btn-live-pill" onclick="watchLiveStream('${esc(s.id)}')">Watch Live</button>
            <span class="muted" style="font-size:12px;">♥ ${s.likes || 0}</span>
          </div>
        </div>
      </article>`
    )
    .join("");
}

async function fetchLiveStreams() {
  try {
    const res = await fetch(`${API_BASE}/api/frontend/live`);
    const data = await res.json();
    liveStreams = data.streams || [];
    renderLiveGrid();

    if (activeLiveStream) {
      const updated = liveStreams.find((s) => s.id === activeLiveStream.id);
      if (updated) {
        activeLiveStream = updated;
        document.getElementById("liveLikeCount").textContent = updated.likes || 0;
        document.getElementById("liveViewerCount").textContent = `${updated.viewers || 1} watching`;
        renderLiveChat(updated.chat);
      }
    }
  } catch (_) {}
}

window.watchLiveStream = function (streamId) {
  const stream = liveStreams.find((s) => s.id === streamId);
  if (!stream) return;
  activeLiveStream = stream;

  const box = document.getElementById("liveStudioActiveBox");
  box.classList.remove("hidden");
  document.getElementById("liveActiveTitle").textContent = stream.title;
  document.getElementById("liveActiveHost").textContent = `${stream.channelName} • ${stream.category}`;
  document.getElementById("liveLikeCount").textContent = stream.likes || 0;
  document.getElementById("liveViewerCount").textContent = `${stream.viewers || 1} watching`;
  renderLiveChat(stream.chat);

  const user = getUser();
  const isHost = user && user.email === stream.hostEmail;
  document.getElementById("liveMuteBtn").classList.toggle("hidden", !isHost);
  document.getElementById("liveCamToggleBtn").classList.toggle("hidden", !isHost);
  document.getElementById("liveEndBtn").textContent = isHost ? "End Stream" : "Leave Stream";
};

document.getElementById("topGoLiveBtn")?.addEventListener("click", openGoLiveFlow);

document.getElementById("goLiveForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = getUser();
  if (!user) return openAuthModal();

  const err = document.getElementById("goLiveError");
  err.textContent = "";

  const wantCam = document.getElementById("liveEnableCam").checked;
  const wantMic = document.getElementById("liveEnableMic").checked;

  try {
    if (wantCam || wantMic) {
      localMediaStream = await navigator.mediaDevices.getUserMedia({
        video: wantCam,
        audio: wantMic
      });
    }
  } catch (mediaErr) {
    err.textContent = "Camera/Mic permission denied. Allow access in Chrome or uncheck Camera/Mic to start audio-less live room.";
    return;
  }

  const res = await fetch(`${API_BASE}/api/frontend/live/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: user.email,
      title: document.getElementById("liveTitleInput").value.trim(),
      category: document.getElementById("liveCategoryInput").value
    })
  });
  const data = await res.json();
  if (!res.ok) {
    err.textContent = data.error || "Could not start live stream.";
    return;
  }

  activeLiveStream = data.stream;
  closeModal("goLiveModal");
  navigateView("live");

  const videoEl = document.getElementById("liveCameraVideo");
  if (localMediaStream) {
    videoEl.srcObject = localMediaStream;
  }

  document.getElementById("liveStudioActiveBox").classList.remove("hidden");
  document.getElementById("liveActiveTitle").textContent = activeLiveStream.title;
  document.getElementById("liveActiveHost").textContent = `${activeLiveStream.channelName} • LIVE NOW`;
  document.getElementById("liveLikeCount").textContent = "0";
  document.getElementById("liveMuteBtn").classList.remove("hidden");
  document.getElementById("liveCamToggleBtn").classList.remove("hidden");
  document.getElementById("liveEndBtn").textContent = "End Stream";
  renderLiveChat(activeLiveStream.chat);

  clearInterval(liveClockTimer);
  liveSecondsElapsed = 0;
  liveClockTimer = setInterval(() => {
    liveSecondsElapsed += 1;
    document.getElementById("liveTimerBadge").textContent = formatLiveClock(liveSecondsElapsed);
  }, 1000);

  await fetchLiveStreams();
});

document.getElementById("liveMuteBtn")?.addEventListener("click", () => {
  if (!localMediaStream) return;
  const track = localMediaStream.getAudioTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  document.getElementById("liveMuteBtn").textContent = track.enabled ? "🎙 Mute" : "🔇 Unmute";
});

document.getElementById("liveCamToggleBtn")?.addEventListener("click", () => {
  if (!localMediaStream) return;
  const track = localMediaStream.getVideoTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  document.getElementById("liveCamToggleBtn").textContent = track.enabled ? "📷 Camera Off" : "📷 Camera On";
});

document.getElementById("liveReactBtn")?.addEventListener("click", async () => {
  if (!activeLiveStream) return;
  const res = await fetch(`${API_BASE}/api/frontend/live/${encodeURIComponent(activeLiveStream.id)}/react`, {
    method: "POST"
  }).catch(() => null);
  if (res && res.ok) {
    const data = await res.json();
    document.getElementById("liveLikeCount").textContent = data.likes;
  }
});

document.getElementById("liveChatForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activeLiveStream) return;
  const input = document.getElementById("liveChatInput");
  const text = input.value.trim();
  if (!text) return;

  const user = getUser();
  input.value = "";
  const res = await fetch(`${API_BASE}/api/frontend/live/${encodeURIComponent(activeLiveStream.id)}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      author: user ? user.channelName : "Guest Viewer",
      text
    })
  }).catch(() => null);

  if (res && res.ok) {
    const data = await res.json();
    renderLiveChat(data.chat);
  }
});

document.getElementById("liveEndBtn")?.addEventListener("click", async () => {
  const user = getUser();
  if (activeLiveStream && user && user.email === activeLiveStream.hostEmail) {
    await fetch(`${API_BASE}/api/frontend/live/${encodeURIComponent(activeLiveStream.id)}/end`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: user.email })
    }).catch(() => {});
  }

  if (localMediaStream) {
    localMediaStream.getTracks().forEach((t) => t.stop());
    localMediaStream = null;
  }
  clearInterval(liveClockTimer);
  activeLiveStream = null;
  document.getElementById("liveStudioActiveBox").classList.add("hidden");
  await fetchLiveStreams();
});

// Hook Live rail button & auto-refresh active streams every 4s
document.querySelector('.rail-btn[data-view="live"]')?.addEventListener("click", () => {
  navigateView("live");
  fetchLiveStreams();
});

fetchLiveStreams();
livePollTimer = setInterval(fetchLiveStreams, 4000);
// =========================================================
// LIVE SCREEN SHARE (getDisplayMedia)
// =========================================================
let screenShareStream = null;
let isSharingScreen = false;

async function startScreenCapture() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    throw new Error("Screen sharing is not supported in this browser.");
  }

  const displayStream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 30, max: 60 } },
    audio: true
  });

  const combined = new MediaStream();
  displayStream.getVideoTracks().forEach((track) => combined.addTrack(track));

  // Preserve mic track from existing localMediaStream if present, else use display audio
  if (localMediaStream) {
    localMediaStream.getAudioTracks().forEach((track) => {
      if (track.readyState === "live") combined.addTrack(track);
    });
  }
  displayStream.getAudioTracks().forEach((track) => combined.addTrack(track));

  const primaryVideoTrack = displayStream.getVideoTracks()[0];
  if (primaryVideoTrack) {
    primaryVideoTrack.addEventListener("ended", () => {
      stopScreenCapture();
    });
  }

  screenShareStream = displayStream;
  isSharingScreen = true;
  document.getElementById("liveCameraVideo").srcObject = combined;
  const btn = document.getElementById("liveScreenShareBtn");
  if (btn) btn.textContent = "🛑 Stop Screen Share";
  return combined;
}

function stopScreenCapture() {
  if (screenShareStream) {
    screenShareStream.getTracks().forEach((t) => t.stop());
    screenShareStream = null;
  }
  isSharingScreen = false;

  const videoEl = document.getElementById("liveCameraVideo");
  if (videoEl) {
    videoEl.srcObject = localMediaStream || null;
  }
  const btn = document.getElementById("liveScreenShareBtn");
  if (btn) btn.textContent = "🖥 Share Screen";
}

document.getElementById("liveScreenShareBtn")?.addEventListener("click", async () => {
  try {
    if (!isSharingScreen) {
      await startScreenCapture();
    } else {
      stopScreenCapture();
    }
  } catch (err) {
    alert(err?.message || "Unable to share screen.");
  }
});

// When starting from Go Live modal with "Share Screen Instead of Camera" checked
const liveGoFormEl = document.getElementById("goLiveForm");
if (liveGoFormEl) {
  liveGoFormEl.addEventListener(
    "submit",
    async (e) => {
      const shareChecked = document.getElementById("liveEnableScreen")?.checked;
      if (!shareChecked) return;
      // Let the existing handler create the stream, then attach display capture
      setTimeout(async () => {
        if (activeLiveStream) {
          try {
            await startScreenCapture();
          } catch (_) {}
        }
      }, 350);
    },
    true
  );
}

// Clean up screen capture when stream ends
const liveEndButtonEl = document.getElementById("liveEndBtn");
if (liveEndButtonEl) {
  liveEndButtonEl.addEventListener("click", () => {
    stopScreenCapture();
  });
}
// =========================================================
// BRIGHT / DARK THEME TOGGLE + EXPLICIT LOGIN FLOW
// =========================================================
const THEME_STORAGE_KEY = "montune_theme_mode";

function applyThemeMode(mode) {
  const cleanMode = mode === "bright" ? "bright" : "dark";
  document.documentElement.setAttribute("data-theme", cleanMode);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, cleanMode);
  } catch (_) {}

  const btn = document.getElementById("themeToggleBtn");
  if (btn) {
    btn.textContent = cleanMode === "bright" ? "🌙 Dark" : "☀ Bright";
  }
}

function setAuthModalTab(mode) {
  const isLogin = mode !== "register";
  const titleEl = document.getElementById("accountModalTitle");
  const loginTab = document.getElementById("authTabLogin");
  const regTab = document.getElementById("authTabRegister");
  const loginForm = document.getElementById("loginForm");
  const regForm = document.getElementById("accountForm");

  if (titleEl) titleEl.textContent = isLogin ? "Login to MONTUNE" : "Create MONTUNE Account";
  if (loginTab) loginTab.classList.toggle("active", isLogin);
  if (regTab) regTab.classList.toggle("active", !isLogin);
  if (loginForm) loginForm.classList.toggle("hidden", !isLogin);
  if (regForm) regForm.classList.toggle("hidden", isLogin);
}

// Initialize theme on load
(function initThemeAndLogin() {
  let savedTheme = "dark";
  try {
    savedTheme = localStorage.getItem(THEME_STORAGE_KEY) || "dark";
  } catch (_) {}
  applyThemeMode(savedTheme);

  document.getElementById("themeToggleBtn")?.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme") || "dark";
    applyThemeMode(current === "dark" ? "bright" : "dark");
  });

  document.getElementById("authTabLogin")?.addEventListener("click", () => setAuthModalTab("login"));
  document.getElementById("authTabRegister")?.addEventListener("click", () => setAuthModalTab("register"));

  const loginForm = document.getElementById("loginForm");
  if (loginForm) {
    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = document.getElementById("loginError");
      if (errEl) errEl.textContent = "";

      const email = (document.getElementById("loginEmail")?.value || "").trim().toLowerCase();
      const channelName = (document.getElementById("loginChannel")?.value || "").trim();
      if (!email) {
        if (errEl) errEl.textContent = "Please enter your email address.";
        return;
      }

      try {
        const res = await fetch("/api/frontend/users/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, channelName })
        });
        const data = await res.json();
        if (!res.ok || !data.user) {
          if (errEl) errEl.textContent = data.error || "Unable to login.";
          return;
        }

        if (typeof saveUser === "function") {
          saveUser(data.user);
        } else {
          localStorage.setItem("montune_user", JSON.stringify(data.user));
        }

        closeModal("accountModal");
        if (typeof syncAccountUI === "function") syncAccountUI();
        if (typeof loadFeed === "function") await loadFeed();
      } catch (err) {
        if (errEl) errEl.textContent = err?.message || "Network error during login.";
      }
    });
  }
})();