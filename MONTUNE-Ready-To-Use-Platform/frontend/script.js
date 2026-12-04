const CURRENT_USER_KEY = "montune_current_user_id";
const THEME_KEY = "montune_theme";

const state = {
  users: [],
  uploads: [],
  follows: [],
  watchLater: [],
  history: [],
  currentUserId: localStorage.getItem(CURRENT_USER_KEY) || "",
  searchQuery: "",
  nav: "home",
  filter: "all",
  profileId: null,
  profileTab: "all",
  activePlayerId: null
};

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem(THEME_KEY, theme);
  const btn = document.getElementById("themeToggleBtn");
  if (btn) btn.textContent = theme === "dark" ? "☀" : "☾";
}

function currentUser() {
  return state.users.find((u) => u.id === state.currentUserId) || null;
}

function findUser(id) {
  return state.users.find((u) => u.id === id) || { id, name: "MONTUNE Creator", handle: "@creator", bio: "", accent: "indigo" };
}

function followerCount(userId) {
  return state.follows.filter((f) => f.targetUserId === userId).length;
}

function isFollowing(targetId) {
  const me = currentUser();
  if (!me) return false;
  return state.follows.some((f) => f.followerId === me.id && f.targetUserId === targetId);
}

function initials(name) {
  return (name || "M")
    .split(" ")
    .filter(Boolean)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

async function loadState() {
  const res = await fetch("/api/state");
  const data = await res.json();
  state.users = data.users || [];
  state.uploads = data.uploads || [];
  state.follows = data.follows || [];
  state.watchLater = data.watchLater || [];
  state.history = data.history || [];

  if (state.currentUserId && !state.users.some((u) => u.id === state.currentUserId)) {
    state.currentUserId = "";
    localStorage.removeItem(CURRENT_USER_KEY);
  }

  readHash();
  render();
}

function readHash() {
  const hash = window.location.hash || "";
  if (hash.startsWith("#channel/")) {
    const id = decodeURIComponent(hash.replace("#channel/", ""));
    if (state.users.some((u) => u.id === id)) {
      state.profileId = id;
    }
  }
}

function openChannel(userId) {
  state.profileId = userId;
  state.profileTab = "all";
  window.location.hash = `channel/${encodeURIComponent(userId)}`;
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function goHome() {
  state.profileId = null;
  state.nav = "home";
  state.filter = "all";
  if (window.location.hash.startsWith("#channel/")) {
    history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  syncNavAndChips();
  render();
}

function syncNavAndChips() {
  document.querySelectorAll(".nav-item[data-nav]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.nav === state.nav);
  });
  document.querySelectorAll(".chip").forEach((c) => {
    c.classList.toggle("active", c.dataset.filter === state.filter);
  });
}

async function toggleFollow(targetId) {
  const me = currentUser();
  if (!me) {
    openAccountModal();
    return;
  }
  if (me.id === targetId) return;

  const res = await fetch("/api/follow", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ followerId: me.id, targetUserId: targetId })
  });
  if (res.ok) {
    const data = await res.json();
    state.follows = data.follows || [];
    render();
  }
}

function renderTopbar() {
  const me = currentUser();
  const accBtn = document.getElementById("openAccountBtn");
  const myBtn = document.getElementById("myChannelBtn");
  if (me) {
    accBtn.textContent = `${me.name} (${me.handle})`;
    myBtn.classList.remove("hidden");
    myBtn.onclick = () => openChannel(me.id);
  } else {
    accBtn.textContent = "Channel Account";
    myBtn.classList.add("hidden");
  }
}

function renderCircles() {
  const row = document.getElementById("followedCirclesRow");
  const badge = document.getElementById("followingCountBadge");
  const me = currentUser();

  const ids = me ? state.follows.filter((f) => f.followerId === me.id).map((f) => f.targetUserId) : [];
  const followed = state.users.filter((u) => ids.includes(u.id));

  badge.textContent = String(followed.length);
  row.innerHTML = "";

  if (!me) {
    row.innerHTML = `<span class="muted">Create a channel account to follow creators and view their circles here.</span>`;
    return;
  }
  if (followed.length === 0) {
    row.innerHTML = `<span class="muted">No followed channels yet. Search by name or @handle and follow.</span>`;
    return;
  }

  followed.forEach((ch) => {
    const btn = document.createElement("button");
    btn.className = "circle-btn";
    btn.title = `${ch.name} (${ch.handle})`;
    btn.innerHTML = `
      <span class="circle-ring"><span class="circle-inner">${initials(ch.name)}</span></span>
      <span class="circle-name">${ch.name}</span>
    `;
    btn.onclick = () => openChannel(ch.id);
    row.appendChild(btn);
  });
}

