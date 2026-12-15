const API_BASE = window.location.origin.startsWith("http")
  ? window.location.origin
  : "http://localhost:3000";

const THEME_STORAGE_KEY = "montune_theme_mode";
const SESSION_TOKEN_KEY = "montune_active_session_token";
const FOLLOWING_STORAGE_KEY = "montune_circle_following";
const MAX_TIMELINE_SECONDS = 7200; // 2 hours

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

// MONTUNE NLE Workstation state
let editorRafId = null;
let editorAudioCtx = null;
let editorAudioSource = null;
let editorGainNode = null;
let editorEqFilterNode = null;
let editorAnalyserNode = null;
let editorObjectUrl = "";
let editorV2Enabled = true;
let editorA1Muted = false;
let nleWipeEnabled = false;
let nleTimelineSnapshot = null;

// Lift / Gamma / Gain wheel offsets (-1..1)
const nleWheelOffsets = {
  lift: { x: 0, y: 0 },
  gamma: { x: 0, y: 0 },
  gain: { x: 0, y: 0 }
};

// Resource Sheet & Multi-clip 2-hour timeline state
let nleImportedFiles = [];
let nleClips = [
  {
    id: "clip_seed_1",
    title: "Master Cut 01",
    track: "V1",
    startSec: 0,
    durationSec: 15,
    sourceDurationSec: 15,
    src: "",
    transition: { type: "cross-dissolve", alignment: "centered", duration: 1.0 }
  },
  {
    id: "clip_seed_2",
    title: "Sequence 02",
    track: "V1",
    startSec: 15,
    durationSec: 15,
    sourceDurationSec: 15,
    src: "",
    transition: { type: "cross-dissolve", alignment: "centered", duration: 1.0 }
  }
];
let nleSelectedClipIds = ["clip_seed_1"];
let nlePlayheadSec = 0;
let nleIsPlaying = false;
let nleLastTickMs = 0;
let nlePxPerSec = 14;
let nleDraggedClipId = null;
let nleDraggedPreset = null;

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&")
    .replace(/</g, "<")
    .replace(/>/g, ">")
    .replace(/"/g, """);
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

function formatSmpteTimecode(seconds, fps = 30) {
  const safe = Math.max(0, Number(seconds || 0));
  const totalFrames = Math.floor(safe * fps);
  const frames = totalFrames % fps;
  const totalSeconds = Math.floor(totalFrames / fps);
  const secs = totalSeconds % 60;
  const mins = Math.floor(totalSeconds / 60) % 60;
  const hrs = Math.floor(totalSeconds / 3600);
  return [hrs, mins, secs, frames].map((n) => String(n).padStart(2, "0")).join(":");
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
    viewport.innerHTML = '<p class="muted">No Pulse Shorts (less than 90s) published yet.</p>';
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
      <h2 style="margin:0 0 8px;">Creator Profile & Channel Settings</h2>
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
        <button type="button" class="btn-gold-pill" onclick="openProfileOrAuth()">⚙ Edit Profile Photo & Settings</button>
        <button type="button" class="btn-glass" onclick="openUploadFlow()">+ Upload Media</button>
      </div>
    </div>
    <div style="margin-top:20px;display:flex;gap:24px;flex-wrap:wrap;font-size:14px;padding-top:16px;border-top:1px solid var(--border);">
      <span><strong>${mine.length}</strong> Releases</span>
      <span><strong>${user.followers || 0}</strong> Followers</span>
      <span><strong>${applause}</strong> Total Likes Received</span>
      <span><strong>${likedCount}</strong> Saved Sonic & Video Likes</span>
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
  if (durationSeconds > MAX_TIMELINE_SECONDS) {
    err.textContent = "Videos cannot exceed 2 hours (7200 seconds).";
    return;
  }

  const formData = new FormData();
  formData.append("title", document.getElementById("pubTitle").value.trim());
  formData.append("description", document.getElementById("pubDesc").value.trim());
  formData.append("type", document.getElementById("pubType").value);
  formData.append("durationSeconds", String(durationSeconds));
  formData.append(
    "rightsType",
    String(document.getElementById("pubRightsType")?.value || "original_creation")
  );
  formData.append(
    "creatorNotes",
    String(document.getElementById("pubCreatorNotes")?.value || "").trim()
  );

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
// MONTUNE NLE & 2-HOUR MULTI-CLIP SEQUENCE ENGINE
// ============================================================================
function setNleStatusMessage(msg) {
  const el = document.getElementById("nleStatusMsg");
  if (el) el.textContent = msg || "";
}

function getTimelineTotalDuration() {
  if (!nleClips.length) return 30;
  const maxEnd = nleClips.reduce(
    (acc, c) => Math.max(acc, Number(c.startSec || 0) + Number(c.durationSec || 0)),
    0
  );
  return Math.min(MAX_TIMELINE_SECONDS, Math.max(1, maxEnd));
}

function repackClipsOnTrack(trackName) {
  const trackClips = nleClips
    .filter((c) => c.track === trackName)
    .sort((a, b) => a.startSec - b.startSec);

  let cursor = 0;
  for (const c of trackClips) {
    c.startSec = Math.max(0, Math.min(MAX_TIMELINE_SECONDS, Number(cursor.toFixed(2))));
    c.durationSec = Math.max(
      0.2,
      Math.min(MAX_TIMELINE_SECONDS - c.startSec, Number(c.durationSec || 10))
    );
    cursor = c.startSec + c.durationSec;
  }
}

function getPrimarySelectedClip() {
  if (nleSelectedClipIds.length) {
    const found = nleClips.find((c) => c.id === nleSelectedClipIds[0]);
    if (found) return found;
  }
  return nleClips[0] || null;
}

function syncClipEditorInputs(clip) {
  const titleInp = document.getElementById("nleEditClipTitleInput");
  const durInp = document.getElementById("nleEditClipDurationInput");
  if (!clip) return;
  if (titleInp) titleInp.value = clip.title || "";
  if (durInp) durInp.value = String(Number(clip.durationSec || 10).toFixed(1));
}

function syncTransitionControlsToClip(clip) {
  if (!clip) return;
  const tr = clip.transition || { type: "cross-dissolve", alignment: "centered", duration: 1.0 };
  const typeSel = document.getElementById("nleTransitionTypeSelect");
  const alignSel = document.getElementById("nleTransitionAlignSelect");
  const durInp = document.getElementById("nleTransitionDurInput");
  if (typeSel) typeSel.value = tr.type || "cross-dissolve";
  if (alignSel) alignSel.value = tr.alignment || "centered";
  if (durInp) durInp.value = String(tr.duration ?? 1.0);
  syncClipEditorInputs(clip);
}

function inferResourceKind(file) {
  const mime = String(file?.type || "").toLowerCase();
  if (mime.startsWith("audio/")) return "AUD";
  if (mime.startsWith("image/")) return "IMG";
  return "VID";
}

function renderResourceSheetRows() {
  const tbody = document.getElementById("nleResourceSheetBody");
  if (!tbody) return;

  if (!nleImportedFiles.length) {
    tbody.innerHTML = `
      <tr class="nle-resource-row active" data-resource-id="res_default" draggable="true">
        <td id="editorBinFilename">Active Sequence Source</td>
        <td><span class="nle-res-badge vid">VID</span></td>
        <td id="editorBinMeta">30.0s</td>
      </tr>`;
    bindResourceSheetDragRows();
    return;
  }

  tbody.innerHTML = nleImportedFiles
    .map((item, idx) => {
      const badgeClass = item.kind === "AUD" ? "aud" : item.kind === "IMG" ? "img" : "vid";
      return `
        <tr class="nle-resource-row ${idx === 0 ? "active" : ""}" data-resource-id="${esc(item.id)}" draggable="true">
          <td title="${esc(item.name)}">${esc(item.name)}</td>
          <td><span class="nle-res-badge ${badgeClass}">${esc(item.kind)}</span></td>
          <td>${Number(item.durationSec || 15).toFixed(1)}s</td>
        </tr>`;
    })
    .join("");

  bindResourceSheetDragRows();
}

function bindResourceSheetDragRows() {
  document.querySelectorAll("#nleResourceSheetBody .nle-resource-row[draggable='true']").forEach((row) => {
    row.addEventListener("dragstart", (ev) => {
      nleDraggedClipId = null;
      const resId = row.dataset.resourceId;
      const matched = nleImportedFiles.find((r) => r.id === resId);
      if (matched) {
        nleDraggedPreset = {
          title: matched.name.replace(/\.[^.]+$/, ""),
          durationSec: matched.durationSec || 15,
          src: matched.url || editorObjectUrl || "",
          track: matched.kind === "AUD" ? "A1" : "V1"
        };
      } else {
        nleDraggedPreset = {
          title: document.getElementById("editorBinFilename")?.textContent || "Sequence Source",
          durationSec: 15,
          src: editorObjectUrl || "",
          track: "V1"
        };
      }
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = "copyMove";
        ev.dataTransfer.setData("text/plain", resId || "res_default");
      }
    });
  });
}

