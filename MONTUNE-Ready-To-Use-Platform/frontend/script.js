const CURRENT_USER_STORAGE_KEY = "montune_current_user_id";

let appState = {
  users: [],
  uploads: [],
  follows: [],
  currentUserId: localStorage.getItem(CURRENT_USER_STORAGE_KEY) || "",
  searchQuery: "",
  activeFilter: "all",
  activeProfileId: null,
  activeProfileTab: "all"
};

function getCurrentUser() {
  return appState.users.find((u) => u.id === appState.currentUserId) || null;
}

function getUserById(userId) {
  return (
    appState.users.find((u) => u.id === userId) || {
      id: userId,
      name: "MONTUNE User",
      handle: "@user",
      bio: ""
    }
  );
}

function getFollowersCount(targetUserId) {
  return appState.follows.filter((f) => f.targetUserId === targetUserId).length;
}

function isFollowingChannel(targetUserId) {
  if (!appState.currentUserId) return false;
  return appState.follows.some(
    (f) => f.followerId === appState.currentUserId && f.targetUserId === targetUserId
  );
}

function getInitials(name) {
  return (name || "M")
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

async function fetchBackendState() {
  const res = await fetch("/api/state");
  const data = await res.json();
  appState.users = data.users || [];
  appState.uploads = data.uploads || [];
  appState.follows = data.follows || [];

  if (appState.currentUserId && !appState.users.some((u) => u.id === appState.currentUserId)) {
    appState.currentUserId = "";
    localStorage.removeItem(CURRENT_USER_STORAGE_KEY);
  }

  handleRouteHash();
  renderAll();
}

async function toggleFollow(targetUserId) {
  const me = getCurrentUser();
  if (!me) {
    openAccountModal();
    return;
  }
  if (me.id === targetUserId) return;

  const res = await fetch("/api/follow", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ followerId: me.id, targetUserId })
  });
  if (res.ok) {
    const data = await res.json();
    appState.follows = data.follows || [];
    renderAll();
  }
}