function renderSearchChannels() {
  const sec = document.getElementById("searchChannelsSection");
  const grid = document.getElementById("searchChannelsGrid");
  const q = state.searchQuery.trim().toLowerCase();

  if (!q) {
    sec.classList.add("hidden");
    grid.innerHTML = "";
    return;
  }

  const matches = state.users.filter(
    (u) =>
      u.name.toLowerCase().includes(q) ||
      u.handle.toLowerCase().includes(q) ||
      (u.bio && u.bio.toLowerCase().includes(q))
  );

  if (matches.length === 0) {
    sec.classList.add("hidden");
    grid.innerHTML = "";
    return;
  }

  sec.classList.remove("hidden");
  grid.innerHTML = "";

  matches.forEach((ch) => {
    const following = isFollowing(ch.id);
    const isMe = state.currentUserId === ch.id;
    const card = document.createElement("div");
    card.className = "channel-card";
    card.innerHTML = `
      <div class="channel-card-open">
        <div class="avatar-md">${initials(ch.name)}</div>
        <div>
          <div class="media-title">${ch.name}</div>
          <div class="muted">${ch.handle} • ${followerCount(ch.id)} followers</div>
        </div>
      </div>
      ${
        isMe
          ? `<button class="btn-ghost">Mine</button>`
          : `<button class="btn-primary ${following ? "following" : ""}">${following ? "Following" : "Follow"}</button>`
      }
    `;
    card.querySelector(".channel-card-open").onclick = () => openChannel(ch.id);
    if (isMe) {
      card.querySelector(".btn-ghost").onclick = () => openChannel(ch.id);
    } else {
      card.querySelector(".btn-primary").onclick = (e) => {
        e.stopPropagation();
        toggleFollow(ch.id);
      };
    }
    grid.appendChild(card);
  });
}

function buildMediaCard(item) {
  const owner = findUser(item.userId);
  const card = document.createElement("article");
  card.className = "media-card";
  card.innerHTML = `
    <div class="media-thumb">
      <span class="badge">${item.category}</span>
      <span class="badge">${item.duration}</span>
    </div>
    <div class="media-body">
      <div class="media-title">${item.title}</div>
      <button class="uploader-btn">
        <span class="avatar-xs">${initials(owner.name)}</span>
        <span>${owner.name} (${owner.handle})</span>
      </button>
      <div class="muted">${(item.views || 0).toLocaleString()} views • ♥ ${(item.likes || []).length}</div>
    </div>
  `;
  card.querySelector(".media-thumb").onclick = () => openPlayer(item);
  card.querySelector(".media-title").onclick = () => openPlayer(item);
  card.querySelector(".uploader-btn").onclick = (e) => {
    e.stopPropagation();
    openChannel(owner.id);
  };
  return card;
}

function renderFeed() {
  const feedView = document.getElementById("feedView");
  const profileView = document.getElementById("channelProfileView");
  const grid = document.getElementById("mediaGrid");
  const heading = document.getElementById("feedHeading");
  const countLabel = document.getElementById("feedCountLabel");

  if (state.profileId) {
    feedView.classList.add("hidden");
    profileView.classList.remove("hidden");
    return;
  }

  profileView.classList.add("hidden");
  feedView.classList.remove("hidden");
  renderSearchChannels();

  const q = state.searchQuery.trim().toLowerCase();
  const me = currentUser();
  const followedIds = me
    ? state.follows.filter((f) => f.followerId === me.id).map((f) => f.targetUserId)
    : [];

  let baseList = [...state.uploads];
  let titleText = "Recent Releases";

  if (state.nav === "following") {
    baseList = baseList.filter((u) => followedIds.includes(u.userId));
    titleText = "Following Feed";
  } else if (state.nav === "shorts") {
    baseList = baseList.filter((u) => u.category === "shorts");
    titleText = "Pulse Shorts";
  } else if (state.nav === "music") {
    baseList = baseList.filter((u) => u.category === "music");
    titleText = "Sonic Music";
  } else if (state.nav === "watchlater") {
    baseList = baseList.filter((u) => state.watchLater.includes(u.id));
    titleText = "Watch Later";
  } else if (state.nav === "history") {
    const orderedIds = [...state.history].reverse();
    baseList = orderedIds
      .map((id) => state.uploads.find((u) => u.id === id))
      .filter(Boolean);
    titleText = "Watch History";
  }

  const list = baseList.filter((item) => {
    const owner = findUser(item.userId);
    if (state.filter === "following" && !followedIds.includes(item.userId)) return false;
    if (!["all", "following"].includes(state.filter) && item.category !== state.filter) return false;
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      (item.description && item.description.toLowerCase().includes(q)) ||
      owner.name.toLowerCase().includes(q) ||
      owner.handle.toLowerCase().includes(q)
    );
  });

  heading.textContent = q ? `Search Results` : titleText;
  countLabel.textContent = list.length ? `${list.length} items` : "";
  grid.innerHTML = list.length
    ? ""
    : `<p class="muted">No releases to display yet. Click + Upload to publish your first video, short, or track.</p>`;
  list.forEach((item) => grid.appendChild(buildMediaCard(item)));
}

