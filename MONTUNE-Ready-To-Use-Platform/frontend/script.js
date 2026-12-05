// MONTUNE Frontend State (Persisted in localStorage)
const STORAGE_KEY = 'montune_frontend_state_v2';

const defaultState = {
  profile: {
    role: 'viewer',
    name: 'Manual Viewer',
    handle: '@viewer'
  },
  drops: [
    {
      id: 'drop-1',
      format: 'cinema',
      title: 'Silent Monsoon — Director’s Cut',
      studio: 'Deccan Frame',
      handle: '@deccanframe',
      duration: '24:15',
      caption: 'An atmospheric short feature shot on anamorphic lenses across the Western Ghats.',
      likes: 42
    },
    {
      id: 'drop-2',
      format: 'shorts',
      title: 'Midnight Neon Rail Loop',
      studio: 'Kaveri Visuals',
      handle: '@kaveristudio',
      duration: '00:58',
      caption: 'Vertical 9:16 visual study under 1:30 duration threshold.',
      likes: 89
    },
    {
      id: 'drop-3',
      format: 'sound',
      title: 'Emerald Analog Synth Tape 04',
      studio: 'SubBass Lab',
      handle: '@subbasslab',
      duration: '06:30',
      caption: 'Warm ambient tape loops mastered for late-night focus.',
      likes: 64
    }
  ],
  followedHandles: [],
  vaultIds: [],
  likedIds: [],
  notes: []
};

let state = loadState();
let activeFilter = 'all';
let searchQuery = '';
let sortMode = 'newest';
let activeNoteDropId = null;

function loadState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? { ...defaultState, ...JSON.parse(saved) } : structuredClone(defaultState);
  } catch {
    return structuredClone(defaultState);
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

// ============================================================================
// TOP FRONTEND AI ASSISTANT (Strictly answers doubts about MONTUNE webpage)
// ============================================================================
const FRONTEND_KB = [
  {
    keywords: ['role', 'creator', 'viewer', 'switch', 'profile', 'studio'],
    answer:
      'MONTUNE has two frontend roles accessible via "Role & Profile" in the top bar: (1) Manual Viewer lets you browse premieres, follow studios, save drops to your Vault, and attach timestamped notes. (2) Creator Studio unlocks publishing original Cinema, Vertical Shorts, and Sound drops under your Studio name and @handle.'
  },
  {
    keywords: ['duration', 'short', 'shorts', 'cinema', 'sound', 'length', 'time', '2 hour', '1:30'],
    answer:
      'On MONTUNE, Cinema releases support long-form films up to 2 hours, Vertical Shorts are designed for vertical clips strictly under 1:30 (90 seconds), and Sound & Music showcases original audio tracks and soundscapes.'
  },
  {
    keywords: ['vault', 'save', 'bookmark', 'note', 'timestamp', 'notes'],
    answer:
      'Every premiere card includes a "★ Vault" button to bookmark releases into your Saved Vault tab, and a "✎ Note" button that lets you pin a timestamped note (e.g., 00:42) directly to the Timestamped Viewer Notes panel on the right.'
  },
  {
    keywords: ['publish', 'upload', 'drop', 'premiere', 'post'],
    answer:
      'To publish a release, first switch to a Creator Studio role in "Role & Profile", then click "+ Publish Drop" in the header. Choose Cinema, Vertical Shorts, or Sound & Music, add your title, duration, and description, and it appears immediately in the Premiere Showcase.'
  },
  {
    keywords: ['follow', 'followed', 'feed', 'subscribe'],
    answer:
      'Click "+ Follow" on any premiere card to add that studio to your Followed Studios list on the right rail. You can view releases exclusively from followed studios by selecting the "◉ Followed Feed" tab.'
  },
  {
    keywords: ['admin', 'owner', 'console', '16', 'letter', 'key', 'otp', 'login'],
    answer:
      'The "Owner Console" link in the top-right opens the private administration screen (/admin), which is unlocked using a 16-letter alphabetic access key (formatted as XXXX-XXXX-XXXX-XXXX) sent to the authorized owner email.'
  },
  {
    keywords: ['search', 'find', 'filter', 'sort'],
    answer:
      'Use the top search bar to filter premieres live by creator name, @handle, title, or caption keywords. Use the horizontal stage tabs to switch between All Premieres, Cinema, Vertical Shorts, Sound & Music, Followed Feed, and Saved Vault.'
  }
];

function answerFrontendDoubt(question) {
  const q = question.trim().toLowerCase();
  if (!q) return;

  const drawer = document.getElementById('aiAnswerDrawer');
  const body = document.getElementById('aiAnswerBody');

  let bestMatch = null;
  let bestScore = 0;

  for (const item of FRONTEND_KB) {
    let score = 0;
    for (const kw of item.keywords) {
      if (q.includes(kw)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestMatch = item.answer;
    }
  }

  if (bestMatch) {
    body.textContent = bestMatch;
  } else {
    body.textContent =
      'I can help with MONTUNE webpage features only — including switching between Creator Studio and Manual Viewer roles, publishing Cinema (up to 2 hrs) or Vertical Shorts (under 1:30), saving drops to your Vault, adding Timestamped Notes, or accessing the 16-letter Owner Console.';
  }

  drawer.classList.add('open');
}

document.getElementById('aiAskBtn').addEventListener('click', () => {
  answerFrontendDoubt(document.getElementById('aiQuestionInput').value);
});

document.getElementById('aiQuestionInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') answerFrontendDoubt(e.target.value);
});

