
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const multer = require('multer');
const fs = require('fs');
const crypto = require('crypto');
const { google } = require('googleapis');

const app = express();
app.set('trust proxy', 1);

const FRONTEND_URL = (process.env.FRONTEND_URL || '').replace(/\/+$/, '');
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

const sessions = new Map();
const pendingStates = new Set();

const scopes = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly'
];

// Log every incoming request
app.use((req, res, next) => {
  console.log(`[REQUEST] ${req.method} ${req.path}`);
  next();
});

function getSession(req) {
  const id = req.get('x-autotube-session');
  return id ? sessions.get(id) : null;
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
      return res.status(400).send('Invalid authorization request');
    }

    pendingStates.delete(state);

    const { tokens } = await oauth.getToken(code);
    const sessionId = crypto.randomBytes(32).toString('hex');

    sessions.set(sessionId, { tokens });

    console.log('[OAUTH] YouTube connected successfully');

    res.redirect(
      `${FRONTEND_URL}/?youtube=connected&session=${sessionId}`
    );
  } catch (error) {
    console.error('[OAUTH ERROR]', error.message);
    res.status(500).send('Google authorization failed');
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

    session.tokens = oauth.credentials;

    res.json({
      connected: true,
      channelTitle: result.data.items?.[0]?.snippet?.title || 'Connected'
    });
  } catch (error) {
    console.error('[STATUS ERROR]', error.message);
    res.status(401).json({ connected: false });
  }
});

// Upload route with detailed tracking
app.post(
  '/api/youtube/upload',
  (req, res, next) => {
    console.log('[UPLOAD 1] Upload request received');
    console.log('[UPLOAD 2] Content length:', req.headers['content-length'] || 'unknown');
    next();
  },
  (req, res, next) => {
    upload.single('video')(req, res, (error) => {
      if (error) {
        console.error('[UPLOAD MULTER ERROR]', error.message);
        return res.status(400).json({
          error: 'Video receiving failed: ' + error.message
        });
      }
      next();
    });
  },
  async (req, res) => {
    console.log('[UPLOAD 3] File receiving step completed');

    if (!req.file) {
      console.error('[UPLOAD ERROR] No video file received');
      return res.status(400).json({
        error: 'Video file required'
      });
    }

    console.log('[UPLOAD 4] Video received:', req.file.originalname);
    console.log('[UPLOAD 5] Video size:', req.file.size, 'bytes');

    const session = getSession(req);

    if (!session) {
      console.error('[UPLOAD ERROR] YouTube session missing');
      fs.unlink(req.file.path, () => {});
      return res.status(401).json({
        error: 'YouTube session missing. Connect again.'
      });
    }

    try {
      oauth.setCredentials(session.tokens);

      console.log('[UPLOAD 6] Sending video to YouTube');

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

      console.log('[UPLOAD 7] YOUTUBE UPLOAD SUCCESS');
      console.log('[UPLOAD VIDEO ID]', result.data.id);

      res.json({
        ok: true,
        videoId: result.data.id,
        url: 'https://www.youtube.com/watch?v=' + result.data.id
      });

    } catch (error) {
      console.error('[UPLOAD YOUTUBE ERROR]', error.message);
      console.error('[UPLOAD ERROR DETAILS]', error.response?.data || 'No extra details');

      res.status(500).json({
        error: error.response?.data?.error?.message ||
          error.message ||
          'YouTube upload failed'
      });

    } finally {
      fs.unlink(req.file.path, () => {});
      console.log('[UPLOAD 8] Temporary file cleanup completed');
    }
  }
);

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log('Karmesh AutoTube backend running on port ' + PORT);
});
