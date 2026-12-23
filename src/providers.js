import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ROOT_DIR } from './config.js';
import {
  buildAudioDirectUserPrompt,
  buildClinicalSystemPrompt,
  buildTranscriptToSoapUserPrompt,
  parseModelJsonResponse,
} from './prompts.js';

const execFileAsync = promisify(execFile);

const INLINE_GEMINI_LIMIT_BYTES = 15 * 1024 * 1024; // 15 MB

function sanitizeMimeType(mimeType = 'audio/wav') {
  const clean = String(mimeType).split(';')[0].trim().toLowerCase();
  if (!clean || clean === 'application/octet-stream') return 'audio/wav';
  return clean;
}

function extensionForMime(mimeType = 'audio/wav') {
  const clean = sanitizeMimeType(mimeType);
  if (clean.includes('webm')) return 'webm';
  if (clean.includes('mpeg') || clean.includes('mp3')) return 'mp3';
  if (clean.includes('mp4') || clean.includes('m4a')) return 'm4a';
  if (clean.includes('ogg')) return 'ogg';
  if (clean.includes('flac')) return 'flac';
  return 'wav';
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 120000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// 1. Google Gemini Provider (Native Audio -> English Transcript + SOAP)
// ---------------------------------------------------------------------------
async function uploadAudioToGeminiFiles(audioBuffer, mimeType, apiKey) {
  const startUrl = `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${encodeURIComponent(apiKey)}`;
  const startRes = await fetchWithTimeout(
    startUrl,
    {
      method: 'POST',
      headers: {
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(audioBuffer.length),
        'X-Goog-Upload-Header-Content-Type': mimeType,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ file: { display_name: `medilisten-${Date.now()}` } }),
    },
    60000
  );

  if (!startRes.ok) {
    const errText = await startRes.text();
    throw new Error(`Gemini File API init failed (${startRes.status}): ${errText}`);
  }

  const uploadUrl = startRes.headers.get('x-goog-upload-url');
  if (!uploadUrl) {
    throw new Error('Gemini File API did not return an upload URL.');
  }

  const uploadRes = await fetchWithTimeout(
    uploadUrl,
    {
      method: 'POST',
      headers: {
        'Content-Length': String(audioBuffer.length),
        'X-Goog-Upload-Offset': '0',
        'X-Goog-Upload-Command': 'upload, finalize',
      },
      body: audioBuffer,
    },
    180000
  );

  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error(`Gemini File upload failed (${uploadRes.status}): ${errText}`);
  }

  const data = await uploadRes.json();
  return { uri: data.file?.uri, name: data.file?.name };
}

async function deleteGeminiFile(fileName, apiKey) {
  if (!fileName) return;
  try {
    await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/${fileName}?key=${encodeURIComponent(apiKey)}`,
      { method: 'DELETE' },
      10000
    );
  } catch {
    // Best-effort cleanup for patient privacy
  }
}

async function processWithGeminiAudio(audioBuffer, mimeType, settings, extraContext = '') {
  const apiKey = settings.geminiApiKey?.trim();
  if (!apiKey) {
    throw new Error('Gemini API key is not configured. Please enter your Gemini API key in Settings, or switch to Local Offline / Demo mode.');
  }

  const model = settings.geminiModel || 'gemini-2.5-flash';
  const cleanMime = sanitizeMimeType(mimeType);
  const systemPrompt = buildClinicalSystemPrompt(settings);
  const userPrompt = buildAudioDirectUserPrompt(extraContext);

  let uploadedFile = null;
  let audioPart;

  try {
    if (audioBuffer.length <= INLINE_GEMINI_LIMIT_BYTES) {
      audioPart = {
        inlineData: {
          mimeType: cleanMime,
          data: audioBuffer.toString('base64'),
        },
      };
    } else {
      uploadedFile = await uploadAudioToGeminiFiles(audioBuffer, cleanMime, apiKey);
      audioPart = {
        fileData: {
          mimeType: cleanMime,
          fileUri: uploadedFile.uri,
        },
      };
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [
            {
              role: 'user',
              parts: [audioPart, { text: userPrompt }],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
      },
      180000
    );

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Gemini API error (${res.status}): ${errText}`);
    }

    const payload = await res.json();
    const rawText = payload?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    const parsed = parseModelJsonResponse(rawText);

    return {
      ...parsed,
      rawTranscript: parsed.transcript.map((t) => `${t.speaker}: ${t.text}`).join('\n'),
      providerMode: 'gemini',
      providerDetail: `Google Gemini (${model})`,
    };
  } finally {
    if (uploadedFile?.name) {
      await deleteGeminiFile(uploadedFile.name, apiKey);
    }
  }
}

