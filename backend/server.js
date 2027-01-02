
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

const FRONTEND_URL = (process.env.FRONTEND_URL || '').replace(/\/+$/, '');
const FRONTEND_ORIGIN = FRONTEND_URL ? new URL(FRONTEND_URL).origin : '';

app.use(cors({
  origin: FRONTEND_ORIGIN,
  allowedHeaders: ['Content-Type', 'x-autotube-session', 'x-upload-offset'],
  methods: ['GET', 'POST', 'OPTIONS']
}));

app.use(express.json({ limit: '1mb' }));

const uploadDir = path.join(__dirname, 'uploads');

if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const upload = multer({
  dest: uploadDir,
  limits: { fileSize: 256 * 1024 * 1024 }
});

const oauth = new google.auth.OAuth2(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_CALLBACK_URL
);

const sessions = new Map();
const pendingStates = new Set();
const resumableUploads = new Map();

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
const MAX_VIDEO_SIZE = 256 * 1024 * 1024;
const CHUNK_SIZE = 5 * 1024 * 1024;

const scopes = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly'
];

app.use((req, res, next) => {
  console.log(`[REQUEST] ${req.method} ${req.path}`);
  next();
});

function getSession(req) {
  const id = req.get('x-autotube-session');
  return id ? sessions.get(id) : null;
}

function getGeminiKey() {
  return process.env.GEMINI_API_KEY;
}

function parseAIJSON(text) {
  const cleaned = String(text || '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  return JSON.parse(cleaned);
}

function removeTempFile(filePath) {
  if (filePath) {
    fs.unlink(filePath, () => {});
  }
}

function getYouTube(session) {
  oauth.setCredentials(session.tokens);

  return google.youtube({
    version: 'v3',
    auth: oauth
  });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// GEMINI API REQUEST WITH AUTOMATIC RETRY
async function callGeminiWithRetry(apiKey, requestBody) {
  let lastError = 'Gemini request failed.';

  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      console.log(`[GEMINI] Attempt ${attempt}/4`);

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey
          },
          body: JSON.stringify(requestBody),
          signal: AbortSignal.timeout(180000)
        }
      );

      const responseText = await response.text();

      let data;

      try {
        data = JSON.parse(responseText);
      } catch {
        data = {};
      }

      if (response.ok) {
        return data;
      }

      lastError = data.error?.message || 'Gemini request failed.';
      const retryable = [429, 500, 502, 503, 504].includes(response.status);

      if (!retryable || attempt === 4) {
        const error = new Error(lastError);
        error.status = response.status;
        throw error;
      }

      console.log(
        `[GEMINI] Temporary error ${response.status}. Retrying...`
      );

    } catch (error) {
      lastError = error.message || lastError;

      const status = error.status;
      const retryable = !status || [429, 500, 502, 503, 504].includes(status);

      if (!retryable || attempt === 4) {
        throw error;
      }

      console.log(`[GEMINI] Attempt ${attempt} failed: ${lastError}`);
    }

    const delay = Math.min(
      5000 * Math.pow(2, attempt - 1),
      20000
    );

    console.log(`[GEMINI] Waiting ${delay}ms before retry`);
    await sleep(delay);
  }

  throw new Error(lastError);
}

// HEALTH CHECK
app.get('/', (req, res) => {
  res.json({
    app: 'Karmesh AutoTube',
    ok: true,
    uploadSystem: 'Resumable'
  });
});

// GOOGLE LOGIN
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
      return res.status(400).send('Invalid Google authorization request');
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

