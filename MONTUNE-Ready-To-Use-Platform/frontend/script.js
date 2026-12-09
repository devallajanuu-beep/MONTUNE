const API_BASE = window.location.origin.startsWith("http")
  ? window.location.origin
  : "http://localhost:3000";

const THEME_STORAGE_KEY = "montune_theme_mode";
const SESSION_TOKEN_KEY = "montune_active_session_token";
const FOLLOWING_STORAGE_KEY = "montune_circle_following";

const GOOGLE_CLIENT_ID = "293321300359-7d81eb7h9tig6hemqsonms3t0l9mvo5t.apps.googleusercontent.com";

// Add TURN servers here when deploying across strict NATs/firewalls/mobile networks
const TURN_SERVERS = [];

const RTC_CONFIG = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    ...TURN_SERVERS
  ],
  iceCandidatePoolSize: 4
};

let currentSessionUser = null;
let mediaList = [];
let activeCreators = [];
let vipDirectory = [];
let liveStreams = [];
let currentFilter = "all";
let sonicSubFilter = "all";
let searchTerm = "";
let pulseIdx = 0;
let activeTheaterMedia = null;
let activeLiveStream = null;
let localMediaStream = null;
let screenShareStream = null;
let isSharingScreen = false;
let livePollTimer = null;
let liveClockTimer = null;
let liveSecondsElapsed = 0;
let pendingDeepLink = null;

// WebRTC state for host and global viewers
let hostMasterStream = null;
let storedHostOfferDesc = null;
let hostPeerConnections = new Map();
let hostSignalTimer = null;
let viewerPeerConnection = null;
let viewerPollTimer = null;
let activeViewerId = null;
let appliedOfferVersion = 0;
let viewerOfferRetryTimer = null;

// Web Audio & Google OAuth state
let montuneAudioCtx = null;
let googleTokenClient = null;
let activeGoogleStatusEl = null;

// DaVinci / Premiere-style Video Editor state
let editorRafId = null;
let editorAudioCtx = null;
let editorAudioSource = null;
let editorGainNode = null;
let editorObjectUrl = "";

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

function formatLiveClock(secs) {
  const m = String(Math.floor(secs / 60)).padStart(2, "0");
  const s = String(secs % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function resolveAssetUrl(url) {
  if (!url) return "";
  if (url.startsWith("http") || url.startsWith("blob:")) return url;
  return `${API_BASE}${url.startsWith("/") ? "" : "/"}${url}`;
}

async function parseApiJson(res) {
  const rawText = await res.text();
  if (!rawText) return {};
  try {
    return JSON.parse(rawText);
  } catch {
    const snippet = rawText.replace(/\s+/g, " ").trim().slice(0, 90);
    throw new Error(`Expected JSON from server (HTTP ${res.status}), got: ${snippet}`);
  }
}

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

function getMontuneAudioContext() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!montuneAudioCtx) {
    montuneAudioCtx = new AudioCtx();
  }
  if (montuneAudioCtx.state === "suspended") {
    montuneAudioCtx.resume().catch(() => {});
  }
  return montuneAudioCtx;
}

function playTapSound(variant = "tap") {
  const user = getUser();
  if (user && user.settings && user.settings.spatialSonic === false) return;

  try {
    const ctx = getMontuneAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    if (variant === "live") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(780, now + 0.08);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.06, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.095);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.1);
      return;
    }

    if (variant === "nav") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(620, now);
      osc.frequency.exponentialRampToValueAtTime(440, now + 0.045);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.045, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.055);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.06);
      return;
    }

    osc.type = "sine";
    osc.frequency.setValueAtTime(740, now);
    osc.frequency.exponentialRampToValueAtTime(290, now + 0.032);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.05, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.038);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.042);
  } catch (_) {}
}

