const path = require('path');
const fs = require('fs');
// Load .env (and fallback to OTP.env if present in Render Secret Files)
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
if (!process.env.GMAIL_APP_PASSWORD && fs.existsSync('/etc/secrets/.env')) {
  require('dotenv').config({ path: '/etc/secrets/.env' });
}
if (!process.env.GMAIL_APP_PASSWORD && fs.existsSync('/etc/secrets/OTP.env')) {
  require('dotenv').config({ path: '/etc/secrets/OTP.env' });
}

const express = require('express');
const cors = require('cors');
const multer = require('multer');
const nodemailer = require('nodemailer');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// Directories
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const FRONTEND_DIR = path.join(__dirname, '..', 'frontend');
const DATA_FILE = path.join(__dirname, 'data.json');

if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// Initialize data store
function loadData() {
  if (!fs.existsSync(DATA_FILE)) {
    const initial = { users: [], drops: [], follows: [] };
    fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2));
    return initial;
  }
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

function saveData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

// Multer storage
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, unique + path.extname(file.originalname));
  }
});
const upload = multer({ storage, limits: { fileSize: 500 * 1024 * 1024 } });

// Nodemailer Transporter (Gmail App Password)
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.GMAIL_USER,
    pass: process.env.GMAIL_APP_PASSWORD
  }
});

const otpStore = new Map();

app.use('/frontend', express.static(FRONTEND_DIR));
app.use('/uploads', express.static(UPLOADS_DIR));

app.get('/', (req, res) => {
  res.redirect('/frontend/');
});

app.get('/admin', (req, res) => {
  res.sendFile(path.join(FRONTEND_DIR, 'admin.html'));
});

// --- OTP ROUTES ---
app.post('/api/send-otp', async (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).json({ error: 'Email is required' });

  const code = Math.floor(100000 + Math.random() * 900000).toString();
  otpStore.set(email.toLowerCase(), {
    code,
    expiresAt: Date.now() + 10 * 60 * 1000
  });

  try {
    await transporter.sendMail({
      from: `"MONTUNE Stage" <${process.env.GMAIL_USER}>`,
      to: email,
      subject: 'Your MONTUNE Verification Code',
      text: `Your MONTUNE 6-digit verification code is: ${code}\n\nThis code expires in 10 minutes.`,
      html: `<div style="font-family:sans-serif;padding:20px;background:#111;color:#f5f5f5;border-radius:8px;">
              <h2 style="color:#f5b041;">MONTUNE Verification</h2>
              <p>Your 6-digit OTP code is:</p>
              <div style="font-size:28px;font-weight:bold;letter-spacing:6px;color:#f5b041;margin:16px 0;">${code}</div>
              <p style="font-size:12px;color:#999;">Expires in 10 minutes.</p>
             </div>`
    });
    res.json({ success: true, message: 'OTP sent to email' });
  } catch (err) {
    console.error('Mail error:', err);
    res.status(500).json({ error: 'Failed to send OTP email. Check GMAIL_USER and GMAIL_APP_PASSWORD.' });
  }
});

app.post('/api/verify-otp', (req, res) => {
  const { email, code } = req.body;
  if (!email || !code) return res.status(400).json({ error: 'Email and code required' });

  const record = otpStore.get(email.toLowerCase());
  if (!record) return res.status(400).json({ error: 'No OTP requested for this email' });
  if (Date.now() > record.expiresAt) {
    otpStore.delete(email.toLowerCase());
    return res.status(400).json({ error: 'OTP expired' });
  }
  if (record.code !== code.trim()) {
    return res.status(400).json({ error: 'Invalid OTP code' });
  }

  otpStore.delete(email.toLowerCase());
  res.json({ success: true });
});

// --- USER / ROLE ROUTES ---
app.post('/api/register', (req, res) => {
  const { name, handle, email, role } = req.body;
  if (!name || !handle || !email || !role) {
    return res.status(400).json({ error: 'All fields are required' });
  }

  const data = loadData();
  const cleanHandle = handle.startsWith('@') ? handle : `@${handle}`;
  let user = data.users.find(u => u.email.toLowerCase() === email.toLowerCase());

  if (user) {
    user.name = name;
    user.handle = cleanHandle;
    user.role = role;
  } else {
    user = {
      id: 'usr_' + Date.now(),
      name,
      handle: cleanHandle,
      email: email.toLowerCase(),
      role,
      createdAt: new Date().toISOString()
    };
    data.users.push(user);
  }

  saveData(data);
  res.json({ success: true, user });
});

