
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

app.use(express.json({ limit: '1mb' }));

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

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash';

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

function removeTempFile(path) {
  if (path) {
    fs.unlink(path, () => {});
  }
}

app.get('/', (req, res) => {
  res.json({
    app: 'Karmesh AutoTube',
    ok: true
  });
});

// GOOGLE YOUTUBE LOGIN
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

// YOUTUBE CONNECTION STATUS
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

// AI CONTENT GENERATOR
app.post('/api/ai/generate', async (req, res) => {
  try {
    const session = getSession(req);

    if (!session) {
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
    const language = String(req.body.language || 'Hindi').trim();
    const type = String(req.body.type || 'YouTube Shorts').trim();

    if (!topic || topic.length > 1000) {
      return res.status(400).json({
        error: 'Enter a topic (maximum 1000 characters).'
      });
    }

    console.log('[AI] Generating content for:', topic);

    const prompt = `
You are an expert YouTube SEO content assistant.

Create YouTube metadata for this video.

Video topic: ${topic}
Video format: ${type}
Output language: ${language}

Return ONLY valid JSON with exactly these fields:
{
  "titles": ["5 different engaging titles"],
  "description": "A useful YouTube description",
  "tags": ["15 relevant search tags"],
  "hashtags": ["10 relevant hashtags"]
}

Rules:
- Titles must be accurate and not misleading.
- Description should be natural and useful.
- Tags must be relevant to the topic.
- Hashtags must begin with #.
- Do not invent facts about the video.
- Do not include markdown fences.
`;

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify({
          contents: [{
            parts: [{ text: prompt }]
          }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.7
          }
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error('[GEMINI ERROR]', data);

      return res.status(response.status).json({
        error: data.error?.message || 'Gemini API request failed.'
      });
    }

    const generatedText = data.candidates?.[0]?.content?.parts
      ?.map(part => part.text || '')
      .join('');

    if (!generatedText) {
      return res.status(500).json({
        error: 'Gemini returned an empty response.'
      });
    }

    const result = parseAIJSON(generatedText);

    console.log('[AI] Content generated successfully');

    res.json({
      ok: true,
      ...result
    });

  } catch (error) {
    console.error('[AI GENERATION ERROR]', error);

    res.status(500).json({
      error: error.message || 'AI generation failed.'
    });
  }
});

// AI VIDEO ANALYZER
app.post(
  '/api/ai/analyze',
  (req, res, next) => {
    const session = getSession(req);

    if (!session) {
      return res.status(401).json({
        error: 'Connect your YouTube channel first.'
      });
    }

    next();
  },
  (req, res, next) => {
    upload.single('video')(req, res, error => {
      if (error) {
        console.error('[ANALYZER UPLOAD ERROR]', error.message);

        return res.status(400).json({
          error: 'Video receiving failed: ' + error.message
        });
      }

      next();
    });
  },
  async (req, res) => {
    let tempPath = req.file?.path;

    try {
      if (!req.file) {
        return res.status(400).json({
          error: 'Please select a video first.'
        });
      }

      const apiKey = getGeminiKey();

      if (!apiKey) {
        return res.status(500).json({
          error: 'Gemini API key is missing in Render.'
        });
      }

      const mimeType = req.file.mimetype;

      const supportedTypes = [
        'video/mp4',
        'video/quicktime',
        'video/webm',
        'video/mpeg',
        'video/x-msvideo',
        'video/x-flv',
        'video/3gpp',
        'video/x-ms-wmv'
      ];

      if (!supportedTypes.includes(mimeType)) {
        return res.status(400).json({
          error: 'Unsupported video format. Please select MP4, MOV or WEBM.'
        });
      }

      console.log('[ANALYZER] Video received:', req.file.originalname);
      console.log('[ANALYZER] Video size:', req.file.size);

      const language = String(req.body.language || 'Hindi');
      const type = String(req.body.type || 'YouTube Shorts');

      const videoBuffer = fs.readFileSync(tempPath);
      const base64Video = videoBuffer.toString('base64');

      const prompt = `
You are an expert YouTube video content analyst and SEO assistant.

Watch and understand the uploaded video carefully, including its visual content and audio when available.

Output language: ${language}
Video type: ${type}

Analyze only what is actually visible or audible.
Do not invent people, places, events, dialogues or facts.

Return ONLY valid JSON with exactly these fields:

{
  "summary": "Explain what happens in the video in the requested language.",
  "titles": [
    "5 accurate and engaging YouTube titles"
  ],
  "description": "A natural YouTube description based on the actual video.",
  "tags": [
    "15 relevant YouTube search tags"
  ],
  "hashtags": [
    "10 relevant hashtags beginning with #"
  ]
}

Rules:
- Titles must match the actual video.
- Do not make false claims or promises.
- Description should be useful and engaging.
- Tags should be relevant.
- Hashtags must begin with #.
- Return valid JSON only.
- Do not include Markdown code fences.
`;

      console.log('[ANALYZER] Sending video to Gemini');

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey
          },
          body: JSON.stringify({
            contents: [{
              parts: [
                {
                  inline_data: {
                    mime_type: mimeType,
                    data: base64Video
                  }
                },
                {
                  text: prompt
                }
              ]
            }],
            generationConfig: {
              responseMimeType: 'application/json',
              temperature: 0.5
            }
          })
        }
      );

      const data = await response.json();

      if (!response.ok) {
        console.error('[ANALYZER GEMINI ERROR]', data);

        return res.status(response.status).json({
          error: data.error?.message || 'Gemini video analysis failed.'
        });
      }

      const generatedText = data.candidates?.[0]?.content?.parts
        ?.map(part => part.text || '')
        .join('');

      if (!generatedText) {
        return res.status(500).json({
          error: 'Gemini returned an empty video analysis.'
        });
      }

      const result = parseAIJSON(generatedText);

      console.log('[ANALYZER] Video analysis completed successfully');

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

      res.status(500).json({
        error: error.message || 'Video analysis failed.'
      });

    } finally {
      removeTempFile(tempPath);
    }
  }
);

// YOUTUBE VIDEO UPLOAD
app.post(
  '/api/youtube/upload',
  (req, res, next) => {
    console.log('[UPLOAD 1] Upload request received');
    console.log(
      '[UPLOAD 2] Content length:',
      req.headers['content-length'] || 'unknown'
    );
    next();
  },
  (req, res, next) => {
    upload.single('video')(req, res, error => {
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
      return res.status(400).json({
        error: 'Video file required'
      });
    }

    const session = getSession(req);

    if (!session) {
      removeTempFile(req.file.path);

      return res.status(401).json({
        error: 'YouTube session missing. Connect again.'
      });
    }

    try {
      oauth.setCredentials(session.tokens);

      console.log('[UPLOAD 4] Video received:', req.file.originalname);
      console.log('[UPLOAD 5] Sending video to YouTube');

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

      console.log('[UPLOAD 6] YOUTUBE UPLOAD SUCCESS');
      console.log('[UPLOAD VIDEO ID]', result.data.id);

      res.json({
        ok: true,
        videoId: result.data.id,
        url: 'https://www.youtube.com/watch?v=' + result.data.id
      });

    } catch (error) {
      console.error('[UPLOAD YOUTUBE ERROR]', error.message);

      res.status(500).json({
        error: error.response?.data?.error?.message ||
          error.message ||
          'YouTube upload failed'
      });

    } finally {
      removeTempFile(req.file.path);
      console.log('[UPLOAD 7] Temporary file cleanup completed');
    }
  }
);

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log('Karmesh AutoTube backend running on port ' + PORT);
});
