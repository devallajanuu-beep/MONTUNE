const API = window.location.origin.startsWith("http") ? window.location.origin : "http://localhost:3000";

const healthBadge = document.getElementById("healthBadge");
const lockBadge = document.getElementById("lockBadge");
const smtpStatus = document.getElementById("smtpStatus");
const banner = document.getElementById("banner");
const adminEmail = document.getElementById("adminEmail");
const sendOtpBtn = document.getElementById("sendOtpBtn");
const logoutBtn = document.getElementById("logoutBtn");
const gmailSetupDrawer = document.getElementById("gmailSetupDrawer");
const appPassInput = document.getElementById("appPassInput");
const saveAppPassBtn = document.getElementById("saveAppPassBtn");
const otpBox = document.getElementById("otpBox");
const otpCode = document.getElementById("otpCode");
const verifyOtpBtn = document.getElementById("verifyOtpBtn");
const otpTimer = document.getElementById("otpTimer");
const lockedPanel = document.getElementById("lockedPanel");
const unlockedWorkspace = document.getElementById("unlockedWorkspace");

let mediaCache = [];
let timerRef = null;

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function maskAdminEmail(email) {
  const val = String(email ?? "");
  return val.replace(/devallajan@gmail\.com/gi, "dxxxxxxxxn@gmail.com");
}

function setBanner(html, type = "info") {
  banner.className = "banner " + type;
  banner.innerHTML = html;
}

function token() {
  return localStorage.getItem("montune_admin_jwt") || "";
}

function setUnlocked(unlocked) {
  logoutBtn.disabled = !unlocked;
  lockBadge.textContent = unlocked ? "Unlocked" : "Locked";
  lockBadge.className = "pill " + (unlocked ? "ok" : "muted");
  lockedPanel.classList.toggle("hidden", unlocked);
  unlockedWorkspace.classList.toggle("hidden", !unlocked);
}

async function checkHealth() {
  try {
    const res = await fetch(API + "/api/health");
    const data = await res.json();
    healthBadge.textContent = "/api/health Connected";
    healthBadge.className = "pill ok";
    if (data.gmailConnected) {
      smtpStatus.textContent = "Gmail OTP: Ready";
      gmailSetupDrawer.classList.add("hidden");
    } else {
      smtpStatus.textContent = "One-Time Gmail Link Needed";
      gmailSetupDrawer.classList.remove("hidden");
    }
    return true;
  } catch {
    healthBadge.textContent = "/api/health Offline";
    healthBadge.className = "pill err";
    smtpStatus.textContent = "Server Offline";
    setBanner("Double-click <strong>START-MONTUNE.bat</strong> to start the backend server.", "err");
    return false;
  }
}

function renderMedia(items) {
  const body = document.getElementById("mediaBody");
  if (!items.length) {
    body.innerHTML = '<tr><td colspan="5" style="color:#94a0b8;text-align:center;">No frontend uploads yet.</td></tr>';
    return;
  }
  body.innerHTML = items
    .map(
      (m) => `
      <tr>
        <td><strong>${esc(m.title)}</strong></td>
        <td>${esc(m.type.toUpperCase())}</td>
        <td>${m.durationSeconds}s</td>
        <td>${esc(m.channelName)} (${esc(maskAdminEmail(m.uploaderEmail))})</td>
        <td><button type="button" class="btn btn-red btn-sm" onclick="removeMedia('${esc(m.id)}')">Remove</button></td>
      </tr>`
    )
    .join("");
}

