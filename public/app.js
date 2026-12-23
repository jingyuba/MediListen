import { ClinicalWavRecorder, LiveCaptionPreview } from './audioRecorder.js';

const state = {
  settings: null,
  health: null,
  currentSession: null,
  sessions: [],
  recorder: new ClinicalWavRecorder(),
  captioner: null,
  recordingStartTime: 0,
  pausedAccumMs: 0,
  pauseStartTime: 0,
  timerInterval: null,
  waveFrameId: null,
  isProcessing: false,
};

// DOM Elements
const $ = (id) => document.getElementById(id);

const els = {
  privacyBadge: $('privacyBadge'),
  quickModeSelect: $('quickModeSelect'),
  specialtySelect: $('specialtySelect'),
  historyBtn: $('historyBtn'),
  settingsBtn: $('settingsBtn'),

  recordBtn: $('recordBtn'),
  pauseBtn: $('pauseBtn'),
  stopBtn: $('stopBtn'),
  cancelRecBtn: $('cancelRecBtn'),
  timerDisplay: $('timerDisplay'),
  waveformCanvas: $('waveformCanvas'),
  audioUploadInput: $('audioUploadInput'),
  runDemoBtn: $('runDemoBtn'),
  newPatientBtn: $('newPatientBtn'),
  patientLabelInput: $('patientLabelInput'),
  extraContextInput: $('extraContextInput'),
  micSelect: $('micSelect'),
  liveCaptionToggle: $('liveCaptionToggle'),
  liveCaptionBar: $('liveCaptionBar'),
  liveCaptionText: $('liveCaptionText'),
  statusBanner: $('statusBanner'),

  transcriptList: $('transcriptList'),
  detectedLangsBadge: $('detectedLangsBadge'),
  copyTranscriptBtn: $('copyTranscriptBtn'),
  rawTranscriptInput: $('rawTranscriptInput'),
  regenerateBtn: $('regenerateBtn'),

  providerUsedBadge: $('providerUsedBadge'),
  saveEditsBtn: $('saveEditsBtn'),
  exportTxtBtn: $('exportTxtBtn'),
  ccRow: $('ccRow'),
  ccText: $('ccText'),
  icdChips: $('icdChips'),
  emrFormatSelect: $('emrFormatSelect'),
  copySoapBtn: $('copySoapBtn'),
  insertSoapBtn: $('insertSoapBtn'),
  tabFillSoapBtn: $('tabFillSoapBtn'),
  soapSubjective: $('soapSubjective'),
  soapObjective: $('soapObjective'),
  soapAssessment: $('soapAssessment'),
  soapPlan: $('soapPlan'),
  emrPermissionHint: $('emrPermissionHint'),

  countdownOverlay: $('countdownOverlay'),
  countdownTitle: $('countdownTitle'),
  countdownNumber: $('countdownNumber'),
  countdownHint: $('countdownHint'),

  settingsModal: $('settingsModal'),
  closeSettingsBtn: $('closeSettingsBtn'),
  saveSettingsBtn: $('saveSettingsBtn'),
  recheckHealthBtn: $('recheckHealthBtn'),
  localHealthStatus: $('localHealthStatus'),
  ollamaModelList: $('ollamaModelList'),

  historyDrawer: $('historyDrawer'),
  closeHistoryBtn: $('closeHistoryBtn'),
  clearHistoryBtn: $('clearHistoryBtn'),
  historyList: $('historyList'),
  toast: $('toast'),
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('visible'), 3000);
}

