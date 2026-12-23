import assert from 'node:assert/strict';
import test from 'node:test';
import {
  escapeAppleScriptString,
  escapeWindowsSendKeys,
  getEmrPlatformCapabilities,
} from '../src/emrInsert.js';
import {
  buildClinicalSystemPrompt,
  formatSoapForEmr,
  parseModelJsonResponse,
} from '../src/prompts.js';

test('parseModelJsonResponse extracts JSON even inside markdown fences', () => {
  const raw = '```json\n' + JSON.stringify({
    chiefComplaint: 'Fever and cough for 3 days',
    detectedLanguages: ['Mandarin', 'Taiwanese Hokkien'],
    transcript: [
      { speaker: 'Doctor', text: 'How long have you had this cough?' },
      { speaker: 'Patient', text: 'Three days, with phlegm.' },
    ],
    soap: {
      subjective: ['3-day productive cough', 'Low-grade fever'],
      objective: 'Temp 38.1 C',
      assessment: 'Acute URI',
      plan: 'Symptomatic therapy and hydration',
    },
    icdSuggestions: [{ code: 'J06.9', description: 'Acute URI' }],
    warnings: [],
  }) + '\n```';

  const parsed = parseModelJsonResponse(raw);
  assert.equal(parsed.chiefComplaint, 'Fever and cough for 3 days');
  assert.equal(parsed.transcript.length, 2);
  assert.equal(parsed.transcript[0].speaker, 'Doctor');
  assert.match(parsed.soap.subjective, /- 3-day productive cough/);
  assert.equal(parsed.soap.objective, 'Temp 38.1 C');
  assert.equal(parsed.icdSuggestions[0].code, 'J06.9');
});

test('formatSoapForEmr supports standard, bracketed, and compact formats', () => {
  const soap = {
    subjective: 'Chest tightness',
    objective: 'BP 130/80',
    assessment: 'GERD',
    plan: 'PPI daily',
  };

  assert.match(formatSoapForEmr(soap, 'standard'), /^Subjective:\nChest tightness/);
  assert.match(formatSoapForEmr(soap, 'bracketed'), /^\[S\]\nChest tightness/);
  assert.match(formatSoapForEmr(soap, 'compact'), /^S: Chest tightness\nO: BP 130\/80/);
});

test('buildClinicalSystemPrompt includes specialty, Taiwanese Hokkien guidance, and custom glossary', () => {
  const prompt = buildClinicalSystemPrompt({
    specialty: 'pediatrics',
    spokenLanguages: ['zh-TW', 'nan-TW', 'en'],
    customGlossary: '利他能 = Ritalin',
  });
  assert.match(prompt, /Pediatrics/);
  assert.match(prompt, /Taiwanese Hokkien/);
  assert.match(prompt, /利他能 = Ritalin/);
  assert.match(prompt, /NEVER invent/);
});

test('EMR string escaping handles macOS AppleScript and Windows SendKeys safely', () => {
  assert.equal(escapeAppleScriptString('Pt says "dizzy" \\ weak'), 'Pt says \\"dizzy\\" \\\\ weak');
  assert.equal(escapeWindowsSendKeys('BP 120/80 (sitting) +2% ^v'), 'BP 120/80 {(}sitting{)} {+}2{%} {^}v');

  const macCap = getEmrPlatformCapabilities('darwin');
  assert.equal(macCap.pasteShortcut, 'Cmd+V');
  const winCap = getEmrPlatformCapabilities('win32');
  assert.equal(winCap.pasteShortcut, 'Ctrl+V');
});