function renderProfile() {
  if (!state.profileId) return;
  const ch = findUser(state.profileId);
  const uploads = state.uploads.filter((u) => u.userId === ch.id);
  const views = uploads.reduce((sum, u) => sum + (u.views || 0), 0);
  const isMe = state.currentUserId === ch.id;
  const following = isFollowing(ch.id);

  const banner = document.getElementById("channelBanner");
  banner.className = "profile-banner" + (ch.accent && ch.accent !== "indigo" ? ` accent-${ch.accent}` : "");

  document.getElementById("channelAvatarLarge").textContent = initials(ch.name);
  document.getElementById("channelDisplayName").textContent = ch.name;
  document.getElementById("channelHandleText").textContent = ch.handle;
  document.getElementById("channelBioText").textContent = ch.bio || "";
  document.getElementById("channelFollowersCount").textContent = String(followerCount(ch.id));
  document.getElementById("channelUploadsCount").textContent = String(uploads.length);
  document.getElementById("channelViewsCount").textContent = views.toLocaleString();

  const btn = document.getElementById("channelFollowToggleBtn");
  if (isMe) {
    btn.textContent = "Edit Channel";
    btn.className = "btn-ghost";
    btn.onclick = openAccountModal;
  } else {
    btn.textContent = following ? "Following ✓" : "Follow";
    btn.className = `btn-primary ${following ? "following" : ""}`;
    btn.onclick = () => toggleFollow(ch.id);
  }

  document.querySelectorAll(".tab-btn").forEach((t) => {
    t.classList.toggle("active", t.dataset.tab === state.profileTab);
  });

  const visible = uploads.filter((u) => state.profileTab === "all" || u.category === state.profileTab);
  const grid = document.getElementById("channelMediaGrid");
  grid.innerHTML = visible.length ? "" : `<p class="muted">No releases in this tab.</p>`;
  visible.forEach((item) => grid.appendChild(buildMediaCard(item)));
}

function renderComments(item) {
  const list = document.getElementById("commentsList");
  const comments = item.comments || [];
  list.innerHTML = comments.length
    ? ""
    : `<div class="muted">No comments yet. Start the conversation.</div>`;
  comments.forEach((c) => {
    const div = document.createElement("div");
    div.className = "comment-item";
    div.innerHTML = `<strong>${c.author || "Creator"}</strong>: ${c.text}`;
    list.appendChild(div);
  });
}