function openChannelPage(userId) {
  appState.activeProfileId = userId;
  appState.activeProfileTab = "all";
  window.location.hash = `channel/${encodeURIComponent(userId)}`;
  renderAll();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function goHomeFeed() {
  appState.activeProfileId = null;
  if (window.location.hash.startsWith("#channel/")) {
    history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  renderAll();
}

function handleRouteHash() {
  const hash = window.location.hash || "";
  if (hash.startsWith("#channel/")) {
    const id = decodeURIComponent(hash.replace("#channel/", ""));
    if (appState.users.some((u) => u.id === id)) {
      appState.activeProfileId = id;
    }
  }
}

function renderTopAccountState() {
  const me = getCurrentUser();
  const accountBtn = document.getElementById("openAccountBtn");
  const myChBtn = document.getElementById("myChannelNavBtn");

  if (me) {
    accountBtn.textContent = `${me.name} (${me.handle})`;
    myChBtn.classList.remove("hidden");
    myChBtn.onclick = () => openChannelPage(me.id);
  } else {
    accountBtn.textContent = "Sign In / Channel";
    myChBtn.classList.add("hidden");
  }
}

function renderFollowedCircles() {
  const row = document.getElementById("followedCirclesRow");
  const badge = document.getElementById("followingCountBadge");
  const sidebarList = document.getElementById("sidebarFollowedList");
  const me = getCurrentUser();

  const followedIds = me
    ? appState.follows.filter((f) => f.followerId === me.id).map((f) => f.targetUserId)
    : [];
  const followedChannels = appState.users.filter((u) => followedIds.includes(u.id));

  badge.textContent = String(followedChannels.length);
  row.innerHTML = "";
  sidebarList.innerHTML = "";

  if (!me) {
    row.innerHTML = `<span class="empty-hint">Sign in to follow MONTUNE channels and see them in circles here.</span>`;
    sidebarList.innerHTML = `<span class="empty-hint" style="padding:4px 12px;">Not signed in</span>`;
    return;
  }

  if (followedChannels.length === 0) {
    row.innerHTML = `<span class="empty-hint">No followed channels yet. Search any creator or open their channel and click Follow.</span>`;
    sidebarList.innerHTML = `<span class="empty-hint" style="padding:4px 12px;">0 subscriptions</span>`;
    return;
  }

  followedChannels.forEach((ch) => {
    const circleBtn = document.createElement("button");
    circleBtn.className = "circle-channel-btn";
    circleBtn.title = `${ch.name} (${ch.handle}) — Open Channel`;
    circleBtn.innerHTML = `
      <span class="circle-ring"><span class="circle-inner">${getInitials(ch.name)}</span></span>
      <span class="circle-label">${ch.name}</span>
    `;
    circleBtn.onclick = () => openChannelPage(ch.id);
    row.appendChild(circleBtn);

    const sideBtn = document.createElement("button");
    sideBtn.className = "sidebar-sub-item";
    sideBtn.innerHTML = `<span class="mini-avatar" style="width:24px;height:24px;font-size:0.7rem;">${getInitials(ch.name)}</span><span>${ch.name}</span>`;
    sideBtn.onclick = () => openChannelPage(ch.id);
    sidebarList.appendChild(sideBtn);
  });
}

function renderSearchChannels() {
  const block = document.getElementById("searchChannelsSection");
  const grid = document.getElementById("searchChannelsGrid");
  const q = appState.searchQuery.trim().toLowerCase();

  if (!q) {
    block.classList.add("hidden");
    grid.innerHTML = "";
    return;
  }

  const matched = appState.users.filter(
    (u) =>
      u.name.toLowerCase().includes(q) ||
      u.handle.toLowerCase().includes(q) ||
      (u.bio && u.bio.toLowerCase().includes(q))
  );

  if (matched.length === 0) {
    block.classList.add("hidden");
    grid.innerHTML = "";
    return;
  }

  block.classList.remove("hidden");
  grid.innerHTML = "";

  matched.forEach((ch) => {
    const following = isFollowingChannel(ch.id);
    const isMe = appState.currentUserId === ch.id;
    const card = document.createElement("div");
    card.className = "channel-search-card";
    card.innerHTML = `
      <div class="channel-search-left">
        <div class="avatar-md">${getInitials(ch.name)}</div>
        <div>
          <div class="channel-search-name">${ch.name}</div>
          <div class="channel-search-meta">${ch.handle} • ${getFollowersCount(ch.id)} followers</div>
        </div>
      </div>
      ${
        isMe
          ? `<button class="pill-btn">Your Channel</button>`
          : `<button class="subscribe-btn ${following ? "following" : ""}">${following ? "Following" : "Follow"}</button>`
      }
    `;

    card.querySelector(".channel-search-left").onclick = () => openChannelPage(ch.id);
    if (!isMe) {
      card.querySelector(".subscribe-btn").onclick = (e) => {
        e.stopPropagation();
        toggleFollow(ch.id);
      };
    } else {
      card.querySelector(".pill-btn").onclick = () => openChannelPage(ch.id);
    }

    grid.appendChild(card);
  });
}

function createVideoCard(item) {
  const owner = getUserById(item.userId);
  const card = document.createElement("article");
  card.className = "video-card";
  card.innerHTML = `
    <div class="video-thumb">
      <span class="thumb-tag">${item.category}</span>
      <span class="thumb-tag">${item.duration}</span>
    </div>
    <div class="video-meta-row">
      <div class="mini-avatar" title="Open ${owner.name} channel">${getInitials(owner.name)}</div>
      <div class="video-text-col">
        <div class="video-title">${item.title}</div>
        <button class="uploader-link">${owner.name} (${owner.handle})</button>
        <div class="muted-small">${(item.views || 0).toLocaleString()} views</div>
      </div>
    </div>
  `;

  card.querySelector(".video-thumb").onclick = () => openPlayerModal(item);
  card.querySelector(".video-title").onclick = () => openPlayerModal(item);
  card.querySelector(".mini-avatar").onclick = (e) => {
    e.stopPropagation();
    openChannelPage(owner.id);
  };
  card.querySelector(".uploader-link").onclick = (e) => {
    e.stopPropagation();
    openChannelPage(owner.id);
  };

  return card;
}

function renderFeedView() {
  const feedView = document.getElementById("feedView");
  const profileView = document.getElementById("channelProfileView");
  const grid = document.getElementById("mediaGrid");
  const heading = document.getElementById("feedHeading");

  if (appState.activeProfileId) {
    feedView.classList.add("hidden");
    profileView.classList.remove("hidden");
    return;
  }

  profileView.classList.add("hidden");
  feedView.classList.remove("hidden");

  renderSearchChannels();

  const q = appState.searchQuery.trim().toLowerCase();
  const me = getCurrentUser();
  const followedIds = me
    ? appState.follows.filter((f) => f.followerId === me.id).map((f) => f.targetUserId)
    : [];

  const filtered = appState.uploads.filter((item) => {
    const owner = getUserById(item.userId);
    if (appState.activeFilter === "following") {
      if (!followedIds.includes(item.userId)) return false;
    } else if (appState.activeFilter !== "all" && item.category !== appState.activeFilter) {
      return false;
    }

    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      (item.description && item.description.toLowerCase().includes(q)) ||
      owner.name.toLowerCase().includes(q) ||
      owner.handle.toLowerCase().includes(q)
    );
  });

  heading.textContent = q ? `Search Results (${filtered.length})` : "Latest Releases";
  grid.innerHTML = "";

  if (filtered.length === 0) {
    grid.innerHTML = `<p class="empty-hint">No uploads yet. Click "+ Create / Publish" to post the first release on MONTUNE!</p>`;
    return;
  }

  filtered.forEach((item) => grid.appendChild(createVideoCard(item)));
}

function renderChannelProfileView() {
  if (!appState.activeProfileId) return;

  const ch = getUserById(appState.activeProfileId);
  const channelUploads = appState.uploads.filter((u) => u.userId === ch.id);
  const totalViews = channelUploads.reduce((sum, u) => sum + (u.views || 0), 0);
  const isMe = appState.currentUserId === ch.id;
  const following = isFollowingChannel(ch.id);

  document.getElementById("channelAvatarLarge").textContent = getInitials(ch.name);
  document.getElementById("channelDisplayName").textContent = ch.name;
  document.getElementById("channelHandleText").textContent = ch.handle;
  document.getElementById("channelFollowersCount").textContent = String(getFollowersCount(ch.id));
  document.getElementById("channelUploadsCount").textContent = String(channelUploads.length);
  document.getElementById("channelViewsCount").textContent = totalViews.toLocaleString();
  document.getElementById("channelBioText").textContent = ch.bio || "Creator on MONTUNE.";

  const followBtn = document.getElementById("channelFollowToggleBtn");
  if (isMe) {
    followBtn.textContent = "Edit My Channel";
    followBtn.className = "pill-btn";
    followBtn.onclick = openAccountModal;
  } else {
    followBtn.textContent = following ? "Following ✓" : "Follow";
    followBtn.className = `subscribe-btn ${following ? "following" : ""}`;
    followBtn.onclick = () => toggleFollow(ch.id);
  }

  document.querySelectorAll(".channel-tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.tab === appState.activeProfileTab);
  });

  const visible = channelUploads.filter(
    (u) => appState.activeProfileTab === "all" || u.category === appState.activeProfileTab
  );

  const grid = document.getElementById("channelMediaGrid");
  grid.innerHTML = "";
  if (visible.length === 0) {
    grid.innerHTML = `<p class="empty-hint">No releases in this channel tab yet.</p>`;
    return;
  }

  visible.forEach((item) => grid.appendChild(createVideoCard(item)));
}