async function processWithGeminiText(rawTranscript, settings, extraContext = '') {
  const apiKey = settings.geminiApiKey?.trim();
  if (!apiKey) {
    throw new Error('Gemini API key is not configured.');
  }
  const model = settings.geminiModel || 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: buildClinicalSystemPrompt(settings) }] },
        contents: [
          {
            role: 'user',
            parts: [{ text: buildTranscriptToSoapUserPrompt(rawTranscript, extraContext) }],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
        },
      }),
    },
    120000
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${errText}`);
  }
  const payload = await res.json();
  const rawText = payload?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  const parsed = parseModelJsonResponse(rawText);

  return {
    ...parsed,
    rawTranscript,
    providerMode: 'gemini',
    providerDetail: `Google Gemini (${model})`,
  };
}

// ---------------------------------------------------------------------------
// 2. OpenAI / OpenAI-Compatible Cloud Provider
// ---------------------------------------------------------------------------
async function transcribeWithOpenAI(audioBuffer, mimeType, settings) {
  const apiKey = settings.openaiApiKey?.trim();
  if (!apiKey) {
    throw new Error('OpenAI API key is not configured. Please add it in Settings or switch provider mode.');
  }

  const baseUrl = (settings.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const sttModel = settings.openaiSttModel || 'whisper-1';
  const ext = extensionForMime(mimeType);

  const form = new FormData();
  form.append('file', new Blob([audioBuffer], { type: sanitizeMimeType(mimeType) }), `consultation.${ext}`);
  form.append('model', sttModel);
  form.append(
    'prompt',
    'Clinical doctor-patient consultation in Mandarin Chinese, Taiwanese Hokkien (台語), and English medical terminology (BP, HR, SpO2, GERD, URI, NSAID, HbA1c, CT, X-ray).'
  );

  const res = await fetchWithTimeout(
    `${baseUrl}/audio/transcriptions`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    },
    180000
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenAI Transcription error (${res.status}): ${errText}`);
  }

  const data = await res.json();
  return (data.text || '').trim();
}

async function generateSoapWithOpenAI(rawTranscript, settings, extraContext = '') {
  const apiKey = settings.openaiApiKey?.trim();
  const baseUrl = (settings.openaiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const llmModel = settings.openaiLlmModel || 'gpt-4o-mini';

  const res = await fetchWithTimeout(
    `${baseUrl}/chat/completions`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: llmModel,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: buildClinicalSystemPrompt(settings) },
          { role: 'user', content: buildTranscriptToSoapUserPrompt(rawTranscript, extraContext) },
        ],
      }),
    },
    120000
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenAI Chat error (${res.status}): ${errText}`);
  }

  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content || '';
  const parsed = parseModelJsonResponse(content);

  return {
    ...parsed,
    rawTranscript,
    providerMode: 'openai',
    providerDetail: `OpenAI (${settings.openaiSttModel || 'whisper-1'} + ${llmModel})`,
  };
}

async function processWithOpenAIAudio(audioBuffer, mimeType, settings, extraContext = '') {
  const rawTranscript = await transcribeWithOpenAI(audioBuffer, mimeType, settings);
  if (!rawTranscript) {
    throw new Error('No speech was detected in the recording.');
  }
  return generateSoapWithOpenAI(rawTranscript, settings, extraContext);
}

// ---------------------------------------------------------------------------
// 3. Local Offline Provider (Local Whisper + Ollama / LM Studio)
// ---------------------------------------------------------------------------
async function transcribeWithLocalWhisperHttp(audioBuffer, mimeType, settings) {
  const whisperUrl = (settings.localWhisperUrl || 'http://127.0.0.1:8080/inference').trim();
  const ext = extensionForMime(mimeType);
  const form = new FormData();
  form.append('file', new Blob([audioBuffer], { type: sanitizeMimeType(mimeType) }), `consultation.${ext}`);

  const isOpenAiCompat = whisperUrl.includes('/v1/audio/');
  if (isOpenAiCompat) {
    form.append('model', settings.localWhisperModel || 'large-v3');
    form.append('response_format', 'json');
  } else {
    // whisper.cpp server (/inference)
    form.append('temperature', '0.0');
    form.append('response_format', 'json');
  }

  let res;
  try {
    res = await fetchWithTimeout(whisperUrl, { method: 'POST', body: form }, 300000);
  } catch (err) {
    throw new Error(
      `Cannot connect to local Whisper server at ${whisperUrl}. Please start whisper-server (or switch Local Whisper Backend to "python" in Settings). Details: ${err.message}`
    );
  }

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Local Whisper server error (${res.status}): ${errText}`);
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const data = await res.json();
    return String(data.text || '').trim();
  }
  return (await res.text()).trim();
}

