const STORAGE_FOLLOWED_KEY = "montune_followed_channel_ids";

const SAMPLE_CHANNELS = [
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

const SAMPLE_UPLOADS = [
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

let state = {
  channels: [],
  uploads: [],
  followedIds: new Set(JSON.parse(localStorage.getItem(STORAGE_FOLLOWED_KEY) || "[]")),
  searchQuery: "",
  activeFeedFilter: "all",
  activeProfileChannelId: null,
  activeProfileTab: "all"
};

function saveFollowedIds() {
  localStorage.setItem(STORAGE_FOLLOWED_KEY, JSON.stringify([...state.followedIds]));
}

function getInitials(name) {
  return (name || "M")
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function getChannelById(channelId) {
  return state.channels.find((c) => c.id === channelId) || {
    id: channelId,
    name: "MONTUNE Creator",
    handle: "@creator",
    bio: "Creator on MONTUNE.",
    followers: 0
  };
}

function populatePublishChannelSelect() {
  const select = document.getElementById("pubChannelSelect");
  if (!select) return;
  select.innerHTML = state.channels
    .map((c) => `<option value="${c.id}">${c.name} (${c.handle})</option>`)
    .join("");
}

async function loadPlatformData() {
  try {
    const [chRes, upRes] = await Promise.all([
      fetch("/api/channels"),
      fetch("/api/uploads")
    ]);
    if (chRes.ok && upRes.ok) {
      state.channels = await chRes.json();
      state.uploads = await upRes.json();
    } else {
      throw new Error("Fallback to local data");
    }
  } catch {
    state.channels = SAMPLE_CHANNELS;
    state.uploads = SAMPLE_UPLOADS;
  }

  if (!localStorage.getItem(STORAGE_FOLLOWED_KEY) && state.channels.length > 0) {
    state.followedIds.add(state.channels[0].id);
    saveFollowedIds();
  }

  populatePublishChannelSelect();
  handleRouteFromHash();
  renderAll();
}

async function toggleFollowChannel(channelId) {
  const isFollowing = state.followedIds.has(channelId);
  const channel = getChannelById(channelId);

  if (isFollowing) {
    state.followedIds.delete(channelId);
    channel.followers = Math.max(0, (channel.followers || 1) - 1);
  } else {
    state.followedIds.add(channelId);
    channel.followers = (channel.followers || 0) + 1;
  }
  saveFollowedIds();

  fetch(`/api/channels/${encodeURIComponent(channelId)}/follow`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ follow: !isFollowing })
  }).catch(() => {});

  renderAll();
}

function openChannelProfile(channelId) {
  state.activeProfileChannelId = channelId;
  state.activeProfileTab = "all";
  window.location.hash = `channel/${encodeURIComponent(channelId)}`;
  renderAll();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function showMainFeed() {
  state.activeProfileChannelId = null;
  if (window.location.hash.startsWith("#channel/")) {
    history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  renderAll();
}

function handleRouteFromHash() {
  const hash = window.location.hash || "";
  if (hash.startsWith("#channel/")) {
    const id = decodeURIComponent(hash.replace("#channel/", ""));
    if (state.channels.some((c) => c.id === id)) {
      state.activeProfileChannelId = id;
    }
  }
}

function renderFollowedCircles() {
  const row = document.getElementById("followedCirclesRow");
  const badge = document.getElementById("followingCountBadge");
  const followedChannels = state.channels.filter((c) => state.followedIds.has(c.id));

  badge.textContent = String(followedChannels.length);
  row.innerHTML = "";

  if (followedChannels.length === 0) {
    row.innerHTML = `<span class="empty-circles-msg">You haven't followed any MONTUNE channels yet. Search or open a creator profile to follow!</span>`;
    return;
  }

  followedChannels.forEach((channel) => {
    const btn = document.createElement("button");
    btn.className = "circle-channel-item";
    btn.title = `${channel.name} (${channel.handle}) — Click to view channel`;
    btn.innerHTML = `
      <span class="circle-avatar">
        <span class="circle-avatar-inner">${getInitials(channel.name)}</span>
      </span>
      <span class="circle-name">${channel.name}</span>
    `;
    btn.addEventListener("click", () => openChannelProfile(channel.id));
    row.appendChild(btn);
  });
}

function renderSearchChannels() {
  const section = document.getElementById("searchChannelsSection");
  const grid = document.getElementById("searchChannelsGrid");
  const q = state.searchQuery.trim().toLowerCase();

  if (!q) {
    section.classList.add("hidden");
    grid.innerHTML = "";
    return;
  }

  const matchedChannels = state.channels.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.handle.toLowerCase().includes(q) ||
      (c.bio && c.bio.toLowerCase().includes(q))
  );

  if (matchedChannels.length === 0) {
    section.classList.add("hidden");
    grid.innerHTML = "";
    return;
  }

  section.classList.remove("hidden");
  grid.innerHTML = "";

  matchedChannels.forEach((channel) => {
    const isFollowing = state.followedIds.has(channel.id);
    const card = document.createElement("div");
    card.className = "channel-card";
    card.innerHTML = `
      <div class="channel-card-left">
        <div class="card-avatar">${getInitials(channel.name)}</div>
        <div class="channel-card-info">
          <div class="channel-card-name">${channel.name}</div>
          <div class="channel-card-sub">${channel.handle} • ${channel.followers} followers</div>
        </div>
      </div>
      <button class="follow-btn ${isFollowing ? "following" : ""}">
        ${isFollowing ? "Following" : "Follow"}
      </button>
    `;

    card.querySelector(".channel-card-left").addEventListener("click", () => {
      openChannelProfile(channel.id);
    });

    card.querySelector(".follow-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      toggleFollowChannel(channel.id);
    });

    grid.appendChild(card);
  });
}

