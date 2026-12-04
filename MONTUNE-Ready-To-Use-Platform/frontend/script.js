const CURRENT_USER_KEY = "montune_v9_user_id";
const THEME_KEY = "montune_v9_theme";

const state = {
  users: [],
  uploads: [],
  follows: [],
  watchLater: [],
  history: [],
  currentUserId: localStorage.getItem(CURRENT_USER_KEY) || "",
  searchQuery: "",
  filter: "all",
  profileId: null,
  profileTab: "all",
  activePlayerId: null
};

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem(THEME_KEY, theme);
}

function currentUser() {
  return state.users.find((u) => u.id === state.currentUserId) || null;
}

function findUser(id) {
  return (
    state.users.find((u) => u.id === id) || {
      id,
      name: "MONTUNE Studio",
      handle: "@studio",
      role: "creator",
      accent: "obsidian-gold",
      bio: ""
    }
  );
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
  if (hash.startsWith("#studio/")) {
    const id = decodeURIComponent(hash.replace("#studio/", ""));
    if (state.users.some((u) => u.id === id)) {
      state.profileId = id;
    }
  }
}

function openChannel(userId) {
  state.profileId = userId;
  state.profileTab = "all";
  window.location.hash = `studio/${encodeURIComponent(userId)}`;
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function goHome() {
  state.profileId = null;
  state.filter = "all";
  if (window.location.hash.startsWith("#studio/")) {
    history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  document.querySelectorAll(".dock-item").forEach((c) => c.classList.toggle("active", c.dataset.filter === "all"));
  render();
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
  const pubBtn = document.getElementById("openPublishBtn");
  const roleBadge = document.getElementById("activeRoleBadge");

  if (me) {
    roleBadge.textContent = me.role === "viewer" ? "MANUAL VIEWER" : "CREATOR STUDIO";
    accBtn.textContent = `${me.name} (${me.handle})`;
    myBtn.classList.remove("hidden");
    myBtn.onclick = () => openChannel(me.id);
    pubBtn.classList.toggle("hidden", me.role === "viewer");
  } else {
    roleBadge.textContent = "MANUAL VIEWER";
    accBtn.textContent = "Role & Profile";
    myBtn.classList.add("hidden");
    pubBtn.classList.remove("hidden");
  }

  document.getElementById("totalDropsStat").textContent = String(state.uploads.length);
  document.getElementById("totalCreatorsStat").textContent = String(
    state.users.filter((u) => u.role !== "viewer").length
  );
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
    row.innerHTML = `<span class="muted" style="font-size:0.78rem;">Select a role to follow creators.</span>`;
    return;
  }
  if (followed.length === 0) {
    row.innerHTML = `<span class="muted" style="font-size:0.78rem;">No followed studios yet.</span>`;
    return;
  }

  followed.forEach((ch) => {
    const btn = document.createElement("button");
    btn.className = "dock-creator-btn";
    btn.innerHTML = `
      <span class="dock-avatar">${initials(ch.name)}</span>
      <span style="font-size:0.82rem;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${ch.name}</span>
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
    card.className = "studio-mini-card";
    card.innerHTML = `
      <div class="studio-mini-open">
        <div class="dock-avatar" style="width:40px;height:40px;">${initials(ch.name)}</div>
        <div>
          <div style="font-weight:800;font-size:0.92rem;">${ch.name}</div>
          <div class="muted">${ch.handle} • ${followerCount(ch.id)} followers</div>
        </div>
      </div>
      ${
        isMe
          ? `<button class="btn-glass">You</button>`
          : `<button class="btn-gold ${following ? "following" : ""}">${following ? "Following" : "Follow"}</button>`
      }
    `;
    card.querySelector(".studio-mini-open").onclick = () => openChannel(ch.id);
    if (isMe) {
      card.querySelector(".btn-glass").onclick = () => openChannel(ch.id);
    } else {
      card.querySelector(".btn-gold").onclick = (e) => {
        e.stopPropagation();
        toggleFollow(ch.id);
      };
    }
    grid.appendChild(card);
  });
}

function buildPremiereCard(item) {
  const owner = findUser(item.userId);
  const card = document.createElement("article");
  card.className = "premiere-card";
  card.innerHTML = `
    <div class="premiere-poster">
      <div class="poster-badges">
        <span class="tag-pill">${item.category}</span>
        <span class="tag-pill">${item.duration}</span>
      </div>
      <div class="play-emblem">▶</div>
    </div>
    <div class="premiere-info">
      <div class="premiere-title">${item.title}</div>
      <button class="creator-link">
        <span class="mini-crest">${initials(owner.name)}</span>
        <span>${owner.name} (${owner.handle})</span>
      </button>
      <div class="muted">${(item.views || 0).toLocaleString()} plays • ♥ ${(item.likes || []).length}</div>
    </div>
  `;
  card.querySelector(".premiere-poster").onclick = () => openPlayer(item);
  card.querySelector(".premiere-title").onclick = () => openPlayer(item);
  card.querySelector(".creator-link").onclick = (e) => {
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

  const list = state.uploads.filter((item) => {
    const owner = findUser(item.userId);
    if (state.filter === "following" && !followedIds.includes(item.userId)) return false;
    if (state.filter === "watchlater" && !state.watchLater.includes(item.id)) return false;
    if (!["all", "following", "watchlater"].includes(state.filter) && item.category !== state.filter) return false;
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      (item.description && item.description.toLowerCase().includes(q)) ||
      owner.name.toLowerCase().includes(q) ||
      owner.handle.toLowerCase().includes(q)
    );
  });

  heading.textContent = q ? "Search Results" : "Premiere Showcase";
  countLabel.textContent = list.length ? `${list.length} releases` : "";
  grid.innerHTML = list.length
    ? ""
    : `<p class="muted">No releases in this lounge yet. Select a Creator Studio role and premiere your first drop.</p>`;
  list.forEach((item) => grid.appendChild(buildPremiereCard(item)));
}

function renderProfile() {
  if (!state.profileId) return;
  const ch = findUser(state.profileId);
  const uploads = state.uploads.filter((u) => u.userId === ch.id);
  const views = uploads.reduce((sum, u) => sum + (u.views || 0), 0);
  const isMe = state.currentUserId === ch.id;
  const following = isFollowing(ch.id);

  const banner = document.getElementById("channelBanner");
  banner.className = "studio-cover" + (ch.accent ? ` accent-${ch.accent}` : "");

  document.getElementById("channelAvatarLarge").textContent = initials(ch.name);
  document.getElementById("channelDisplayName").textContent = ch.name;
  document.getElementById("channelHandleText").textContent = ch.handle;
  document.getElementById("channelRolePill").textContent =
    ch.role === "viewer" ? "MANUAL VIEWER" : "CREATOR STUDIO";
  document.getElementById("channelBioText").textContent = ch.bio || "";
  document.getElementById("channelFollowersCount").textContent = String(followerCount(ch.id));
  document.getElementById("channelUploadsCount").textContent = String(uploads.length);
  document.getElementById("channelViewsCount").textContent = views.toLocaleString();

  const btn = document.getElementById("channelFollowToggleBtn");
  if (isMe) {
    btn.textContent = "Edit Profile";
    btn.className = "btn-glass";
    btn.onclick = openAccountModal;
  } else {
    btn.textContent = following ? "Following ✓" : "Follow Studio";
    btn.className = `btn-gold ${following ? "following" : ""}`;
    btn.onclick = () => toggleFollow(ch.id);
  }

  document.querySelectorAll(".tab-btn").forEach((t) => {
    t.classList.toggle("active", t.dataset.tab === state.profileTab);
  });

  const visible = uploads.filter((u) => state.profileTab === "all" || u.category === state.profileTab);
  const grid = document.getElementById("channelMediaGrid");
  grid.innerHTML = visible.length ? "" : `<p class="muted">No releases in this tab.</p>`;
  visible.forEach((item) => grid.appendChild(buildPremiereCard(item)));
}

function renderComments(item) {
  const list = document.getElementById("commentsList");
  const comments = item.comments || [];
  list.innerHTML = comments.length
    ? ""
    : `<div class="muted">No audience notes yet. Start the conversation.</div>`;
  comments.forEach((c) => {
    const div = document.createElement("div");
    div.className = "note-item";
    div.innerHTML = `<strong>${c.author}</strong>: ${c.text}`;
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
  }).catch(() => {});

  const url = item.mediaUrl || "";
  if (/\.(mp4|webm|ogg)(\?.*)?$/i.test(url) || url.startsWith("/uploads/")) {
    if (/\.(mp3|wav|ogg|m4a)(\?.*)?$/i.test(url)) {
      screen.innerHTML = `<audio src="${url}" controls autoplay></audio>`;
    } else {
      screen.innerHTML = `<video src="${url}" controls autoplay></video>`;
    }
  } else {
    screen.innerHTML = `<div style="padding:20px;text-align:center;"><strong>${item.title}</strong><div class="muted" style="margin-top:6px;">Runtime: ${item.duration}</div></div>`;
  }

  document.getElementById("playerTitle").textContent = item.title;
  document.getElementById("playerUploaderAvatar").textContent = initials(owner.name);
  document.getElementById("playerUploaderName").textContent = `${owner.name} (${owner.handle})`;
  document.getElementById("playerStatsText").textContent = `${(item.views || 0).toLocaleString()} plays • ${item.category.toUpperCase()}`;
  document.getElementById("playerDesc").textContent = item.description || "";
  document.getElementById("playerLikeCount").textContent = String((item.likes || []).length);

  const wlBtn = document.getElementById("playerWatchLaterBtn");
  wlBtn.textContent = state.watchLater.includes(item.id) ? "✓ In Vault" : "★ Save Vault";
  wlBtn.onclick = async () => {
    const r = await fetch("/api/watch-later", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uploadId: item.id })
    });
    if (r.ok) {
      const d = await r.json();
      state.watchLater = d.watchLater || [];
      wlBtn.textContent = state.watchLater.includes(item.id) ? "✓ In Vault" : "★ Save Vault";
      renderFeed();
    }
  };

  document.getElementById("playerLikeBtn").onclick = async () => {
    const actor = currentUser()?.id || "manual-viewer";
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
    fBtn.className = `btn-gold ${following ? "following" : ""}`;
    fBtn.onclick = async () => {
      await toggleFollow(owner.id);
      const now = isFollowing(owner.id);
      fBtn.textContent = now ? "Following" : "Follow";
      fBtn.className = `btn-gold ${now ? "following" : ""}`;
    };
  }

  renderComments(item);
  modal.classList.remove("hidden");
}

function openAccountModal() {
  const me = currentUser();
  document.getElementById("accRole").value = me && me.role ? me.role : "creator";
  document.getElementById("accName").value = me ? me.name : "";
  document.getElementById("accHandle").value = me ? me.handle : "";
  document.getElementById("accAccent").value = me && me.accent ? me.accent : "obsidian-gold";
  document.getElementById("accBio").value = me ? me.bio || "" : "";
  document.getElementById("accountModal").classList.remove("hidden");
}

function render() {
  renderTopbar();
  renderCircles();
  renderFeed();
  renderProfile();
}

// Split-curtain opening reveal
setTimeout(() => {
  const curtain = document.getElementById("introCurtain");
  if (curtain) curtain.classList.add("open");
}, 650);
setTimeout(() => {
  const curtain = document.getElementById("introCurtain");
  if (curtain) curtain.classList.add("done");
}, 1550);

// Private keyboard shortcut (Ctrl+Shift+M) for owner to open Backend Console
window.addEventListener("keydown", (e) => {
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "m") {
    window.open("/console", "_blank");
  }
});

document.getElementById("themeToggleBtn").addEventListener("click", () => {
  const cur = document.documentElement.getAttribute("data-theme") || "midnight";
  applyTheme(cur === "midnight" ? "sand" : "midnight");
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
document.getElementById("heroSwitchRoleBtn").addEventListener("click", openAccountModal);
document.getElementById("heroExploreBtn").addEventListener("click", goHome);
document.getElementById("backToFeedBtn").addEventListener("click", () => {
  state.profileId = null;
  render();
});

document.querySelectorAll(".dock-item").forEach((item) => {
  item.addEventListener("click", () => {
    state.profileId = null;
    state.filter = item.dataset.filter;
    document.querySelectorAll(".dock-item").forEach((x) => x.classList.toggle("active", x === item));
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
  const role = document.getElementById("accRole").value;
  const name = document.getElementById("accName").value.trim();
  let handle = document.getElementById("accHandle").value.trim();
  if (handle && !handle.startsWith("@")) handle = "@" + handle;
  const accent = document.getElementById("accAccent").value;
  const bio = document.getElementById("accBio").value.trim();

  const res = await fetch("/api/users", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: state.currentUserId || undefined, name, handle, role, accent, bio })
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
  const me = currentUser();
  if (!me) {
    openAccountModal();
    return;
  }
  if (me.role === "viewer") {
    alert("Switch your role to Creator Studio in 'Role & Profile' to premiere releases.");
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
  if (!me || me.role === "viewer") return;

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

  const author = currentUser()?.name || "Manual Viewer";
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

applyTheme(localStorage.getItem(THEME_KEY) || "midnight");
loadState();