document.querySelectorAll('.ai-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    const q = chip.getAttribute('data-q');
    document.getElementById('aiQuestionInput').value = q;
    answerFrontendDoubt(q);
  });
});

document.getElementById('aiCloseBtn').addEventListener('click', () => {
  document.getElementById('aiAnswerDrawer').classList.remove('open');
});

// ============================================================================
// RENDERING & INTERACTIVE FEATURES
// ============================================================================
function renderAll() {
  // Update Role UI
  const isCreator = state.profile.role === 'creator';
  document.getElementById('activeRoleBadge').textContent = isCreator
    ? `CREATOR STUDIO • ${state.profile.handle}`
    : 'MANUAL VIEWER';

  document.getElementById('profileSummary').innerHTML = isCreator
    ? `Active Studio: <strong style="color: var(--text-primary);">${escapeHtml(state.profile.name)}</strong> (${escapeHtml(state.profile.handle)}). You can publish new premieres.`
    : `Browsing as <strong style="color: var(--text-primary);">Manual Viewer</strong>. Switch to Creator Studio in Role & Profile to publish drops.`;

  // Stats
  const uniqueStudios = new Set(state.drops.map((d) => d.handle));
  document.getElementById('liveDropsCount').textContent = state.drops.length;
  document.getElementById('studiosCount').textContent = uniqueStudios.size;

  // Followed Studios Rail
  document.getElementById('followedCount').textContent = state.followedHandles.length;
  const followedList = document.getElementById('followedList');
  if (state.followedHandles.length === 0) {
    followedList.textContent = 'No studios followed yet. Follow any creator on a premiere card.';
  } else {
    followedList.innerHTML = state.followedHandles
      .map(
        (h) => `<div style="display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid var(--border-subtle);">
          <span style="color:var(--text-primary);">${escapeHtml(h)}</span>
          <button class="mini-btn" onclick="toggleFollow('${escapeHtml(h)}')">Unfollow</button>
        </div>`
      )
      .join('');
  }

  // Notes Rail
  const notesList = document.getElementById('notesList');
  if (state.notes.length === 0) {
    notesList.textContent = 'Click "Note" on any premiere to bookmark a specific timestamp.';
  } else {
    notesList.innerHTML = state.notes
      .map(
        (n) => `<div style="background:var(--bg-primary);border:1px solid var(--border-subtle);padding:8px 10px;border-radius:8px;">
          <div style="font-size:11px;color:var(--accent-emerald);font-weight:700;">${escapeHtml(n.timestamp)} • ${escapeHtml(n.dropTitle)}</div>
          <div style="color:var(--text-primary);margin-top:3px;">${escapeHtml(n.text)}</div>
        </div>`
      )
      .join('');
  }

  // Filter & Sort Drops
  let filtered = state.drops.filter((drop) => {
    if (activeFilter === 'cinema' && drop.format !== 'cinema') return false;
    if (activeFilter === 'shorts' && drop.format !== 'shorts') return false;
    if (activeFilter === 'sound' && drop.format !== 'sound') return false;
    if (activeFilter === 'followed' && !state.followedHandles.includes(drop.handle)) return false;
    if (activeFilter === 'vault' && !state.vaultIds.includes(drop.id)) return false;

    if (searchQuery) {
      const hay = `${drop.title} ${drop.studio} ${drop.handle} ${drop.caption}`.toLowerCase();
      if (!hay.includes(searchQuery)) return false;
    }
    return true;
  });

  if (sortMode === 'likes') {
    filtered = [...filtered].sort((a, b) => b.likes - a.likes);
  }

  document.getElementById('filterSummary').textContent = `Showing ${filtered.length} premiere${filtered.length === 1 ? '' : 's'}`;

  const grid = document.getElementById('mediaGrid');
  if (filtered.length === 0) {
    grid.innerHTML = `
      <div style="grid-column: 1 / -1; background: var(--surface-card); border: 1px dashed var(--border-strong); border-radius: 14px; padding: 32px; text-align: center; color: var(--text-muted);">
        No releases match this view yet. Select a Creator Studio role and premiere your first drop, or clear your filter.
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered
    .map((drop) => {
      const isFollowed = state.followedHandles.includes(drop.handle);
      const isVaulted = state.vaultIds.includes(drop.id);
      const isLiked = state.likedIds.includes(drop.id);
      const formatLabel =
        drop.format === 'shorts' ? '⚡ VERTICAL SHORT' : drop.format === 'sound' ? '♫ SOUND & MUSIC' : '◈ CINEMA';

      return `
        <article class="media-card">
          <div class="media-thumb ${drop.format === 'shorts' ? 'short-format' : ''}">
            <span class="badge-pill">${formatLabel}</span>
            <span class="duration-tag">${escapeHtml(drop.duration)}</span>
          </div>
          <div class="media-body">
            <h3 class="media-title">${escapeHtml(drop.title)}</h3>
            <div class="media-meta">${escapeHtml(drop.studio)} • <span style="color:var(--accent-emerald);">${escapeHtml(drop.handle)}</span></div>
            <p class="media-caption">${escapeHtml(drop.caption)}</p>
            <div class="media-actions">
              <button class="mini-btn ${isLiked ? 'active' : ''}" onclick="toggleLike('${drop.id}')">▲ ${drop.likes}</button>
              <button class="mini-btn ${isFollowed ? 'active' : ''}" onclick="toggleFollow('${escapeHtml(drop.handle)}')">${isFollowed ? '✓ Following' : '+ Follow'}</button>
              <button class="mini-btn ${isVaulted ? 'active' : ''}" onclick="toggleVault('${drop.id}')">${isVaulted ? '★ Saved' : '☆ Vault'}</button>
              <button class="mini-btn" onclick="openNoteModal('${drop.id}')">✎ Note</button>
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Actions
window.toggleLike = function (id) {
  const drop = state.drops.find((d) => d.id === id);
  if (!drop) return;
  if (state.likedIds.includes(id)) {
    state.likedIds = state.likedIds.filter((x) => x !== id);
    drop.likes = Math.max(0, drop.likes - 1);
  } else {
    state.likedIds.push(id);
    drop.likes += 1;
  }
  saveState();
  renderAll();
};

window.toggleFollow = function (handle) {
  if (state.followedHandles.includes(handle)) {
    state.followedHandles = state.followedHandles.filter((h) => h !== handle);
  } else {
    state.followedHandles.push(handle);
  }
  saveState();
  renderAll();
};

window.toggleVault = function (id) {
  if (state.vaultIds.includes(id)) {
    state.vaultIds = state.vaultIds.filter((v) => v !== id);
  } else {
    state.vaultIds.push(id);
  }
  saveState();
  renderAll();
};

window.openNoteModal = function (id) {
  const drop = state.drops.find((d) => d.id === id);
  if (!drop) return;
  activeNoteDropId = id;
  document.getElementById('noteTargetTitle').textContent = `Premiere: ${drop.title}`;
  document.getElementById('noteTimestamp').value = '';
  document.getElementById('noteText').value = '';
  openModal('noteModal');
};

function openModal(id) {
  document.getElementById(id).classList.add('open');
}

window.closeModal = function (id) {
  document.getElementById(id).classList.remove('open');
};

// Event Bindings
document.querySelectorAll('.stage-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.stage-tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    activeFilter = tab.getAttribute('data-filter');
    renderAll();
  });
});

