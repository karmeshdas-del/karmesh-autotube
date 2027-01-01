
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const session = require('express-session');
const multer = require('multer');
const fs = require('fs');
const { google } = require('googleapis');

const app = express();

app.set('trust proxy', 1);

if (!fs.existsSync('uploads')) {
  fs.mkdirSync('uploads');
}

const upload = multer({
  dest: 'uploads/',
  limits: { fileSize: 256 * 1024 * 1024 }
});

app.use(cors({
  origin: process.env.FRONTEND_URL,
  credentials: true
}));

app.use(express.json());

app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: true,
    sameSite: 'none'
  }
}));

const oauth = new google.auth.OAuth2(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_CALLBACK_URL
);

const scopes = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly'
];

app.get('/', (req, res) => {
  res.json({
    app: 'Karmesh AutoTube',
    ok: true
  });
});

// Google Login: both URLs supported
app.get(['/auth/google', '/auth/youtube'], (req, res) => {
  const url = oauth.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: scopes
  });

  res.redirect(url);
});

// Google OAuth callback
app.get('/auth/google/callback', async (req, res) => {
  try {
    if (!req.query.code) {
      return res.status(400).send('Google authorization code missing');
    }

    const { tokens } = await oauth.getToken(req.query.code);

    req.session.tokens = tokens;

    req.session.save((err) => {
      if (err) {
        console.error(err);
        return res.status(500).send('Session save failed');
      }

      res.redirect(process.env.FRONTEND_URL + '/?youtube=connected');
    });
  } catch (error) {
    console.error('Google authorization error:', error);
    res.status(500).send('Google authorization failed');
  }
});

// YouTube connection status
app.get('/api/youtube/status', async (req, res) => {
  if (!req.session.tokens) {
    return res.json({ connected: false });
  }

  oauth.setCredentials(req.session.tokens);

  try {
    const result = await google.youtube({
      version: 'v3',
      auth: oauth
    }).channels.list({
      part: ['snippet'],
      mine: true
    });

    res.json({
      connected: true,
      channelTitle:
        result.data.items?.[0]?.snippet?.title || 'Connected'
    });
  } catch (error) {
    console.error('YouTube status error:', error);
    res.status(401).json({ connected: false });
  }
});

// Upload video to YouTube
app.post(
  '/api/youtube/upload',
  upload.single('video'),
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({
        error: 'Video file required'
      });
    }

    if (!req.session.tokens) {
      fs.unlink(req.file.path, () => {});
      return res.status(401).json({
        error: 'Connect YouTube first'
      });
    }

    try {
      oauth.setCredentials(req.session.tokens);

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

      res.json({
        ok: true,
        videoId: result.data.id,
        url: 'https://youtube.com/watch?v=' + result.data.id
      });

    } catch (error) {
      console.error('YouTube upload error:', error);

      res.status(500).json({
        error: 'YouTube upload failed; check server logs'
      });

    } finally {
      fs.unlink(req.file.path, () => {});
    }
  }
);

app.listen(process.env.PORT || 3000, () => {
  console.log('Karmesh AutoTube backend running');
});