function renderUsers(users) {
  const body = document.getElementById("usersBody");
  if (!users.length) {
    body.innerHTML = '<tr><td colspan="5" style="color:#94a0b8;text-align:center;">No matching users.</td></tr>';
    return;
  }
  body.innerHTML = users
    .map((u) => {
      const statusHtml = u.suspended
        ? `<span class="red-txt"><strong>SUSPENDED</strong> (${u.strikes} strike${u.strikes === 1 ? "" : "s"})</span>`
        : `<span>ACTIVE (${u.strikes || 0} strikes)</span>`;
      const isOwner = u.role === "owner";
      return `
        <tr>
          <td><strong>${esc(u.channelName)}</strong><br/><small style="color:#94a0b8">${esc(u.name)}</small></td>
          <td>${esc(maskAdminEmail(u.email))}</td>
          <td>${u.isVip ? `<span class="gold">★ ${esc(u.vipTier || "VIP")}</span>` : "Standard"}</td>
          <td>${statusHtml}</td>
          <td>
            <div class="act-row">
              ${
                isOwner
                  ? '<span class="gold" style="font-size:12px;">Owner</span>'
                  : `
                    <button type="button" class="btn btn-red btn-sm" onclick="strikeUser('${esc(u.id)}', '${esc(u.channelName)}')">Strike &amp; Suspend</button>
                    ${u.suspended ? `<button type="button" class="btn btn-ghost btn-sm" onclick="unsuspendUser('${esc(u.id)}')">Unsuspend</button>` : ""}
                    <button type="button" class="btn btn-ghost btn-sm" onclick="toggleVip('${esc(u.id)}', ${!u.isVip})">${u.isVip ? "Remove VIP" : "Grant VIP"}</button>
                  `
              }
            </div>
          </td>
        </tr>`;
    })
    .join("");
}

async function loadOverview() {
  if (!token()) return setUnlocked(false);
  const res = await fetch(API + "/api/admin/overview", { headers: { Authorization: "Bearer " + token() } });
  if (!res.ok) {
    localStorage.removeItem("montune_admin_jwt");
    return setUnlocked(false);
  }
  const data = await res.json();
  setUnlocked(true);

  document.getElementById("mUsers").textContent = data.metrics.registeredUsers;
  document.getElementById("mMedia").textContent = data.metrics.totalMedia;
  document.getElementById("mVideos").textContent = data.metrics.videos;
  document.getElementById("mShorts").textContent = data.metrics.shorts;
  document.getElementById("mMusic").textContent = data.metrics.music;
  document.getElementById("mVip").textContent = data.metrics.vipCount;
  document.getElementById("mSusp").textContent = data.metrics.suspendedCount;

  mediaCache = data.media || [];
  renderMedia(mediaCache);
  renderUsers(data.users || []);
}

window.removeMedia = async function (id) {
  const res = await fetch(`${API}/api/media/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Authorization: "Bearer " + token() }
  });
  if (res.ok) {
    setBanner("Upload removed by Admin.", "ok");
    await loadOverview();
  }
};

window.strikeUser = async function (id, channel) {
  const reason = prompt(`Strike reason to suspend "${channel}":`, "Policy Violation");
  if (reason === null) return;
  const res = await fetch(`${API}/api/admin/users/${encodeURIComponent(id)}/strike`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token() },
    body: JSON.stringify({ reason })
  });
  if (res.ok) {
    setBanner(`Strike issued and channel <strong>${esc(channel)}</strong> suspended.`, "err");
    await loadOverview();
  }
};

window.unsuspendUser = async function (id) {
  const res = await fetch(`${API}/api/admin/users/${encodeURIComponent(id)}/unsuspend`, {
    method: "POST",
    headers: { Authorization: "Bearer " + token() }
  });
  if (res.ok) {
    setBanner("Channel suspension lifted.", "ok");
    await loadOverview();
  }
};

window.toggleVip = async function (id, isVip) {
  const res = await fetch(`${API}/api/admin/users/${encodeURIComponent(id)}/vip`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token() },
    body: JSON.stringify({ isVip, vipTier: "Diamond VIP" })
  });
  if (res.ok) {
    setBanner(isVip ? "Added to VIP Members Page." : "VIP membership removed.", "ok");
    await loadOverview();
  }
};

document.getElementById("userSearch").addEventListener("input", async (e) => {
  const q = encodeURIComponent(e.target.value.trim());
  const res = await fetch(`${API}/api/admin/users/search?q=${q}`, {
    headers: { Authorization: "Bearer " + token() }
  });
  if (res.ok) {
    const data = await res.json();
    renderUsers(data.users || []);
  }
});

document.getElementById("mediaFilter").addEventListener("input", (e) => {
  const q = e.target.value.trim().toLowerCase();
  renderMedia(
    !q
      ? mediaCache
      : mediaCache.filter(
          (m) =>
            m.title.toLowerCase().includes(q) ||
            m.channelName.toLowerCase().includes(q) ||
            m.type.toLowerCase().includes(q)
        )
  );
});

async function triggerSendOtp() {
  sendOtpBtn.disabled = true;
  sendOtpBtn.textContent = "Sending to Gmail...";
  try {
    const res = await fetch(API + "/api/admin/send-email-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: adminEmail.value.includes("xxxxxxxx") ? "" : adminEmail.value.trim() })
    });
    const data = await res.json();
    if (!res.ok) {
      if (data.needGmailSetup) gmailSetupDrawer.classList.remove("hidden");
      setBanner(data.error || "Could not send Gmail OTP.", "err");
    } else {
      gmailSetupDrawer.classList.add("hidden");
      otpBox.classList.remove("hidden");
      otpCode.value = "";
      otpCode.focus();
      let sec = data.expiresInSeconds || 300;
      if (timerRef) clearInterval(timerRef);
      timerRef = setInterval(() => {
        sec -= 1;
        otpTimer.textContent = sec > 0 ? `(${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")})` : "(expired)";
        if (sec <= 0) clearInterval(timerRef);
      }, 1000);
      setBanner("6-digit OTP delivered to <strong>dxxxxxxxxn@gmail.com</strong>. Check your Gmail inbox.", "ok");
    }
  } finally {
    sendOtpBtn.disabled = false;
    sendOtpBtn.textContent = "Send Gmail OTP";
  }
}