document.getElementById('searchInput').addEventListener('input', (e) => {
  searchQuery = e.target.value.trim().toLowerCase();
  renderAll();
});

document.getElementById('sortSelect').addEventListener('change', (e) => {
  sortMode = e.target.value;
  renderAll();
});

document.getElementById('openRoleBtn').addEventListener('click', () => {
  document.getElementById('roleSelect').value = state.profile.role;
  document.getElementById('studioNameInput').value = state.profile.role === 'creator' ? state.profile.name : '';
  document.getElementById('studioHandleInput').value = state.profile.role === 'creator' ? state.profile.handle : '';
  openModal('roleModal');
});

document.getElementById('heroRoleBtn').addEventListener('click', () => {
  document.getElementById('openRoleBtn').click();
});

document.getElementById('heroBrowseBtn').addEventListener('click', () => {
  document.querySelector('.stage-tab[data-filter="all"]').click();
  document.getElementById('mediaGrid').scrollIntoView({ behavior: 'smooth' });
});

document.getElementById('saveRoleBtn').addEventListener('click', () => {
  const role = document.getElementById('roleSelect').value;
  const rawName = document.getElementById('studioNameInput').value.trim();
  let rawHandle = document.getElementById('studioHandleInput').value.trim();

  if (role === 'creator') {
    const name = rawName || 'Independent Studio';
    if (!rawHandle) rawHandle = '@' + name.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!rawHandle.startsWith('@')) rawHandle = '@' + rawHandle;
    state.profile = { role: 'creator', name, handle: rawHandle };
  } else {
    state.profile = { role: 'viewer', name: 'Manual Viewer', handle: '@viewer' };
  }
  saveState();
  closeModal('roleModal');
  renderAll();
});