function getAuthToken() {
  try {
    return sessionStorage.getItem(SESSION_TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

function setAuthToken(token) {
  try {
    if (!token) sessionStorage.removeItem(SESSION_TOKEN_KEY);
    else sessionStorage.setItem(SESSION_TOKEN_KEY, token);
  } catch (_) {}
}

function authHeaders(extra = {}) {
  const tok = getAuthToken();
  return tok ? { ...extra, Authorization: `Bearer ${tok}` } : { ...extra };
}

function buildShareUrl(paramsObj) {
  const base = `${window.location.origin}/frontend/`;
  const qs = new URLSearchParams(paramsObj);
  return `${base}?${qs.toString()}`;
}

async function copyShareLink(url, label = "Link") {
  try {
    await navigator.clipboard.writeText(url);
    alert(`${label} copied! Paste in any browser URL bar:\n${url}`);
  } catch {
    prompt(`Copy this ${label} and paste into any browser:`, url);
  }
}

function getUser() {
  return currentSessionUser;
}

function setUser(user) {
  currentSessionUser = user || null;
  refreshPointsUi();
}

function setWorkspaceLocked(locked) {
  const gate = document.getElementById("credentialGateOverlay");
  const mainStage = document.querySelector(".main-stage");
  const navRail = document.querySelector(".nav-rail");
  if (gate) gate.classList.toggle("hidden", !locked);
  if (mainStage) mainStage.classList.toggle("locked-blur", locked);
  if (navRail) navRail.classList.toggle("locked-blur", locked);
  if (locked) {
    initKeepUsingGoogle();
  }
}

function clearPrivateWorkspaceState() {
  mediaList = [];
  activeCreators = [];
  vipDirectory = [];
  liveStreams = [];
  activeTheaterMedia = null;
  activeLiveStream = null;
  storedHostOfferDesc = null;
  stopHostWebRtc();
  stopViewerWebRtc();
  refreshPointsUi();
  renderEverything();
}

function getFollowing() {
  try {
    return JSON.parse(localStorage.getItem(FOLLOWING_STORAGE_KEY) || "[]");
  } catch {
    return [];
  }
}

function toggleFollow(email) {
  const user = getUser();
  if (!user || !getAuthToken()) {
    setWorkspaceLocked(true);
    return;
  }
  const list = getFollowing();
  const i = list.indexOf(email);
  if (i >= 0) list.splice(i, 1);
  else list.push(email);
  localStorage.setItem(FOLLOWING_STORAGE_KEY, JSON.stringify(list));
  renderEverything();
}

function switchAuthTabs(loginBtnId, signupBtnId, loginFormId, signupFormId, mode) {
  const isLogin = mode === "login";
  document.getElementById(loginBtnId)?.classList.toggle("active", isLogin);
  document.getElementById(signupBtnId)?.classList.toggle("active", !isLogin);
  document.getElementById(loginFormId)?.classList.toggle("hidden", !isLogin);
  document.getElementById(signupFormId)?.classList.toggle("hidden", isLogin);
}

function openModal(id) {
  document.getElementById(id)?.classList.remove("hidden");
  if (id === "accountModal") {
    initKeepUsingGoogle();
  }
}

function closeModal(id) {
  document.getElementById(id)?.classList.add("hidden");
}

async function completeAuthenticatedSession(token, user) {
  setAuthToken(token);
  setUser(user);
  updateAccountHeader();
  closeModal("accountModal");
  setWorkspaceLocked(false);
  await syncAllData();
  await fetchLiveStreams();
  if (pendingDeepLink) {
    const next = pendingDeepLink;
    pendingDeepLink = null;
    executeDeepLink(next);
  }
}

async function submitManualLogin(email, password, errorElId) {
  const errEl = document.getElementById(errorElId);
  if (errEl) errEl.textContent = "";
  try {
    const res = await fetch(`${API_BASE}/api/frontend/users/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password })
    });
    const data = await parseApiJson(res);
    if (!res.ok || !data.user || !data.token) {
      if (errEl) errEl.textContent = data.error || "Invalid email or password.";
      return;
    }
    await completeAuthenticatedSession(data.token, data.user);
  } catch (err) {
    if (errEl) errEl.textContent = err?.message || "Network error during login.";
  }
}

async function submitManualSignup(payload, errorElId) {
  const errEl = document.getElementById(errorElId);
  if (errEl) errEl.textContent = "";
  try {
    const res = await fetch(`${API_BASE}/api/frontend/users/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await parseApiJson(res);
    if (!res.ok || !data.user || !data.token) {
      if (errEl) errEl.textContent = data.error || "Could not create account.";
      return;
    }
    await completeAuthenticatedSession(data.token, data.user);
  } catch (err) {
    if (errEl) errEl.textContent = err?.message || "Network error during sign up.";
  }
}

function ensureGoogleTokenClient() {
  if (googleTokenClient) return googleTokenClient;
  if (!GOOGLE_CLIENT_ID || GOOGLE_CLIENT_ID.startsWith("YOUR_GOOGLE_CLIENT_ID")) {
    return null;
  }
  if (!window.google?.accounts?.oauth2) return null;

  googleTokenClient = window.google.accounts.oauth2.initTokenClient({
    client_id: GOOGLE_CLIENT_ID,
    scope: "openid email profile",
    prompt: "select_account",
    callback: async (tokenResponse) => {
      const statusEl = activeGoogleStatusEl || document.getElementById("googleAuthStatus");
      if (!tokenResponse || !tokenResponse.access_token) {
        if (statusEl) statusEl.textContent = "Google sign-in was cancelled.";
        return;
      }

      try {
        if (statusEl) statusEl.textContent = "Signing in with Google...";
        const res = await fetch(`${API_BASE}/api/frontend/users/google-oauth`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            accessToken: tokenResponse.access_token
          })
        });
        const data = await parseApiJson(res);
        if (!res.ok || !data.user || !data.token) {
          if (statusEl) statusEl.textContent = data.error || "Google authentication failed.";
          return;
        }

        if (statusEl) statusEl.textContent = "";
        await completeAuthenticatedSession(data.token, data.user);
      } catch (err) {
        if (statusEl) statusEl.textContent = err?.message || "Network error during Google sign-in.";
      }
    }
  });

  return googleTokenClient;
}

function triggerGoogleAccountChooser(statusElementId) {
  const statusEl = document.getElementById(statusElementId);
  activeGoogleStatusEl = statusEl || document.getElementById("googleAuthStatus");
  if (activeGoogleStatusEl) activeGoogleStatusEl.textContent = "";

  if (!GOOGLE_CLIENT_ID || GOOGLE_CLIENT_ID.startsWith("YOUR_GOOGLE_CLIENT_ID")) {
    if (activeGoogleStatusEl) {
      activeGoogleStatusEl.textContent =
        "Set GOOGLE_CLIENT_ID in frontend/script.js and Render env to enable Google Sign-In.";
    }
    return;
  }

  const client = ensureGoogleTokenClient();
  if (!client) {
    if (activeGoogleStatusEl) {
      activeGoogleStatusEl.textContent = "Loading Google account chooser...";
    }
    setTimeout(() => {
      const retryClient = ensureGoogleTokenClient();
      if (retryClient) {
        retryClient.requestAccessToken({ prompt: "select_account" });
      } else if (activeGoogleStatusEl) {
        activeGoogleStatusEl.textContent =
          "Could not load Google Sign-In. Check authorized origins in Google Cloud Console.";
      }
    }, 500);
    return;
  }

  client.requestAccessToken({ prompt: "select_account" });
}

function initKeepUsingGoogle() {
  ensureGoogleTokenClient();
  const gateBtn = document.getElementById("keepUsingGoogleBtn");
  const modalBtn = document.getElementById("modalKeepUsingGoogleBtn");
  const statusEl = document.getElementById("googleAuthStatus");

  if (!GOOGLE_CLIENT_ID || GOOGLE_CLIENT_ID.startsWith("YOUR_GOOGLE_CLIENT_ID")) {
    if (statusEl) {
      statusEl.textContent =
        "Set GOOGLE_CLIENT_ID in frontend/script.js and Render env to enable Google Sign-In.";
    }
  } else if (statusEl) {
    statusEl.textContent = "";
  }

  if (gateBtn) {
    gateBtn.onclick = () => triggerGoogleAccountChooser("googleAuthStatus");
  }
  if (modalBtn) {
    modalBtn.onclick = () => triggerGoogleAccountChooser("modalGoogleAuthStatus");
  }
}

document.getElementById("gateTabLogin")?.addEventListener("click", () => {
  switchAuthTabs("gateTabLogin", "gateTabSignup", "gateManualLoginForm", "gateManualSignupForm", "login");
});

document.getElementById("gateTabSignup")?.addEventListener("click", () => {
  switchAuthTabs("gateTabLogin", "gateTabSignup", "gateManualLoginForm", "gateManualSignupForm", "signup");
});

document.getElementById("modalTabLogin")?.addEventListener("click", () => {
  switchAuthTabs("modalTabLogin", "modalTabSignup", "modalManualLoginForm", "modalManualSignupForm", "login");
});

document.getElementById("modalTabSignup")?.addEventListener("click", () => {
  switchAuthTabs("modalTabLogin", "modalTabSignup", "modalManualLoginForm", "modalManualSignupForm", "signup");
});

document.getElementById("gateManualLoginForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  await submitManualLogin(
    document.getElementById("gateLoginEmail").value.trim(),
    document.getElementById("gateLoginPassword").value,
    "gateLoginError"
  );
});

document.getElementById("gateManualSignupForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  await submitManualSignup(
    {
      name: document.getElementById("gateSignupName").value.trim(),
      channelName: document.getElementById("gateSignupChannel").value.trim(),
      email: document.getElementById("gateSignupEmail").value.trim(),
      password: document.getElementById("gateSignupPassword").value
    },
    "gateSignupError"
  );
});

document.getElementById("modalManualLoginForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  await submitManualLogin(
    document.getElementById("modalLoginEmail").value.trim(),
    document.getElementById("modalLoginPassword").value,
    "modalLoginError"
  );
});

document.getElementById("modalManualSignupForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  await submitManualSignup(
    {
      name: document.getElementById("modalSignupName").value.trim(),
      channelName: document.getElementById("modalSignupChannel").value.trim(),
      email: document.getElementById("modalSignupEmail").value.trim(),
      password: document.getElementById("modalSignupPassword").value
    },
    "modalSignupError"
  );
});

function openProfileOrAuth() {
  const user = getUser();
  if (!user || !getAuthToken()) {
    setWorkspaceLocked(true);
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
  if (!getUser() || !getAuthToken()) {
    setWorkspaceLocked(true);
    return;
  }
  openModal("publishModal");
}

function openGoLiveFlow() {
  if (!getUser() || !getAuthToken()) {
    setWorkspaceLocked(true);
    return;
  }
  document.getElementById("goLiveError").textContent = "";
  openModal("goLiveModal");
}

function navigateView(viewName) {
  document.querySelectorAll(".rail-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === viewName);
  });
  document.querySelectorAll(".stage-view").forEach((v) => {
    v.classList.toggle("active", v.id === "view-" + viewName);
  });
  if (viewName === "pulse") renderPulse();
  if (viewName === "live") fetchLiveStreams();
  if (viewName === "sonic") renderSonic();
  if (viewName === "circle") renderCircle();
  if (viewName === "vip") renderVipView();
  if (viewName === "studio") renderStudio();
  if (viewName === "points") refreshPointsUi();
}

