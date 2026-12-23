export const SPECIALTIES = {
  general: {
    id: 'general',
    label: 'General / Family Medicine (一般內科 / 家醫科)',
    focus: 'Focus on HPI (onset, duration, character, severity, associated symptoms), relevant PMH/medications/allergies, physical findings mentioned, differential/working diagnosis, medications with dosage/frequency, follow-up, and red-flag precautions.',
  },
  pediatrics: {
    id: 'pediatrics',
    label: 'Pediatrics (小兒科)',
    focus: 'Include caregiver-reported history, fever curve/max temperature, oral intake/hydration/urine output, activity level, vaccination or sick-contact exposure, weight-based dosing if mentioned, and caregiver return precautions.',
  },
  emergency: {
    id: 'emergency',
    label: 'Emergency / Urgent Care (急診)',
    focus: 'Concise, high-acuity structure: chief complaint, rapid onset/timeline, pertinent positives and negatives, vitals/focused exam, acute differential diagnosis, immediate workup (labs/imaging/IV meds), disposition, and strict return precautions.',
  },
  surgery: {
    id: 'surgery',
    label: 'Surgery / Orthopedics (外科 / 骨科)',
    focus: 'Include mechanism of injury or surgical indication, anatomical laterality (left/right), range of motion/neurovascular status mentioned, wound/post-op care, imaging plans, and procedural/operative discussion.',
  },
  psychiatry: {
    id: 'psychiatry',
    label: 'Psychiatry / Mental Health (身心科)',
    focus: 'Include mood, sleep, appetite, anxiety/stressors, medication adherence and side effects, safety screening if discussed, mental status observations mentioned, and psychotherapy/pharmacotherapy adjustments.',
  },
};

const LANGUAGE_NAMES = {
  'zh-TW': 'Mandarin Chinese (繁體中文/國語/普通話)',
  'nan-TW': 'Taiwanese Hokkien (台語/閩南語)',
  en: 'English (especially medical terminology & drug names)',
};

export function buildLanguageDescription(spokenLanguages = ['zh-TW', 'nan-TW', 'en']) {
  const list = (spokenLanguages || []).map((code) => LANGUAGE_NAMES[code] || code);
  return list.length > 0 ? list.join(', ') : Object.values(LANGUAGE_NAMES).join(', ');
}

export function buildClinicalSystemPrompt(options = {}) {
  const specialty = SPECIALTIES[options.specialty] || SPECIALTIES.general;
  const languageDesc = buildLanguageDescription(options.spokenLanguages);
  const glossaryBlock = options.customGlossary?.trim()
    ? `\nCUSTOM CLINIC GLOSSARY / ABBREVIATIONS (prioritize these spellings & meanings):\n${options.customGlossary.trim()}\n`
    : '';
  const extraBlock = options.customInstructions?.trim()
    ? `\nADDITIONAL PHYSICIAN PREFERENCES:\n${options.customInstructions.trim()}\n`
    : '';
  const icdInstruction = options.includeIcdSuggestions !== false
    ? 'Provide up to 3 relevant tentative ICD-10-CM code suggestions in "icdSuggestions" based strictly on discussed conditions (empty array if insufficient info).'
    : 'Return an empty array [] for "icdSuggestions".';

  return `You are an expert bilingual clinical medical scribe assisting a physician during outpatient consultations in Taiwan / Chinese-speaking clinics.

SPOKEN LANGUAGES IN CONSULTATION:
The physician and patient speak a natural mix of: ${languageDesc}.
Pay special attention to Taiwanese Mandarin + Taiwanese Hokkien (台語/閩南語) colloquialisms mixed with English medical terms (e.g., "頭暈/頭殼暈" -> dizziness, "胃糟糟/溢赤酸" -> epigastric discomfort / acid reflux, "喘/氣喘/哮喘" -> dyspnea/wheezing, "抽筋/腳麻" -> muscle cramp / lower extremity numbness, "畏寒/發冷" -> chills, "落枕" -> acute cervical strain/torticollis, "拍痰" -> chest percussion, "吊點滴" -> IV fluid administration, "痛風" -> gout, "高血壓/糖尿病藥" -> antihypertensive / antidiabetic medications).

YOUR TASK:
1. Transcribe and translate the entire doctor-patient conversation into clear, accurate, idiomatic **English**.
2. Diarize each turn accurately as "Doctor" or "Patient" (or "Caregiver" if a family member speaks for the patient).
3. Synthesize a concise, professional **English SOAP Note** suitable for direct entry into an Electronic Medical Record (EMR).

SPECIALTY GUIDANCE (${specialty.label}):
${specialty.focus}
${glossaryBlock}${extraBlock}
STRICT CLINICAL SAFETY & ACCURACY RULES:
- Output ALL transcript text and SOAP note text in **English**.
- NEVER invent, assume, or fabricate vital signs, physical exam findings, lab values, medication dosages, or allergies that were NOT explicitly mentioned in the conversation.
- If Objective findings (vitals/PE/labs) were not spoken aloud, write "No objective vitals or physical examination findings verbalized during recording." (or include only what was explicitly stated).
- Preserve exact numbers, durations, medication names, and laterality (left/right) as stated.
- Keep SOAP bullet points crisp, clinical, and ready for EMR charting.
- ${icdInstruction}

OUTPUT FORMAT:
Return ONLY valid JSON (no markdown fences, no commentary outside JSON) matching this exact schema:
{
  "chiefComplaint": "Short English chief complaint (e.g., Productive cough and fever for 3 days)",
  "detectedLanguages": ["Mandarin", "Taiwanese Hokkien", "English"],
  "transcript": [
    { "speaker": "Doctor", "text": "English translation of what the doctor said." },
    { "speaker": "Patient", "text": "English translation of what the patient said." }
  ],
  "soap": {
    "subjective": "Concise clinical HPI, pertinent positives/negatives, PMH/meds/allergies if mentioned.",
    "objective": "Only explicitly stated vitals, physical exam findings, or lab/imaging results.",
    "assessment": "Working diagnosis / clinical impression and key differentials discussed.",
    "plan": "Medications, tests/workup, patient education, follow-up timeline, and red-flag precautions."
  },
  "icdSuggestions": [
    { "code": "J06.9", "description": "Acute upper respiratory infection, unspecified" }
  ],
  "warnings": [
    "Optional note if any audio segment was unclear or requires physician verification."
  ]
}`;
}