function ingestImportedFiles(files) {
  const list = Array.from(files || []);
  if (!list.length) return;

  const video = document.getElementById("editorSourceVideo");
  const titleInput = document.getElementById("editorPubTitle");
  const trimStartEl = document.getElementById("editorTrimStart");
  const trimEndEl = document.getElementById("editorTrimEnd");
  const errEl = document.getElementById("editorError");
  if (errEl) errEl.textContent = "";

  const newEntries = list.map((f, i) => {
    const kind = inferResourceKind(f);
    const url = URL.createObjectURL(f);
    const id = `res_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`;
    return {
      id,
      name: f.name,
      kind,
      url,
      sizeMb: (f.size / (1024 * 1024)).toFixed(1),
      durationSec: kind === "IMG" ? 8 : 30
    };
  });

  nleImportedFiles = [...newEntries, ...nleImportedFiles];

  const primary = newEntries.find((x) => x.kind === "VID") || newEntries[0];
  if (primary && primary.kind === "VID" && video) {
    if (editorObjectUrl) {
      URL.revokeObjectURL(editorObjectUrl);
    }
    editorObjectUrl = primary.url;
    video.src = editorObjectUrl;

    const vidA = document.getElementById("nlePreviewVideoA");
    const vidB = document.getElementById("nlePreviewVideoB");
    if (vidA) vidA.src = editorObjectUrl;
    if (vidB) vidB.src = editorObjectUrl;

    if (titleInput && !titleInput.value.trim()) {
      titleInput.value = primary.name.replace(/\.[^.]+$/, "");
    }

    video.onloadedmetadata = () => {
      const dur =
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.min(MAX_TIMELINE_SECONDS, Math.round(video.duration))
          : 30;
      primary.durationSec = dur;
      if (nleClips.length) {
        nleClips[0].src = editorObjectUrl;
        nleClips[0].title = primary.name.replace(/\.[^.]+$/, "");
        nleClips[0].durationSec = Math.min(MAX_TIMELINE_SECONDS, dur);
        repackClipsOnTrack(nleClips[0].track);
      }
      if (trimStartEl) trimStartEl.value = "0";
      if (trimEndEl) trimEndEl.value = String(getTimelineTotalDuration());
      syncClipEditorInputs(getPrimarySelectedClip());
      renderResourceSheetRows();
      renderMultiClipLanes();
      buildTimelineRulerTicks(getTimelineTotalDuration());
    };
  }

  renderResourceSheetRows();
  setNleStatusMessage(`Added ${newEntries.length} file(s) to Resource Sheet.`);
}

function buildEditorFilterCss() {
  const b = Number(document.getElementById("editorBrightness")?.value || 100);
  const c = Number(document.getElementById("editorContrast")?.value || 100);
  const s = Number(document.getElementById("editorSaturation")?.value || 100);
  const hue = Number(document.getElementById("editorHueRotate")?.value || 0);
  const lut = String(document.getElementById("editorLutPreset")?.value || "none");

  const liftMaster = Number(document.getElementById("editorLiftMaster")?.value || 0);
  const gammaMaster = Number(document.getElementById("editorGammaMaster")?.value || 0);
  const gainMaster = Number(document.getElementById("editorGainMaster")?.value || 0);
  const glowAmt = Number(document.getElementById("vfxGlow")?.value || 0);

  const wheelHueShift = Math.round(
    (nleWheelOffsets.lift.x + nleWheelOffsets.gamma.x + nleWheelOffsets.gain.x) * 18
  );
  const combinedBrightness = Math.max(20, b + liftMaster * 0.35 + gainMaster * 0.45);
  const combinedContrast = Math.max(20, c + gammaMaster * 0.4);

  const parts = [
    `brightness(${combinedBrightness.toFixed(1)}%)`,
    `contrast(${combinedContrast.toFixed(1)}%)`,
    `saturate(${s}%)`,
    `hue-rotate(${hue + wheelHueShift}deg)`
  ];
  if (glowAmt > 0) {
    parts.push(`drop-shadow(0 0 ${Math.round(glowAmt * 0.4)}px rgba(251, 191, 36, 0.35))`);
  }
  if (lut === "teal_orange") {
    parts.push("hue-rotate(-10deg)", "contrast(114%)", "saturate(124%)");
  } else if (lut === "film_print") {
    parts.push("sepia(15%)", "contrast(118%)", "brightness(97%)");
  } else if (lut === "noir") {
    parts.push("grayscale(100%)", "contrast(138%)");
  } else if (lut === "vivid_pop") {
    parts.push("saturate(148%)", "contrast(110%)");
  }
  return parts.join(" ");
}

function applyEditorAspectSize() {
  const ratio = String(document.getElementById("editorAspectRatio")?.value || "16:9");
  const canvas = document.getElementById("editorPreviewCanvas");
  const wrap = document.getElementById("nleCanvasWrap");

  if (wrap) {
    wrap.classList.remove("aspect-16x9", "aspect-9x16", "aspect-1x1");
    if (ratio === "9:16") wrap.classList.add("aspect-9x16");
    else if (ratio === "1:1") wrap.classList.add("aspect-1x1");
    else wrap.classList.add("aspect-16x9");
  }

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

function renderRgbParadeScope(sourceCtx, w, h) {
  const scopeCanvas = document.getElementById("editorScopeCanvas");
  const scopePanel = document.getElementById("editorScopePanel");
  if (!scopeCanvas || !scopePanel || scopePanel.classList.contains("hidden")) return;
  const sCtx = scopeCanvas.getContext("2d");
  if (!sCtx) return;

  const sw = scopeCanvas.width;
  const sh = scopeCanvas.height;
  sCtx.fillStyle = "#06080d";
  sCtx.fillRect(0, 0, sw, sh);

  sCtx.strokeStyle = "rgba(148, 163, 184, 0.14)";
  sCtx.lineWidth = 1;
  [0.25, 0.5, 0.75].forEach((p) => {
    sCtx.beginPath();
    sCtx.moveTo(0, sh * p);
    sCtx.lineTo(sw, sh * p);
    sCtx.stroke();
  });

  try {
    const sample = sourceCtx.getImageData(0, 0, w, h).data;
    const cols = 60;
    const colW = sw / 3 / cols;
    const stepX = Math.max(1, Math.floor(w / cols));
    const stepY = Math.max(1, Math.floor(h / 45));

    for (let cx = 0; cx < cols; cx++) {
      const px = cx * stepX;
      for (let py = 0; py < h; py += stepY) {
        const idx = (py * w + px) * 4;
        const r = sample[idx] / 255;
        const g = sample[idx + 1] / 255;
        const b = sample[idx + 2] / 255;

        sCtx.fillStyle = "rgba(248, 113, 113, 0.24)";
        sCtx.fillRect(cx * colW, sh - r * sh, colW, 1.5);

        sCtx.fillStyle = "rgba(74, 222, 128, 0.24)";
        sCtx.fillRect(sw / 3 + cx * colW, sh - g * sh, colW, 1.5);

        sCtx.fillStyle = "rgba(96, 165, 250, 0.24)";
        sCtx.fillRect((2 * sw) / 3 + cx * colW, sh - b * sh, colW, 1.5);
      }
    }
  } catch (_) {}
}

function renderMultiClipLanes() {
  const lanesContainer = document.getElementById("editorTimelineLanes");
  const totalDur = getTimelineTotalDuration();
  const usedPct = Math.min(100, (totalDur / MAX_TIMELINE_SECONDS) * 100);

  const tcReadout = document.getElementById("nleTimecodeReadout");
  if (tcReadout) {
    tcReadout.textContent = `TC ${formatSmpteTimecode(nlePlayheadSec, 30)} / MAX 02:00:00:00`;
  }
  const budgetFill = document.getElementById("nleBudgetFill");
  if (budgetFill) {
    budgetFill.style.width = `${usedPct.toFixed(2)}%`;
  }
  const budgetPct = document.getElementById("nleBudgetPct");
  if (budgetPct) {
    budgetPct.textContent = `${usedPct.toFixed(1)}%`;
  }

  if (!lanesContainer) return;
  lanesContainer.querySelectorAll(".nle-dynamic-clip").forEach((el) => el.remove());

  const laneMap = {
    V2: lanesContainer.querySelector('.nle-lane[data-track="V2"]'),
    V1: lanesContainer.querySelector('.nle-lane[data-track="V1"]'),
    A1: lanesContainer.querySelector('.nle-lane[data-track="A1"]')
  };

  for (const clip of nleClips) {
    const lane = laneMap[clip.track] || laneMap.V1;
    if (!lane) continue;

    const clipEl = document.createElement("div");
    clipEl.className = `nle-clip-bar nle-dynamic-clip ${
      clip.track === "V2" ? "v2-clip" : clip.track === "A1" ? "a1-clip" : "v1-clip"
    }`;
    if (nleSelectedClipIds.includes(clip.id)) {
      clipEl.classList.add("selected");
    }

    const leftPx = Math.max(0, clip.startSec * nlePxPerSec);
    const widthPx = Math.max(46, clip.durationSec * nlePxPerSec);
    clipEl.style.left = `${leftPx}px`;
    clipEl.style.width = `${widthPx}px`;
    clipEl.draggable = true;

    const fxLabel =
      clip.transition && clip.transition.type && clip.transition.type !== "cut"
        ? ` [${clip.transition.type} ${clip.transition.duration}s]`
        : "";
    clipEl.textContent = `${clip.title} (${clip.durationSec.toFixed(1)}s)${fxLabel}`;

    clipEl.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (ev.shiftKey || ev.metaKey || ev.ctrlKey) {
        if (nleSelectedClipIds.includes(clip.id)) {
          nleSelectedClipIds = nleSelectedClipIds.filter((id) => id !== clip.id);
        } else {
          nleSelectedClipIds.push(clip.id);
        }
      } else {
        nleSelectedClipIds = [clip.id];
      }
      syncTransitionControlsToClip(clip);
      renderMultiClipLanes();
    });

    clipEl.addEventListener("dragstart", (ev) => {
      nleDraggedClipId = clip.id;
      nleDraggedPreset = null;
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = "move";
        ev.dataTransfer.setData("text/plain", clip.id);
      }
    });

    lane.appendChild(clipEl);
  }
}

function updateTimelineVisuals(curTime, mediaDur, trimStart, trimEnd) {
  const total = Math.max(getTimelineTotalDuration(), mediaDur || trimEnd || 30);
  const pct = Math.min(100, Math.max(0, (curTime / total) * 100));

  const playhead = document.getElementById("editorPlayheadLine");
  if (playhead) playhead.style.left = `${pct}%`;

  const tc = document.getElementById("editorTimecodeDisplay");
  if (tc) tc.textContent = formatSmpteTimecode(curTime, 30);

  const readout = document.getElementById("editorTimeReadout");
  if (readout) readout.textContent = `${curTime.toFixed(1)}s / ${total.toFixed(1)}s`;

  const tcReadout = document.getElementById("nleTimecodeReadout");
  if (tcReadout) {
    tcReadout.textContent = `TC ${formatSmpteTimecode(curTime, 30)} / MAX 02:00:00:00`;
  }

  const vuFill = document.getElementById("editorVuFill");
  if (vuFill) {
    if (editorA1Muted) {
      vuFill.style.width = "0%";
    } else if (editorAnalyserNode) {
      const bins = new Uint8Array(editorAnalyserNode.frequencyBinCount);
      editorAnalyserNode.getByteFrequencyData(bins);
      const avg = bins.reduce((a, b) => a + b, 0) / Math.max(1, bins.length);
      vuFill.style.width = `${Math.min(100, Math.round((avg / 180) * 100))}%`;
    }
  }
}