// YOUTUBE STATUS
app.get('/api/youtube/status', async (req, res) => {
  const session = getSession(req);

  if (!session) {
    return res.json({ connected: false });
  }

  try {
    const result = await getYouTube(session).channels.list({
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

// AI CONTENT GENERATOR
app.post('/api/ai/generate', async (req, res) => {
  try {
    if (!getSession(req)) {
      return res.status(401).json({
        error: 'Connect your YouTube channel first.'
      });
    }

    const apiKey = getGeminiKey();

    if (!apiKey) {
      return res.status(500).json({
        error: 'Gemini API key is missing in Render.'
      });
    }

    const topic = String(req.body.topic || '').trim();
    const language = String(req.body.language || 'Hindi');
    const type = String(req.body.type || 'YouTube Shorts');

    if (!topic || topic.length > 1000) {
      return res.status(400).json({
        error: 'Enter a topic (maximum 1000 characters).'
      });
    }

    const prompt = `
Create YouTube metadata.

Topic: ${topic}
Format: ${type}
Language: ${language}

Return only JSON:
{
 "titles":["5 engaging titles"],
 "description":"Useful YouTube description",
 "tags":["15 relevant tags"],
 "hashtags":["10 hashtags"]
}

Do not invent facts. Hashtags must start with #.
`;

    const data = await callGeminiWithRetry(apiKey, {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.7
      }
    });

    const generatedText = data.candidates?.[0]?.content?.parts
      ?.map(part => part.text || '')
      .join('');

    const result = parseAIJSON(generatedText);

    res.json({ ok: true, ...result });

  } catch (error) {
    console.error('[AI ERROR]', error);

    res.status(error.status || 500).json({
      error: error.message || 'AI generation failed.'
    });
  }
});

// AI VIDEO ANALYZER WITH AUTOMATIC RETRY
app.post(
  '/api/ai/analyze',
  (req, res, next) => {
    if (!getSession(req)) {
      return res.status(401).json({
        error: 'Connect your YouTube channel first.'
      });
    }
    next();
  },
  (req, res, next) => {
    upload.single('video')(req, res, error => {
      if (error) {
        return res.status(400).json({
          error: 'Video receiving failed: ' + error.message
        });
      }
      next();
    });
  },
  async (req, res) => {
    const filePath = req.file?.path;

    try {
      if (!req.file) {
        return res.status(400).json({
          error: 'Please select a video.'
        });
      }

      const apiKey = getGeminiKey();

      if (!apiKey) {
        return res.status(500).json({
          error: 'Gemini API key is missing.'
        });
      }

      const prompt = `
Analyze this video carefully, including visible content and audio.

Language: ${req.body.language || 'Hindi'}
Format: ${req.body.type || 'YouTube Shorts'}

Do not invent facts.

Return only JSON:
{
 "summary":"What happens in the video",
 "titles":["5 accurate titles"],
 "description":"YouTube description",
 "tags":["15 relevant tags"],
 "hashtags":["10 hashtags beginning with #"]
}
`;

      const videoBuffer = fs.readFileSync(filePath);

      const data = await callGeminiWithRetry(apiKey, {
        contents: [{
          parts: [
            {
              inline_data: {
                mime_type: req.file.mimetype,
                data: videoBuffer.toString('base64')
              }
            },
            { text: prompt }
          ]
        }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.5
        }
      });

      const generatedText = data.candidates?.[0]?.content?.parts
        ?.map(part => part.text || '')
        .join('');

      if (!generatedText) {
        return res.status(502).json({
          error: 'Gemini returned an empty analysis. Please try again.'
        });
      }

      const result = parseAIJSON(generatedText);

      res.json({
        ok: true,
        summary: result.summary || '',
        titles: result.titles || [],
        description: result.description || '',
        tags: result.tags || [],
        hashtags: result.hashtags || []
      });

    } catch (error) {
      console.error('[ANALYZER ERROR]', error);

      res.status(error.status || 500).json({
        error: error.message || 'Video analysis failed.'
      });
    } finally {
      removeTempFile(filePath);
    }
  }
);

// START RESUMABLE UPLOAD
app.post('/api/youtube/upload/start', (req, res) => {
  const session = getSession(req);

  if (!session) {
    return res.status(401).json({
      error: 'YouTube session missing. Connect again.'
    });
  }

  const size = Number(req.body.size);
  const title = String(req.body.title || '').trim();

  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_VIDEO_SIZE) {
    return res.status(400).json({
      error: 'Invalid video size. Maximum size is 256 MB.'
    });
  }

  if (!title) {
    return res.status(400).json({
      error: 'Video title is required.'
    });
  }

  const uploadId = crypto.randomBytes(24).toString('hex');
  const filePath = path.join(uploadDir, uploadId + '.upload');

  fs.closeSync(fs.openSync(filePath, 'w'));

  resumableUploads.set(uploadId, {
    sessionId: req.get('x-autotube-session'),
    filePath,
    size,
    received: 0,
    title: title.slice(0, 100),
    description: String(req.body.description || ''),
    tags: String(req.body.tags || ''),
    privacyStatus: ['private', 'unlisted', 'public']
      .includes(req.body.privacyStatus)
      ? req.body.privacyStatus
      : 'private',
    busy: false,
    createdAt: Date.now()
  });

  console.log('[RESUME] Upload started:', uploadId, 'Size:', size);

  res.json({
    ok: true,
    uploadId,
    chunkSize: CHUNK_SIZE,
    received: 0
  });
});

// UPLOAD ONE DATA CHUNK
app.post(
  '/api/youtube/upload/chunk/:uploadId',
  express.raw({
    type: 'application/octet-stream',
    limit: '6mb'
  }),
  async (req, res) => {
    const sessionId = req.get('x-autotube-session');
    const item = resumableUploads.get(req.params.uploadId);

    if (!item || item.sessionId !== sessionId || !getSession(req)) {
      return res.status(404).json({
        error: 'Upload session not found. Start again.'
      });
    }

    if (item.busy) {
      return res.status(409).json({
        error: 'Another chunk is being processed. Retry shortly.',
        received: item.received
      });
    }

    const offset = Number(req.get('x-upload-offset'));

    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(400).json({
        error: 'Empty video chunk.'
      });
    }

    if (offset !== item.received) {
      return res.status(409).json({
        error: 'Upload offset mismatch.',
        received: item.received
      });
    }

    if (req.body.length > CHUNK_SIZE ||
        item.received + req.body.length > item.size) {
      return res.status(400).json({
        error: 'Invalid chunk size.'
      });
    }

    item.busy = true;

    try {
      await fs.promises.appendFile(item.filePath, req.body);
      item.received += req.body.length;

      res.json({
        ok: true,
        received: item.received,
        total: item.size,
        percent: Math.round(item.received / item.size * 100)
      });

    } catch (error) {
      console.error('[RESUME CHUNK ERROR]', error);

      res.status(500).json({
        error: 'Could not save video chunk.'
      });
    } finally {
      item.busy = false;
    }
  }
);

// CHECK RESUMABLE UPLOAD PROGRESS
app.get('/api/youtube/upload/:uploadId/status', (req, res) => {
  const item = resumableUploads.get(req.params.uploadId);

  if (!item ||
      item.sessionId !== req.get('x-autotube-session') ||
      !getSession(req)) {
    return res.status(404).json({
      error: 'Upload session not found.'
    });
  }

  res.json({
    ok: true,
    received: item.received,
    total: item.size,
    complete: item.received === item.size
  });
});

// FINISH AND SEND VIDEO TO YOUTUBE
app.post('/api/youtube/upload/:uploadId/finish', async (req, res) => {
  const item = resumableUploads.get(req.params.uploadId);
  const session = getSession(req);

  if (!item ||
      !session ||
      item.sessionId !== req.get('x-autotube-session')) {
    return res.status(404).json({
      error: 'Upload session not found.'
    });
  }

  if (item.busy) {
    return res.status(409).json({
      error: 'Upload is already processing.'
    });
  }

  if (item.received !== item.size) {
    return res.status(409).json({
      error: 'Video is not completely received.',
      received: item.received,
      total: item.size
    });
  }

  item.busy = true;

  try {
    console.log('[RESUME] Sending complete video to YouTube');

    const tags = item.tags
      .split(',')
      .map(tag => tag.trim())
      .filter(Boolean);

    const result = await getYouTube(session).videos.insert({
      part: ['snippet', 'status'],
      requestBody: {
        snippet: {
          title: item.title,
          description: item.description,
          tags,
          categoryId: '22'
        },
        status: {
          privacyStatus: item.privacyStatus
        }
      },
      media: {
        body: fs.createReadStream(item.filePath),
        mimeType: 'video/mp4'
      }
    });

    session.tokens = oauth.credentials;

    console.log('[RESUME] YOUTUBE UPLOAD SUCCESS:', result.data.id);

    res.json({
      ok: true,
      videoId: result.data.id,
      url: 'https://www.youtube.com/watch?v=' + result.data.id
    });

    resumableUploads.delete(req.params.uploadId);
    removeTempFile(item.filePath);

  } catch (error) {
    console.error('[RESUME YOUTUBE ERROR]', error.message);

    res.status(500).json({
      error: error.response?.data?.error?.message ||
        error.message ||
        'YouTube upload failed.'
    });

  } finally {
    item.busy = false;
  }
});

// CANCEL UPLOAD
app.post('/api/youtube/upload/:uploadId/cancel', (req, res) => {
  const item = resumableUploads.get(req.params.uploadId);

  if (!item ||
      item.sessionId !== req.get('x-autotube-session')) {
    return res.status(404).json({ error: 'Upload session not found.' });
  }

  if (item.busy) {
    return res.status(409).json({
      error: 'Upload is currently processing.'
    });
  }

  resumableUploads.delete(req.params.uploadId);
  removeTempFile(item.filePath);

  res.json({ ok: true });
});

// KEEP OLD UPLOAD ROUTE AVAILABLE
app.post(
  '/api/youtube/upload',
  (req, res, next) => {
    upload.single('video')(req, res, error => {
      if (error) {
        return res.status(400).json({
          error: error.message
        });
      }
      next();
    });
  },
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({
        error: 'Video file required.'
      });
    }

    const session = getSession(req);

    if (!session) {
      removeTempFile(req.file.path);
      return res.status(401).json({
        error: 'YouTube session missing.'
      });
    }

    try {
      const tags = String(req.body.tags || '')
        .split(',')
        .map(tag => tag.trim())
        .filter(Boolean);

      const result = await getYouTube(session).videos.insert({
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
        url: 'https://www.youtube.com/watch?v=' + result.data.id
      });

    } catch (error) {
      console.error('[OLD UPLOAD ERROR]', error.message);

      res.status(500).json({
        error: error.message || 'YouTube upload failed.'
      });

    } finally {
      removeTempFile(req.file.path);
    }
  }
);

// SERVER
const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log('Karmesh AutoTube backend running on port ' + PORT);
});
