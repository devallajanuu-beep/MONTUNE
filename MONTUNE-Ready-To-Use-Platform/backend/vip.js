const API = window.location.origin.startsWith("http") ? window.location.origin : "http://localhost:3000";

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

(async function () {
  const box = document.getElementById("vipList");
  try {
    const res = await fetch(API + "/api/vip/members");
    const data = await res.json();
    const members = data.vipMembers || [];
    if (!members.length) {
      box.innerHTML = '<div style="color:#9ca3af">No active VIP subscription members yet.</div>';
      return;
    }
    box.innerHTML = members
      .map(
        (m) => `
        <article class="vip-card">
          <span class="vip-badge">★ ${esc(m.vipTier)}</span>
          <h3 style="margin:0 0 4px;">${esc(m.channelName)}</h3>
          <div style="font-size:12px;color:#9ca3af;">${esc(m.name)} • Joined ${new Date(m.vipSince).toLocaleDateString()}</div>
          <div style="margin-top:12px;font-size:12px;color:#d1d5db;">${m.uploadsCount} Uploads • ${m.followers} Followers</div>
        </article>`
      )
      .join("");
  } catch {
    box.innerHTML = '<div style="color:#fca5a5">Start START-MONTUNE.bat to load VIP members.</div>';
  }
})();