document.getElementById('openPublishBtn').addEventListener('click', () => {
  if (state.profile.role !== 'creator') {
    alert('Switch to a Creator Studio role first to publish drops.');
    document.getElementById('openRoleBtn').click();
    return;
  }
  openModal('publishModal');
});

document.getElementById('submitDropBtn').addEventListener('click', () => {
  const format = document.getElementById('dropFormat').value;
  const title = document.getElementById('dropTitle').value.trim();
  const duration = document.getElementById('dropDuration').value.trim() || (format === 'shorts' ? '00:55' : '12:00');
  const caption = document.getElementById('dropCaption').value.trim() || 'Original premiere on MONTUNE.';

  if (!title) {
    alert('Please enter a premiere title.');
    return;
  }

  state.drops.unshift({
    id: 'drop-' + Date.now(),
    format,
    title,
    studio: state.profile.name,
    handle: state.profile.handle,
    duration,
    caption,
    likes: 1
  });

  saveState();
  closeModal('publishModal');
  document.getElementById('dropTitle').value = '';
  document.getElementById('dropDuration').value = '';
  document.getElementById('dropCaption').value = '';
  renderAll();
});

document.getElementById('saveNoteBtn').addEventListener('click', () => {
  const drop = state.drops.find((d) => d.id === activeNoteDropId);
  const timestamp = document.getElementById('noteTimestamp').value.trim() || '00:00';
  const text = document.getElementById('noteText').value.trim();
  if (!drop || !text) return;

  state.notes.unshift({
    dropId: drop.id,
    dropTitle: drop.title,
    timestamp,
    text
  });

  saveState();
  closeModal('noteModal');
  renderAll();
});

// Initial Render
renderAll();