function updatePreviewTransitionOverlays(nowMs) {
  const vidA = document.getElementById("nlePreviewVideoA");
  const vidB = document.getElementById("nlePreviewVideoB");
  const dipOverlay = document.getElementById("nleDipBlackOverlay");
  const activeClip =
    nleClips.find(
      (c) =>
        c.track === "V1" &&
        nlePlayheadSec >= c.startSec &&
        nlePlayheadSec <= c.startSec + c.durationSec
    ) || getPrimarySelectedClip();

  const tr = activeClip?.transition || { type: "cross-dissolve", alignment: "centered", duration: 1.0 };
  const dur = Math.max(0.1, Number(tr.duration || 1.0));
  const phase = nleIsPlaying ? ((nowMs / 1000) % Math.max(2, dur * 2)) / Math.max(2, dur * 2) : 0;

  if (vidA) {
    vidA.style.transform = "";
    vidA.style.opacity = "1";
  }
  if (vidB) {
    vidB.style.transform = "";
    vidB.style.opacity = "0";
  }
  if (dipOverlay) {
    dipOverlay.style.opacity = "0";
  }

  if (!nleIsPlaying || !tr.type || tr.type === "cut") return;

  if (tr.type === "cross-dissolve") {
    if (vidA && vidB) {
      vidB.style.opacity = String(Math.min(1, Math.max(0, phase)));
    }
  } else if (tr.type === "dip-to-black") {
    if (dipOverlay) {
      const dipStrength = phase < 0.5 ? phase * 2 : (1 - phase) * 2;
      dipOverlay.style.opacity = String(Math.min(1, Math.max(0, dipStrength)));
    }
  } else if (tr.type === "cross-zoom" || tr.type === "push-in-zoom") {
    if (vidA && vidB) {
      const scale = 1 + phase * 0.25;
      vidB.style.transform = `scale(${scale})`;
      vidB.style.opacity = String(Math.min(1, Math.max(0, phase)));
    }
  } else if (tr.type === "slide" || tr.type === "push") {
    if (vidA && vidB) {
      vidA.style.transform = `translateX(${-phase * 100}%)`;
      vidB.style.transform = `translateX(${(1 - phase) * 100}%)`;
      vidB.style.opacity = "1";
    }
  }
}