function setBanner(type, message) {
  if (!message) {
    els.statusBanner.className = 'banner';
    els.statusBanner.textContent = '';
    return;
  }
  els.statusBanner.className = `banner visible ${type}`;
  els.statusBanner.textContent = message;
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

function formatDuration(sec) {
  const s = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function getCurrentSoapFromInputs() {
  return {
    subjective: els.soapSubjective.value.trim(),
    objective: els.soapObjective.value.trim(),
    assessment: els.soapAssessment.value.trim(),
    plan: els.soapPlan.value.trim(),
  };
}

function formatSoapClient(soap, format = 'standard') {
  const s = soap.subjective || '';
  const o = soap.objective || '';
  const a = soap.assessment || '';
  const p = soap.plan || '';
  if (format === 'bracketed') {
    return `[S]\n${s}\n\n[O]\n${o}\n\n[A]\n${a}\n\n[P]\n${p}`.trim();
  }
  if (format === 'compact') {
    return `S: ${s}\nO: ${o}\nA: ${a}\nP: ${p}`.trim();
  }
  return `Subjective:\n${s}\n\nObjective:\n${o}\n\nAssessment:\n${a}\n\nPlan:\n${p}`.trim();
}

function hasAnySoapContent() {
  const soap = getCurrentSoapFromInputs();
  return Boolean(soap.subjective || soap.objective || soap.assessment || soap.plan);
}

function updateSoapActionButtons() {
  const hasContent = hasAnySoapContent();
  els.copySoapBtn.disabled = !hasContent;
  els.insertSoapBtn.disabled = !hasContent;
  els.tabFillSoapBtn.disabled = !hasContent;
  els.exportTxtBtn.disabled = !hasContent;
  els.saveEditsBtn.disabled = !state.currentSession || String(state.currentSession.id).startsWith('ephemeral-');
  const hasTranscript = Boolean(state.currentSession?.transcript?.length);
  els.copyTranscriptBtn.disabled = !hasTranscript;
}

function updatePrivacyBadge(mode) {
  els.privacyBadge.className = 'pill-badge';
  if (mode === 'local') {
    els.privacyBadge.classList.add('local');
    els.privacyBadge.textContent = '🔒 本機離線模式（資料不外傳）';
  } else if (mode === 'demo') {
    els.privacyBadge.classList.add('demo');
    els.privacyBadge.textContent = '🧪 範例測試模式';
  } else if (mode === 'openai') {
    els.privacyBadge.classList.add('cloud');
    els.privacyBadge.textContent = '☁️ OpenAI 雲端模式';
  } else {
    els.privacyBadge.classList.add('cloud');
    els.privacyBadge.textContent = '☁️ Gemini 雲端模式';
  }
}

// ---------------------------------------------------------------------------
// Waveform Visualization
// ---------------------------------------------------------------------------
function drawIdleWaveform() {
  const canvas = els.waveformCanvas;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, canvas.height / 2);
  ctx.lineTo(canvas.width, canvas.height / 2);
  ctx.stroke();
}

function startWaveformLoop() {
  const canvas = els.waveformCanvas;
  const ctx = canvas.getContext('2d');

  const draw = () => {
    if (!state.recorder.isRecording) {
      drawIdleWaveform();
      return;
    }
    const data = state.recorder.getWaveformData();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = state.recorder.isPaused ? '#94a3b8' : '#0f766e';
    ctx.lineWidth = 2;
    ctx.beginPath();

    if (data) {
      const sliceWidth = canvas.width / data.length;
      let x = 0;
      for (let i = 0; i < data.length; i++) {
        const v = data[i] / 128.0;
        const y = (v * canvas.height) / 2;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
        x += sliceWidth;
      }
    }
    ctx.stroke();
    state.waveFrameId = requestAnimationFrame(draw);
  };
  draw();
}

// ---------------------------------------------------------------------------
// Render Consultation Session
// ---------------------------------------------------------------------------
function renderSession(session) {
  state.currentSession = session;

  if (!session) {
    els.transcriptList.innerHTML = `
      <div class="empty-state">
        <strong>準備好聆聽下一位病患</strong>
        按下上方「🎙️ 開始監聽看診」即可開始錄音並產生英文對話逐字稿與 SOAP 病歷。
      </div>`;
    els.detectedLangsBadge.textContent = '';
    els.providerUsedBadge.textContent = '';
    els.ccRow.style.display = 'none';
    els.soapSubjective.value = '';
    els.soapObjective.value = '';
    els.soapAssessment.value = '';
    els.soapPlan.value = '';
    els.rawTranscriptInput.value = '';
    updateSoapActionButtons();
    return;
  }

  // Patient label & provider info
  if (session.patientLabel) {
    els.patientLabelInput.value = session.patientLabel;
  }
  els.detectedLangsBadge.textContent = session.detectedLanguages?.length
    ? `偵測語言：${session.detectedLanguages.join(' / ')}`
    : '';
  els.providerUsedBadge.textContent = session.providerDetail || '';

  // Transcript bubbles
  if (Array.isArray(session.transcript) && session.transcript.length > 0) {
    els.transcriptList.innerHTML = '';
    for (const turn of session.transcript) {
      const div = document.createElement('div');
      const isDoc = /^doctor|physician|md|dr/i.test(turn.speaker || '');
      div.className = `turn ${isDoc ? 'doctor' : 'patient'}`;

      const sp = document.createElement('div');
      sp.className = 'turn-speaker';
      sp.textContent = turn.speaker || 'Speaker';

      const txt = document.createElement('div');
      txt.className = 'turn-text';
      txt.textContent = turn.text || '';

      div.appendChild(sp);
      div.appendChild(txt);
      els.transcriptList.appendChild(div);
    }
  } else {
    els.transcriptList.innerHTML = `<div class="empty-state">無逐字稿內容</div>`;
  }

  els.rawTranscriptInput.value = session.rawTranscript || '';

  // Chief Complaint & ICD-10
  if (session.chiefComplaint || (session.icdSuggestions && session.icdSuggestions.length > 0)) {
    els.ccRow.style.display = 'flex';
    els.ccText.textContent = session.chiefComplaint || '—';
    els.icdChips.innerHTML = '';
    for (const icd of session.icdSuggestions || []) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'icd-chip';
      chip.textContent = `${icd.code} ${icd.description}`;
      chip.title = '點擊複製 ICD-10 代碼';
      chip.addEventListener('click', () => copyText(`${icd.code} ${icd.description}`, `已複製 ICD-10: ${icd.code}`));
      els.icdChips.appendChild(chip);
    }
  } else {
    els.ccRow.style.display = 'none';
  }

  // SOAP textareas
  els.soapSubjective.value = session.soap?.subjective || '';
  els.soapObjective.value = session.soap?.objective || '';
  els.soapAssessment.value = session.soap?.assessment || '';
  els.soapPlan.value = session.soap?.plan || '';

  // Warnings
  if (session.warnings?.length) {
    setBanner('warning', `⚠️ ${session.warnings.join(' | ')}`);
  } else {
    setBanner('success', '✅ 已完成英文逐字稿與 SOAP 病歷整理。請醫師確認內容後，點擊「自動寫入看診系統」或「複製」。');
  }

  updateSoapActionButtons();
}

