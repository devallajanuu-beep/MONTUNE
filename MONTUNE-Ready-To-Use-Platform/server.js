require('dotenv').config();
const express = require('express');
const nodemailer = require('nodemailer');
const crypto = require('crypto');
const path = require('path');

const app = express();
app.use(express.json());

// Serve static files
app.use('/frontend', express.static(path.join(__dirname, 'frontend')));
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'admin.html'));
});
app.get('/', (req, res) => {
  res.redirect('/frontend/');
});

// Store 16-letter OTPs in memory (keyed by lowercase email)
const otpStore = new Map();
const OWNER_EMAIL = (process.env.OWNER_EMAIL || 'devallajan@gmail.com').toLowerCase();

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_APP_PASSWORD,
  },
});

// Generate a cryptographically secure 16-letter uppercase code formatted as XXXX-XXXX-XXXX-XXXX
function generate16LetterCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // Excludes I and O to avoid visual confusion
  let raw = '';
  for (let i = 0; i < 16; i++) {
    const idx = crypto.randomInt(0, letters.length);
    raw += letters[idx];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
}

// Send 16-letter access key to email
app.post('/api/admin/send-key', async (req, res) => {
  const email = (req.body.email || '').trim().toLowerCase();
  if (!email) {
    return res.status(400).json({ error: 'Authorized owner email is required.' });
  }
  if (email !== OWNER_EMAIL) {
    return res.status(403).json({ error: 'Unauthorized email address. Access restricted to site owner.' });
  }

  const formattedCode = generate16LetterCode();
  const cleanCode = formattedCode.replace(/-/g, '');

  otpStore.set(email, {
    code: cleanCode,
    expiresAt: Date.now() + 10 * 60 * 1000, // 10 minutes validity
  });

  try {
    await transporter.sendMail({
      from: `"MONTUNE Security" <${process.env.EMAIL_USER}>`,
      to: email,
      subject: 'MONTUNE Console — Your 16-Letter Access Key',
      text: `Your 16-letter MONTUNE access key is: ${formattedCode}\n\nThis key expires in 10 minutes.`,
      html: `
        <div style="font-family: Inter, Arial, sans-serif; background: #070d0b; color: #e6f2ed; padding: 24px; border-radius: 12px; border: 1px solid #163026;">
          <h2 style="color: #22c58b; margin-top: 0;">MONTUNE Owner Authentication</h2>
          <p>Use the following <strong>16-letter access key</strong> to unlock your Backend Console:</p>
          <div style="font-family: monospace; font-size: 22px; letter-spacing: 3px; background: #0d1714; color: #22c58b; padding: 14px 18px; border-radius: 8px; border: 1px solid #1f4235; display: inline-block; margin: 12px 0;">
            ${formattedCode}
          </div>
          <p style="color: #8fa89e; font-size: 13px;">This 16-letter code expires in 10 minutes.</p>
        </div>
      `,
    });

    res.json({ success: true, message: `16-letter key dispatched to ${email}` });
  } catch (err) {
    console.error('Email dispatch error:', err);
    res.status(500).json({ error: 'Failed to send email. Check Gmail App Password in .env.' });
  }
});

// Verify 16-letter access key
app.post('/api/admin/verify-key', (req, res) => {
  const email = (req.body.email || '').trim().toLowerCase();
  const rawInput = (req.body.key || '').replace(/[^a-zA-Z]/g, '').toUpperCase();

  if (rawInput.length !== 16) {
    return res.status(400).json({ error: 'Please enter a complete 16-letter access key.' });
  }

  const record = otpStore.get(email);
  if (!record) {
    return res.status(400).json({ error: 'No active 16-letter key found. Request a new key.' });
  }

  if (Date.now() > record.expiresAt) {
    otpStore.delete(email);
    return res.status(400).json({ error: 'This 16-letter key has expired. Request a new one.' });
  }

  if (record.code !== rawInput) {
    return res.status(401).json({ error: 'Invalid 16-letter access key.' });
  }

  otpStore.delete(email);
  const sessionToken = crypto.randomBytes(24).toString('hex');
  res.json({ success: true, token: sessionToken, message: 'Console unlocked.' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`MONTUNE server running on http://localhost:${PORT}`);
});
