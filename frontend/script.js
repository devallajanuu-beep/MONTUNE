let currentUser = JSON.parse(localStorage.getItem('montune_user') || 'null');
let savedVault = JSON.parse(localStorage.getItem('montune_vault') || '[]');
let followedCreators = JSON.parse(localStorage.getItem('montune_followed') || '[]');
let allDrops = [];
let activeFilter = 'all';
let currentDrop = null;

const currentRoleTag = document.getElementById('currentRoleTag');
const dropsGrid = document.getElementById('dropsGrid');
const liveDropsCount = document.getElementById('liveDropsCount');
const studiosCount = document.getElementById('studiosCount');
const followedCount = document.getElementById('followedCount');
const followedList = document.getElementById('followedList');

function updateRoleUI() {
  if (currentUser) {
    currentRoleTag.textContent = `${currentUser.role.toUpperCase()} • ${currentUser.handle}`;
  } else {
    currentRoleTag.textContent = 'MANUAL VIEWER';
  }
  followedCount.textContent = followedCreators.length;
  followedList.innerHTML = followedCreators.length
    ? followedCreators.map(h => `<div style="padding:4px 8px;color:#f3f4f6;">${h}</div>`).join('')
    : 'Select a role to follow creators.';
}

async function fetchDrops() {
  const res = await fetch('/api/drops');
  const data = await res.json();
  allDrops = data.drops || [];
  liveDropsCount.textContent = allDrops.length;
  studiosCount.textContent = data.studiosCount || 0;
  renderDrops();
}