// ---------------------------------------------------------------------------
// Recording Flow
// ---------------------------------------------------------------------------
function updateTimer() {
  const now = Date.now();
  const elapsedMs = state.recorder.isPaused
    ? state.pauseStartTime - state.recordingStartTime - state.pausedAccumMs
    : now - state.recordingStartTime - state.pausedAccumMs;
  els.timerDisplay.textContent = formatDuration(elapsedMs / 1000);
}

async function startRecording() {
  if (state.recorder.isRecording || state.isProcessing) return;
  try {
    setBanner('', '');
    await state.recorder.start(els.micSelect.value);
    await populateMicrophones(); // Refresh labels after permission grant

    state.recordingStartTime = Date.now();
    state.pausedAccumMs = 0;
    state.pauseStartTime = 0;

    els.recordBtn.classList.add('btn-recording');
    els.recordBtn.innerHTML = '<span class="recording-dot"></span> 監聽錄音中...';
    els.recordBtn.disabled = true;
    els.pauseBtn.disabled = false;
    els.pauseBtn.textContent = '⏸️ 暫停';
    els.stopBtn.disabled = false;
    els.cancelRecBtn.style.display = 'inline-flex';

    state.timerInterval = setInterval(updateTimer, 250);
    startWaveformLoop();

    // Optional live Web Speech caption preview
    if (els.liveCaptionToggle.checked && LiveCaptionPreview.isSupported()) {
      els.liveCaptionText.textContent = '正在聆聽...';
      els.liveCaptionBar.classList.add('visible');
      state.captioner = new LiveCaptionPreview((finalTxt, interim) => {
        const combined = (finalTxt + interim).trim();
        els.liveCaptionText.textContent = combined.slice(-260) || '正在聆聽...';
      });
      state.captioner.start('zh-TW');
    }

    showToast('🎙️ 開始監聽看診對話');
  } catch (err) {
    setBanner('error', `無法啟動麥克風：${err.message}`);
  }
}