// --- DROPS (MEDIA) ROUTES ---
app.get('/api/drops', (req, res) => {
  const data = loadData();
  res.json({
    drops: [...data.drops].reverse(),
    studiosCount: data.users.filter(u => u.role === 'creator').length
  });
});

app.post('/api/drops', upload.single('media'), (req, res) => {
  const { title, description, category, durationSec, creatorId, creatorName, creatorHandle, creatorEmail } = req.body;
  if (!req.file || !title || !creatorEmail) {
    return res.status(400).json({ error: 'Media file, title, and creator account are required' });
  }

  const dur = Number(durationSec) || 0;
  let finalCategory = category || 'cinema';
  if (dur > 0 && dur <= 90 && finalCategory !== 'music') {
    finalCategory = 'shorts';
  }

  const data = loadData();
  const newDrop = {
    id: 'drp_' + Date.now(),
    title,
    description: description || '',
    category: finalCategory,
    durationSec: dur,
    mediaUrl: `/uploads/${req.file.filename}`,
    mimeType: req.file.mimetype,
    creatorId,
    creatorName,
    creatorHandle,
    creatorEmail: creatorEmail.toLowerCase(),
    views: 0,
    likes: 0,
    notes: [],
    createdAt: new Date().toISOString()
  };

  data.drops.push(newDrop);
  saveData(data);
  res.json({ success: true, drop: newDrop });
});

app.post('/api/drops/:id/view', (req, res) => {
  const data = loadData();
  const drop = data.drops.find(d => d.id === req.params.id);
  if (!drop) return res.status(404).json({ error: 'Not found' });
  drop.views += 1;
  saveData(data);
  res.json({ views: drop.views });
});

app.post('/api/drops/:id/like', (req, res) => {
  const data = loadData();
  const drop = data.drops.find(d => d.id === req.params.id);
  if (!drop) return res.status(404).json({ error: 'Not found' });
  drop.likes += 1;
  saveData(data);
  res.json({ likes: drop.likes });
});

app.post('/api/drops/:id/note', (req, res) => {
  const { author, timestamp, text } = req.body;
  const data = loadData();
  const drop = data.drops.find(d => d.id === req.params.id);
  if (!drop) return res.status(404).json({ error: 'Not found' });
  drop.notes.push({
    id: 'nt_' + Date.now(),
    author: author || 'Viewer',
    timestamp: timestamp || '0:00',
    text
  });
  saveData(data);
  res.json({ notes: drop.notes });
});

app.delete('/api/drops/:id', (req, res) => {
  const { requesterEmail } = req.body;
  if (!requesterEmail) return res.status(401).json({ error: 'Requester email required' });

  const data = loadData();
  const idx = data.drops.findIndex(d => d.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Drop not found' });

  const drop = data.drops[idx];
  const ownerEmail = (process.env.GMAIL_USER || '').toLowerCase();
  const reqEmail = requesterEmail.toLowerCase();

  if (reqEmail !== drop.creatorEmail && reqEmail !== ownerEmail) {
    return res.status(403).json({ error: 'Unauthorized: Only the original creator or site owner can delete this.' });
  }

  const filePath = path.join(__dirname, drop.mediaUrl.replace('/uploads/', 'uploads/'));
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

  data.drops.splice(idx, 1);
  saveData(data);
  res.json({ success: true });
});

// --- ADMIN CONSOLE ROUTES (16-Digit Email Key = GMAIL_APP_PASSWORD) ---
app.post('/api/admin/overview', (req, res) => {
  const { adminKey } = req.body;
  if (!adminKey || adminKey !== process.env.GMAIL_APP_PASSWORD) {
    return res.status(403).json({ error: 'Invalid 16-Digit Email Key' });
  }
  const data = loadData();
  res.json({
    users: data.users,
    drops: data.drops,
    ownerEmail: process.env.GMAIL_USER
  });
});

app.listen(PORT, () => {
  console.log(`MONTUNE server running on http://localhost:${PORT}`);
});
