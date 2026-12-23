import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');
const ENV_PATH = path.join(ROOT_DIR, '.env');

function loadDotEnv() {
  if (!fs.existsSync(ENV_PATH)) return;
  const content = fs.readFileSync(ENV_PATH, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

export function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

export function getDefaultSettings() {
  return {
    mode: process.env.MEDILISTEN_MODE || 'gemini', // 'gemini' | 'openai' | 'local' | 'demo'
    specialty: 'general',
    spokenLanguages: ['zh-TW', 'nan-TW', 'en'], // Mandarin, Taiwanese Hokkien, English
    customGlossary: '',
    customInstructions: '',
    emrFormat: 'standard', // 'standard' | 'bracketed' | 'compact'
    emrInsertMethod: 'paste', // 'paste' | 'type'
    emrDelaySeconds: 3,
    emrTabDelimiterDelayMs: 250,
    includeIcdSuggestions: true,
    keepHistory: true,

    // Cloud: Google Gemini
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',

    // Cloud: OpenAI / OpenAI-compatible
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    openaiBaseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    openaiSttModel: process.env.OPENAI_STT_MODEL || 'whisper-1',
    openaiLlmModel: process.env.OPENAI_LLM_MODEL || 'gpt-4o-mini',

    // Local Offline Mode
    localWhisperBackend: process.env.LOCAL_WHISPER_BACKEND || 'http', // 'http' | 'python'
    localWhisperUrl: process.env.LOCAL_WHISPER_URL || 'http://127.0.0.1:8080/inference',
    localWhisperModel: process.env.LOCAL_WHISPER_MODEL || 'large-v3',
    localLlmUrl: process.env.LOCAL_LLM_URL || 'http://127.0.0.1:11434',
    localLlmModel: process.env.LOCAL_LLM_MODEL || 'qwen2.5:7b',
    localLlmFormat: 'ollama', // 'ollama' | 'openai' (for LM Studio / vLLM)
  };
}

export function loadSettings() {
  ensureDataDir();
  const defaults = getDefaultSettings();
  if (!fs.existsSync(SETTINGS_PATH)) {
    return defaults;
  }
  try {
    const saved = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
    return { ...defaults, ...saved };
  } catch {
    return defaults;
  }
}

export function saveSettings(partial) {
  ensureDataDir();
  const current = loadSettings();
  const updated = { ...current };

  for (const [key, value] of Object.entries(partial || {})) {
    if (value === undefined) continue;
    // Preserve existing API keys if the client sends the masked placeholder
    if ((key === 'geminiApiKey' || key === 'openaiApiKey') && value === '__KEEP__') {
      continue;
    }
    updated[key] = value;
  }

  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(updated, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  return updated;
}

export function getPublicSettings(settings = loadSettings()) {
  return {
    ...settings,
    geminiApiKey: settings.geminiApiKey ? '__KEEP__' : '',
    hasGeminiApiKey: Boolean(settings.geminiApiKey),
    openaiApiKey: settings.openaiApiKey ? '__KEEP__' : '',
    hasOpenaiApiKey: Boolean(settings.openaiApiKey),
  };
}

export const SERVER_HOST = process.env.HOST || '127.0.0.1';
export const SERVER_PORT = Number(process.env.PORT || 8765);