async function transcribeWithLocalWhisperPython(audioBuffer, mimeType, settings) {
  const ext = extensionForMime(mimeType);
  const tmpFile = path.join(os.tmpdir(), `medilisten-${crypto.randomUUID()}.${ext}`);
  const scriptPath = path.join(ROOT_DIR, 'scripts', 'local_whisper.py');

  try {
    fs.writeFileSync(tmpFile, audioBuffer, { mode: 0o600 });
    const pythonCmd = process.platform === 'win32' ? 'python' : 'python3';
    const model = settings.localWhisperModel || 'large-v3';
    const { stdout, stderr } = await execFileAsync(
      pythonCmd,
      [scriptPath, '--audio', tmpFile, '--model', model],
      { timeout: 300000, maxBuffer: 10 * 1024 * 1024 }
    );

    let parsed;
    try {
      parsed = JSON.parse(stdout.trim());
    } catch {
      throw new Error(`Unexpected output from local_whisper.py: ${stdout || stderr}`);
    }
    if (parsed.error) {
      throw new Error(parsed.error);
    }
    return String(parsed.text || '').trim();
  } finally {
    // Immediately scrub temporary audio file for patient privacy
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {
      // ignore
    }
  }
}

async function generateSoapWithLocalLlm(rawTranscript, settings, extraContext = '') {
  const llmUrl = (settings.localLlmUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const model = settings.localLlmModel || 'qwen2.5:7b';
  const format = settings.localLlmFormat || (llmUrl.endsWith('/v1') ? 'openai' : 'ollama');

  const systemPrompt = buildClinicalSystemPrompt(settings);
  const userPrompt = buildTranscriptToSoapUserPrompt(rawTranscript, extraContext);

  let content = '';
  if (format === 'openai') {
    const endpoint = llmUrl.endsWith('/v1') ? `${llmUrl}/chat/completions` : `${llmUrl}/v1/chat/completions`;
    const res = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      },
      180000
    );
    if (!res.ok) {
      throw new Error(`Local OpenAI-compatible LLM error (${res.status}): ${await res.text()}`);
    }
    const data = await res.json();
    content = data?.choices?.[0]?.message?.content || '';
  } else {
    // Ollama native /api/chat
    const res = await fetchWithTimeout(
      `${llmUrl}/api/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          format: 'json',
          options: { temperature: 0.1 },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      },
      180000
    );
    if (!res.ok) {
      throw new Error(`Ollama API error (${res.status}): ${await res.text()}`);
    }
    const data = await res.json();
    content = data?.message?.content || '';
  }

  const parsed = parseModelJsonResponse(content);
  return {
    ...parsed,
    rawTranscript,
    providerMode: 'local',
    providerDetail: `Local Offline (${settings.localWhisperBackend === 'python' ? 'faster-whisper' : 'whisper-server'} + ${model})`,
  };
}

async function processWithLocalAudio(audioBuffer, mimeType, settings, extraContext = '') {
  const rawTranscript =
    settings.localWhisperBackend === 'python'
      ? await transcribeWithLocalWhisperPython(audioBuffer, mimeType, settings)
      : await transcribeWithLocalWhisperHttp(audioBuffer, mimeType, settings);

  if (!rawTranscript) {
    throw new Error('Local Whisper returned an empty transcript.');
  }

  try {
    return await generateSoapWithLocalLlm(rawTranscript, settings, extraContext);
  } catch (llmErr) {
    // Graceful degradation: preserve transcript even if Ollama is offline
    return {
      chiefComplaint: 'Draft transcript (Local LLM unavailable)',
      detectedLanguages: ['Local ASR'],
      transcript: [{ speaker: 'Conversation', text: rawTranscript }],
      soap: {
        subjective: rawTranscript,
        objective: 'No objective vitals or physical examination findings verbalized during recording.',
        assessment: '',
        plan: '',
      },
      icdSuggestions: [],
      warnings: [
        `Local LLM (${settings.localLlmModel}) could not be reached (${llmErr.message}). Raw offline transcript was preserved so no data was lost.`,
      ],
      rawTranscript,
      providerMode: 'local',
      providerDetail: 'Local Whisper only (LLM offline fallback)',
    };
  }
}

// ---------------------------------------------------------------------------
// 4. Demo / Simulation Mode (for instant testing without keys or models)
// ---------------------------------------------------------------------------
function buildDemoResult(settings, extraContext = '') {
  const specialty = settings.specialty || 'general';
  const samples = {
    general: {
      chiefComplaint: 'Epigastric burning pain and acid reflux for 2 weeks',
      detectedLanguages: ['Mandarin Chinese', 'Taiwanese Hokkien', 'English'],
      transcript: [
        { speaker: 'Doctor', text: 'Good morning. What brings you in today?' },
        { speaker: 'Patient', text: 'Doctor, my stomach has been feeling uncomfortable and burning for about two weeks, especially after eating or when I lie down at night. I keep getting sour acid coming up my throat.' },
        { speaker: 'Doctor', text: 'Do you have any nausea, vomiting, black stools, or unintentional weight loss? Have you been taking any painkillers like NSAIDs?' },
        { speaker: 'Patient', text: 'No black stools and no vomiting. My knee hurt last month so I took some over-the-counter pain relievers for a week. I also drink two cups of black coffee every day.' },
        { speaker: 'Doctor', text: 'Let me check your abdomen. Mild epigastric tenderness, soft without rebound or guarding. This looks like gastroesophageal reflux disease or NSAID-related gastritis. I will prescribe esomeprazole 40 mg once daily before breakfast for 4 weeks, plus an antacid as needed. Please avoid coffee, spicy foods, late-night meals, and NSAIDs. If symptoms do not improve in 4 weeks or you notice melena or severe pain, please return promptly and we will arrange an upper endoscopy.' },
        { speaker: 'Patient', text: 'Got it, thank you, Doctor.' },
      ],
      soap: {
        subjective:
          '- 2-week history of epigastric burning discomfort and postprandial acid regurgitation, worse when lying supine at night.\n- Recent 1-week use of OTC NSAIDs for knee pain; daily intake of 2 cups of black coffee.\n- Denies hematemesis, melena, vomiting, dysphagia, or unintentional weight loss.',
        objective:
          '- Abdomen: Soft, mild epigastric tenderness on palpation; no rebound tenderness or guarding.\n- Other vital signs not verbalized during recording.',
        assessment:
          '1. Gastroesophageal reflux disease (GERD) / suspected NSAID-induced gastritis.',
        plan:
          '1. Rx Esomeprazole 40 mg PO QD before breakfast x 4 weeks.\n2. Rx Antacid PRN for breakthrough heartburn.\n3. Lifestyle counseling: avoid NSAIDs, caffeine/coffee, spicy/fatty foods, and eating within 3 hours of bedtime.\n4. Follow-up in 4 weeks; consider EGD if persistent symptoms. Red-flag precautions given for melena, hematemesis, or worsening abdominal pain.',
      },
      icdSuggestions: [
        { code: 'K21.9', description: 'Gastro-esophageal reflux disease without esophagitis' },
        { code: 'K29.70', description: 'Gastritis, unspecified, without bleeding' },
      ],
    },
    pediatrics: {
      chiefComplaint: 'Fever up to 38.8°C and productive cough for 3 days',
      detectedLanguages: ['Mandarin Chinese', 'Taiwanese Hokkien', 'English'],
      transcript: [
        { speaker: 'Doctor', text: 'How long has the child had a fever?' },
        { speaker: 'Caregiver', text: 'For three days now. The highest temperature was 38.8 degrees last night. He has a phlegmy cough and runny nose, and his appetite is slightly decreased, though he is still drinking water and urinating normally.' },
        { speaker: 'Doctor', text: 'Any ear tugging, rapid breathing, or vomiting? Let me listen to his lungs and check his throat. Throat is mildly injected, bilateral lung fields are clear without wheezing or crackles, eardrums look normal.' },
        { speaker: 'Doctor', text: 'This is most consistent with an acute viral upper respiratory infection. I will prescribe acetaminophen syrup for fever over 38.5 degrees and symptomatic cough/rhinorrhea relief. Encourage oral fluids and return immediately if fever persists beyond 5 days, breathing becomes labored, or lethargy develops.' },
      ],
      soap: {
        subjective:
          '- 3-day history of fever (Tmax 38.8°C last night), productive cough, and rhinorrhea per caregiver.\n- Mildly decreased appetite; maintaining adequate oral hydration and normal urine output.\n- Denies vomiting, otalgia, or respiratory distress.',
        objective:
          '- Oropharynx: Mildly injected.\n- Ears: Bilateral tympanic membranes normal.\n- Lungs: Clear to auscultation bilaterally; no wheezes or crackles.',
        assessment:
          '1. Acute viral upper respiratory tract infection (URI).',
        plan:
          '1. Acetaminophen syrup PRN for fever > 38.5°C (weight-based dosing per chart).\n2. Symptomatic management for cough and rhinorrhea; encourage hydration and rest.\n3. Return precautions reviewed with caregiver: persistent fever > 5 days, tachypnea/retractions, poor oral intake, decreased wet diapers, or lethargy.',
      },
      icdSuggestions: [
        { code: 'J06.9', description: 'Acute upper respiratory infection, unspecified' },
      ],
    },
  };

  const chosen = samples[specialty] || samples.general;
  return {
    ...chosen,
    warnings: [
      'Demo Mode is active: showing a simulated Mandarin + Taiwanese Hokkien -> English consultation. Switch to Gemini, OpenAI, or Local Offline mode in Settings to transcribe real audio.',
      ...(extraContext ? [`Context note received: ${extraContext}`] : []),
    ],
    rawTranscript: chosen.transcript.map((t) => `${t.speaker}: ${t.text}`).join('\n'),
    providerMode: 'demo',
    providerDetail: 'Demo Simulation Mode',
  };
}

// ---------------------------------------------------------------------------
// Unified Entry Points
// ---------------------------------------------------------------------------
export async function processConsultationAudio({ audioBuffer, mimeType, settings, extraContext = '' }) {
  const mode = settings.mode || 'gemini';

  if (mode === 'demo') {
    return buildDemoResult(settings, extraContext);
  }
  if (mode === 'gemini') {
    return processWithGeminiAudio(audioBuffer, mimeType, settings, extraContext);
  }
  if (mode === 'openai') {
    return processWithOpenAIAudio(audioBuffer, mimeType, settings, extraContext);
  }
  if (mode === 'local') {
    return processWithLocalAudio(audioBuffer, mimeType, settings, extraContext);
  }
  throw new Error(`Unsupported provider mode: ${mode}`);
}

export async function processConsultationText({ rawTranscript, settings, extraContext = '' }) {
  const mode = settings.mode || 'gemini';
  if (!rawTranscript?.trim() && mode !== 'demo') {
    throw new Error('Transcript text is empty.');
  }

  if (mode === 'demo') {
    return buildDemoResult(settings, extraContext);
  }
  if (mode === 'gemini') {
    return processWithGeminiText(rawTranscript, settings, extraContext);
  }
  if (mode === 'openai') {
    return generateSoapWithOpenAI(rawTranscript, settings, extraContext);
  }
  if (mode === 'local') {
    return generateSoapWithLocalLlm(rawTranscript, settings, extraContext);
  }
  throw new Error(`Unsupported provider mode: ${mode}`);
}

export async function checkProviderHealth(settings) {
  const status = {
    mode: settings.mode,
    gemini: { configured: Boolean(settings.geminiApiKey), model: settings.geminiModel },
    openai: { configured: Boolean(settings.openaiApiKey), sttModel: settings.openaiSttModel, llmModel: settings.openaiLlmModel },
    local: {
      whisperBackend: settings.localWhisperBackend,
      whisperReachable: false,
      llmReachable: false,
      llmModels: [],
    },
  };

  // Probe local Whisper HTTP server
  if (settings.localWhisperBackend === 'http') {
    try {
      const parsed = new URL(settings.localWhisperUrl || 'http://127.0.0.1:8080/inference');
      const baseRes = await fetchWithTimeout(`${parsed.origin}/`, { method: 'GET' }, 1500);
      status.local.whisperReachable = baseRes.status < 500;
    } catch {
      status.local.whisperReachable = false;
    }
  } else {
    try {
      const pythonCmd = process.platform === 'win32' ? 'python' : 'python3';
      await execFileAsync(pythonCmd, ['-c', 'import faster_whisper'], { timeout: 3000 });
      status.local.whisperReachable = true;
    } catch {
      status.local.whisperReachable = false;
    }
  }

  // Probe local LLM (Ollama or LM Studio)
  try {
    const llmUrl = (settings.localLlmUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
    if (settings.localLlmFormat === 'openai' || llmUrl.endsWith('/v1')) {
      const endpoint = llmUrl.endsWith('/v1') ? `${llmUrl}/models` : `${llmUrl}/v1/models`;
      const res = await fetchWithTimeout(endpoint, { method: 'GET' }, 1500);
      if (res.ok) {
        const data = await res.json();
        status.local.llmReachable = true;
        status.local.llmModels = (data.data || []).map((m) => m.id);
      }
    } else {
      const res = await fetchWithTimeout(`${llmUrl}/api/tags`, { method: 'GET' }, 1500);
      if (res.ok) {
        const data = await res.json();
        status.local.llmReachable = true;
        status.local.llmModels = (data.models || []).map((m) => m.name);
      }
    }
  } catch {
    status.local.llmReachable = false;
  }

  return status;
}
