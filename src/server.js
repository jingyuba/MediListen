import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  getPublicSettings,
  loadSettings,
  ROOT_DIR,
  saveSettings,
  SERVER_HOST,
  SERVER_PORT,
} from './config.js';
import {
  copyToClipboard,
  getEmrPlatformCapabilities,
  insertIntoEmr,
  tabFillSoapIntoEmr,
} from './emrInsert.js';
import { formatSoapForEmr, SPECIALTIES } from './prompts.js';
import {
  checkProviderHealth,
  processConsultationAudio,
  processConsultationText,
} from './providers.js';
import {
  clearAllSessions,
  createSession,
  deleteSession,
  getSession,
  listSessions,
  updateSession,
} from './storage.js';

const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const MAX_AUDIO_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_JSON_BYTES = 2 * 1024 * 1024; // 2 MB

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { error: message });
}

function readBodyBuffer(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error(`Request body exceeded maximum size of ${Math.round(maxBytes / 1024 / 1024)} MB.`));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const buf = await readBodyBuffer(req, MAX_JSON_BYTES);
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw new Error('Invalid JSON request body.');
  }
}

function decodeHeaderValue(val) {
  if (!val) return '';
  try {
    return decodeURIComponent(String(val));
  } catch {
    return String(val);
  }
}

