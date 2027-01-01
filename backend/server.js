
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { google } = require('googleapis');

const app = express();
app.set('trust proxy', 1);

const FRONTEND_URL = (process.env.FRONTEND_URL || '')
  .replace(/\/+$/, '');

const FRONTEND_ORIGIN = FRONTEND_URL
  ? new URL(FRONTEND_URL).origin
  : '';

app.use(cors({
  origin: FRONTEND_ORIGIN,
  credentials: false,
  allowedHeaders: ['Content-Type', 'x-autotube-session'],
  methods: ['GET', 'POST', 'OPTIONS']
}));

app.use(express.json());

if (!fs.existsSync('uploads')) {
  fs.mkdirSync('uploads');
}

const upload = multer({
  dest: 'uploads/',
  limits: { fileSize: 256 * 1024 * 1024 }
});

const oauth = new google.auth.OAuth2(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_CALLBACK_URL
);

const scopes = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly'
];

// Temporary in-memory session storage
const sessions = new Map();
const pendingStates = new Set();

function getSession(req) {
  const id = req.get('x-autotube-session');
  if (!id) return null;
  return sessions.get(id) || null;
}

app.get('/', (req, res) => {
  res.json({ app: 'Karmesh AutoTube', ok: true });
});

app.get(['/auth/google', '/auth/youtube'], (req, res) => {
  const state = crypto.randomBytes(24).toString('hex');
  pendingStates.add(state);

  const url = oauth.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: scopes,
    state
  });

  res.redirect(url);
});

app.get('/auth/google/callback', async (req, res) => {
  try {
    const { code, state } = req.query;

    if (!code || !state || !pendingStates.has(state)) {
      return res.status(400).send('Invalid Google authorization request.');
    }

    pendingStates.delete(state);

    const { tokens } = await oauth.getToken(code);
    const sessionId = crypto.randomBytes(32).toString('hex');

    sessions.set(sessionId, {
      tokens,
      createdAt: Date.now()
    });

    res.redirect(
      `${FRONTEND_URL}/?youtube=connected&session=${sessionId}`
    );
  } catch (error) {
    console.error('Google authorization error:', error);
    res.status(500).send('Google authorization failed. Check Render logs.');
  }
});

app.get('/api/youtube/status', async (req, res) => {
  const session = getSession(req);

  if (!session) {
    return res.json({ connected: false });
  }

  try {
    oauth.setCredentials(session.tokens);

    const result = await google.youtube({
      version: 'v3',
      auth: oauth
    }).channels.list({
      part: ['snippet'],
      mine: true
    });

    const updatedTokens = oauth.credentials;
    session.tokens = updatedTokens;

    res.json({
      connected: true,
      channelTitle: result.data.items?.[0]?.snippet?.title || 'Connected'
    });
  } catch (error) {
    console.error('YouTube status error:', error);
    res.status(401).json({ connected: false });
  }
});

app.post(
  '/api/youtube/upload',
  upload.single('video'),
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'Video file required' });
    }

    const session = getSession(req);

    if (!session) {
      fs.unlink(req.file.path, () => {});
      return res.status(401).json({
        error: 'YouTube session missing. Connect your channel again.'
      });
    }

    try {
      oauth.setCredentials(session.tokens);

      const tags = String(req.body.tags || '')
        .split(',')
        .map(tag => tag.trim())
        .filter(Boolean);

      const result = await google.youtube({
        version: 'v3',
        auth: oauth
      }).videos.insert({
        part: ['snippet', 'status'],
        requestBody: {
          snippet: {
            title: String(req.body.title || 'Untitled').slice(0, 100),
            description: req.body.description || '',
            tags,
            categoryId: '22'
          },
          status: {
            privacyStatus: ['private', 'unlisted', 'public']
              .includes(req.body.privacyStatus)
              ? req.body.privacyStatus
              : 'private'
          }
        },
        media: {
          body: fs.createReadStream(req.file.path)
        }
      });

      session.tokens = oauth.credentials;

      res.json({
        ok: true,
        videoId: result.data.id,
        url: 'https://youtube.com/watch?v=' + result.data.id
      });
    } catch (error) {
      console.error('YouTube upload error:', error);
      res.status(500).json({
        error: 'YouTube upload failed. Check Render logs.'
      });
    } finally {
      fs.unlink(req.file.path, () => {});
    }
  }
);

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log('Karmesh AutoTube backend running on port ' + PORT);
});