function createMediaCard(item) {
  const channel = getChannelById(item.channelId);
  const card = document.createElement("article");
  card.className = "media-card";
  card.innerHTML = `
    <div class="media-thumb">
      <span class="media-badge">${item.category}</span>
      <span class="media-badge">${item.duration}</span>
    </div>
    <div class="media-body">
      <div class="media-title">${item.title}</div>
      <div class="media-uploader-row">
        <button class="uploader-chip-btn" title="Open ${channel.name} profile">
          <span class="mini-avatar">${getInitials(channel.name)}</span>
          <span>${channel.name}</span>
        </button>
        <span class="muted-text">${(item.views || 0).toLocaleString()} views</span>
      </div>
    </div>
  `;

  card.querySelector(".media-thumb").addEventListener("click", () => openPlayer(item));
  card.querySelector(".media-title").addEventListener("click", () => openPlayer(item));
  card.querySelector(".uploader-chip-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    openChannelProfile(channel.id);
  });

  return card;
}

function renderMainFeed() {
  const feedView = document.getElementById("feedView");
  const profileView = document.getElementById("channelProfileView");
  const mediaGrid = document.getElementById("mediaGrid");
  const feedHeading = document.getElementById("feedHeading");

  if (state.activeProfileChannelId) {
    feedView.classList.add("hidden");
    profileView.classList.remove("hidden");
    return;
  }

  profileView.classList.add("hidden");
  feedView.classList.remove("hidden");

  renderSearchChannels();

  const q = state.searchQuery.trim().toLowerCase();
  const filteredUploads = state.uploads.filter((item) => {
    const channel = getChannelById(item.channelId);
    const matchesCategory =
      state.activeFeedFilter === "all" || item.category === state.activeFeedFilter;
    const matchesQuery =
      !q ||
      item.title.toLowerCase().includes(q) ||
      (item.description && item.description.toLowerCase().includes(q)) ||
      channel.name.toLowerCase().includes(q) ||
      channel.handle.toLowerCase().includes(q);
    return matchesCategory && matchesQuery;
  });

  feedHeading.textContent = q
    ? `Matching Uploads (${filteredUploads.length})`
    : "Latest Uploads";

  mediaGrid.innerHTML = "";
  if (filteredUploads.length === 0) {
    mediaGrid.innerHTML = `<p class="muted-text">No releases match this search or filter yet.</p>`;
    return;
  }

  filteredUploads.forEach((item) => mediaGrid.appendChild(createMediaCard(item)));
}