function serveStaticFile(reqPath, res) {
  let cleanPath = reqPath === '/' ? '/index.html' : reqPath;
  cleanPath = path.normalize(cleanPath).replace(/^(\.\.(\/|\\|$))+/, '');
  const filePath = path.join(PUBLIC_DIR, cleanPath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(filePath).pipe(res);
}

export function createAppServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();

    try {
      // --- API Routes ---
      if (pathname === '/api/health' && method === 'GET') {
        const settings = loadSettings();
        const providerHealth = await checkProviderHealth(settings);
        return sendJson(res, 200, {
          ok: true,
          version: '1.0.0',
          platform: getEmrPlatformCapabilities(),
          specialties: Object.values(SPECIALTIES),
          providers: providerHealth,
        });
      }

      if (pathname === '/api/settings' && method === 'GET') {
        return sendJson(res, 200, { settings: getPublicSettings() });
      }

      if (pathname === '/api/settings' && method === 'POST') {
        const body = await readJsonBody(req);
        const saved = saveSettings(body);
        return sendJson(res, 200, { settings: getPublicSettings(saved) });
      }

      if (pathname === '/api/transcribe' && method === 'POST') {
        const audioBuffer = await readBodyBuffer(req, MAX_AUDIO_BYTES);
        const settings = loadSettings();
        const overrideMode = decodeHeaderValue(req.headers['x-provider-mode']);
        const overrideSpecialty = decodeHeaderValue(req.headers['x-specialty']);
        const patientLabel = decodeHeaderValue(req.headers['x-patient-label']);
        const extraContext = decodeHeaderValue(req.headers['x-extra-context']);
        const durationSeconds = Number(req.headers['x-duration-seconds'] || 0);
        const mimeType = req.headers['content-type'] || 'audio/wav';

        const effectiveSettings = {
          ...settings,
          mode: overrideMode || settings.mode,
          specialty: overrideSpecialty || settings.specialty,
        };

        if (audioBuffer.length < 100 && effectiveSettings.mode !== 'demo') {
          return sendError(res, 400, 'Audio recording is empty or too short. Please record audio and try again.');
        }

        const result = await processConsultationAudio({
          audioBuffer,
          mimeType,
          settings: effectiveSettings,
          extraContext,
        });

        const sessionPayload = {
          ...result,
          patientLabel: patientLabel || undefined,
          specialty: effectiveSettings.specialty,
          durationSeconds,
        };

        const session = effectiveSettings.keepHistory
          ? createSession(sessionPayload)
          : {
              id: `ephemeral-${Date.now()}`,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              ...sessionPayload,
            };

        return sendJson(res, 200, { session });
      }

      if (pathname === '/api/generate-soap' && method === 'POST') {
        const body = await readJsonBody(req);
        const settings = loadSettings();
        const effectiveSettings = {
          ...settings,
          mode: body.providerMode || settings.mode,
          specialty: body.specialty || settings.specialty,
        };

        const result = await processConsultationText({
          rawTranscript: body.rawTranscript || '',
          settings: effectiveSettings,
          extraContext: body.extraContext || '',
        });

        let session;
        if (body.sessionId && effectiveSettings.keepHistory) {
          session =
            updateSession(body.sessionId, {
              ...result,
              specialty: effectiveSettings.specialty,
              patientLabel: body.patientLabel || undefined,
            }) ||
            createSession({
              ...result,
              specialty: effectiveSettings.specialty,
              patientLabel: body.patientLabel || undefined,
            });
        } else if (effectiveSettings.keepHistory) {
          session = createSession({
            ...result,
            specialty: effectiveSettings.specialty,
            patientLabel: body.patientLabel || undefined,
          });
        } else {
          session = {
            id: `ephemeral-${Date.now()}`,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            ...result,
            specialty: effectiveSettings.specialty,
            patientLabel: body.patientLabel || 'Ephemeral Consultation',
          };
        }

        return sendJson(res, 200, { session });
      }

      if (pathname === '/api/sessions' && method === 'GET') {
        return sendJson(res, 200, { sessions: listSessions() });
      }

      if (pathname === '/api/sessions' && method === 'DELETE') {
        clearAllSessions();
        return sendJson(res, 200, { ok: true });
      }

      const sessionMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
      if (sessionMatch) {
        const sessionId = decodeURIComponent(sessionMatch[1]);
        if (method === 'GET') {
          const session = getSession(sessionId);
          if (!session) return sendError(res, 404, 'Session not found.');
          return sendJson(res, 200, { session });
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req);
          const updated = updateSession(sessionId, body);
          if (!updated) return sendError(res, 404, 'Session not found.');
          return sendJson(res, 200, { session: updated });
        }
        if (method === 'DELETE') {
          const deleted = deleteSession(sessionId);
          if (!deleted) return sendError(res, 404, 'Session not found.');
          return sendJson(res, 200, { ok: true });
        }
      }

      if (pathname === '/api/emr/copy' && method === 'POST') {
        const body = await readJsonBody(req);
        const settings = loadSettings();
        const text =
          typeof body.text === 'string'
            ? body.text
            : formatSoapForEmr(body.soap, body.format || settings.emrFormat);
        const result = await copyToClipboard(text);
        return sendJson(res, 200, { ok: true, ...result, length: text.length });
      }

      if (pathname === '/api/emr/insert' && method === 'POST') {
        const body = await readJsonBody(req);
        const settings = loadSettings();
        const text =
          typeof body.text === 'string'
            ? body.text
            : formatSoapForEmr(body.soap, body.format || settings.emrFormat);
        const result = await insertIntoEmr(text, {
          method: body.method || settings.emrInsertMethod || 'paste',
          delaySeconds: body.delaySeconds ?? settings.emrDelaySeconds ?? 3,
        });
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/emr/tab-fill' && method === 'POST') {
        const body = await readJsonBody(req);
        const settings = loadSettings();
        const result = await tabFillSoapIntoEmr(body.soap, {
          method: body.method || settings.emrInsertMethod || 'paste',
          delaySeconds: body.delaySeconds ?? settings.emrDelaySeconds ?? 3,
          tabDelayMs: body.tabDelayMs ?? settings.emrTabDelimiterDelayMs ?? 250,
          fields: body.fields,
        });
        return sendJson(res, 200, result);
      }

      if (pathname.startsWith('/api/')) {
        return sendError(res, 404, `Unknown API endpoint: ${method} ${pathname}`);
      }

      // --- Static Web UI ---
      return serveStaticFile(pathname, res);
    } catch (err) {
      console.error(`[MediListen] ${method} ${pathname} error:`, err);
      return sendError(res, 500, err.message || 'Internal server error.');
    }
  });
}

// Start server only when executed directly
const isMain =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const server = createAppServer();
  server.listen(SERVER_PORT, SERVER_HOST, () => {
    const url = `http://${SERVER_HOST}:${SERVER_PORT}`;
    console.log(`\n🩺 MediListen is running at ${url}`);
    console.log(`   Platform: ${process.platform} (${process.arch})`);
    console.log(`   Press Ctrl+C to stop.\n`);
  });
}