function renderDrops() {
  const query = document.getElementById('searchInput').value.toLowerCase().trim();
  let filtered = allDrops.filter(d => {
    if (activeFilter === 'cinema' && d.category !== 'cinema') return false;
    if (activeFilter === 'shorts' && d.category !== 'shorts') return false;
    if (activeFilter === 'music' && d.category !== 'music') return false;
    if (activeFilter === 'followed' && !followedCreators.includes(d.creatorHandle)) return false;
    if (activeFilter === 'saved' && !savedVault.includes(d.id)) return false;
    if (query) {
      const hay = `${d.title} ${d.creatorName} ${d.creatorHandle} ${d.description}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  if (!filtered.length) {
    dropsGrid.innerHTML = `<p class="muted">No releases in this lounge yet. Select a Creator Studio role and premiere your first drop.</p>`;
    return;
  }

  dropsGrid.innerHTML = filtered.map(d => `
    <div class="drop-card" onclick="openPlayer('${d.id}')">
      <div class="drop-thumb">${d.category === 'music' ? '♫' : d.category === 'shorts' ? '⚡' : '▶'}</div>
      <div class="drop-body">
        <div class="drop-tag">${d.category}</div>
        <div class="drop-title">${d.title}</div>
        <div class="drop-meta">${d.creatorName} (${d.creatorHandle}) • ${d.views} views • ${d.likes} likes</div>
      </div>
    </div>
  `).join('');
}

document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    activeFilter = btn.dataset.filter;
    document.getElementById('feedTitle').textContent = btn.textContent.trim();
    renderDrops();
  });
});

document.getElementById('searchInput').addEventListener('input', renderDrops);

function openModal(id) { document.getElementById(id).classList.remove('hidden'); }
function closeModal(id) { document.getElementById(id).classList.add('hidden'); }

document.querySelectorAll('[data-close]').forEach(btn => {
  btn.addEventListener('click', () => closeModal(btn.dataset.close));
});

document.getElementById('openRoleBtn').addEventListener('click', () => openModal('roleModal'));
document.getElementById('heroRoleBtn').addEventListener('click', () => openModal('roleModal'));
document.getElementById('heroBrowseBtn').addEventListener('click', () => {
  activeFilter = 'all';
  renderDrops();
});

document.getElementById('openPublishBtn').addEventListener('click', () => {
  if (!currentUser || currentUser.role !== 'creator') {
    alert('Please select and verify a Creator Studio role first.');
    openModal('roleModal');
    return;
  }
  openModal('publishModal');
});

document.getElementById('sendOtpBtn').addEventListener('click', async () => {
  const email = document.getElementById('userEmailInput').value.trim();
  const status = document.getElementById('roleStatus');
  if (!email) { status.textContent = 'Enter your Gmail address.'; return; }

  status.textContent = 'Sending 6-digit OTP to Gmail...';
  const res = await fetch('/api/send-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email })
  });
  const data = await res.json();
  if (!res.ok) {
    status.textContent = data.error || 'Error sending OTP';
    return;
  }
  status.textContent = 'OTP sent! Check your Gmail inbox.';
  document.getElementById('roleStepEmail').classList.add('hidden');
  document.getElementById('roleStepVerify').classList.remove('hidden');
});

document.getElementById('verifyOtpBtn').addEventListener('click', async () => {
  const email = document.getElementById('userEmailInput').value.trim();
  const code = document.getElementById('otpCodeInput').value.trim();
  const name = document.getElementById('userNameInput').value.trim() || 'MONTUNE Member';
  const handle = document.getElementById('userHandleInput').value.trim() || '@member';
  const role = document.getElementById('roleSelect').value;
  const status = document.getElementById('roleStatus');

  const verifyRes = await fetch('/api/verify-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code })
  });
  const verifyData = await verifyRes.json();
  if (!verifyRes.ok) {
    status.textContent = verifyData.error || 'Invalid OTP';
    return;
  }

  const regRes = await fetch('/api/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, handle, email, role })
  });
  const regData = await regRes.json();
  currentUser = regData.user;
  localStorage.setItem('montune_user', JSON.stringify(currentUser));
  updateRoleUI();
  closeModal('roleModal');
  fetchDrops();
});

document.getElementById('publishForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const status = document.getElementById('publishStatus');
  const fileInput = document.getElementById('dropFile');
  if (!fileInput.files[0]) return;

  const formData = new FormData();
  formData.append('media', fileInput.files[0]);
  formData.append('title', document.getElementById('dropTitle').value);
  formData.append('category', document.getElementById('dropCategory').value);
  formData.append('description', document.getElementById('dropDesc').value);
  formData.append('creatorId', currentUser.id);
  formData.append('creatorName', currentUser.name);
  formData.append('creatorHandle', currentUser.handle);
  formData.append('creatorEmail', currentUser.email);

  status.textContent = 'Uploading premiere...';
  const res = await fetch('/api/drops', { method: 'POST', body: formData });
  const data = await res.json();
  if (!res.ok) {
    status.textContent = data.error || 'Upload failed';
    return;
  }
  status.textContent = 'Premiere published!';
  document.getElementById('publishForm').reset();
  closeModal('publishModal');
  fetchDrops();
});

async function openPlayer(id) {
  currentDrop = allDrops.find(d => d.id === id);
  if (!currentDrop) return;

  await fetch(`/api/drops/${id}/view`, { method: 'POST' });
  currentDrop.views += 1;

  document.getElementById('playerTitle').textContent = currentDrop.title;
  document.getElementById('playerMeta').textContent = `${currentDrop.creatorName} (${currentDrop.creatorHandle}) • ${currentDrop.views} views`;
  document.getElementById('playerDesc').textContent = currentDrop.description;
  document.getElementById('playerLikes').textContent = currentDrop.likes;

  const container = document.getElementById('playerContainer');
  if (currentDrop.mimeType && currentDrop.mimeType.startsWith('audio')) {
    container.innerHTML = `<audio controls autoplay style="width:100%"><source src="${currentDrop.mediaUrl}"></audio>`;
  } else {
    container.innerHTML = `<video controls autoplay style="width:100%;max-height:420px;border-radius:10px;"><source src="${currentDrop.mediaUrl}"></video>`;
  }

  const delBtn = document.getElementById('deleteDropBtn');
  if (currentUser && currentUser.email === currentDrop.creatorEmail) {
    delBtn.classList.remove('hidden');
  } else {
    delBtn.classList.add('hidden');
  }

  renderNotes();
  openModal('playerModal');
}

function renderNotes() {
  const list = document.getElementById('notesList');
  const notes = currentDrop.notes || [];
  list.innerHTML = notes.length
    ? notes.map(n => `<div class="note-item"><strong>[${n.timestamp}] ${n.author}:</strong> ${n.text}</div>`).join('')
    : '<div class="muted-small">No timestamped notes yet.</div>';
}

document.getElementById('likeDropBtn').addEventListener('click', async () => {
  if (!currentDrop) return;
  const res = await fetch(`/api/drops/${currentDrop.id}/like`, { method: 'POST' });
  const data = await res.json();
  currentDrop.likes = data.likes;
  document.getElementById('playerLikes').textContent = data.likes;
  renderDrops();
});

document.getElementById('followCreatorBtn').addEventListener('click', () => {
  if (!currentDrop) return;
  if (!followedCreators.includes(currentDrop.creatorHandle)) {
    followedCreators.push(currentDrop.creatorHandle);
    localStorage.setItem('montune_followed', JSON.stringify(followedCreators));
    updateRoleUI();
    alert(`Following ${currentDrop.creatorHandle}`);
  }
});

document.getElementById('saveVaultBtn').addEventListener('click', () => {
  if (!currentDrop) return;
  if (!savedVault.includes(currentDrop.id)) {
    savedVault.push(currentDrop.id);
    localStorage.setItem('montune_vault', JSON.stringify(savedVault));
    alert('Saved to your private vault!');
  }
});

document.getElementById('addNoteBtn').addEventListener('click', async () => {
  if (!currentDrop) return;
  const timestamp = document.getElementById('noteTimestamp').value.trim() || '0:00';
  const text = document.getElementById('noteText').value.trim();
  if (!text) return;

  const res = await fetch(`/api/drops/${currentDrop.id}/note`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      author: currentUser ? currentUser.handle : 'Manual Viewer',
      timestamp,
      text
    })
  });
  const data = await res.json();
  currentDrop.notes = data.notes;
  document.getElementById('noteText').value = '';
  renderNotes();
});

document.getElementById('deleteDropBtn').addEventListener('click', async () => {
  if (!currentDrop || !currentUser) return;
  if (!confirm('Delete this drop permanently?')) return;
  const res = await fetch(`/api/drops/${currentDrop.id}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requesterEmail: currentUser.email })
  });
  if (res.ok) {
    closeModal('playerModal');
    fetchDrops();
  }
});

updateRoleUI();
fetchDrops();