export function buildTranscriptToSoapUserPrompt(rawTranscript, extraContext = '') {
  const ctx = extraContext?.trim() ? `\nAdditional context from physician:\n${extraContext.trim()}\n` : '';
  return `Below is the raw speech-to-text transcript from a clinical consultation (it may contain Mandarin, Taiwanese Hokkien phonetic text, English medical terms, or ASR errors).
Clean up obvious medical ASR errors using clinical context, separate speakers into Doctor vs Patient, translate every turn into natural English, and generate the structured English SOAP note in the required JSON schema.
${ctx}
RAW TRANSCRIPT:
"""
${rawTranscript}
"""`;
}

export function buildAudioDirectUserPrompt(extraContext = '') {
  const ctx = extraContext?.trim() ? `\nAdditional context from physician:\n${extraContext.trim()}\n` : '';
  return `Listen carefully to this clinical consultation recording between a Doctor and a Patient (who may speak Mandarin Chinese, Taiwanese Hokkien, and English medical terms).
Produce the full diarized English transcript and the structured English SOAP note strictly following the JSON schema.${ctx}`;
}

export function parseModelJsonResponse(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    throw new Error('Model returned an empty response.');
  }
  let cleaned = rawText.trim();
  // Strip markdown code fences if present
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }
  // Extract outermost JSON object if extra text wraps it
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    throw new Error(`Failed to parse AI JSON output: ${err.message}`);
  }

  const normalizeField = (val) => {
    if (typeof val === 'string') return val.trim();
    if (Array.isArray(val)) return val.map((item) => `- ${String(item).trim()}`).join('\n');
    if (val && typeof val === 'object') {
      return Object.entries(val)
        .map(([k, v]) => `${k}: ${String(v).trim()}`)
        .join('\n');
    }
    return '';
  };

  const transcript = Array.isArray(parsed.transcript)
    ? parsed.transcript
        .map((t) => ({
          speaker: String(t?.speaker || 'Speaker').trim(),
          text: String(t?.text || '').trim(),
        }))
        .filter((t) => t.text.length > 0)
    : [];

  const icdSuggestions = Array.isArray(parsed.icdSuggestions)
    ? parsed.icdSuggestions
        .map((item) => ({
          code: String(item?.code || '').trim(),
          description: String(item?.description || '').trim(),
        }))
        .filter((item) => item.code || item.description)
    : [];

  return {
    chiefComplaint: String(parsed.chiefComplaint || '').trim(),
    detectedLanguages: Array.isArray(parsed.detectedLanguages)
      ? parsed.detectedLanguages.map(String)
      : [],
    transcript,
    soap: {
      subjective: normalizeField(parsed.soap?.subjective),
      objective: normalizeField(parsed.soap?.objective),
      assessment: normalizeField(parsed.soap?.assessment),
      plan: normalizeField(parsed.soap?.plan),
    },
    icdSuggestions,
    warnings: Array.isArray(parsed.warnings) ? parsed.warnings.map(String) : [],
  };
}

export function formatSoapForEmr(soap, format = 'standard') {
  const s = (soap?.subjective || '').trim();
  const o = (soap?.objective || '').trim();
  const a = (soap?.assessment || '').trim();
  const p = (soap?.plan || '').trim();

  if (format === 'bracketed') {
    return `[S]\n${s}\n\n[O]\n${o}\n\n[A]\n${a}\n\n[P]\n${p}`.trim();
  }
  if (format === 'compact') {
    return `S: ${s}\nO: ${o}\nA: ${a}\nP: ${p}`.trim();
  }
  return `Subjective:\n${s}\n\nObjective:\n${o}\n\nAssessment:\n${a}\n\nPlan:\n${p}`.trim();
}

export function formatTranscriptText(transcript = []) {
  return transcript
    .map((entry) => `${entry.speaker}: ${entry.text}`)
    .join('\n');
}