async function openPlayerModal(item) {
  const owner = getUserById(item.userId);
  const modal = document.getElementById("playerModal");
  const screen = document.getElementById("playerScreen");

  // Increment view count on backend
  fetch(`/api/uploads/${encodeURIComponent(item.id)}/view`, { method: "POST" })
    .then((r) => (r.ok ? r.json() : null))
    .then((updated) => {
      if (updated) {
        item.views = updated.views;
        document.getElementById("playerStatsText").textContent = `${item.views.toLocaleString()} views • ${item.category.toUpperCase()}`;
      }
    })
    .catch(() => {});

  if (item.mediaUrl && /\.(mp4|webm|ogg)(\?.*)?$/i.test(item.mediaUrl)) {
    screen.innerHTML = `<video src="${item.mediaUrl}" controls autoplay></video>`;
  } else {
    screen.innerHTML = `<div style="text-align:center;padding:16px;"><div style="font-size:1.1rem;font-weight:700;margin-bottom:6px;">▶ ${item.title}</div><div class="muted-small">Duration: ${item.duration}</div></div>`;
  }

  document.getElementById("playerTitle").textContent = item.title;
  document.getElementById("playerUploaderAvatar").textContent = getInitials(owner.name);
  document.getElementById("playerUploaderName").textContent = `${owner.name} (${owner.handle})`;
  document.getElementById("playerUploaderSubs").textContent = `${getFollowersCount(owner.id)} followers`;
  document.getElementById("playerStatsText").textContent = `${(item.views || 0).toLocaleString()} views • ${item.category.toUpperCase()}`;
  document.getElementById("playerDesc").textContent = item.description || "";

  document.getElementById("playerUploaderChip").onclick = () => {
    modal.classList.add("hidden");
    openChannelPage(owner.id);
  };

  const pFollowBtn = document.getElementById("playerFollowBtn");
  if (appState.currentUserId === owner.id) {
    pFollowBtn.classList.add("hidden");
  } else {
    pFollowBtn.classList.remove("hidden");
    const following = isFollowingChannel(owner.id);
    pFollowBtn.textContent = following ? "Following" : "Follow";
    pFollowBtn.className = `subscribe-btn ${following ? "following" : ""}`;
    pFollowBtn.onclick = async () => {
      await toggleFollow(owner.id);
      const nowFollowing = isFollowingChannel(owner.id);
      pFollowBtn.textContent = nowFollowing ? "Following" : "Follow";
      pFollowBtn.className = `subscribe-btn ${nowFollowing ? "following" : ""}`;
      document.getElementById("playerUploaderSubs").textContent = `${getFollowersCount(owner.id)} followers`;
    };
  }

  modal.classList.remove("hidden");
}