function togglePauseRecording() {
  if (!state.recorder.isRecording) return;
  if (!state.recorder.isPaused) {
    state.recorder.pause();
    state.pauseStartTime = Date.now();
    els.pauseBtn.textContent = '▶️ 繼續錄音';
    els.recordBtn.innerHTML = '⏸️ 已暫停錄音';
    els.recordBtn.classList.remove('btn-recording');
    showToast('錄音已暫停');
  } else {
    state.pausedAccumMs += Date.now() - state.pauseStartTime;
    state.recorder.resume();
    els.pauseBtn.textContent = '⏸️ 暫停';
    els.recordBtn.innerHTML = '<span class="recording-dot"></span> 監聽錄音中...';
    els.recordBtn.classList.add('btn-recording');
    showToast('繼續錄音');
  }
}

function resetRecorderUi() {
  clearInterval(state.timerInterval);
  cancelAnimationFrame(state.waveFrameId);
  els.recordBtn.classList.remove('btn-recording');
  els.recordBtn.innerHTML = '🎙️ 開始監聽看診';
  els.recordBtn.disabled = false;
  els.pauseBtn.disabled = true;
  els.pauseBtn.textContent = '⏸️ 暫停';
  els.stopBtn.disabled = true;
  els.cancelRecBtn.style.display = 'none';
  els.liveCaptionBar.classList.remove('visible');
  drawIdleWaveform();
}

async function cancelRecording() {
  if (state.captioner) {
    state.captioner.stop();
    state.captioner = null;
  }
  await state.recorder.cancel();
  resetRecorderUi();
  els.timerDisplay.textContent = '00:00';
  showToast('已取消錄音');
}

async function stopAndTranscribe() {
  if (!state.recorder.isRecording || state.isProcessing) return;
  let draftText = '';
  if (state.captioner) {
    draftText = state.captioner.stop();
    state.captioner = null;
  }

  const { blob, durationSeconds, mimeType } = await state.recorder.stop();
  resetRecorderUi();

  if (draftText && !els.rawTranscriptInput.value) {
    els.rawTranscriptInput.value = draftText;
  }

  await uploadAndTranscribeBlob(blob, mimeType, durationSeconds);
}