async function openPlayer(item) {
  state.activePlayerId = item.id;
  const owner = findUser(item.userId);
  const modal = document.getElementById("playerModal");
  const screen = document.getElementById("playerScreen");

  const viewRes = await fetch(`/api/uploads/${encodeURIComponent(item.id)}/view`, { method: "POST" });
  if (viewRes.ok) {
    const updated = await viewRes.json();
    item.views = updated.views;
    const idx = state.uploads.findIndex((u) => u.id === item.id);
    if (idx >= 0) state.uploads[idx] = updated;
  }

  await fetch("/api/history", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ uploadId: item.id })
  }).then((r) => (r.ok ? r.json() : null)).then((d) => {
    if (d && d.history) state.history = d.history;
  }).catch(() => {});

  const url = item.mediaUrl || "";
  if (/\.(mp4|webm|ogg)(\?.*)?$/i.test(url) || url.startsWith("/uploads/")) {
    if (/\.(mp3|wav|ogg|m4a)(\?.*)?$/i.test(url)) {
      screen.innerHTML = `<audio src="${url}" controls autoplay></audio>`;
    } else {
      screen.innerHTML = `<video src="${url}" controls autoplay></video>`;
    }
  } else {
    screen.innerHTML = `<div style="padding:18px;text-align:center;"><strong>${item.title}</strong><div class="muted" style="margin-top:6px;">Duration: ${item.duration}</div></div>`;
  }

  document.getElementById("playerTitle").textContent = item.title;
  document.getElementById("playerUploaderAvatar").textContent = initials(owner.name);
  document.getElementById("playerUploaderName").textContent = `${owner.name} (${owner.handle})`;
  document.getElementById("playerStatsText").textContent = `${(item.views || 0).toLocaleString()} views • ${item.category.toUpperCase()}`;
  document.getElementById("playerDesc").textContent = item.description || "";
  document.getElementById("playerLikeCount").textContent = String((item.likes || []).length);

  const wlBtn = document.getElementById("playerWatchLaterBtn");
  const saved = state.watchLater.includes(item.id);
  wlBtn.textContent = saved ? "✓ Watch Later" : "+ Watch Later";
  wlBtn.onclick = async () => {
    const r = await fetch("/api/watch-later", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uploadId: item.id })
    });
    if (r.ok) {
      const d = await r.json();
      state.watchLater = d.watchLater || [];
      wlBtn.textContent = state.watchLater.includes(item.id) ? "✓ Watch Later" : "+ Watch Later";
    }
  };

  document.getElementById("playerLikeBtn").onclick = async () => {
    const actor = currentUser()?.id || "guest";
    const r = await fetch(`/api/uploads/${encodeURIComponent(item.id)}/like`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actorId: actor })
    });
    if (r.ok) {
      const updated = await r.json();
      item.likes = updated.likes || [];
      document.getElementById("playerLikeCount").textContent = String(item.likes.length);
      renderFeed();
    }
  };

  document.getElementById("playerUploaderChip").onclick = () => {
    modal.classList.add("hidden");
    openChannel(owner.id);
  };

  const fBtn = document.getElementById("playerFollowBtn");
  if (state.currentUserId === owner.id) {
    fBtn.classList.add("hidden");
  } else {
    fBtn.classList.remove("hidden");
    const following = isFollowing(owner.id);
    fBtn.textContent = following ? "Following" : "Follow";
    fBtn.className = `btn-primary ${following ? "following" : ""}`;
    fBtn.onclick = async () => {
      await toggleFollow(owner.id);
      const now = isFollowing(owner.id);
      fBtn.textContent = now ? "Following" : "Follow";
      fBtn.className = `btn-primary ${now ? "following" : ""}`;
    };
  }

  renderComments(item);
  modal.classList.remove("hidden");
}

function openAccountModal() {
  const me = currentUser();
  document.getElementById("accName").value = me ? me.name : "";
  document.getElementById("accHandle").value = me ? me.handle : "";
  document.getElementById("accAccent").value = me && me.accent ? me.accent : "indigo";
  document.getElementById("accBio").value = me ? me.bio || "" : "";
  document.getElementById("accountModal").classList.remove("hidden");
}

function render() {
  renderTopbar();
  renderCircles();
  renderFeed();
  renderProfile();
}

document.getElementById("menuToggleBtn").addEventListener("click", () => {
  document.getElementById("sideNav").classList.toggle("collapsed");
});

document.getElementById("themeToggleBtn").addEventListener("click", () => {
  const cur = document.documentElement.getAttribute("data-theme") || "dark";
  applyTheme(cur === "dark" ? "light" : "dark");
});

document.querySelectorAll(".nav-item[data-nav]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.profileId = null;
    state.nav = btn.dataset.nav;
    if (state.nav === "shorts") state.filter = "shorts";
    else if (state.nav === "music") state.filter = "music";
    else if (state.nav === "following") state.filter = "following";
    else state.filter = "all";
    syncNavAndChips();
    render();
  });
});

document.getElementById("globalSearchInput").addEventListener("input", (e) => {
  state.searchQuery = e.target.value;
  document.getElementById("clearSearchBtn").classList.toggle("hidden", !state.searchQuery.trim());
  if (state.profileId) state.profileId = null;
  render();
});