function openAccountModal() {
  const me = getCurrentUser();
  document.getElementById("accName").value = me ? me.name : "";
  document.getElementById("accHandle").value = me ? me.handle : "";
  document.getElementById("accBio").value = me ? me.bio || "" : "";
  document.getElementById("accountModal").classList.remove("hidden");
}

function renderAll() {
  renderTopAccountState();
  renderFollowedCircles();
  renderFeedView();
  renderChannelProfileView();
}

// Event Listeners
document.getElementById("menuToggleBtn").addEventListener("click", () => {
  document.getElementById("leftSidebar").classList.toggle("collapsed");
});

document.getElementById("globalSearchInput").addEventListener("input", (e) => {
  appState.searchQuery = e.target.value;
  document.getElementById("clearSearchBtn").classList.toggle("hidden", !appState.searchQuery.trim());
  if (appState.activeProfileId) appState.activeProfileId = null;
  renderAll();
});

document.getElementById("clearSearchBtn").addEventListener("click", () => {
  appState.searchQuery = "";
  document.getElementById("globalSearchInput").value = "";
  document.getElementById("clearSearchBtn").classList.add("hidden");
  renderAll();
});

document.getElementById("homeLogoBtn").addEventListener("click", goHomeFeed);
document.getElementById("backToFeedBtn").addEventListener("click", goHomeFeed);

document.querySelectorAll(".filter-chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    appState.activeFilter = chip.dataset.filter;
    document.querySelectorAll(".filter-chip").forEach((c) => c.classList.toggle("active", c === chip));
    renderFeedView();
  });
});

document.querySelectorAll(".side-link").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".side-link").forEach((b) => b.classList.toggle("active", b === btn));
    const nav = btn.dataset.nav;
    appState.activeFilter = nav === "home" ? "all" : nav;
    goHomeFeed();
  });
});

document.querySelectorAll(".channel-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    appState.activeProfileTab = tab.dataset.tab;
    renderChannelProfileView();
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
  const bio = document.getElementById("accBio").value.trim();

  const res = await fetch("/api/users", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: appState.currentUserId || undefined, name, handle, bio })
  });

  if (res.ok) {
    const data = await res.json();
    appState.currentUserId = data.user.id;
    localStorage.setItem(CURRENT_USER_STORAGE_KEY, data.user.id);
    appState.users = data.users;
    document.getElementById("accountModal").classList.add("hidden");
    renderAll();
  }
});

document.getElementById("openPublishBtn").addEventListener("click", () => {
  if (!getCurrentUser()) {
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
  const me = getCurrentUser();
  if (!me) return;

  const payload = {
    userId: me.id,
    title: document.getElementById("pubTitle").value.trim(),
    category: document.getElementById("pubCategory").value,
    duration: document.getElementById("pubDuration").value.trim() || "03:00",
    mediaUrl: document.getElementById("pubMediaUrl").value.trim(),
    description: document.getElementById("pubDescription").value.trim()
  };

  const res = await fetch("/api/uploads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  if (res.ok) {
    const data = await res.json();
    appState.uploads = data.uploads;
    e.target.reset();
    document.getElementById("publishModal").classList.add("hidden");
    renderAll();
  }
});

document.getElementById("closePlayerBtn").addEventListener("click", () => {
  document.getElementById("playerModal").classList.add("hidden");
  document.getElementById("playerScreen").innerHTML = "";
});

window.addEventListener("hashchange", () => {
  handleRouteHash();
  renderAll();
});

fetchBackendState();