saveAppPassBtn.addEventListener("click", async () => {
  const appPassword = appPassInput.value.trim();
  const res = await fetch(API + "/api/admin/connect-gmail", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ appPassword })
  });
  const data = await res.json();
  if (!res.ok) {
    setBanner(data.error || "Invalid App Password.", "err");
    return;
  }
  await checkHealth();
  await triggerSendOtp();
});

sendOtpBtn.addEventListener("click", triggerSendOtp);

verifyOtpBtn.addEventListener("click", async () => {
  const res = await fetch(API + "/api/admin/verify-email-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: adminEmail.value.includes("xxxxxxxx") ? "" : adminEmail.value.trim(), otp: otpCode.value.trim() })
  });
  const data = await res.json();
  if (!res.ok) {
    setBanner(data.error || "Invalid OTP.", "err");
    return;
  }
  localStorage.setItem("montune_admin_jwt", data.token);
  otpBox.classList.add("hidden");
  setBanner("Authenticated via Gmail OTP. Backend Console unlocked.", "ok");
  await loadOverview();
});

logoutBtn.addEventListener("click", async () => {
  await fetch(API + "/api/admin/logout", {
    method: "POST",
    headers: { Authorization: "Bearer " + token() }
  }).catch(() => {});
  localStorage.removeItem("montune_admin_jwt");
  setUnlocked(false);
  setBanner("Console locked.", "info");
});

document.getElementById("refreshBtn").addEventListener("click", async () => {
  if (await checkHealth()) await loadOverview();
});

(async function () {
  if (await checkHealth()) await loadOverview();
})();
(function attachConsoleUtilities() {
  const refreshBtn = document.getElementById("refreshBtn");
  if (!refreshBtn) return;

  if (!document.getElementById("copyConsoleUrlBtn")) {
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.id = "copyConsoleUrlBtn";
    copyBtn.className = "btn btn-ghost btn-sm";
    copyBtn.textContent = "Copy Console URL";
    copyBtn.addEventListener("click", async () => {
      const targetUrl = `${API}/admin`;
      try {
        await navigator.clipboard.writeText(targetUrl);
        setBanner(`Copied ${targetUrl} to clipboard.`, "ok");
      } catch {
        setBanner(`Console URL: ${targetUrl}`, "info");
      }
    });
    refreshBtn.insertAdjacentElement("afterend", copyBtn);
  }

  document.addEventListener("keydown", async (e) => {
    if (e.altKey && e.key.toLowerCase() === "r") {
      e.preventDefault();
      if (await checkHealth()) {
        await loadOverview();
        setBanner("Refreshed console data (Alt + R).", "info");
      }
    }
  });
})();