async function uploadAndTranscribeBlob(blob, mimeType, durationSeconds = 0, forceMode = '') {
  state.isProcessing = true;
  els.recordBtn.disabled = true;
  els.runDemoBtn.disabled = true;
  const activeMode = forceMode || els.quickModeSelect.value;

  setBanner(
    'info',
    `⏳ 正在進行語音辨識、中/台語翻英文與 SOAP 病歷整理（模式：${activeMode}，音檔 ${Math.round(blob.size / 1024)} KB）...`
  );

  try {
    const res = await fetch('/api/transcribe', {
      method: 'POST',
      headers: {
        'Content-Type': mimeType || 'audio/wav',
        'X-Provider-Mode': encodeURIComponent(activeMode),
        'X-Specialty': encodeURIComponent(els.specialtySelect.value),
        'X-Patient-Label': encodeURIComponent(els.patientLabelInput.value.trim()),
        'X-Extra-Context': encodeURIComponent(els.extraContextInput.value.trim()),
        'X-Duration-Seconds': String(durationSeconds || 0),
      },
      body: blob,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }

    renderSession(data.session);
    await refreshSessionsList();
  } catch (err) {
    setBanner('error', `❌ 轉譯失敗：${err.message}`);
  } finally {
    state.isProcessing = false;
    els.recordBtn.disabled = false;
    els.runDemoBtn.disabled = false;
  }
}

async function regenerateFromRawText() {
  const rawTranscript = els.rawTranscriptInput.value.trim();
  const activeMode = els.quickModeSelect.value;
  if (!rawTranscript && activeMode !== 'demo') {
    showToast('請先在下方輸入或貼上對話文字');
    return;
  }

  state.isProcessing = true;
  els.regenerateBtn.disabled = true;
  setBanner('info', '⏳ 正在將對話文字整理為英文逐字稿與 SOAP 病歷...');
  try {
    const data = await apiJson('/api/generate-soap', {
      method: 'POST',
      body: JSON.stringify({
        rawTranscript,
        specialty: els.specialtySelect.value,
        providerMode: activeMode,
        patientLabel: els.patientLabelInput.value.trim(),
        extraContext: els.extraContextInput.value.trim(),
        sessionId: state.currentSession?.id,
      }),
    });
    renderSession(data.session);
    await refreshSessionsList();
  } catch (err) {
    setBanner('error', `❌ 病歷整理失敗：${err.message}`);
  } finally {
    state.isProcessing = false;
    els.regenerateBtn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// EMR Copy & Auto-Insert
// ---------------------------------------------------------------------------
async function copyText(text, successMsg = '已複製到剪貼簿') {
  if (!text?.trim()) {
    showToast('目前無內容可複製');
    return;
  }
  try {
    // Use server-side OS clipboard AND browser clipboard as backup
    await apiJson('/api/emr/copy', {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
    showToast(`✅ ${successMsg}`);
  } catch {
    await navigator.clipboard.writeText(text);
    showToast(`✅ ${successMsg}`);
  }
}

function runCountdownUi(seconds, title, hint) {
  els.countdownTitle.textContent = title;
  els.countdownHint.textContent = hint;
  els.countdownNumber.textContent = String(seconds);
  els.countdownOverlay.classList.add('visible');

  let remaining = seconds;
  const interval = setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      els.countdownNumber.textContent = '寫入中...';
      clearInterval(interval);
    } else {
      els.countdownNumber.textContent = String(remaining);
    }
  }, 1000);

  return () => {
    clearInterval(interval);
    els.countdownOverlay.classList.remove('visible');
  };
}

async function autoInsertTextIntoEmr(text, label = 'SOAP 病歷') {
  if (!text?.trim()) {
    showToast('沒有可寫入的內容');
    return;
  }
  const delaySeconds = Number(state.settings?.emrDelaySeconds ?? 3);
  const method = state.settings?.emrInsertMethod || 'paste';
  const stopCountdown = runCountdownUi(
    delaySeconds,
    `準備寫入 ${label} 到看診系統`,
    `請在 ${delaySeconds} 秒內點選看診系統（EMR）的病歷輸入框，程式將自動${method === 'type' ? '模擬輸入' : '貼上'}！`
  );

  try {
    await apiJson('/api/emr/insert', {
      method: 'POST',
      body: JSON.stringify({ text, delaySeconds, method }),
    });
    stopCountdown();
    showToast(`✅ 已自動寫入 ${label} 到看診系統！`);
  } catch (err) {
    stopCountdown();
    setBanner('error', `⚠️ 自動寫入失敗：${err.message}`);
  }
}

async function tabFillSoapIntoEmr() {
  const soap = getCurrentSoapFromInputs();
  if (!hasAnySoapContent()) {
    showToast('SOAP 病歷為空');
    return;
  }
  const delaySeconds = Number(state.settings?.emrDelaySeconds ?? 3);
  const method = state.settings?.emrInsertMethod || 'paste';
  const tabDelayMs = Number(state.settings?.emrTabDelimiterDelayMs ?? 250);

  const stopCountdown = runCountdownUi(
    delaySeconds,
    '準備分欄寫入 S → Tab → O → Tab → A → Tab → P',
    `請在 ${delaySeconds} 秒內將游標點在看診系統的「S (Subjective)」輸入框內，程式將自動依序以 Tab 切換填入四個欄位！`
  );

  try {
    await apiJson('/api/emr/tab-fill', {
      method: 'POST',
      body: JSON.stringify({ soap, delaySeconds, method, tabDelayMs }),
    });
    stopCountdown();
    showToast('✅ 已完成 S → O → A → P 四欄自動填入！');
  } catch (err) {
    stopCountdown();
    setBanner('error', `⚠️ 分欄寫入失敗：${err.message}`);
  }
}

// ---------------------------------------------------------------------------
// Settings & Health
// ---------------------------------------------------------------------------
async function loadInitialData() {
  const [settingsRes, healthRes] = await Promise.all([
    apiJson('/api/settings'),
    apiJson('/api/health'),
  ]);

  state.settings = settingsRes.settings;
  state.health = healthRes;

  applySettingsToUi(state.settings);
  applyHealthToUi(state.health);
  await populateMicrophones();
  await refreshSessionsList();
  drawIdleWaveform();
}

function applySettingsToUi(s) {
  els.quickModeSelect.value = s.mode || 'gemini';
  els.specialtySelect.value = s.specialty || 'general';
  els.emrFormatSelect.value = s.emrFormat || 'standard';
  updatePrivacyBadge(s.mode || 'gemini');

  $('setMode').value = s.mode || 'gemini';
  $('setGeminiKey').value = s.hasGeminiApiKey ? '__KEEP__' : '';
  $('geminiKeyStatus').textContent = s.hasGeminiApiKey ? '(已設定)' : '(未設定)';
  $('setGeminiModel').value = s.geminiModel || 'gemini-2.5-flash';

  $('setOpenaiKey').value = s.hasOpenaiApiKey ? '__KEEP__' : '';
  $('openaiKeyStatus').textContent = s.hasOpenaiApiKey ? '(已設定)' : '(未設定)';
  $('setOpenaiBaseUrl').value = s.openaiBaseUrl || 'https://api.openai.com/v1';
  $('setOpenaiSttModel').value = s.openaiSttModel || 'whisper-1';
  $('setOpenaiLlmModel').value = s.openaiLlmModel || 'gpt-4o-mini';

  $('setLocalWhisperBackend').value = s.localWhisperBackend || 'http';
  $('setLocalWhisperUrl').value = s.localWhisperUrl || 'http://127.0.0.1:8080/inference';
  $('setLocalWhisperModel').value = s.localWhisperModel || 'large-v3';
  $('setLocalLlmFormat').value = s.localLlmFormat || 'ollama';
  $('setLocalLlmUrl').value = s.localLlmUrl || 'http://127.0.0.1:11434';
  $('setLocalLlmModel').value = s.localLlmModel || 'qwen2.5:7b';

  $('setEmrMethod').value = s.emrInsertMethod || 'paste';
  $('setEmrDelay').value = s.emrDelaySeconds ?? 3;
  $('setEmrTabDelay').value = s.emrTabDelimiterDelayMs ?? 250;
  $('setKeepHistory').checked = s.keepHistory !== false;
  $('setGlossary').value = s.customGlossary || '';
  $('setCustomInstructions').value = s.customInstructions || '';
}

function applyHealthToUi(health) {
  if (health?.platform?.permissionHint) {
    els.emrPermissionHint.textContent = `💡 ${health.platform.platform} 提示：${health.platform.permissionHint}`;
  }

  const local = health?.providers?.local;
  if (local) {
    const wDot = `<span class="status-dot ${local.whisperReachable ? 'ok' : 'err'}"></span>`;
    const lDot = `<span class="status-dot ${local.llmReachable ? 'ok' : 'err'}"></span>`;
    els.localHealthStatus.innerHTML =
      `${wDot}Whisper (${local.whisperBackend}): ${local.whisperReachable ? '已連線' : '未啟動'} &nbsp;|&nbsp; ` +
      `${lDot}本機 LLM: ${local.llmReachable ? `已連線 (${local.llmModels.length} 個模型)` : '未啟動'}`;

    els.ollamaModelList.innerHTML = '';
    for (const m of local.llmModels || []) {
      const opt = document.createElement('option');
      opt.value = m;
      els.ollamaModelList.appendChild(opt);
    }
  }
}

async function saveSettingsFromModal() {
  const payload = {
    mode: $('setMode').value,
    geminiApiKey: $('setGeminiKey').value.trim(),
    geminiModel: $('setGeminiModel').value.trim() || 'gemini-2.5-flash',
    openaiApiKey: $('setOpenaiKey').value.trim(),
    openaiBaseUrl: $('setOpenaiBaseUrl').value.trim() || 'https://api.openai.com/v1',
    openaiSttModel: $('setOpenaiSttModel').value.trim() || 'whisper-1',
    openaiLlmModel: $('setOpenaiLlmModel').value.trim() || 'gpt-4o-mini',
    localWhisperBackend: $('setLocalWhisperBackend').value,
    localWhisperUrl: $('setLocalWhisperUrl').value.trim(),
    localWhisperModel: $('setLocalWhisperModel').value.trim() || 'large-v3',
    localLlmFormat: $('setLocalLlmFormat').value,
    localLlmUrl: $('setLocalLlmUrl').value.trim(),
    localLlmModel: $('setLocalLlmModel').value.trim() || 'qwen2.5:7b',
    emrInsertMethod: $('setEmrMethod').value,
    emrDelaySeconds: Number($('setEmrDelay').value || 3),
    emrTabDelimiterDelayMs: Number($('setEmrTabDelay').value || 250),
    keepHistory: $('setKeepHistory').checked,
    customGlossary: $('setGlossary').value,
    customInstructions: $('setCustomInstructions').value,
  };

  try {
    const res = await apiJson('/api/settings', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    state.settings = res.settings;
    applySettingsToUi(state.settings);
    const health = await apiJson('/api/health');
    state.health = health;
    applyHealthToUi(health);
    els.settingsModal.classList.remove('visible');
    showToast('✅ 設定已儲存');
  } catch (err) {
    showToast(`儲存失敗：${err.message}`);
  }
}

async function populateMicrophones() {
  try {
    const devices = await ClinicalWavRecorder.listInputDevices();
    const prev = els.micSelect.value;
    els.micSelect.innerHTML = '<option value="">預設麥克風</option>';
    for (const d of devices) {
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = d.label;
      els.micSelect.appendChild(opt);
    }
    if (prev) els.micSelect.value = prev;
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// History Drawer
// ---------------------------------------------------------------------------
async function refreshSessionsList() {
  try {
    const res = await apiJson('/api/sessions');
    state.sessions = res.sessions || [];
    renderHistoryList();
  } catch {
    // ignore
  }
}

function renderHistoryList() {
  if (!state.sessions.length) {
    els.historyList.innerHTML = '<div class="empty-state">目前沒有儲存的本機看診紀錄</div>';
    return;
  }
  els.historyList.innerHTML = '';
  for (const item of state.sessions) {
    const div = document.createElement('div');
    div.className = `history-item ${state.currentSession?.id === item.id ? 'active' : ''}`;
    const timeStr = new Date(item.createdAt).toLocaleString('zh-TW', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });

    div.innerHTML = `
      <div class="history-item-top">
        <span>${escapeHtml(item.patientLabel || '未命名看診')}</span>
        <span class="hint">${timeStr}</span>
      </div>
      <div class="history-item-cc">${escapeHtml(item.chiefComplaint || '(無主訴摘要)')}</div>
    `;

    div.addEventListener('click', async () => {
      const data = await apiJson(`/api/sessions/${encodeURIComponent(item.id)}`);
      renderSession(data.session);
      els.historyDrawer.classList.remove('visible');
      renderHistoryList();
    });
    els.historyList.appendChild(div);
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ---------------------------------------------------------------------------
// Event Wiring
// ---------------------------------------------------------------------------
els.recordBtn.addEventListener('click', startRecording);
els.pauseBtn.addEventListener('click', togglePauseRecording);
els.stopBtn.addEventListener('click', stopAndTranscribe);
els.cancelRecBtn.addEventListener('click', cancelRecording);

els.audioUploadInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  await uploadAndTranscribeBlob(file, file.type || 'audio/wav', 0);
});

els.runDemoBtn.addEventListener('click', async () => {
  const dummyBlob = new Blob([new Uint8Array(128)], { type: 'audio/wav' });
  await uploadAndTranscribeBlob(dummyBlob, 'audio/wav', 42, 'demo');
});

els.newPatientBtn.addEventListener('click', () => {
  els.patientLabelInput.value = '';
  els.extraContextInput.value = '';
  els.timerDisplay.textContent = '00:00';
  setBanner('', '');
  renderSession(null);
  showToast('✨ 已準備下一位病患');
});

els.quickModeSelect.addEventListener('change', async () => {
  const mode = els.quickModeSelect.value;
  updatePrivacyBadge(mode);
  const res = await apiJson('/api/settings', {
    method: 'POST',
    body: JSON.stringify({ mode }),
  });
  state.settings = res.settings;
  $('setMode').value = mode;
});

els.specialtySelect.addEventListener('change', async () => {
  const specialty = els.specialtySelect.value;
  const res = await apiJson('/api/settings', {
    method: 'POST',
    body: JSON.stringify({ specialty }),
  });
  state.settings = res.settings;
});

els.emrFormatSelect.addEventListener('change', async () => {
  const emrFormat = els.emrFormatSelect.value;
  const res = await apiJson('/api/settings', {
    method: 'POST',
    body: JSON.stringify({ emrFormat }),
  });
  state.settings = res.settings;
});

els.regenerateBtn.addEventListener('click', regenerateFromRawText);

els.copyTranscriptBtn.addEventListener('click', () => {
  const text = (state.currentSession?.transcript || [])
    .map((t) => `${t.speaker}: ${t.text}`)
    .join('\n');
  copyText(text, '已複製完整英文逐字稿');
});

els.copySoapBtn.addEventListener('click', () => {
  const text = formatSoapClient(getCurrentSoapFromInputs(), els.emrFormatSelect.value);
  copyText(text, '已複製完整英文 SOAP 病歷');
});

els.insertSoapBtn.addEventListener('click', () => {
  const text = formatSoapClient(getCurrentSoapFromInputs(), els.emrFormatSelect.value);
  autoInsertTextIntoEmr(text, '完整英文 SOAP 病歷');
});

els.tabFillSoapBtn.addEventListener('click', tabFillSoapIntoEmr);

document.querySelectorAll('.section-copy-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const field = btn.dataset.field;
    const soap = getCurrentSoapFromInputs();
    copyText(soap[field], `已複製 ${field.toUpperCase()}`);
  });
});

document.querySelectorAll('.section-insert-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const field = btn.dataset.field;
    const soap = getCurrentSoapFromInputs();
    autoInsertTextIntoEmr(soap[field], field.toUpperCase());
  });
});