document.getElementById("clearSearchBtn").addEventListener("click", () => {
  state.searchQuery = "";
  document.getElementById("globalSearchInput").value = "";
  document.getElementById("clearSearchBtn").classList.add("hidden");
  render();
});

document.getElementById("homeLogoBtn").addEventListener("click", goHome);
document.getElementById("backToFeedBtn").addEventListener("click", () => {
  state.profileId = null;
  render();
});

document.querySelectorAll(".chip").forEach((c) => {
  c.addEventListener("click", () => {
    state.filter = c.dataset.filter;
    syncNavAndChips();
    renderFeed();
  });
});

document.querySelectorAll(".tab-btn").forEach((t) => {
  t.addEventListener("click", () => {
    state.profileTab = t.dataset.tab;
    renderProfile();
  });
});

document.getElementById("openAccountBtn").addEventListener("click", openAccountModal);
document.getElementById("closeAccountBtn").addEventListener("click", () => {
  document.getElementById("accountModal").classList.add("hidden");
});

document.getElementById("accountForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = document.getElementById("accName").value.trim();
  let handle = document.getElementById("accHandle").value.trim();
  if (handle && !handle.startsWith("@")) handle = "@" + handle;
  const accent = document.getElementById("accAccent").value;
  const bio = document.getElementById("accBio").value.trim();

  const res = await fetch("/api/users", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: state.currentUserId || undefined, name, handle, accent, bio })
  });
  if (res.ok) {
    const data = await res.json();
    state.currentUserId = data.user.id;
    localStorage.setItem(CURRENT_USER_KEY, data.user.id);
    state.users = data.users;
    document.getElementById("accountModal").classList.add("hidden");
    render();
  }
});

document.getElementById("openPublishBtn").addEventListener("click", () => {
  if (!currentUser()) {
    openAccountModal();
    return;
  }
  document.getElementById("publishModal").classList.remove("hidden");
});

document.getElementById("closePublishBtn").addEventListener("click", () => {
  document.getElementById("publishModal").classList.add("hidden");
});

document.getElementById("publishForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const me = currentUser();
  if (!me) return;

  const submitBtn = document.getElementById("publishSubmitBtn");
  submitBtn.disabled = true;

  try {
    let finalUrl = document.getElementById("pubMediaUrl").value.trim();
    const fileInput = document.getElementById("pubFileInput");
    const file = fileInput && fileInput.files && fileInput.files[0];

    if (file) {
      const upRes = await fetch("/api/upload-file", {
        method: "POST",
        headers: {
          "Content-Type": file.type || "application/octet-stream",
          "x-file-name": encodeURIComponent(file.name)
        },
        body: file
      });
      if (upRes.ok) {
        const upData = await upRes.json();
        finalUrl = upData.url;
      }
    }

    const payload = {
      userId: me.id,
      title: document.getElementById("pubTitle").value.trim(),
      category: document.getElementById("pubCategory").value,
      duration: document.getElementById("pubDuration").value.trim() || "03:30",
      mediaUrl: finalUrl,
      description: document.getElementById("pubDescription").value.trim()
    };

    const res = await fetch("/api/uploads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      const data = await res.json();
      state.uploads = data.uploads;
      e.target.reset();
      document.getElementById("publishModal").classList.add("hidden");
      render();
    }
  } finally {
    submitBtn.disabled = false;
  }
});

document.getElementById("commentForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = document.getElementById("commentInput");
  const text = input.value.trim();
  if (!text || !state.activePlayerId) return;

  const author = currentUser()?.name || "Viewer";
  const res = await fetch(`/api/uploads/${encodeURIComponent(state.activePlayerId)}/comments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ author, text })
  });
  if (res.ok) {
    const updated = await res.json();
    const idx = state.uploads.findIndex((u) => u.id === updated.id);
    if (idx >= 0) state.uploads[idx] = updated;
    input.value = "";
    renderComments(updated);
  }
});

document.getElementById("closePlayerBtn").addEventListener("click", () => {
  document.getElementById("playerModal").classList.add("hidden");
  document.getElementById("playerScreen").innerHTML = "";
  state.activePlayerId = null;
});

window.addEventListener("hashchange", () => {
  readHash();
  render();
});

applyTheme(localStorage.getItem(THEME_KEY) || "dark");
loadState();
