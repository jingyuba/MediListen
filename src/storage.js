import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, ensureDataDir } from './config.js';

const SESSIONS_PATH = path.join(DATA_DIR, 'sessions.json');
const MAX_SESSIONS = 200;

function readAllSessions() {
  ensureDataDir();
  if (!fs.existsSync(SESSIONS_PATH)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(SESSIONS_PATH, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function writeAllSessions(sessions) {
  ensureDataDir();
  fs.writeFileSync(SESSIONS_PATH, JSON.stringify(sessions.slice(0, MAX_SESSIONS), null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

export function listSessions() {
  return readAllSessions().map((s) => ({
    id: s.id,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    patientLabel: s.patientLabel,
    chiefComplaint: s.chiefComplaint,
    specialty: s.specialty,
    providerMode: s.providerMode,
    durationSeconds: s.durationSeconds,
  }));
}

export function getSession(id) {
  return readAllSessions().find((s) => s.id === id) || null;
}

export function createSession(payload) {
  const now = new Date().toISOString();
  const session = {
    id: crypto.randomUUID(),
    createdAt: now,
    updatedAt: now,
    patientLabel: payload.patientLabel || `Consultation ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`,
    chiefComplaint: payload.chiefComplaint || '',
    specialty: payload.specialty || 'general',
    providerMode: payload.providerMode || 'unknown',
    providerDetail: payload.providerDetail || '',
    durationSeconds: Number(payload.durationSeconds || 0),
    detectedLanguages: payload.detectedLanguages || [],
    rawTranscript: payload.rawTranscript || '',
    transcript: Array.isArray(payload.transcript) ? payload.transcript : [],
    soap: {
      subjective: payload.soap?.subjective || '',
      objective: payload.soap?.objective || '',
      assessment: payload.soap?.assessment || '',
      plan: payload.soap?.plan || '',
    },
    icdSuggestions: Array.isArray(payload.icdSuggestions) ? payload.icdSuggestions : [],
    warnings: Array.isArray(payload.warnings) ? payload.warnings : [],
  };

  const sessions = readAllSessions();
  sessions.unshift(session);
  writeAllSessions(sessions);
  return session;
}

export function updateSession(id, patch) {
  const sessions = readAllSessions();
  const idx = sessions.findIndex((s) => s.id === id);
  if (idx === -1) return null;

  const existing = sessions[idx];
  const updated = {
    ...existing,
    ...patch,
    id: existing.id,
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString(),
    soap: patch.soap ? { ...existing.soap, ...patch.soap } : existing.soap,
  };
  sessions[idx] = updated;
  writeAllSessions(sessions);
  return updated;
}

export function deleteSession(id) {
  const sessions = readAllSessions();
  const filtered = sessions.filter((s) => s.id !== id);
  if (filtered.length === sessions.length) return false;
  writeAllSessions(filtered);
  return true;
}

export function clearAllSessions() {
  writeAllSessions([]);
  return true;
}