function renderChannelProfile() {
  if (!state.activeProfileChannelId) return;

  const channel = getChannelById(state.activeProfileChannelId);
  const channelUploads = state.uploads.filter((u) => u.channelId === channel.id);
  const totalViews = channelUploads.reduce((sum, u) => sum + (u.views || 0), 0);
  const isFollowing = state.followedIds.has(channel.id);

  const banner = document.getElementById("channelBanner");
  banner.style.background =
    channel.bannerGradient || "linear-gradient(120deg, #ff3b5c, #6c5ce7, #1e2738)";

  document.getElementById("channelAvatarLarge").textContent = getInitials(channel.name);
  document.getElementById("channelDisplayName").textContent = channel.name;
  document.getElementById("channelHandleText").textContent = channel.handle;
  document.getElementById("channelBioText").textContent = channel.bio || "";
  document.getElementById("channelFollowersCount").textContent =
    (channel.followers || 0).toLocaleString();
  document.getElementById("channelUploadsCount").textContent = String(channelUploads.length);
  document.getElementById("channelViewsCount").textContent = totalViews.toLocaleString();

  const followBtn = document.getElementById("channelFollowToggleBtn");
  followBtn.textContent = isFollowing ? "Following ✓" : "+ Follow Channel";
  followBtn.className = `follow-btn ${isFollowing ? "following" : ""}`;
  followBtn.onclick = () => toggleFollowChannel(channel.id);

  document.querySelectorAll(".profile-tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.tab === state.activeProfileTab);
  });

  const visibleUploads = channelUploads.filter(
    (u) => state.activeProfileTab === "all" || u.category === state.activeProfileTab
  );

  const grid = document.getElementById("channelMediaGrid");
  grid.innerHTML = "";
  if (visibleUploads.length === 0) {
    grid.innerHTML = `<p class="muted-text">No uploads in this tab yet.</p>`;
    return;
  }

  visibleUploads.forEach((item) => grid.appendChild(createMediaCard(item)));
}

function openPlayer(item) {
  const channel = getChannelById(item.channelId);
  const modal = document.getElementById("playerModal");
  document.getElementById("playerPreviewBox").textContent = `▶ Playing: ${item.title} (${item.duration})`;
  document.getElementById("playerTitle").textContent = item.title;
  document.getElementById("playerStatsText").textContent = `${(item.views || 0).toLocaleString()} views • ${item.category.toUpperCase()}`;
  document.getElementById("playerDesc").textContent = item.description || "";

  const uploaderBtn = document.getElementById("playerUploaderLink");
  uploaderBtn.textContent = `Visit ${channel.name} (${channel.handle})`;
  uploaderBtn.onclick = () => {
    modal.classList.add("hidden");
    openChannelProfile(channel.id);
  };

  modal.classList.remove("hidden");
}

function renderAll() {
  renderFollowedCircles();
  renderMainFeed();
  renderChannelProfile();
}

document.getElementById("globalSearchInput").addEventListener("input", (e) => {
  state.searchQuery = e.target.value;
  document
    .getElementById("clearSearchBtn")
    .classList.toggle("hidden", !state.searchQuery.trim());
  if (state.activeProfileChannelId) {
    state.activeProfileChannelId = null;
  }
  renderAll();
});

document.getElementById("clearSearchBtn").addEventListener("click", () => {
  state.searchQuery = "";
  const input = document.getElementById("globalSearchInput");
  input.value = "";
  document.getElementById("clearSearchBtn").classList.add("hidden");
  renderAll();
});

document.getElementById("homeLogoBtn").addEventListener("click", showMainFeed);
document.getElementById("backToFeedBtn").addEventListener("click", showMainFeed);

document.getElementById("myProfileBtn").addEventListener("click", () => {
  if (state.channels.length > 0) {
    openChannelProfile(state.channels[0].id);
  }
});

document.querySelectorAll(".filter-chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    state.activeFeedFilter = chip.dataset.filter;
    document
      .querySelectorAll(".filter-chip")
      .forEach((c) => c.classList.toggle("active", c === chip));
    renderMainFeed();
  });
});

document.querySelectorAll(".profile-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    state.activeProfileTab = tab.dataset.tab;
    renderChannelProfile();
  });
});

document.getElementById("closePlayerBtn").addEventListener("click", () => {
  document.getElementById("playerModal").classList.add("hidden");
});

document.getElementById("openPublishBtn").addEventListener("click", () => {
  document.getElementById("publishModal").classList.remove("hidden");
});

document.getElementById("closePublishBtn").addEventListener("click", () => {
  document.getElementById("publishModal").classList.add("hidden");
});

document.getElementById("publishForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    title: document.getElementById("pubTitle").value.trim(),
    channelId: document.getElementById("pubChannelSelect").value,
    category: document.getElementById("pubCategory").value,
    duration: document.getElementById("pubDuration").value.trim() || "02:00",
    description: document.getElementById("pubDescription").value.trim()
  };

  try {
    const res = await fetch("/api/uploads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      const created = await res.json();
      state.uploads.unshift(created);
    } else {
      throw new Error("Offline publish");
    }
  } catch {
    state.uploads.unshift({
      id: "vid_" + Date.now(),
      views: 1,
      ...payload
    });
  }

  e.target.reset();
  document.getElementById("publishModal").classList.add("hidden");
  renderAll();
});

window.addEventListener("hashchange", () => {
  handleRouteFromHash();
  renderAll();
});

loadPlatformData();