[els.soapSubjective, els.soapObjective, els.soapAssessment, els.soapPlan].forEach((ta) => {
  ta.addEventListener('input', updateSoapActionButtons);
});

els.saveEditsBtn.addEventListener('click', async () => {
  if (!state.currentSession?.id) return;
  try {
    const data = await apiJson(`/api/sessions/${encodeURIComponent(state.currentSession.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        patientLabel: els.patientLabelInput.value.trim() || state.currentSession.patientLabel,
        soap: getCurrentSoapFromInputs(),
      }),
    });
    state.currentSession = data.session;
    await refreshSessionsList();
    showToast('💾 已儲存病歷修改');
  } catch (err) {
    showToast(`儲存失敗：${err.message}`);
  }
});

els.exportTxtBtn.addEventListener('click', () => {
  const soapText = formatSoapClient(getCurrentSoapFromInputs(), els.emrFormatSelect.value);
  const transcriptText = (state.currentSession?.transcript || [])
    .map((t) => `${t.speaker}: ${t.text}`)
    .join('\n');
  const content = [
    `Patient: ${els.patientLabelInput.value.trim() || 'N/A'}`,
    `Date: ${new Date().toISOString()}`,
    `Chief Complaint: ${state.currentSession?.chiefComplaint || 'N/A'}`,
    '',
    '=== ENGLISH SOAP NOTE ===',
    soapText,
    '',
    '=== ENGLISH TRANSCRIPT ===',
    transcriptText,
  ].join('\n');

  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `MediListen-SOAP-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`;
  a.click();
  URL.revokeObjectURL(a.href);
});

// Settings modal events
els.settingsBtn.addEventListener('click', async () => {
  els.settingsModal.classList.add('visible');
  try {
    const health = await apiJson('/api/health');
    state.health = health;
    applyHealthToUi(health);
  } catch {
    // ignore
  }
});
els.closeSettingsBtn.addEventListener('click', () => els.settingsModal.classList.remove('visible'));
els.settingsModal.addEventListener('click', (e) => {
  if (e.target === els.settingsModal) els.settingsModal.classList.remove('visible');
});
els.saveSettingsBtn.addEventListener('click', saveSettingsFromModal);
els.recheckHealthBtn.addEventListener('click', async () => {
  const health = await apiJson('/api/health');
  state.health = health;
  applyHealthToUi(health);
  showToast('已更新本機服務狀態');
});

// History drawer events
els.historyBtn.addEventListener('click', async () => {
  await refreshSessionsList();
  els.historyDrawer.classList.add('visible');
});
els.closeHistoryBtn.addEventListener('click', () => els.historyDrawer.classList.remove('visible'));
els.historyDrawer.addEventListener('click', (e) => {
  if (e.target === els.historyDrawer) els.historyDrawer.classList.remove('visible');
});
els.clearHistoryBtn.addEventListener('click', async () => {
  if (!confirm('確定要清除所有本機看診紀錄嗎？（此操作無法復原）')) return;
  await apiJson('/api/sessions', { method: 'DELETE' });
  state.sessions = [];
  renderHistoryList();
  renderSession(null);
  showToast('🗑️ 已清除所有本機紀錄');
});

// Keyboard shortcut: Alt+R to start/stop recording
window.addEventListener('keydown', (e) => {
  if (e.altKey && e.key.toLowerCase() === 'r') {
    e.preventDefault();
    if (state.recorder.isRecording) {
      stopAndTranscribe();
    } else {
      startRecording();
    }
  }
});

// Boot
loadInitialData().catch((err) => {
  setBanner('error', `初始化失敗：${err.message}`);
});