function renderTransitionEffect(ctx, canvas, tFactor, transType, nowMs) {
  if (!tFactor || tFactor <= 0 || !transType || transType === "none" || transType === "cut") {
    return;
  }

  const p = Math.min(1, Math.max(0, tFactor));
  const w = canvas.width;
  const h = canvas.height;

  if (transType === "dip-to-black" || transType === "dip_black") {
    ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(0.95, p * 0.95)})`;
    ctx.fillRect(0, 0, w, h);
    return;
  }

  if (transType === "iris") {
    const maxRadius = Math.hypot(w, h) * 0.6;
    const radius = Math.max(8, maxRadius * (1 - p * 0.85));
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.arc(w / 2, h / 2, radius, 0, Math.PI * 2, true);
    ctx.fillStyle = `rgba(4, 5, 8, ${Math.min(0.92, p * 0.92)})`;
    ctx.fill();
    ctx.restore();
    return;
  }

  if (transType === "triangle-left") {
    const sweepX = w * (1 - p);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(sweepX, h / 2);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fillStyle = `rgba(15, 23, 42, ${Math.min(0.88, p * 0.88)})`;
    ctx.fill();
    ctx.restore();
    return;
  }

  if (transType === "glow") {
    const glowGrad = ctx.createRadialGradient(w / 2, h / 2, w * 0.05, w / 2, h / 2, w * 0.65);
    glowGrad.addColorStop(0, `rgba(255, 248, 220, ${Math.min(0.75, p * 0.75)})`);
    glowGrad.addColorStop(1, "rgba(251, 191, 36, 0)");
    ctx.fillStyle = glowGrad;
    ctx.fillRect(0, 0, w, h);
    return;
  }

  if (transType === "glitch") {
    const slices = 7;
    for (let i = 0; i < slices; i++) {
      const sliceY = ((i + 0.5) / slices) * h;
      const sliceH = Math.max(4, (h / slices) * 0.35);
      const jitterX = Math.sin(nowMs * 0.04 + i * 1.9) * w * 0.08 * p;
      ctx.fillStyle =
        i % 2 === 0
          ? `rgba(239, 68, 68, ${Math.min(0.45, p * 0.45)})`
          : `rgba(56, 189, 248, ${Math.min(0.45, p * 0.45)})`;
      ctx.fillRect(jitterX, sliceY, w, sliceH);
    }
    return;
  }

  if (transType === "film-burn") {
    const burnGrad = ctx.createLinearGradient(0, h, w, 0);
    burnGrad.addColorStop(0, `rgba(234, 88, 12, ${Math.min(0.82, p * 0.82)})`);
    burnGrad.addColorStop(0.55, `rgba(251, 191, 36, ${Math.min(0.55, p * 0.55)})`);
    burnGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = burnGrad;
    ctx.fillRect(0, 0, w, h);
  }
}

function drawEditorFrame(nowMs = performance.now()) {
  const canvas = document.getElementById("editorPreviewCanvas");
  const video = document.getElementById("editorSourceVideo");
  if (!canvas || !video) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const speed = Number(document.getElementById("editorSpeed")?.value || 1);
  if (nleIsPlaying) {
    const dt = nleLastTickMs ? Math.min(0.25, (nowMs - nleLastTickMs) / 1000) : 0.016;
    nlePlayheadSec = Math.min(getTimelineTotalDuration(), nlePlayheadSec + dt * speed);
    if (nlePlayheadSec >= getTimelineTotalDuration()) {
      nlePlayheadSec = 0;
    }
    if (video.src && video.paused) {
      video.playbackRate = speed;
      video.play().catch(() => {});
    }
  } else if (video.src && !video.paused) {
    video.pause();
  }
  nleLastTickMs = nowMs;

  updatePreviewTransitionOverlays(nowMs);

  const trimStart = Math.max(0, Number(document.getElementById("editorTrimStart")?.value || 0));
  const rawTrimEnd = Number(document.getElementById("editorTrimEnd")?.value || 0);
  const mediaDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : rawTrimEnd;
  const trimEnd = rawTrimEnd > trimStart ? Math.min(rawTrimEnd, mediaDur || rawTrimEnd) : mediaDur || 30;

  const transType = String(document.getElementById("editorTransitionType")?.value || "cut");
  const transDur = Math.max(0.2, Number(document.getElementById("editorTransitionDur")?.value || 0.8));
  const elapsedInClip = Math.max(0, nlePlayheadSec - trimStart);
  const remainingInClip = trimEnd > trimStart ? Math.max(0, trimEnd - nlePlayheadSec) : 999;

  let tFactor = 0;
  if (transType !== "cut" && transType !== "none") {
    if (elapsedInClip < transDur) {
      tFactor = 1 - elapsedInClip / transDur;
    } else if (remainingInClip < transDur) {
      tFactor = 1 - remainingInClip / transDur;
    }
  }

  const zoomScale = Number(document.getElementById("editorZoomScale")?.value || 100) / 100;
  const posX = Number(document.getElementById("editorPosX")?.value || 0);
  const posY = Number(document.getElementById("editorPosY")?.value || 0);
  const rotDeg = Number(document.getElementById("editorRotation")?.value || 0);
  const opacityAmt = Number(document.getElementById("editorOpacity")?.value || 100) / 100;
  const blendMode = String(document.getElementById("editorBlendMode")?.value || "source-over");
  const vignetteAmt = Number(document.getElementById("editorVignette")?.value || 0) / 100;

  const motionPreset = String(document.getElementById("animMotionPreset")?.value || "none");
  const animAmp = Number(document.getElementById("animAmplitude")?.value || 35) / 100;
  const animRate = Number(document.getElementById("animSpeed")?.value || 1);
  const chromaticPx = Number(document.getElementById("vfxChromatic")?.value || 0);
  const grainPct = Number(document.getElementById("vfxGrain")?.value || 0) / 100;
  const scanlinesPct = Number(document.getElementById("vfxScanlines")?.value || 0) / 100;
  const maskShape = String(document.getElementById("editorMaskShape")?.value || "none");
  const maskFeather = Number(document.getElementById("editorMaskFeather")?.value || 35) / 100;

  ctx.save();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#040508";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (video.readyState >= 2) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, opacityAmt));
    ctx.globalCompositeOperation = blendMode;
    ctx.filter = buildEditorFilterCss();

    let extraScale = 1;
    let offsetX = 0;
    let offsetY = 0;
    let extraRotDeg = 0;

    if (motionPreset === "ken-burns") {
      extraScale = 1 + ((nlePlayheadSec * 0.04 * animRate) % (0.25 * animAmp + 0.05));
    } else if (motionPreset === "pulse-zoom") {
      extraScale = 1 + Math.sin(nowMs * 0.006 * animRate) * 0.14 * animAmp;
    } else if (motionPreset === "drift-pan") {
      offsetX = Math.sin(nowMs * 0.0018 * animRate) * canvas.width * 0.12 * animAmp;
    } else if (motionPreset === "spin-in") {
      extraRotDeg = Math.sin(nowMs * 0.0025 * animRate) * 18 * animAmp;
    }

    if (tFactor > 0 && (transType === "crossfade" || transType === "cross-dissolve")) {
      ctx.globalAlpha = Math.max(0.12, opacityAmt * (1 - tFactor * 0.88));
    } else if (
      tFactor > 0 &&
      (transType === "zoom_punch" || transType === "cross-zoom" || transType === "push-in-zoom")
    ) {
      extraScale *= 1 + tFactor * 0.25;
    } else if (tFactor > 0 && (transType === "slide_left" || transType === "slide-left" || transType === "slide")) {
      offsetX = -canvas.width * tFactor * 0.35;
    } else if (tFactor > 0 && transType === "push") {
      offsetX = canvas.width * tFactor * 0.45;
    } else if (tFactor > 0 && transType === "pan-tilt-whip") {
      offsetX = Math.cos(nowMs * 0.03) * canvas.width * tFactor * 0.14;
      offsetY = Math.sin(nowMs * 0.035) * canvas.height * tFactor * 0.12;
      extraScale *= 1 + tFactor * 0.12;
    }

    ctx.translate(canvas.width / 2 + posX + offsetX, canvas.height / 2 + posY + offsetY);
    ctx.rotate(((rotDeg + extraRotDeg) * Math.PI) / 180);
    ctx.scale(zoomScale * extraScale, zoomScale * extraScale);
    ctx.drawImage(video, -canvas.width / 2, -canvas.height / 2, canvas.width, canvas.height);

    if (chromaticPx > 0) {
      ctx.save();
      ctx.globalAlpha = 0.28;
      ctx.globalCompositeOperation = "screen";
      ctx.drawImage(
        video,
        -canvas.width / 2 + chromaticPx,
        -canvas.height / 2,
        canvas.width,
        canvas.height
      );
      ctx.drawImage(
        video,
        -canvas.width / 2 - chromaticPx,
        -canvas.height / 2,
        canvas.width,
        canvas.height
      );
      ctx.restore();
    }

    ctx.restore();

    renderTransitionEffect(ctx, canvas, tFactor, transType, nowMs);

    if (maskShape === "spotlight") {
      const innerR = Math.min(canvas.width, canvas.height) * (0.2 + (1 - maskFeather) * 0.2);
      const outerR = Math.max(canvas.width, canvas.height) * 0.65;
      const spotGrad = ctx.createRadialGradient(
        canvas.width / 2,
        canvas.height / 2,
        innerR,
        canvas.width / 2,
        canvas.height / 2,
        outerR
      );
      spotGrad.addColorStop(0, "rgba(0,0,0,0)");
      spotGrad.addColorStop(1, "rgba(0,0,0,0.85)");
      ctx.fillStyle = spotGrad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    } else if (maskShape === "cinema-bar") {
      const barH = Math.round(canvas.height * 0.11);
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, canvas.width, barH);
      ctx.fillRect(0, canvas.height - barH, canvas.width, barH);
    }

    if (scanlinesPct > 0) {
      ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(0.5, scanlinesPct * 0.7)})`;
      for (let y = 0; y < canvas.height; y += 4) {
        ctx.fillRect(0, y, canvas.width, 1.5);
      }
    }

    if (grainPct > 0) {
      const step = 8;
      for (let gx = 0; gx < canvas.width; gx += step) {
        for (let gy = 0; gy < canvas.height; gy += step) {
          const n = Math.sin(gx * 12.9898 + gy * 78.233 + nowMs * 0.05) * 43758.5453;
          const frac = n - Math.floor(n);
          if (frac > 0.65) {
            ctx.fillStyle = `rgba(255,255,255,${grainPct * 0.18})`;
            ctx.fillRect(gx, gy, 2, 2);
          }
        }
      }
    }

    if (vignetteAmt > 0) {
      const grad = ctx.createRadialGradient(
        canvas.width / 2,
        canvas.height / 2,
        canvas.width * 0.25,
        canvas.width / 2,
        canvas.height / 2,
        canvas.width * 0.72
      );
      grad.addColorStop(0, "rgba(0,0,0,0)");
      grad.addColorStop(1, `rgba(0,0,0,${vignetteAmt})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    if (nleWipeEnabled) {
      const splitX = Math.round(canvas.width * 0.5);
      ctx.save();
      ctx.beginPath();
      ctx.rect(splitX, 0, canvas.width - splitX, canvas.height);
      ctx.clip();
      ctx.filter = "none";
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      ctx.restore();

      ctx.strokeStyle = "#fbbf24";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(splitX, 0);
      ctx.lineTo(splitX, canvas.height);
      ctx.stroke();
    }

    renderRgbParadeScope(ctx, canvas.width, canvas.height);
  } else {
    ctx.fillStyle = "#64748b";
    ctx.font = "600 14px Inter, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(
      "PROGRAM MONITOR STANDBY — Click + Import or drop files in Resource Sheet",
      canvas.width / 2,
      canvas.height / 2
    );
  }

  const overlayText = String(document.getElementById("editorTitleOverlay")?.value || "").trim();
  if (overlayText && editorV2Enabled) {
    const pos = String(document.getElementById("editorTitlePosition")?.value || "bottom");
    const accent = String(document.getElementById("editorTitleColor")?.value || "#fbbf24");
    const titleSize = Number(document.getElementById("editorTitleSize")?.value || 32);
    const titleWeight = String(document.getElementById("editorTitleWeight")?.value || "700");
    const titleFont = String(document.getElementById("editorTitleFont")?.value || "Inter, sans-serif");
    const titleShadow = document.getElementById("editorTitleShadow")?.checked !== false;
    const titleBoxH = Math.max(54, titleSize * 1.8);
    const titleBoxY =
      pos === "top"
        ? 28
        : pos === "center"
          ? (canvas.height - titleBoxH) / 2
          : canvas.height - titleBoxH - 28;

    ctx.fillStyle = "rgba(10, 14, 23, 0.84)";
    ctx.fillRect(28, titleBoxY, canvas.width - 56, titleBoxH);
    ctx.fillStyle = accent;
    ctx.fillRect(28, titleBoxY, 5, titleBoxH);
    ctx.fillStyle = "#f8fafc";
    ctx.font = `${titleWeight} ${titleSize}px ${titleFont}`;
    ctx.textAlign = "left";
    if (titleShadow) {
      ctx.shadowColor = "rgba(0,0,0,.75)";
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 2;
    }
    ctx.fillText(overlayText, 44, titleBoxY + titleSize * 1.18, canvas.width - 90);
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    const subtitle = String(document.getElementById("editorSubtitleOverlay")?.value || "").trim();
    if (subtitle) {
      const subSize = Math.max(18, Math.round(titleSize * 0.62));
      ctx.font = `600 ${subSize}px ${titleFont}`;
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(0,0,0,.72)";
      ctx.fillRect(canvas.width * 0.08, canvas.height - subSize * 2.5, canvas.width * 0.84, subSize * 1.8);
      ctx.fillStyle = "#fff";
      ctx.fillText(subtitle, canvas.width / 2, canvas.height - subSize * 1.25, canvas.width * 0.8);
    }
  }

  ctx.restore();
  updateTimelineVisuals(nlePlayheadSec, mediaDur, trimStart, trimEnd);
  editorRafId = requestAnimationFrame(drawEditorFrame);
}

function ensureEditorAudioGain() {
  const video = document.getElementById("editorSourceVideo");
  const gainSlider = document.getElementById("editorGain");
  const eqPreset = String(document.getElementById("editorAudioEqPreset")?.value || "flat");
  if (!video || !gainSlider) return;

  const gainVal = editorA1Muted ? 0 : Number(gainSlider.value || 100) / 100;
  try {
    if (!editorAudioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        editorAudioCtx = new AudioCtx();
        editorAudioSource = editorAudioCtx.createMediaElementSource(video);
        editorEqFilterNode = editorAudioCtx.createBiquadFilter();
        editorGainNode = editorAudioCtx.createGain();
        editorAnalyserNode = editorAudioCtx.createAnalyser();
        editorAnalyserNode.fftSize = 64;

        editorAudioSource.connect(editorEqFilterNode);
        editorEqFilterNode.connect(editorGainNode);
        editorGainNode.connect(editorAnalyserNode);
        editorAnalyserNode.connect(editorAudioCtx.destination);
      }
    }
    if (editorAudioCtx && editorAudioCtx.state === "suspended") {
      editorAudioCtx.resume().catch(() => {});
    }
    if (editorEqFilterNode) {
      if (eqPreset === "voice") {
        editorEqFilterNode.type = "peaking";
        editorEqFilterNode.frequency.value = 2800;
        editorEqFilterNode.gain.value = 6;
      } else if (eqPreset === "bass") {
        editorEqFilterNode.type = "lowshelf";
        editorEqFilterNode.frequency.value = 140;
        editorEqFilterNode.gain.value = 7;
      } else {
        editorEqFilterNode.type = "allpass";
      }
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

function buildTimelineRulerTicks(totalSeconds) {
  const ruler = document.getElementById("editorTimeRuler");
  if (!ruler) return;
  const dur = Math.max(5, Number(totalSeconds || 30));
  const ticks = 10;
  let html = "";
  for (let i = 0; i <= ticks; i++) {
    const leftPct = (i / ticks) * 100;
    const t = ((dur * i) / ticks).toFixed(1);
    html += `<span style="position:absolute;left:${leftPct}%;top:4px;font-size:9px;font-family:monospace;color:#64748b;transform:translateX(-50%);">| ${t}s</span>`;
  }
  ruler.innerHTML = html;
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
  bindResourceSheetDragRows();
  syncTransitionControlsToClip(getPrimarySelectedClip());
  renderMultiClipLanes();
  buildTimelineRulerTicks(getTimelineTotalDuration());
  nleLastTickMs = performance.now();
  if (!editorRafId) {
    editorRafId = requestAnimationFrame(drawEditorFrame);
  }
}

window.closeMontuneEditor = function () {
  const modal = document.getElementById("videoEditorModal");
  const video = document.getElementById("editorSourceVideo");
  nleIsPlaying = false;
  const playBtn = document.getElementById("editorPlayToggleBtn");
  if (playBtn) playBtn.textContent = "▶ Play";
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

function addClipToTimeline(opts = {}) {
  const track = opts.track || "V1";
  const currentTotal = getTimelineTotalDuration();
  if (currentTotal >= MAX_TIMELINE_SECONDS) {
    setNleStatusMessage("Max 2-hour (7200s) timeline reached.");
    return null;
  }

  const sameTrack = nleClips.filter((c) => c.track === track);
  const startSec =
    typeof opts.startSec === "number"
      ? Math.max(0, Math.min(MAX_TIMELINE_SECONDS, opts.startSec))
      : sameTrack.reduce((m, c) => Math.max(m, c.startSec + c.durationSec), 0);

  const requestedDur = Number(opts.durationSec || 15);
  const durationSec = Math.max(0.5, Math.min(requestedDur, MAX_TIMELINE_SECONDS - startSec));

  const newClip = {
    id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: opts.title || `Clip ${nleClips.length + 1}`,
    track,
    startSec,
    durationSec,
    sourceDurationSec: opts.sourceDurationSec || durationSec,
    src: opts.src || editorObjectUrl || "",
    transition: opts.transition || { type: "cross-dissolve", alignment: "centered", duration: 1.0 }
  };

  nleClips.push(newClip);
  repackClipsOnTrack(track);
  nleSelectedClipIds = [newClip.id];
  syncTransitionControlsToClip(newClip);
  renderMultiClipLanes();
  buildTimelineRulerTicks(getTimelineTotalDuration());
  setNleStatusMessage(`Added "${newClip.title}" (${newClip.durationSec.toFixed(1)}s) to ${track}.`);
  return newClip;
}

function mergeSelectedClips() {
  if (nleSelectedClipIds.length < 2) {
    setNleStatusMessage("Select 2 or more clips (Shift+Click) to merge.");
    return;
  }
  const selected = nleClips
    .filter((c) => nleSelectedClipIds.includes(c.id))
    .sort((a, b) => a.startSec - b.startSec);

  if (selected.length < 2) return;

  const targetTrack = selected[0].track;
  const startSec = selected[0].startSec;
  const combinedDur = Math.min(
    MAX_TIMELINE_SECONDS - startSec,
    selected.reduce((sum, c) => sum + Number(c.durationSec || 0), 0)
  );
  const mergedTitle = `${selected[0].title} + ${selected.length - 1} Merged`;
  const mergedSrc = selected.find((c) => c.src)?.src || editorObjectUrl || "";

  const mergedClip = {
    id: `clip_merged_${Date.now()}`,
    title: mergedTitle,
    track: targetTrack,
    startSec,
    durationSec: combinedDur,
    sourceDurationSec: combinedDur,
    src: mergedSrc,
    transition: selected[0].transition || {
      type: "cross-dissolve",
      alignment: "centered",
      duration: 1.0
    }
  };

  const removeSet = new Set(selected.map((c) => c.id));
  nleClips = nleClips.filter((c) => !removeSet.has(c.id));
  nleClips.push(mergedClip);
  repackClipsOnTrack(targetTrack);
  nleSelectedClipIds = [mergedClip.id];
  syncTransitionControlsToClip(mergedClip);
  renderMultiClipLanes();
  buildTimelineRulerTicks(getTimelineTotalDuration());
  setNleStatusMessage(`Merged ${selected.length} clips into "${mergedClip.title}".`);
}

function deleteSelectedClips() {
  if (!nleSelectedClipIds.length) {
    setNleStatusMessage("Select a clip on the timeline to remove.");
    return;
  }
  const removeSet = new Set(nleSelectedClipIds);
  const affectedTracks = new Set(nleClips.filter((c) => removeSet.has(c.id)).map((c) => c.track));
  nleClips = nleClips.filter((c) => !removeSet.has(c.id));
  if (!nleClips.length) {
    nleClips.push({
      id: `clip_reset_${Date.now()}`,
      title: "Master Cut 01",
      track: "V1",
      startSec: 0,
      durationSec: 15,
      sourceDurationSec: 15,
      src: editorObjectUrl || "",
      transition: { type: "cross-dissolve", alignment: "centered", duration: 1.0 }
    });
    nleSelectedClipIds = [nleClips[0].id];
  } else {
    nleSelectedClipIds = [nleClips[0].id];
  }
  affectedTracks.forEach((tr) => repackClipsOnTrack(tr));
  syncTransitionControlsToClip(getPrimarySelectedClip());
  renderMultiClipLanes();
  buildTimelineRulerTicks(getTimelineTotalDuration());
  setNleStatusMessage("Removed selected clip(s).");
}

function applyClipToClipTransition() {
  const typeEl = document.getElementById("nleTransitionTypeSelect");
  const alignEl = document.getElementById("nleTransitionAlignSelect");
  const durEl = document.getElementById("nleTransitionDurInput");

  const type = String(typeEl?.value || "cross-dissolve");
  const alignment = String(alignEl?.value || "centered");
  const duration = Math.max(0.1, Math.min(5, Number(durEl?.value || 1.0)));

  const targets = nleSelectedClipIds.length
    ? nleClips.filter((c) => nleSelectedClipIds.includes(c.id))
    : nleClips.slice(0, 1);

  for (const clip of targets) {
    clip.transition = { type, alignment, duration };
  }

  document.querySelectorAll("[data-trans-preset]").forEach((chip) => {
    chip.classList.toggle("active", chip.dataset.transPreset === type);
  });

  const hiddenType = document.getElementById("editorTransitionType");
  const hiddenDur = document.getElementById("editorTransitionDur");
  if (hiddenType) hiddenType.value = type === "cut" ? "none" : type;
  if (hiddenDur) hiddenDur.value = String(duration);

  renderMultiClipLanes();
  setNleStatusMessage(`Applied ${type} (${duration.toFixed(1)}s, ${alignment}).`);
}

// Lift / Gamma / Gain Color Wheel pointer interaction
document.querySelectorAll(".nle-color-wheel[data-wheel]").forEach((wheelEl) => {
  const wheelKey = wheelEl.dataset.wheel;
  const dotEl =
    wheelKey === "lift"
      ? document.getElementById("wheelDotLift")
      : wheelKey === "gamma"
        ? document.getElementById("wheelDotGamma")
        : document.getElementById("wheelDotGain");

  const updateWheelFromEvent = (ev) => {
    const rect = wheelEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = (ev.clientX - cx) / (rect.width / 2);
    let dy = (ev.clientY - cy) / (rect.height / 2);
    const dist = Math.hypot(dx, dy);
    if (dist > 1) {
      dx /= dist;
      dy /= dist;
    }
    nleWheelOffsets[wheelKey] = { x: dx, y: dy };
    if (dotEl) {
      dotEl.style.left = `${50 + dx * 42}%`;
      dotEl.style.top = `${50 + dy * 42}%`;
    }
  };

  let draggingWheel = false;
  wheelEl.addEventListener("pointerdown", (ev) => {
    draggingWheel = true;
    wheelEl.setPointerCapture(ev.pointerId);
    updateWheelFromEvent(ev);
  });
  wheelEl.addEventListener("pointermove", (ev) => {
    if (!draggingWheel) return;
    updateWheelFromEvent(ev);
  });
  wheelEl.addEventListener("pointerup", () => {
    draggingWheel = false;
  });
  wheelEl.addEventListener("dblclick", () => {
    nleWheelOffsets[wheelKey] = { x: 0, y: 0 };
    if (dotEl) {
      dotEl.style.left = "50%";
      dotEl.style.top = "50%";
    }
  });
});

async function renderEditedVideoBlob(onProgress) {
  const canvas = document.getElementById("editorPreviewCanvas");
  const video = document.getElementById("editorSourceVideo");
  if (!canvas || !video || !video.src) {
    throw new Error("Import a source video in the Resource Sheet first.");
  }

  ensureEditorAudioGain();
  const trimStart = Math.max(0, Number(document.getElementById("editorTrimStart")?.value || 0));
  const rawTrimEnd = Number(document.getElementById("editorTrimEnd")?.value || 0);
  const mediaDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : rawTrimEnd;
  const clipSpan = getTimelineTotalDuration();
  const trimEnd =
    rawTrimEnd > trimStart
      ? Math.min(Math.max(rawTrimEnd, clipSpan), MAX_TIMELINE_SECONDS)
      : Math.max(mediaDur || 30, clipSpan);
  const speed = Math.max(0.25, Number(document.getElementById("editorSpeed")?.value || 1));

  if (!(trimEnd > trimStart)) {
    throw new Error("Timeline Out point must be greater than In point.");
  }

  const originalCanvasSize = { width: canvas.width, height: canvas.height };
  const renderSize = String(document.getElementById("nleExportResolution")?.value || "1280x720")
    .split("x")
    .map(Number);
  const exportFps = Math.max(1, Math.min(60, Number(document.getElementById("nleExportFps")?.value || 30)));
  if (renderSize.length === 2 && renderSize.every((n) => Number.isFinite(n) && n > 0)) {
    canvas.width = renderSize[0];
    canvas.height = renderSize[1];
  }
  const canvasStream = canvas.captureStream(exportFps);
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
  nleIsPlaying = false;
  nlePlayheadSec = trimStart;
  if (mediaDur > 0) {
    video.currentTime = trimStart % mediaDur;
  }
  video.playbackRate = speed;

  const expectedWallMs = Math.max(500, ((trimEnd - trimStart) / speed) * 1000);

  return await new Promise((resolve, reject) => {
    let finished = false;
    const finishRecording = () => {
      if (finished) return;
      finished = true;
      clearInterval(progressTimer);
      clearTimeout(safetyTimer);
      nleIsPlaying = false;
      video.pause();
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch (_) {}
      }
    };

    recorder.onerror = () => {
      finishRecording();
      canvas.width = originalCanvasSize.width;
      canvas.height = originalCanvasSize.height;
      reject(new Error("Failed to render timeline in browser."));
    };

    recorder.onstop = () => {
      canvas.width = originalCanvasSize.width;
      canvas.height = originalCanvasSize.height;
      const blob = new Blob(chunks, { type: mimeType || "video/webm" });
      if (!blob.size) {
        reject(new Error("Rendered video file is empty."));
        return;
      }
      resolve({
        blob,
        durationSeconds: Math.min(
          MAX_TIMELINE_SECONDS,
          Math.max(1, Math.round((trimEnd - trimStart) / speed))
        )
      });
    };

    recorder.start(250);
    nleIsPlaying = true;
    nleLastTickMs = performance.now();
    video.play().catch(() => {});

    const startWall = Date.now();
    const progressTimer = setInterval(() => {
      const elapsed = Date.now() - startWall;
      const pct = Math.min(99, Math.round((elapsed / expectedWallMs) * 100));
      if (typeof onProgress === "function") onProgress(pct);
      if (nlePlayheadSec >= trimEnd - 0.05 || elapsed >= expectedWallMs + 1500) {
        finishRecording();
      }
    }, 150);

    const safetyTimer = setTimeout(finishRecording, expectedWallMs + 3000);
  });
}

document.getElementById("topEditVideoBtn")?.addEventListener("click", openMontuneEditor);
document.getElementById("heroEditVideoBtn")?.addEventListener("click", openMontuneEditor);

document.querySelectorAll(".nle-page-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".nle-page-tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    const page = btn.dataset.nlePage;
    const targetInsp =
      page === "vfx"
        ? "vfx"
        : page === "color"
          ? "color"
          : page === "audio"
            ? "audio"
            : page === "deliver"
              ? "deliver"
              : "transform";
    document.querySelectorAll(".nle-insp-tab").forEach((t) => {
      t.classList.toggle("active", t.dataset.inspTab === targetInsp);
    });
    document.querySelectorAll(".nle-control-group[id^='insp-panel-']").forEach((panel) => {
      panel.classList.toggle("hidden", panel.id !== `insp-panel-${targetInsp}`);
    });
  });
});

document.querySelectorAll(".nle-insp-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".nle-insp-tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    const tab = btn.dataset.inspTab;
    document.querySelectorAll(".nle-control-group[id^='insp-panel-']").forEach((panel) => {
      panel.classList.toggle("hidden", panel.id !== `insp-panel-${tab}`);
    });
  });
});

document.querySelectorAll("[data-trans-preset]").forEach((chip) => {
  chip.addEventListener("click", () => {
    document.querySelectorAll("[data-trans-preset]").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    const preset = chip.dataset.transPreset || "cut";
    const hidden = document.getElementById("editorTransitionType");
    if (hidden) hidden.value = preset === "cut" ? "none" : preset;
    const sel = document.getElementById("nleTransitionTypeSelect");
    if (sel) sel.value = preset;
    setNleStatusMessage(`Selected transition: ${preset}`);
  });
});

document.querySelectorAll("[data-lut-preset]").forEach((chip) => {
  chip.addEventListener("click", () => {
    document.querySelectorAll("[data-lut-preset]").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    const hidden = document.getElementById("editorLutPreset");
    if (hidden) hidden.value = chip.dataset.lutPreset || "none";
  });
});

document.getElementById("nleSaveClipEditBtn")?.addEventListener("click", () => {
  const clip = getPrimarySelectedClip();
  if (!clip) return;
  const titleVal = String(document.getElementById("nleEditClipTitleInput")?.value || "").trim();
  const durVal = Number(document.getElementById("nleEditClipDurationInput")?.value || clip.durationSec);
  if (titleVal) clip.title = titleVal;
  if (Number.isFinite(durVal) && durVal >= 0.5) {
    clip.durationSec = Math.min(MAX_TIMELINE_SECONDS, durVal);
  }
  repackClipsOnTrack(clip.track);
  renderMultiClipLanes();
  buildTimelineRulerTicks(getTimelineTotalDuration());
  setNleStatusMessage(`Updated clip "${clip.title}" (${clip.durationSec.toFixed(1)}s).`);
});

document.getElementById("nleNudgeLeftBtn")?.addEventListener("click", () => {
  const clip = getPrimarySelectedClip();
  if (!clip) return;
  clip.startSec = Math.max(0, Number((clip.startSec - 1).toFixed(2)));
  repackClipsOnTrack(clip.track);
  renderMultiClipLanes();
  setNleStatusMessage(`Nudged "${clip.title}" left to ${clip.startSec.toFixed(1)}s.`);
});

document.getElementById("nleNudgeRightBtn")?.addEventListener("click", () => {
  const clip = getPrimarySelectedClip();
  if (!clip) return;
  clip.startSec = Math.min(
    MAX_TIMELINE_SECONDS - clip.durationSec,
    Number((clip.startSec + 1).toFixed(2))
  );
  repackClipsOnTrack(clip.track);
  renderMultiClipLanes();
  setNleStatusMessage(`Nudged "${clip.title}" right to ${clip.startSec.toFixed(1)}s.`);
});

document.getElementById("nleDuplicateClipBtn")?.addEventListener("click", () => {
  const clip = getPrimarySelectedClip();
  if (!clip) return;
  addClipToTimeline({
    title: `${clip.title} Copy`,
    track: clip.track,
    durationSec: clip.durationSec,
    sourceDurationSec: clip.sourceDurationSec,
    src: clip.src || editorObjectUrl || "",
    transition: {
      ...(clip.transition || { type: "cross-dissolve", alignment: "centered", duration: 1.0 })
    }
  });
});

function setSequenceAspectPreset(ratio) {
  const aspectSel = document.getElementById("editorAspectRatio");
  if (aspectSel) {
    aspectSel.value = ratio;
    aspectSel.dispatchEvent(new Event("change"));
  }
  setNleStatusMessage(`Sequence reframed to ${ratio}.`);
}

document.getElementById("nleReframe9x16Btn")?.addEventListener("click", () => setSequenceAspectPreset("9:16"));
document.getElementById("nleReframe16x9Btn")?.addEventListener("click", () => setSequenceAspectPreset("16:9"));

document.getElementById("editorFitMonitorBtn")?.addEventListener("click", () => {
  const zoomEl = document.getElementById("editorZoomScale");
  const posXEl = document.getElementById("editorPosX");
  const posYEl = document.getElementById("editorPosY");
  const rotEl = document.getElementById("editorRotation");
  if (zoomEl) {
    zoomEl.value = "100";
    zoomEl.dispatchEvent(new Event("input"));
  }
  if (posXEl) {
    posXEl.value = "0";
    posXEl.dispatchEvent(new Event("input"));
  }
  if (posYEl) {
    posYEl.value = "0";
    posYEl.dispatchEvent(new Event("input"));
  }
  if (rotEl) {
    rotEl.value = "0";
    rotEl.dispatchEvent(new Event("input"));
  }
  applyEditorAspectSize();
  setNleStatusMessage("Monitor framed to fit raster.");
});

document.getElementById("editorSafeGuidesToggle")?.addEventListener("change", (e) => {
  document.getElementById("editorSafeGuidesOverlay")?.classList.toggle("hidden", !e.target.checked);
});

document.getElementById("editorScopesToggle")?.addEventListener("change", (e) => {
  document.getElementById("editorScopePanel")?.classList.toggle("hidden", !e.target.checked);
});

document.getElementById("editorSourceFile")?.addEventListener("change", (e) => {
  ingestImportedFiles(e.target.files);
});

const dropZoneEl = document.getElementById("nleResourceDropZone");
if (dropZoneEl) {
  ["dragenter", "dragover"].forEach((evtName) => {
    dropZoneEl.addEventListener(evtName, (ev) => {
      ev.preventDefault();
      dropZoneEl.classList.add("drag-over");
    });
  });
  ["dragleave", "dragend", "drop"].forEach((evtName) => {
    dropZoneEl.addEventListener(evtName, (ev) => {
      ev.preventDefault();
      dropZoneEl.classList.remove("drag-over");
    });
  });
  dropZoneEl.addEventListener("drop", (ev) => {
    const dtFiles = ev.dataTransfer?.files;
    if (dtFiles && dtFiles.length) {
      ingestImportedFiles(dtFiles);
    }
  });
}

document.querySelectorAll("#editorTimelineLanes .nle-lane").forEach((lane) => {
  lane.addEventListener("dragover", (ev) => {
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = nleDraggedClipId ? "move" : "copy";
  });

  lane.addEventListener("drop", (ev) => {
    ev.preventDefault();
    const laneTrack = lane.dataset.track || "V1";
    const rect = lane.getBoundingClientRect();
    const dropSec = Math.max(
      0,
      Math.min(MAX_TIMELINE_SECONDS, (ev.clientX - rect.left) / nlePxPerSec)
    );

    if (nleDraggedClipId) {
      const clip = nleClips.find((c) => c.id === nleDraggedClipId);
      if (clip) {
        const oldTrack = clip.track;
        clip.track = laneTrack;
        clip.startSec = dropSec;
        repackClipsOnTrack(laneTrack);
        if (oldTrack !== laneTrack) repackClipsOnTrack(oldTrack);
        nleSelectedClipIds = [clip.id];
        syncTransitionControlsToClip(clip);
        renderMultiClipLanes();
        buildTimelineRulerTicks(getTimelineTotalDuration());
        setNleStatusMessage(`Moved "${clip.title}" to ${laneTrack} at ${clip.startSec.toFixed(1)}s.`);
      }
      nleDraggedClipId = null;
      return;
    }

    if (nleDraggedPreset) {
      const targetTrack = nleDraggedPreset.track === "A1" && laneTrack !== "A1" ? "A1" : laneTrack;
      addClipToTimeline({
        title: nleDraggedPreset.title,
        track: targetTrack,
        startSec: dropSec,
        durationSec: nleDraggedPreset.durationSec,
        src: nleDraggedPreset.src
      });
      nleDraggedPreset = null;
    }
  });
});

document.getElementById("nleToolSelectBtn")?.addEventListener("click", (e) => {
  document.querySelectorAll("#nleToolSelectBtn, #nleToolRazorBtn, #nleToolRippleBtn").forEach((b) => {
    b.classList.remove("primary");
  });
  e.currentTarget.classList.add("primary");
  setNleStatusMessage("Selection tool active.");
});

document.getElementById("nleToolRazorBtn")?.addEventListener("click", (e) => {
  document.querySelectorAll("#nleToolSelectBtn, #nleToolRazorBtn, #nleToolRippleBtn").forEach((b) => {
    b.classList.remove("primary");
  });
  e.currentTarget.classList.add("primary");
  document.getElementById("editorSplitBtn")?.click();
});

document.getElementById("nleToolRippleBtn")?.addEventListener("click", (e) => {
  document.querySelectorAll("#nleToolSelectBtn, #nleToolRazorBtn, #nleToolRippleBtn").forEach((b) => {
    b.classList.remove("primary");
  });
  e.currentTarget.classList.add("primary");
  ["V2", "V1", "A1"].forEach((tr) => repackClipsOnTrack(tr));
  renderMultiClipLanes();
  setNleStatusMessage("Ripple repacked tracks cleanly.");
});

document.getElementById("nleScanBeatsBtn")?.addEventListener("click", () => {
  setNleStatusMessage(`Marker placed at ${nlePlayheadSec.toFixed(2)}s.`);
});

document.getElementById("nleToggleWipeBtn")?.addEventListener("click", () => {
  nleWipeEnabled = !nleWipeEnabled;
  setNleStatusMessage(nleWipeEnabled ? "Split A/B monitor wipe active." : "Split A/B monitor wipe off.");
});

document.getElementById("nleSaveSnapBtn")?.addEventListener("click", () => {
  nleTimelineSnapshot = {
    clips: JSON.parse(JSON.stringify(nleClips)),
    selectedIds: [...nleSelectedClipIds],
    playheadSec: nlePlayheadSec
  };
  setNleStatusMessage("Saved sequence snapshot.");
});

document.getElementById("nleRestoreSnapBtn")?.addEventListener("click", () => {
  if (!nleTimelineSnapshot) {
    setNleStatusMessage("No saved snapshot yet.");
    return;
  }
  nleClips = JSON.parse(JSON.stringify(nleTimelineSnapshot.clips));
  nleSelectedClipIds = [...nleTimelineSnapshot.selectedIds];
  nlePlayheadSec = nleTimelineSnapshot.playheadSec;
  syncTransitionControlsToClip(getPrimarySelectedClip());
  renderMultiClipLanes();
  buildTimelineRulerTicks(getTimelineTotalDuration());
  setNleStatusMessage("Restored sequence snapshot.");
});

document.getElementById("nleAddClipBtn")?.addEventListener("click", () => {
  const nextFile = nleImportedFiles.length
    ? nleImportedFiles[nleClips.length % nleImportedFiles.length]
    : null;
  addClipToTimeline({
    title: nextFile ? nextFile.name.replace(/\.[^.]+$/, "") : `Cut ${nleClips.length + 1}`,
    track: nextFile?.kind === "AUD" ? "A1" : "V1",
    durationSec: nextFile ? nextFile.durationSec : 15,
    src: nextFile ? nextFile.url : editorObjectUrl || ""
  });
});

document.getElementById("nleMergeClipsBtn")?.addEventListener("click", mergeSelectedClips);
document.getElementById("nleDeleteClipBtn")?.addEventListener("click", deleteSelectedClips);
document.getElementById("nleApplyTransitionBtn")?.addEventListener("click", applyClipToClipTransition);

document.getElementById("nleZoomSlider")?.addEventListener("input", (e) => {
  nlePxPerSec = Math.max(4, Math.min(60, Number(e.target.value || 14)));
  renderMultiClipLanes();
});

document.getElementById("editorPlayToggleBtn")?.addEventListener("click", () => {
  const video = document.getElementById("editorSourceVideo");
  const btn = document.getElementById("editorPlayToggleBtn");
  ensureEditorAudioGain();
  nleIsPlaying = !nleIsPlaying;
  nleLastTickMs = performance.now();
  if (nleIsPlaying) {
    if (video && video.src) video.play().catch(() => {});
    if (btn) btn.textContent = "⏸ Pause";
  } else {
    if (video && video.src) video.pause();
    if (btn) btn.textContent = "▶ Play";
  }
});

document.getElementById("editorJumpStartBtn")?.addEventListener("click", () => {
  const video = document.getElementById("editorSourceVideo");
  const trimStart = Number(document.getElementById("editorTrimStart")?.value || 0);
  nlePlayheadSec = trimStart;
  if (video && video.src) video.currentTime = trimStart;
});

document.getElementById("editorStepBackBtn")?.addEventListener("click", () => {
  const video = document.getElementById("editorSourceVideo");
  nleIsPlaying = false;
  nlePlayheadSec = Math.max(0, nlePlayheadSec - 1 / 30);
  if (video && video.src) {
    video.pause();
    video.currentTime = Math.max(0, video.currentTime - 1 / 30);
  }
});

document.getElementById("editorStepFwdBtn")?.addEventListener("click", () => {
  const video = document.getElementById("editorSourceVideo");
  nleIsPlaying = false;
  nlePlayheadSec = Math.min(MAX_TIMELINE_SECONDS, nlePlayheadSec + 1 / 30);
  if (video && video.src) {
    video.pause();
    video.currentTime = Math.min(video.duration || 9999, video.currentTime + 1 / 30);
  }
});

document.getElementById("editorMarkInBtn")?.addEventListener("click", () => {
  const trimStartEl = document.getElementById("editorTrimStart");
  if (trimStartEl) {
    trimStartEl.value = String(Number(nlePlayheadSec.toFixed(1)));
    setNleStatusMessage(`Marked In at ${trimStartEl.value}s.`);
  }
});

document.getElementById("editorMarkOutBtn")?.addEventListener("click", () => {
  const trimEndEl = document.getElementById("editorTrimEnd");
  if (trimEndEl && nlePlayheadSec > 0) {
    trimEndEl.value = String(Number(nlePlayheadSec.toFixed(1)));
    setNleStatusMessage(`Marked Out at ${trimEndEl.value}s.`);
  }
});

document.getElementById("editorSplitBtn")?.addEventListener("click", () => {
  const trimStartEl = document.getElementById("editorTrimStart");
  const statusEl = document.getElementById("editorStatus");
  const splitPoint = Number(nlePlayheadSec || 0);

  const targetClip = nleClips.find(
    (c) => splitPoint > c.startSec + 0.2 && splitPoint < c.startSec + c.durationSec - 0.2
  );

  if (targetClip) {
    const firstDur = Number((splitPoint - targetClip.startSec).toFixed(2));
    const secondDur = Number((targetClip.durationSec - firstDur).toFixed(2));
    targetClip.durationSec = firstDur;
    const rightClip = {
      id: `clip_split_${Date.now()}`,
      title: `${targetClip.title} (Part 2)`,
      track: targetClip.track,
      startSec: splitPoint,
      durationSec: secondDur,
      sourceDurationSec: targetClip.sourceDurationSec,
      src: targetClip.src,
      transition: {
        ...(targetClip.transition || { type: "cross-dissolve", alignment: "centered", duration: 1.0 })
      }
    };
    nleClips.push(rightClip);
    repackClipsOnTrack(targetClip.track);
    nleSelectedClipIds = [rightClip.id];
    syncTransitionControlsToClip(rightClip);
    renderMultiClipLanes();
    setNleStatusMessage(`Razor cut split "${targetClip.title}" at ${splitPoint.toFixed(1)}s.`);
  } else if (trimStartEl && splitPoint > 0) {
    trimStartEl.value = String(Number(splitPoint.toFixed(1)));
  }

  if (statusEl) statusEl.textContent = `Razor cut applied at ${splitPoint.toFixed(1)}s.`;
});

document.getElementById("editorTimeRuler")?.addEventListener("click", (e) => {
  const video = document.getElementById("editorSourceVideo");
  const ruler = document.getElementById("editorTimeRuler");
  if (!ruler) return;
  const rect = ruler.getBoundingClientRect();
  const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  const dur = getTimelineTotalDuration();
  nlePlayheadSec = ratio * dur;
  if (video && video.src && Number.isFinite(video.duration) && video.duration > 0) {
    video.currentTime = nlePlayheadSec % video.duration;
  }
});

document.getElementById("editorTrackV2Toggle")?.addEventListener("click", (e) => {
  editorV2Enabled = !editorV2Enabled;
  e.currentTarget.style.opacity = editorV2Enabled ? "1" : "0.4";
});

document.getElementById("editorTrackA1MuteBtn")?.addEventListener("click", (e) => {
  editorA1Muted = !editorA1Muted;
  e.currentTarget.style.background = editorA1Muted ? "#dc2626" : "";
  ensureEditorAudioGain();
});

document.getElementById("editorResetGradeBtn")?.addEventListener("click", () => {
  const defaults = {
    editorBrightness: "100",
    editorContrast: "100",
    editorSaturation: "100",
    editorHueRotate: "0",
    editorVignette: "0",
    editorLiftMaster: "0",
    editorGammaMaster: "0",
    editorGainMaster: "0",
    vfxChromatic: "0",
    vfxGrain: "10",
    vfxGlow: "0",
    vfxScanlines: "0",
    animAmplitude: "35",
    animSpeed: "1"
  };
  Object.entries(defaults).forEach(([id, val]) => {
    const el = document.getElementById(id);
    if (el) {
      el.value = val;
      el.dispatchEvent(new Event("input"));
    }
  });
  ["lift", "gamma", "gain"].forEach((k) => {
    nleWheelOffsets[k] = { x: 0, y: 0 };
  });
  ["wheelDotLift", "wheelDotGamma", "wheelDotGain"].forEach((id) => {
    const dot = document.getElementById(id);
    if (dot) {
      dot.style.left = "50%";
      dot.style.top = "50%";
    }
  });
});

[
  "editorBrightness",
  "editorContrast",
  "editorSaturation",
  "editorHueRotate",
  "editorVignette",
  "editorZoomScale",
  "editorPosX",
  "editorPosY",
  "editorRotation",
  "editorOpacity",
  "editorSpeed",
  "editorGain",
  "editorTransitionDur",
  "vfxChromatic",
  "vfxGrain",
  "vfxGlow",
  "vfxScanlines",
  "animAmplitude",
  "animSpeed"
].forEach((id) => {
  document.getElementById(id)?.addEventListener("input", () => {
    const map = [
      ["editorBrightness", "editorBrightVal"],
      ["editorContrast", "editorContrastVal"],
      ["editorSaturation", "editorSatVal"],
      ["editorHueRotate", "editorHueVal"],
      ["editorVignette", "editorVignetteVal"],
      ["editorZoomScale", "editorZoomVal"],
      ["editorPosX", "editorPosXVal"],
      ["editorPosY", "editorPosYVal"],
      ["editorRotation", "editorRotVal"],
      ["editorOpacity", "editorOpacityVal"],
      ["editorSpeed", "editorSpeedVal"],
      ["editorGain", "editorGainVal"],
      ["editorTransitionDur", "editorTransDurVal"],
      ["vfxChromatic", "vfxChromaticVal"],
      ["vfxGrain", "vfxGrainVal"],
      ["vfxGlow", "vfxGlowVal"],
      ["vfxScanlines", "vfxScanlinesVal"],
      ["animAmplitude", "animAmplitudeVal"],
      ["animSpeed", "animSpeedVal"]
    ];
    map.forEach(([inId, outId]) => {
      const iEl = document.getElementById(inId);
      const oEl = document.getElementById(outId);
      if (iEl && oEl) oEl.textContent = iEl.value;
    });
    ensureEditorAudioGain();
  });
});

document.getElementById("editorAudioEqPreset")?.addEventListener("change", ensureEditorAudioGain);
document.getElementById("editorAspectRatio")?.addEventListener("change", applyEditorAspectSize);

document.getElementById("editorDownloadBtn")?.addEventListener("click", async () => {
  const errEl = document.getElementById("editorError");
  const statusEl = document.getElementById("editorStatus");
  if (errEl) errEl.textContent = "";
  try {
    if (statusEl) statusEl.textContent = "Rendering master timeline...";
    const { blob } = await renderEditedVideoBlob((pct) => {
      if (statusEl) statusEl.textContent = `Rendering master timeline... ${pct}%`;
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeTitle = (document.getElementById("editorPubTitle")?.value || "montune-master")
      .trim()
      .replace(/[^a-z0-9-_]+/gi, "_");
    a.href = url;
    a.download = `${safeTitle}.webm`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    if (statusEl) statusEl.textContent = "Master exported.";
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
    if (errEl) errEl.textContent = "Enter a Release Title in the Deliver inspector first.";
    return;
  }

  try {
    if (submitBtn) submitBtn.disabled = true;
    if (statusEl) statusEl.textContent = "Rendering master timeline...";

    const { blob, durationSeconds } = await renderEditedVideoBlob((pct) => {
      if (statusEl) statusEl.textContent = `Rendering master timeline... ${pct}%`;
    });

    if (statusEl) statusEl.textContent = "Uploading master to MONTUNE...";
    const editedFile = new File(
      [blob],
      `${title.replace(/[^a-z0-9-_]+/gi, "_") || "master_cut"}.webm`,
      {
        type: blob.type || "video/webm"
      }
    );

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

    if (statusEl) statusEl.textContent = "Published!";
    window.closeMontuneEditor();
    await syncAllData();
  } catch (err) {
    if (errEl) errEl.textContent = err?.message || "Failed to render and publish video.";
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
  const editorOpen = !document.getElementById("videoEditorModal")?.classList.contains("hidden");
  const isTyping = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName || "");

  if (editorOpen && !isTyping) {
    if (e.code === "Space") {
      e.preventDefault();
      document.getElementById("editorPlayToggleBtn")?.click();
      return;
    }
    if (e.key === "i" || e.key === "I") {
      document.getElementById("editorMarkInBtn")?.click();
      return;
    }
    if (e.key === "o" || e.key === "O") {
      document.getElementById("editorMarkOutBtn")?.click();
      return;
    }
    if (e.key === "b" || e.key === "B") {
      document.getElementById("editorSplitBtn")?.click();
      return;
    }
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      document.getElementById("editorStepBackBtn")?.click();
      return;
    }
    if (e.key === "ArrowRight") {
      e.preventDefault();
      document.getElementById("editorStepFwdBtn")?.click();
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      deleteSelectedClips();
      return;
    }
  }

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

/* MONTUNE Studio project portability + editor quality-of-life upgrades */
(() => {
  const PROJECT_VERSION = 1;
  const projectControls = [
    "editorAspectRatio",
    "editorTransitionType",
    "editorTransitionDur",
    "editorLutPreset",
    "editorZoomScale",
    "editorPosX",
    "editorPosY",
    "editorRotation",
    "editorOpacity",
    "editorBlendMode",
    "editorSpeed",
    "editorMaskShape",
    "editorMaskFeather",
    "editorTitleOverlay",
    "editorTitlePosition",
    "editorTitleColor",
    "editorTitleSize",
    "editorTitleWeight",
    "editorTitleFont",
    "editorTitleShadow",
    "editorSubtitleOverlay",
    "vfxChromatic",
    "vfxGrain",
    "vfxGlow",
    "vfxScanlines",
    "animMotionPreset",
    "animEasingCurve",
    "animAmplitude",
    "animSpeed",
    "editorBrightness",
    "editorContrast",
    "editorSaturation",
    "editorHueRotate",
    "editorVignette",
    "editorGain",
    "editorAudioEqPreset",
    "editorTrimStart",
    "editorTrimEnd",
    "nleExportResolution",
    "nleExportFps",
    "editorPubTitle",
    "editorPubType",
    "editorPubDesc"
  ];
  const getValue = (el) => (el.type === "checkbox" ? el.checked : el.value);
  const setValue = (el, value) => {
    if (el.type === "checkbox") el.checked = Boolean(value);
    else el.value = String(value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  function captureProject() {
    const controls = {};
    projectControls.forEach((id) => {
      const el = document.getElementById(id);
      if (el) controls[id] = getValue(el);
    });
    return {
      app: "MONTUNE Studio",
      format: "montune-project",
      version: PROJECT_VERSION,
      savedAt: new Date().toISOString(),
      controls,
      sequence: Array.isArray(nleClips)
        ? nleClips.map((clip) => ({
            id: clip.id,
            title: clip.title,
            track: clip.track,
            startSec: clip.startSec,
            durationSec: clip.durationSec,
            sourceDurationSec: clip.sourceDurationSec,
            transition: clip.transition || null,
            sourceRequired: Boolean(clip.src)
          }))
        : [],
      note: "Project files preserve edit settings and timeline metadata. Re-import original media after opening the project; media files are not embedded."
    };
  }
  function saveProject() {
    const data = captureProject();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `MONTUNE-${new Date().toISOString().slice(0, 10)}.montune`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    const status = document.getElementById("editorStatus");
    if (status) status.textContent = "Project file saved";
  }
  async function loadProject(file) {
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data.format !== "montune-project" || !data.controls || typeof data.controls !== "object") {
        throw new Error("This is not a valid MONTUNE project file.");
      }
      Object.entries(data.controls).forEach(([id, value]) => {
        const el = document.getElementById(id);
        if (el && (typeof value === "string" || typeof value === "number" || typeof value === "boolean")) {
          setValue(el, value);
        }
      });
      const status = document.getElementById("editorStatus");
      if (status) status.textContent = "Project settings loaded — re-import source media";
      const note = document.getElementById("editorError");
      if (note) note.textContent = "Re-import original video/audio assets to reconnect media.";
      if (typeof setNleStatusMessage === "function") {
        setNleStatusMessage("Project settings restored. Re-import your source media to continue.");
      }
    } catch (error) {
      const status = document.getElementById("editorError");
      if (status) status.textContent = error.message || "Could not open project.";
    }
  }
  document.getElementById("nleSaveProjectBtn")?.addEventListener("click", saveProject);
  const projectInput = document.getElementById("nleProjectFileInput");
  document.getElementById("nleLoadProjectBtn")?.addEventListener("click", () => projectInput?.click());
  projectInput?.addEventListener("change", (event) => {
    loadProject(event.target.files?.[0]);
    event.target.value = "";
  });

  // Keep a local recovery snapshot of the editor's parameter values.
  const restoreKey = "montune_studio_recovery_v1";
  projectControls.forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("input", () => {
      try {
        const snapshot = {};
        projectControls.forEach((key) => {
          const node = document.getElementById(key);
          if (node) snapshot[key] = getValue(node);
        });
        localStorage.setItem(restoreKey, JSON.stringify(snapshot));
      } catch (_) {}
    });
  });
  try {
    const snapshot = JSON.parse(localStorage.getItem(restoreKey) || "null");
    if (snapshot && typeof snapshot === "object") {
      Object.entries(snapshot).forEach(([id, value]) => {
        const el = document.getElementById(id);
        if (el && (typeof value === "string" || typeof value === "number" || typeof value === "boolean")) {
          setValue(el, value);
        }
      });
    }
  } catch (_) {}

  document.getElementById("editorTitleSize")?.addEventListener("input", (event) => {
    const out = document.getElementById("editorTitleSizeVal");
    if (out) out.textContent = event.target.value;
  });

  // Shortcuts are scoped to the open editor and never hijack typing.
  document.addEventListener("keydown", (event) => {
    const modal = document.getElementById("videoEditorModal");
    if (!modal || modal.classList.contains("hidden")) return;
    if (/INPUT|TEXTAREA|SELECT/.test(event.target?.tagName || "")) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      saveProject();
    }
    if (event.key.toLowerCase() === "i") document.getElementById("editorSourceFile")?.click();
    if (event.key.toLowerCase() === "p") document.getElementById("editorPlayToggleBtn")?.click();
  });
})();