function updateAccountHeader() {
  const user = getUser();
  const label = document.getElementById("headerAccountLabel");
  const img = document.getElementById("headerAvatarImg");
  const badge = document.getElementById("headerAvatarInitial");

  if (!user || !getAuthToken()) {
    label.textContent = "Login";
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
  const shareUrl = buildShareUrl({ media: item.id });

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
            <button type="button" class="btn-glass" onclick="copyShareLink('${esc(shareUrl)}', 'Release link')" title="Copy Shareable Link">🔗</button>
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
  const shareUrl = buildShareUrl({ media: s.id });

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
          <button type="button" class="btn-glass" onclick="copyShareLink('${esc(shareUrl)}', 'Pulse Short link')">🔗 Copy Link</button>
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
  if (!user || !getAuthToken()) {
    box.innerHTML = `
      <h2 style="margin:0 0 8px;">Creator Profile &amp; Channel Settings</h2>
      <p class="muted" style="margin-bottom:14px;">Sign in with Google or your email and password to view and edit your MONTUNE page.</p>
      <button type="button" class="btn-gold-pill" onclick="setWorkspaceLocked(true)">Sign In</button>`;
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
      <span><strong>${Number(user.points || 0)}</strong> Available Points</span>
      <span><strong>${Number(user.claimedPoints || 0)}</strong> Claimed VIP Points</span>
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
  document.getElementById("theaterShareBtn").onclick = () =>
    copyShareLink(buildShareUrl({ media: item.id }), item.type === "short" ? "Pulse Short link" : "Video link");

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
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({})
  }).catch(() => null);

  if (res && res.ok) {
    const data = await parseApiJson(res).catch(() => ({}));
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
  if (!user || !getAuthToken()) {
    setWorkspaceLocked(true);
    return;
  }
  const res = await fetch(`${API_BASE}/api/media/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: authHeaders()
  });
  const data = await parseApiJson(res);
  if (!res.ok) {
    alert(data.error || "Only the original uploader or admin can remove this item.");
    return;
  }
  closeModal("theaterModal");
  await syncAllData();
};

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
    .map((s) => {
      const streamUrl = buildShareUrl({ live: s.id });
      return `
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
            <div style="display:flex;gap:6px;align-items:center;">
              <button type="button" class="btn-glass" onclick="copyShareLink('${esc(streamUrl)}', 'Live stream link')" title="Copy Live Link">🔗</button>
              <span class="muted" style="font-size:12px;">♥ ${s.likes || 0}</span>
            </div>
          </div>
        </div>
      </article>`;
    })
    .join("");
}

function getCurrentBroadcastStream() {
  if (screenShareStream && screenShareStream.getVideoTracks().length) {
    const combined = new MediaStream();
    screenShareStream.getVideoTracks().forEach((t) => combined.addTrack(t));
    if (localMediaStream) {
      localMediaStream.getAudioTracks().forEach((t) => {
        if (t.readyState === "live" && t.enabled) combined.addTrack(t);
      });
    }
    return combined;
  }
  return localMediaStream;
}

async function syncTracksToHostPeers() {
  const stream = getCurrentBroadcastStream();
  if (!stream) return;
  const videoEl = document.getElementById("liveCameraVideo");
  if (videoEl) {
    videoEl.srcObject = stream;
    videoEl.play().catch(() => {});
  }

  for (const [, pc] of hostPeerConnections.entries()) {
    const senders = pc.getSenders();
    for (const track of stream.getTracks()) {
      const existing = senders.find((s) => s.track && s.track.kind === track.kind);
      if (existing) {
        await existing.replaceTrack(track).catch(() => {});
      } else {
        pc.addTrack(track, stream);
      }
    }
  }
}

function waitForIceGathering(pc, timeoutMs = 800) {
  return new Promise((resolve) => {
    if (!pc || pc.iceGatheringState === "complete") {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      pc.removeEventListener("icegatheringstatechange", onStateChange);
      resolve();
    }, timeoutMs);

    function onStateChange() {
      if (pc.iceGatheringState === "complete") {
        clearTimeout(timer);
        pc.removeEventListener("icegatheringstatechange", onStateChange);
        resolve();
      }
    }

    pc.addEventListener("icegatheringstatechange", onStateChange);
  });
}

async function publishHostWebRtcOffer(streamId) {
  hostMasterStream = getCurrentBroadcastStream();

  hostPeerConnections.forEach((pc) => pc.close());
  hostPeerConnections.clear();

  const templatePc = new RTCPeerConnection(RTC_CONFIG);
  const gatheredOfferCandidates = [];

  if (hostMasterStream && hostMasterStream.getTracks().length > 0) {
    hostMasterStream.getTracks().forEach((track) => templatePc.addTrack(track, hostMasterStream));
  } else {
    templatePc.addTransceiver("video", { direction: "sendrecv" });
    templatePc.addTransceiver("audio", { direction: "sendrecv" });
  }

  templatePc.onicecandidate = (ev) => {
    if (ev.candidate) {
      gatheredOfferCandidates.push(ev.candidate);
      fetch(
        `${API_BASE}/api/frontend/live/${encodeURIComponent(streamId)}/signal/host-to-viewer-candidate`,
        {
          method: "POST",
          headers: authHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ candidate: ev.candidate })
        }
      ).catch(() => {});
    }
  };

  const offer = await templatePc.createOffer();
  await templatePc.setLocalDescription(offer);
  await waitForIceGathering(templatePc, 800);
  storedHostOfferDesc = templatePc.localDescription;
  templatePc.close();

  await fetch(`${API_BASE}/api/frontend/live/${encodeURIComponent(streamId)}/signal/host-offer`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ offer: storedHostOfferDesc })
  }).catch(() => {});

  for (const cand of gatheredOfferCandidates) {
    await fetch(
      `${API_BASE}/api/frontend/live/${encodeURIComponent(streamId)}/signal/host-to-viewer-candidate`,
      {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ candidate: cand })
      }
    ).catch(() => {});
  }

  clearInterval(hostSignalTimer);
  hostSignalTimer = setInterval(async () => {
    if (!activeLiveStream || activeLiveStream.id !== streamId) return;
    try {
      const res = await fetch(
        `${API_BASE}/api/frontend/live/${encodeURIComponent(streamId)}/signal/host-poll`,
        { headers: authHeaders() }
      );
      const data = await parseApiJson(res);

      for (const vw of data.viewers || []) {
        let vPc = hostPeerConnections.get(vw.viewerId);

        if (!vPc && vw.answer && storedHostOfferDesc) {
          vPc = new RTCPeerConnection(RTC_CONFIG);
          const mediaSrc = getCurrentBroadcastStream();
          if (mediaSrc) {
            mediaSrc.getTracks().forEach((tr) => vPc.addTrack(tr, mediaSrc));
          }

          vPc.onicecandidate = (ev) => {
            if (ev.candidate) {
              fetch(
                `${API_BASE}/api/frontend/live/${encodeURIComponent(streamId)}/signal/host-to-viewer-candidate`,
                {
                  method: "POST",
                  headers: authHeaders({ "Content-Type": "application/json" }),
                  body: JSON.stringify({ viewerId: vw.viewerId, candidate: ev.candidate })
                }
              ).catch(() => {});
            }
          };

          vPc.onconnectionstatechange = () => {
            if (vPc.connectionState === "failed" || vPc.connectionState === "closed") {
              vPc.close();
              hostPeerConnections.delete(vw.viewerId);
            }
          };

          await vPc.setLocalDescription(new RTCSessionDescription(storedHostOfferDesc));
          await vPc.setRemoteDescription(new RTCSessionDescription(vw.answer));
          hostPeerConnections.set(vw.viewerId, vPc);
        }

        if (vPc) {
          for (const cand of vw.viewerCandidates || []) {
            try {
              await vPc.addIceCandidate(new RTCIceCandidate(cand));
            } catch (_) {}
          }
        }
      }
    } catch (err) {
      console.error("[Host Signaling Poll Error]", err);
    }
  }, 1000);
}

async function applyHostOfferToViewerPeer(streamId, offer, candidates) {
  if (!offer) return;
  if (viewerPeerConnection) {
    viewerPeerConnection.close();
    viewerPeerConnection = null;
  }

  const pc = new RTCPeerConnection(RTC_CONFIG);
  viewerPeerConnection = pc;

  const remoteStream = new MediaStream();
  const videoEl = document.getElementById("liveCameraVideo");
  if (videoEl) {
    videoEl.srcObject = remoteStream;
    videoEl.muted = true;
    videoEl.playsInline = true;
  }

  pc.ontrack = (ev) => {
    if (ev.streams && ev.streams[0]) {
      ev.streams[0].getTracks().forEach((t) => {
        if (!remoteStream.getTracks().some((existing) => existing.id === t.id)) {
          remoteStream.addTrack(t);
        }
      });
    } else if (ev.track) {
      if (!remoteStream.getTracks().some((existing) => existing.id === ev.track.id)) {
        remoteStream.addTrack(ev.track);
      }
    }
    if (videoEl) {
      videoEl.srcObject = remoteStream;
      videoEl.play().catch(() => {});
    }
  };

  pc.onicecandidate = (ev) => {
    if (ev.candidate) {
      fetch(`${API_BASE}/api/frontend/live/${encodeURIComponent(streamId)}/signal/viewer-candidate`, {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ viewerId: activeViewerId, candidate: ev.candidate })
      }).catch(() => {});
    }
  };

  pc.oniceconnectionstatechange = () => {
    if (pc.iceConnectionState === "failed") {
      setTimeout(() => {
        if (activeLiveStream && activeLiveStream.id === streamId) {
          joinGlobalLiveAsViewer(streamId);
        }
      }, 1500);
    }
  };

  await pc.setRemoteDescription(new RTCSessionDescription(offer));
  for (const c of candidates || []) {
    try {
      await pc.addIceCandidate(new RTCIceCandidate(c));
    } catch (_) {}
  }

  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);

  await fetch(`${API_BASE}/api/frontend/live/${encodeURIComponent(streamId)}/signal/viewer-answer`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ viewerId: activeViewerId, answer: pc.localDescription })
  }).catch(() => {});
}

async function joinGlobalLiveAsViewer(streamId) {
  stopViewerWebRtc();
  appliedOfferVersion = 0;
  activeViewerId = "vw_" + Math.random().toString(36).slice(2, 10);

  const tryJoinAndAttach = async () => {
    if (!activeLiveStream || activeLiveStream.id !== streamId) return;
    const joinRes = await fetch(
      `${API_BASE}/api/frontend/live/${encodeURIComponent(streamId)}/signal/viewer-join`,
      {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ viewerId: activeViewerId })
      }
    ).catch(() => null);

    if (!joinRes || !joinRes.ok) return;
    const joinData = await parseApiJson(joinRes);

    if (joinData.hostOffer && (joinData.offerVersion || 1) > appliedOfferVersion) {
      appliedOfferVersion = joinData.offerVersion || 1;
      await applyHostOfferToViewerPeer(streamId, joinData.hostOffer, joinData.hostCandidates || []);
      clearInterval(viewerOfferRetryTimer);
      viewerOfferRetryTimer = null;
    }
  };

  await tryJoinAndAttach();

  if (!viewerPeerConnection) {
    viewerOfferRetryTimer = setInterval(tryJoinAndAttach, 1200);
  }

  clearInterval(viewerPollTimer);
  viewerPollTimer = setInterval(async () => {
    if (!activeLiveStream || activeLiveStream.id !== streamId) return;
    try {
      const res = await fetch(
        `${API_BASE}/api/frontend/live/${encodeURIComponent(streamId)}/signal/viewer-poll?viewerId=${encodeURIComponent(activeViewerId)}`,
        { headers: authHeaders() }
      );
      const data = await parseApiJson(res);
      if (data.hostOffer && (data.offerVersion || 0) > appliedOfferVersion) {
        appliedOfferVersion = data.offerVersion || 1;
        await applyHostOfferToViewerPeer(streamId, data.hostOffer, data.hostCandidates || []);
        clearInterval(viewerOfferRetryTimer);
        viewerOfferRetryTimer = null;
      }
      if (viewerPeerConnection) {
        for (const c of data.candidates || []) {
          try {
            await viewerPeerConnection.addIceCandidate(new RTCIceCandidate(c));
          } catch (_) {}
        }
      }
    } catch (_) {}
  }, 1200);
}

function stopViewerWebRtc() {
  clearInterval(viewerPollTimer);
  viewerPollTimer = null;
  clearInterval(viewerOfferRetryTimer);
  viewerOfferRetryTimer = null;
  if (viewerPeerConnection) {
    viewerPeerConnection.close();
    viewerPeerConnection = null;
  }
}

function stopHostWebRtc() {
  clearInterval(hostSignalTimer);
  hostSignalTimer = null;
  hostPeerConnections.forEach((pc) => pc.close());
  hostPeerConnections.clear();
}

async function fetchLiveStreams() {
  if (!getUser() || !getAuthToken()) return;
  try {
    const res = await fetch(`${API_BASE}/api/frontend/live`, {
      headers: authHeaders()
    });
    if (res.status === 401) {
      await lockAndLogout();
      return;
    }
    const data = await parseApiJson(res);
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

async function startScreenCapture() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    throw new Error("Screen sharing is not supported in this browser.");
  }

  const displayStream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 30, max: 60 } },
    audio: true
  });

  const primaryVideoTrack = displayStream.getVideoTracks()[0];
  if (primaryVideoTrack) {
    primaryVideoTrack.addEventListener("ended", () => {
      stopScreenCapture();
    });
  }

  screenShareStream = displayStream;
  isSharingScreen = true;
  const btn = document.getElementById("liveScreenShareBtn");
  if (btn) btn.textContent = "🛑 Stop Screen Share";
  await syncTracksToHostPeers();
  if (activeLiveStream?.id) {
    await publishHostWebRtcOffer(activeLiveStream.id);
  }
}

async function stopScreenCapture() {
  if (screenShareStream) {
    screenShareStream.getTracks().forEach((t) => t.stop());
    screenShareStream = null;
  }
  isSharingScreen = false;
  const btn = document.getElementById("liveScreenShareBtn");
  if (btn) btn.textContent = "🖥 Share Screen";
  await syncTracksToHostPeers();
  if (activeLiveStream?.id) {
    await publishHostWebRtcOffer(activeLiveStream.id);
  }
}

window.watchLiveStream = async function (streamId) {
  await fetchLiveStreams();
  const stream = liveStreams.find((s) => s.id === streamId);
  if (!stream) return;
  activeLiveStream = stream;

  document.getElementById("liveStudioActiveBox").classList.remove("hidden");
  document.getElementById("liveActiveTitle").textContent = stream.title;
  document.getElementById("liveActiveHost").textContent = `${stream.channelName} • ${stream.category}`;
  document.getElementById("liveLikeCount").textContent = stream.likes || 0;
  document.getElementById("liveViewerCount").textContent = `${stream.viewers || 1} watching`;
  renderLiveChat(stream.chat);

  const user = getUser();
  const isHost = Boolean(user && user.email === stream.hostEmail);
  document.getElementById("liveMuteBtn").classList.toggle("hidden", !isHost);
  document.getElementById("liveCamToggleBtn").classList.toggle("hidden", !isHost);
  document.getElementById("liveScreenShareBtn").classList.toggle("hidden", !isHost);
  document.getElementById("liveEndBtn").textContent = isHost ? "End Stream" : "Leave Stream";

  if (!isHost) {
    joinGlobalLiveAsViewer(streamId);
  }
};

function executeDeepLink(target) {
  if (!target) return;
  if (target.kind === "live") {
    navigateView("live");
    fetchLiveStreams().then(() => {
      window.watchLiveStream(target.id);
    });
  } else if (target.kind === "media") {
    const found = mediaList.find((m) => m.id === target.id);
    if (found) {
      if (found.type === "short") {
        const shorts = mediaList.filter((m) => m.type === "short");
        const idx = shorts.findIndex((s) => s.id === found.id);
        if (idx >= 0) {
          pulseIdx = idx;
          navigateView("pulse");
          return;
        }
      }
      window.launchTheater(found.id);
    }
  }
}

function consumeDeepLinkFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const liveId = params.get("live");
  const mediaId = params.get("media");
  if (!liveId && !mediaId) return;

  const target = liveId ? { kind: "live", id: liveId } : { kind: "media", id: mediaId };
  if (!getUser() || !getAuthToken()) {
    pendingDeepLink = target;
    setWorkspaceLocked(true);
    return;
  }
  executeDeepLink(target);
}

document.addEventListener(
  "pointerdown",
  (e) => {
    const videoEl = document.getElementById("liveCameraVideo");
    if (videoEl && videoEl.srcObject && videoEl.muted && activeLiveStream) {
      const user = getUser();
      const isHost = Boolean(user && user.email === activeLiveStream.hostEmail);
      if (!isHost) {
        videoEl.muted = false;
        videoEl.play().catch(() => {});
      }
    }

    const target = e.target.closest(
      "button, .rail-btn, .f-pill, .btn-glass, .btn-gold-pill, .btn-live-pill, .keep-google-btn"
    );
    if (!target) return;
    if (target.id?.toLowerCase().includes("live") || target.classList.contains("btn-live-pill")) {
      playTapSound("live");
    } else if (target.classList.contains("rail-btn") || target.classList.contains("f-pill")) {
      playTapSound("nav");
    } else {
      playTapSound("tap");
    }
  },
  { passive: true }
);

async function lockAndLogout() {
  await fetch(`${API_BASE}/api/frontend/users/logout`, {
    method: "POST",
    headers: authHeaders()
  }).catch(() => {});
  setAuthToken("");
  setUser(null);
  clearPrivateWorkspaceState();
  updateAccountHeader();
  closeModal("profileSettingsModal");
  setWorkspaceLocked(true);
}

document.getElementById("logoutCreatorBtn")?.addEventListener("click", lockAndLogout);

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
  if (!user || !getAuthToken()) return setWorkspaceLocked(true);

  const formData = new FormData();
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
    headers: authHeaders(),
    body: formData
  });
  const data = await parseApiJson(res);
  if (res.ok && data.user) {
    setUser(data.user);
    updateAccountHeader();
    closeModal("profileSettingsModal");
    await syncAllData();
  }
});

document.getElementById("publishForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const err = document.getElementById("pubError");
  err.textContent = "";
  const user = getUser();
  if (!user || !getAuthToken()) {
    closeModal("publishModal");
    setWorkspaceLocked(true);
    return;
  }

  const durationSeconds = Number(document.getElementById("pubDuration").value);
  if (durationSeconds > 7200) {
    err.textContent = "Videos cannot exceed 2 hours (7200 seconds).";
    return;
  }

  const formData = new FormData();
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
  const tok = getAuthToken();
  if (tok) xhr.setRequestHeader("Authorization", `Bearer ${tok}`);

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

document.getElementById("goLiveForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = getUser();
  if (!user || !getAuthToken()) return setWorkspaceLocked(true);

  const err = document.getElementById("goLiveError");
  err.textContent = "";

  const wantCam = document.getElementById("liveEnableCam").checked;
  const wantScreen = document.getElementById("liveEnableScreen").checked;
  const wantMic = document.getElementById("liveEnableMic").checked;

  try {
    if (wantCam || wantMic) {
      localMediaStream = await navigator.mediaDevices.getUserMedia({
        video: wantCam && !wantScreen,
        audio: wantMic
      });
    }
  } catch (_) {
    err.textContent = "Camera/Mic permission denied. Allow access in Chrome or uncheck Camera/Mic.";
    return;
  }

  const res = await fetch(`${API_BASE}/api/frontend/live/start`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      title: document.getElementById("liveTitleInput").value.trim(),
      category: document.getElementById("liveCategoryInput").value
    })
  });
  const data = await parseApiJson(res);
  if (!res.ok) {
    err.textContent = data.error || "Could not start live stream.";
    return;
  }

  activeLiveStream = data.stream;
  closeModal("goLiveModal");
  navigateView("live");

  if (wantScreen) {
    try {
      await startScreenCapture();
    } catch (_) {}
  }

  const broadcastStream = getCurrentBroadcastStream();
  const videoEl = document.getElementById("liveCameraVideo");
  if (videoEl && broadcastStream) {
    videoEl.srcObject = broadcastStream;
    videoEl.play().catch(() => {});
  }

  document.getElementById("liveStudioActiveBox").classList.remove("hidden");
  document.getElementById("liveActiveTitle").textContent = activeLiveStream.title;
  document.getElementById("liveActiveHost").textContent = `${activeLiveStream.channelName} • LIVE NOW`;
  document.getElementById("liveLikeCount").textContent = "0";
  document.getElementById("liveMuteBtn").classList.remove("hidden");
  document.getElementById("liveCamToggleBtn").classList.remove("hidden");
  document.getElementById("liveScreenShareBtn").classList.remove("hidden");
  document.getElementById("liveEndBtn").textContent = "End Stream";
  renderLiveChat(activeLiveStream.chat);

  clearInterval(liveClockTimer);
  liveSecondsElapsed = 0;
  liveClockTimer = setInterval(() => {
    liveSecondsElapsed += 1;
    document.getElementById("liveTimerBadge").textContent = formatLiveClock(liveSecondsElapsed);
  }, 1000);

  await publishHostWebRtcOffer(activeLiveStream.id);
  await fetchLiveStreams();
});

document.getElementById("liveShareLinkBtn")?.addEventListener("click", () => {
  if (!activeLiveStream) return;
  copyShareLink(buildShareUrl({ live: activeLiveStream.id }), "Live stream link");
});

document.getElementById("liveMuteBtn")?.addEventListener("click", async () => {
  if (!localMediaStream) return;
  const track = localMediaStream.getAudioTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  document.getElementById("liveMuteBtn").textContent = track.enabled ? "🎙 Mute" : "🔇 Unmute";
  await syncTracksToHostPeers();
});

document.getElementById("liveCamToggleBtn")?.addEventListener("click", async () => {
  if (!localMediaStream) return;
  const track = localMediaStream.getVideoTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  document.getElementById("liveCamToggleBtn").textContent = track.enabled ? "📷 Camera Off" : "📷 Camera On";
  await syncTracksToHostPeers();
});

document.getElementById("liveScreenShareBtn")?.addEventListener("click", async () => {
  try {
    if (!isSharingScreen) {
      await startScreenCapture();
    } else {
      await stopScreenCapture();
    }
  } catch (err) {
    alert(err?.message || "Unable to share screen.");
  }
});

document.getElementById("liveReactBtn")?.addEventListener("click", async () => {
  if (!activeLiveStream) return;
  const res = await fetch(`${API_BASE}/api/frontend/live/${encodeURIComponent(activeLiveStream.id)}/react`, {
    method: "POST",
    headers: authHeaders()
  }).catch(() => null);
  if (res && res.ok) {
    const data = await parseApiJson(res);
    document.getElementById("liveLikeCount").textContent = data.likes;
  }
});

document.getElementById("liveChatForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activeLiveStream) return;
  if (!getUser() || !getAuthToken()) {
    setWorkspaceLocked(true);
    return;
  }
  const input = document.getElementById("liveChatInput");
  const text = input.value.trim();
  if (!text) return;

  input.value = "";
  const res = await fetch(`${API_BASE}/api/frontend/live/${encodeURIComponent(activeLiveStream.id)}/chat`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ text })
  }).catch(() => null);

  if (res && res.ok) {
    const data = await parseApiJson(res);
    renderLiveChat(data.chat);
  }
});

document.getElementById("liveEndBtn")?.addEventListener("click", async () => {
  stopHostWebRtc();
  stopViewerWebRtc();
  storedHostOfferDesc = null;
  if (screenShareStream) {
    screenShareStream.getTracks().forEach((t) => t.stop());
    screenShareStream = null;
  }
  isSharingScreen = false;

  const user = getUser();
  if (activeLiveStream && user && user.email === activeLiveStream.hostEmail && getAuthToken()) {
    await fetch(`${API_BASE}/api/frontend/live/${encodeURIComponent(activeLiveStream.id)}/end`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({})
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

// ============================================================================
// POINTS SYSTEM (WATCH AD = 40 PTS, TASK = 50 PTS, VIP EXCHANGE = 250 PTS)
// ============================================================================
function refreshPointsUi() {
  const user = getUser();
  const pts = Number(user?.points || 0);
  const claimed = Number(user?.claimedPoints || 0);
  const isVip = Boolean(user?.isVip);

  const balEl = document.getElementById("userPointsBalance");
  const claimedEl = document.getElementById("userClaimedPoints");
  const badgeEl = document.getElementById("vipBadgeStatus");
  const redeemBtn = document.getElementById("exchangeVipBtn");

  if (balEl) balEl.textContent = String(pts);
  if (claimedEl) claimedEl.textContent = String(claimed);
  if (badgeEl) badgeEl.textContent = isVip ? "★ VIP Active" : "Standard Account";
  if (redeemBtn) {
    redeemBtn.disabled = !user || !getAuthToken() || pts < 250;
    redeemBtn.textContent = isVip
      ? "★ VIP Active (Exchange 250 Pts)"
      : "★ Exchange 250 Pts for VIP";
  }
}

async function handleWatchAdEarn() {
  const statusEl = document.getElementById("pointsActionStatus");
  if (!getUser() || !getAuthToken()) {
    setWorkspaceLocked(true);
    return;
  }
  try {
    const res = await fetch(`${API_BASE}/api/frontend/points/watch-ad`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ adTitle: "MONTUNE Reward Ad" })
    });
    const data = await parseApiJson(res);
    if (!res.ok) {
      if (statusEl) statusEl.textContent = data.error || "Could not claim ad points.";
      return;
    }
    if (data.user) setUser(data.user);
    updateAccountHeader();
    renderStudio();
    if (statusEl) statusEl.textContent = `+40 points added! Balance: ${data.points} pts.`;
  } catch (_) {
    if (statusEl) statusEl.textContent = "Network error while awarding ad points.";
  }
}

async function handleCompleteTaskEarn() {
  const statusEl = document.getElementById("pointsActionStatus");
  if (!getUser() || !getAuthToken()) {
    setWorkspaceLocked(true);
    return;
  }
  try {
    const res = await fetch(`${API_BASE}/api/frontend/points/complete-task`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ taskName: "Daily Creator Check-In" })
    });
    const data = await parseApiJson(res);
    if (!res.ok) {
      if (statusEl) statusEl.textContent = data.error || "Could not claim task points.";
      return;
    }
    if (data.user) setUser(data.user);
    updateAccountHeader();
    renderStudio();
    if (statusEl) statusEl.textContent = `+50 points added! Balance: ${data.points} pts.`;
  } catch (_) {
    if (statusEl) statusEl.textContent = "Network error while awarding task points.";
  }
}

async function handleExchangeVip() {
  const statusEl = document.getElementById("pointsActionStatus");
  if (!getUser() || !getAuthToken()) {
    setWorkspaceLocked(true);
    return;
  }
  try {
    const res = await fetch(`${API_BASE}/api/frontend/points/redeem-vip`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" })
    });
    const data = await parseApiJson(res);
    if (!res.ok) {
      if (statusEl) statusEl.textContent = data.error || "Need 250 points to redeem VIP.";
      return;
    }
    if (data.user) setUser(data.user);
    updateAccountHeader();
    renderStudio();
    await syncAllData();
    if (statusEl) {
      statusEl.textContent = `VIP membership unlocked! Claimed points: ${data.claimedPoints} pts, Remaining: ${data.points} pts.`;
    }
  } catch (_) {
    if (statusEl) statusEl.textContent = "Network error while exchanging points for VIP.";
  }
}

document.getElementById("watchAdEarnBtn")?.addEventListener("click", handleWatchAdEarn);
document.getElementById("completeTaskEarnBtn")?.addEventListener("click", handleCompleteTaskEarn);
document.getElementById("exchangeVipBtn")?.addEventListener("click", handleExchangeVip);

// ============================================================================
// DAVINCI / PREMIERE-STYLE VIDEO EDITOR & UPLOAD WORKFLOW
// ============================================================================
function buildEditorFilterCss() {
  const b = Number(document.getElementById("editorBrightness")?.value || 100);
  const c = Number(document.getElementById("editorContrast")?.value || 100);
  const s = Number(document.getElementById("editorSaturation")?.value || 100);
  const lut = String(document.getElementById("editorLutPreset")?.value || "none");

  const parts = [`brightness(${b}%)`, `contrast(${c}%)`, `saturate(${s}%)`];
  if (lut === "teal_orange") {
    parts.push("hue-rotate(-10deg)", "contrast(112%)", "saturate(122%)");
  } else if (lut === "film_print") {
    parts.push("sepia(14%)", "contrast(116%)", "brightness(97%)");
  } else if (lut === "noir") {
    parts.push("grayscale(100%)", "contrast(135%)");
  } else if (lut === "vivid_pop") {
    parts.push("saturate(145%)", "contrast(108%)");
  }
  return parts.join(" ");
}

function applyEditorAspectSize() {
  const ratio = String(document.getElementById("editorAspectRatio")?.value || "16:9");
  const canvas = document.getElementById("editorPreviewCanvas");
  if (!canvas) return;
  if (ratio === "9:16") {
    canvas.width = 450;
    canvas.height = 800;
  } else if (ratio === "1:1") {
    canvas.width = 600;
    canvas.height = 600;
  } else {
    canvas.width = 800;
    canvas.height = 450;
  }
}

function drawEditorFrame() {
  const canvas = document.getElementById("editorPreviewCanvas");
  const video = document.getElementById("editorSourceVideo");
  if (!canvas || !video) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const trimStart = Math.max(0, Number(document.getElementById("editorTrimStart")?.value || 0));
  const rawTrimEnd = Number(document.getElementById("editorTrimEnd")?.value || 0);
  const mediaDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : rawTrimEnd;
  const trimEnd = rawTrimEnd > trimStart ? Math.min(rawTrimEnd, mediaDur || rawTrimEnd) : mediaDur;

  const speed = Number(document.getElementById("editorSpeed")?.value || 1);
  if (!video.paused && video.playbackRate !== speed) {
    video.playbackRate = speed;
  }

  if (trimEnd > trimStart && video.currentTime >= trimEnd) {
    video.currentTime = trimStart;
  }

  const transType = String(document.getElementById("editorTransitionType")?.value || "none");
  const transDur = Math.max(0.2, Number(document.getElementById("editorTransitionDur")?.value || 0.8));
  const elapsedInClip = Math.max(0, video.currentTime - trimStart);
  const remainingInClip = trimEnd > trimStart ? Math.max(0, trimEnd - video.currentTime) : 999;

  let tFactor = 0;
  if (transType !== "none") {
    if (elapsedInClip < transDur) {
      tFactor = 1 - elapsedInClip / transDur;
    } else if (remainingInClip < transDur) {
      tFactor = 1 - remainingInClip / transDur;
    }
  }

  ctx.save();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#05070d";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (video.readyState >= 2) {
    ctx.save();
    ctx.filter = buildEditorFilterCss();

    let dx = 0;
    let dy = 0;
    let dw = canvas.width;
    let dh = canvas.height;

    if (tFactor > 0 && transType === "crossfade") {
      ctx.globalAlpha = Math.max(0.15, 1 - tFactor * 0.85);
    } else if (tFactor > 0 && transType === "zoom_punch") {
      const scale = 1 + tFactor * 0.18;
      dw = canvas.width * scale;
      dh = canvas.height * scale;
      dx = (canvas.width - dw) / 2;
      dy = (canvas.height - dh) / 2;
    } else if (tFactor > 0 && transType === "slide_left") {
      dx = -canvas.width * tFactor * 0.35;
    }

    ctx.drawImage(video, dx, dy, dw, dh);
    ctx.restore();

    if (tFactor > 0 && transType === "dip_black") {
      ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(0.92, tFactor * 0.92)})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
  } else {
    ctx.fillStyle = "#94a3b8";
    ctx.font = "600 16px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Load a video file to preview edits", canvas.width / 2, canvas.height / 2);
  }

  const overlayText = String(document.getElementById("editorTitleOverlay")?.value || "").trim();
  if (overlayText) {
    const padX = 18;
    const boxH = 38;
    const boxY = canvas.height - 64;
    ctx.fillStyle = "rgba(10, 15, 28, 0.78)";
    ctx.fillRect(24, boxY, canvas.width - 48, boxH);
    ctx.fillStyle = "#f8fafc";
    ctx.font = "700 16px sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(overlayText, 24 + padX, boxY + 24);
  }

  ctx.restore();

  const readout = document.getElementById("editorTimeReadout");
  if (readout) {
    const cur = Number(video.currentTime || 0).toFixed(1);
    const end = Number(trimEnd || mediaDur || 0).toFixed(1);
    readout.textContent = `${cur}s / ${end}s`;
  }

  editorRafId = requestAnimationFrame(drawEditorFrame);
}

function ensureEditorAudioGain() {
  const video = document.getElementById("editorSourceVideo");
  const gainSlider = document.getElementById("editorGain");
  if (!video || !gainSlider) return;

  const gainVal = Number(gainSlider.value || 100) / 100;
  try {
    if (!editorAudioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        editorAudioCtx = new AudioCtx();
        editorAudioSource = editorAudioCtx.createMediaElementSource(video);
        editorGainNode = editorAudioCtx.createGain();
        editorAudioSource.connect(editorGainNode);
        editorGainNode.connect(editorAudioCtx.destination);
      }
    }
    if (editorAudioCtx && editorAudioCtx.state === "suspended") {
      editorAudioCtx.resume().catch(() => {});
    }
    if (editorGainNode) {
      editorGainNode.gain.value = gainVal;
      video.muted = false;
      return;
    }
  } catch (_) {}

  video.muted = gainVal === 0;
  video.volume = Math.min(1, Math.max(0, gainVal));
}

function openMontuneEditor() {
  if (!getUser() || !getAuthToken()) {
    setWorkspaceLocked(true);
    return;
  }
  const modal = document.getElementById("videoEditorModal");
  if (!modal) return;
  modal.classList.remove("hidden");
  applyEditorAspectSize();
  if (!editorRafId) {
    editorRafId = requestAnimationFrame(drawEditorFrame);
  }
}

window.closeMontuneEditor = function () {
  const modal = document.getElementById("videoEditorModal");
  const video = document.getElementById("editorSourceVideo");
  if (video && !video.paused) {
    video.pause();
  }
  if (editorRafId) {
    cancelAnimationFrame(editorRafId);
    editorRafId = null;
  }
  if (modal) {
    modal.classList.add("hidden");
  }
};

async function renderEditedVideoBlob(onProgress) {
  const canvas = document.getElementById("editorPreviewCanvas");
  const video = document.getElementById("editorSourceVideo");
  if (!canvas || !video || !video.src) {
    throw new Error("Please select a source video first.");
  }

  ensureEditorAudioGain();
  const trimStart = Math.max(0, Number(document.getElementById("editorTrimStart")?.value || 0));
  const rawTrimEnd = Number(document.getElementById("editorTrimEnd")?.value || 0);
  const mediaDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : rawTrimEnd;
  const trimEnd = rawTrimEnd > trimStart ? Math.min(rawTrimEnd, mediaDur || rawTrimEnd) : mediaDur;
  const speed = Math.max(0.25, Number(document.getElementById("editorSpeed")?.value || 1));

  if (!(trimEnd > trimStart)) {
    throw new Error("Trim Out must be greater than Trim In.");
  }

  const canvasStream = canvas.captureStream(30);
  const combinedTracks = [...canvasStream.getVideoTracks()];

  if (editorAudioCtx && editorGainNode) {
    const dest = editorAudioCtx.createMediaStreamDestination();
    editorGainNode.connect(dest);
    combinedTracks.push(...dest.stream.getAudioTracks());
  } else if (typeof video.captureStream === "function") {
    combinedTracks.push(...video.captureStream().getAudioTracks());
  }

  const mixedStream = new MediaStream(combinedTracks);
  const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
    ? "video/webm;codecs=vp9,opus"
    : MediaRecorder.isTypeSupported("video/webm")
      ? "video/webm"
      : "";

  const recorder = mimeType
    ? new MediaRecorder(mixedStream, { mimeType })
    : new MediaRecorder(mixedStream);

  const chunks = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  video.pause();
  video.currentTime = trimStart;
  video.playbackRate = speed;

  await new Promise((resolve) => {
    const onSeeked = () => {
      video.removeEventListener("seeked", onSeeked);
      resolve();
    };
    video.addEventListener("seeked", onSeeked);
  });

  const expectedWallMs = Math.max(500, ((trimEnd - trimStart) / speed) * 1000);

  return await new Promise((resolve, reject) => {
    let finished = false;
    const finishRecording = () => {
      if (finished) return;
      finished = true;
      clearInterval(progressTimer);
      clearTimeout(safetyTimer);
      video.pause();
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch (_) {}
      }
    };

    recorder.onerror = () => {
      finishRecording();
      reject(new Error("Failed to render edited video in browser."));
    };

    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: mimeType || "video/webm" });
      if (!blob.size) {
        reject(new Error("Rendered video file is empty."));
        return;
      }
      resolve({
        blob,
        durationSeconds: Math.max(1, Math.round((trimEnd - trimStart) / speed))
      });
    };

    recorder.start(250);
    video.play().catch(() => {});

    const startWall = Date.now();
    const progressTimer = setInterval(() => {
      const elapsed = Date.now() - startWall;
      const pct = Math.min(99, Math.round((elapsed / expectedWallMs) * 100));
      if (typeof onProgress === "function") onProgress(pct);
      if (video.currentTime >= trimEnd - 0.05 || elapsed >= expectedWallMs + 1500) {
        finishRecording();
      }
    }, 150);

    const safetyTimer = setTimeout(finishRecording, expectedWallMs + 3000);
  });
}

document.getElementById("topEditVideoBtn")?.addEventListener("click", openMontuneEditor);
document.getElementById("heroEditVideoBtn")?.addEventListener("click", openMontuneEditor);

document.getElementById("editorSourceFile")?.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  const video = document.getElementById("editorSourceVideo");
  const titleInput = document.getElementById("editorPubTitle");
  const trimStartEl = document.getElementById("editorTrimStart");
  const trimEndEl = document.getElementById("editorTrimEnd");
  const errEl = document.getElementById("editorError");
  if (errEl) errEl.textContent = "";
  if (!file || !video) return;

  if (editorObjectUrl) {
    URL.revokeObjectURL(editorObjectUrl);
  }
  editorObjectUrl = URL.createObjectURL(file);
  video.src = editorObjectUrl;

  if (titleInput && !titleInput.value.trim()) {
    titleInput.value = file.name.replace(/\.[^.]+$/, "");
  }

  video.onloadedmetadata = () => {
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? Math.min(7200, Math.round(video.duration)) : 30;
    if (trimStartEl) trimStartEl.value = "0";
    if (trimEndEl) trimEndEl.value = String(dur);
  };
});

document.getElementById("editorPlayToggleBtn")?.addEventListener("click", () => {
  const video = document.getElementById("editorSourceVideo");
  const btn = document.getElementById("editorPlayToggleBtn");
  if (!video || !video.src) return;
  ensureEditorAudioGain();
  if (video.paused) {
    video.play().catch(() => {});
    if (btn) btn.textContent = "⏸ Pause Preview";
  } else {
    video.pause();
    if (btn) btn.textContent = "▶ Preview Edit";
  }
});

document.getElementById("editorSplitBtn")?.addEventListener("click", () => {
  const video = document.getElementById("editorSourceVideo");
  const trimStartEl = document.getElementById("editorTrimStart");
  const statusEl = document.getElementById("editorStatus");
  if (!video || !trimStartEl) return;
  const splitPoint = Number(video.currentTime || 0);
  if (splitPoint > 0) {
    trimStartEl.value = String(Number(splitPoint.toFixed(1)));
    if (statusEl) statusEl.textContent = `Trim In set to playhead (${trimStartEl.value}s).`;
  }
});

["editorBrightness", "editorContrast", "editorSaturation", "editorSpeed", "editorGain"].forEach((id) => {
  document.getElementById(id)?.addEventListener("input", () => {
    const b = document.getElementById("editorBrightness")?.value || "100";
    const c = document.getElementById("editorContrast")?.value || "100";
    const s = document.getElementById("editorSaturation")?.value || "100";
    const sp = document.getElementById("editorSpeed")?.value || "1";
    const g = document.getElementById("editorGain")?.value || "100";

    if (document.getElementById("editorBrightVal")) document.getElementById("editorBrightVal").textContent = b;
    if (document.getElementById("editorContrastVal")) document.getElementById("editorContrastVal").textContent = c;
    if (document.getElementById("editorSatVal")) document.getElementById("editorSatVal").textContent = s;
    if (document.getElementById("editorSpeedVal")) document.getElementById("editorSpeedVal").textContent = sp;
    if (document.getElementById("editorGainVal")) document.getElementById("editorGainVal").textContent = g;
    ensureEditorAudioGain();
  });
});

document.getElementById("editorAspectRatio")?.addEventListener("change", applyEditorAspectSize);

document.getElementById("editorDownloadBtn")?.addEventListener("click", async () => {
  const errEl = document.getElementById("editorError");
  const statusEl = document.getElementById("editorStatus");
  if (errEl) errEl.textContent = "";
  try {
    if (statusEl) statusEl.textContent = "Rendering edited clip...";
    const { blob } = await renderEditedVideoBlob((pct) => {
      if (statusEl) statusEl.textContent = `Rendering edited clip... ${pct}%`;
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeTitle = (document.getElementById("editorPubTitle")?.value || "montune-edited").trim().replace(/[^a-z0-9-_]+/gi, "_");
    a.href = url;
    a.download = `${safeTitle}.webm`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    if (statusEl) statusEl.textContent = "Edited clip downloaded.";
  } catch (err) {
    if (errEl) errEl.textContent = err?.message || "Could not export edited video.";
  }
});

document.getElementById("editorRenderAndUploadBtn")?.addEventListener("click", async () => {
  const errEl = document.getElementById("editorError");
  const statusEl = document.getElementById("editorStatus");
  const submitBtn = document.getElementById("editorRenderAndUploadBtn");
  if (errEl) errEl.textContent = "";

  const title = String(document.getElementById("editorPubTitle")?.value || "").trim();
  const description = String(document.getElementById("editorPubDesc")?.value || "").trim();
  const type = String(document.getElementById("editorPubType")?.value || "auto");

  if (!title) {
    if (errEl) errEl.textContent = "Please enter a title before uploading.";
    return;
  }

  try {
    if (submitBtn) submitBtn.disabled = true;
    if (statusEl) statusEl.textContent = "Rendering edited video...";

    const { blob, durationSeconds } = await renderEditedVideoBlob((pct) => {
      if (statusEl) statusEl.textContent = `Rendering edited video... ${pct}%`;
    });

    if (statusEl) statusEl.textContent = "Uploading edited video to MONTUNE...";
    const editedFile = new File([blob], `${title.replace(/[^a-z0-9-_]+/gi, "_") || "edited_video"}.webm`, {
      type: blob.type || "video/webm"
    });

    const formData = new FormData();
    formData.append("title", title);
    formData.append("description", description);
    formData.append("type", type);
    formData.append("durationSeconds", String(durationSeconds));
    formData.append("mediaFile", editedFile);

    const res = await fetch(`${API_BASE}/api/frontend/media`, {
      method: "POST",
      headers: authHeaders(),
      body: formData
    });
    const data = await parseApiJson(res);
    if (!res.ok) {
      throw new Error(data.error || "Upload failed.");
    }

    if (statusEl) statusEl.textContent = "Edited video uploaded!";
    window.closeMontuneEditor();
    await syncAllData();
  } catch (err) {
    if (errEl) errEl.textContent = err?.message || "Failed to render and upload video.";
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
});

function renderEverything() {
  renderDiscover();
  renderPulse();
  renderSonic();
  renderCircle();
  renderVipView();
  renderStudio();
  refreshPointsUi();
}

async function validateSessionOnLoad() {
  const tok = getAuthToken();
  if (!tok) {
    setUser(null);
    clearPrivateWorkspaceState();
    updateAccountHeader();
    setWorkspaceLocked(true);
    return false;
  }

  try {
    const res = await fetch(`${API_BASE}/api/frontend/users/me`, {
      headers: authHeaders()
    });
    if (!res.ok) {
      setAuthToken("");
      setUser(null);
      clearPrivateWorkspaceState();
      updateAccountHeader();
      setWorkspaceLocked(true);
      return false;
    }
    const data = await parseApiJson(res);
    if (!data.user) {
      setAuthToken("");
      setUser(null);
      clearPrivateWorkspaceState();
      updateAccountHeader();
      setWorkspaceLocked(true);
      return false;
    }
    setUser(data.user);
    updateAccountHeader();
    setWorkspaceLocked(false);
    return true;
  } catch {
    setUser(null);
    clearPrivateWorkspaceState();
    updateAccountHeader();
    setWorkspaceLocked(true);
    return false;
  }
}

async function syncAllData() {
  const notice = document.getElementById("globalNotice");
  if (!getUser() || !getAuthToken()) {
    clearPrivateWorkspaceState();
    return;
  }
  try {
    const [feedRes, vipRes] = await Promise.all([
      fetch(`${API_BASE}/api/frontend/feed`, { headers: authHeaders() }),
      fetch(`${API_BASE}/api/vip/members`, { headers: authHeaders() })
    ]);
    if (feedRes.status === 401 || vipRes.status === 401) {
      await lockAndLogout();
      return;
    }
    const feed = await parseApiJson(feedRes);
    const vip = await parseApiJson(vipRes);

    mediaList = feed.media || [];
    activeCreators = feed.creators || [];
    vipDirectory = vip.vipMembers || [];

    const user = getUser();
    if (user && activeCreators.length) {
      const matchedCreator = activeCreators.find((c) => c.email === user.email);
      if (matchedCreator && matchedCreator.suspended) {
        notice.classList.remove("hidden");
        notice.textContent = `Your channel is currently suspended (${matchedCreator.suspendedReason || "Admin Strike"}).`;
      } else {
        notice.classList.add("hidden");
      }
    } else {
      notice.classList.add("hidden");
    }
    renderEverything();
  } catch {
    notice.classList.remove("hidden");
    notice.textContent = "Unable to reach MONTUNE server.";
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

document.getElementById("themeToggleBtn")?.addEventListener("click", () => {
  const current = document.documentElement.getAttribute("data-theme") || "dark";
  applyThemeMode(current === "dark" ? "bright" : "dark");
});

document.getElementById("accountTriggerBtn").addEventListener("click", openProfileOrAuth);
document.getElementById("topGoLiveBtn")?.addEventListener("click", openGoLiveFlow);
document.getElementById("heroGoLiveBtn")?.addEventListener("click", openGoLiveFlow);
document.getElementById("topPublishBtn").addEventListener("click", openUploadFlow);
document.getElementById("heroUploadBtn")?.addEventListener("click", openUploadFlow);
document.getElementById("heroPulseBtn")?.addEventListener("click", () => navigateView("pulse"));
document.getElementById("heroPointsBtn")?.addEventListener("click", () => navigateView("points"));
document.getElementById("heroSettingsBtn")?.addEventListener("click", openProfileOrAuth);
document.getElementById("liveViewStartBtn")?.addEventListener("click", openGoLiveFlow);
document.getElementById("railPublishBtn").addEventListener("click", openUploadFlow);
document.getElementById("pulsePrevBtn").addEventListener("click", () => {
  pulseIdx -= 1;
  renderPulse();
});
document.getElementById("pulseNextBtn").addEventListener("click", () => {
  pulseIdx += 1;
  renderPulse();
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  document.querySelectorAll(".modal-overlay:not(.hidden)").forEach((modal) => {
    modal.classList.add("hidden");
  });
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && getUser() && getAuthToken()) {
    syncAllData();
    fetchLiveStreams();
  }
});

window.addEventListener("load", () => {
  initKeepUsingGoogle();
});

let savedTheme = "dark";
try {
  savedTheme = localStorage.getItem(THEME_STORAGE_KEY) || "dark";
} catch (_) {}
applyThemeMode(savedTheme);

(async function bootApp() {
  const authenticated = await validateSessionOnLoad();
  if (!authenticated) return;
  await syncAllData();
  await fetchLiveStreams();
  consumeDeepLinkFromUrl();
  livePollTimer = setInterval(async () => {
    if (getUser() && getAuthToken()) {
      await fetchLiveStreams();
    }
  }, 4000);
})();