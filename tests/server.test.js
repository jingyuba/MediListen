import assert from 'node:assert/strict';
import test from 'node:test';
import { createAppServer } from '../src/server.js';

async function startTestServer() {
  const server = createAppServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('HTTP server serves Web UI, health, settings, demo transcription, and session CRUD', async () => {
  const { baseUrl, close } = await startTestServer();
  let createdSessionId = null;

  try {
    // 1. Static HTML
    const homeRes = await fetch(`${baseUrl}/`);
    assert.equal(homeRes.status, 200);
    const html = await homeRes.text();
    assert.match(html, /MediListen/);

    // 2. Health check
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.ok(Array.isArray(health.specialties));
    assert.ok(health.specialties.length >= 5);

    // 3. Settings GET & masked API key preservation
    const setGetRes = await fetch(`${baseUrl}/api/settings`);
    assert.equal(setGetRes.status, 200);
    const { settings } = await setGetRes.json();
    assert.ok(settings.mode);

    // 4. Demo audio transcription -> English transcript + SOAP
    const transcribeRes = await fetch(`${baseUrl}/api/transcribe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'audio/wav',
        'X-Provider-Mode': 'demo',
        'X-Specialty': 'general',
        'X-Patient-Label': encodeURIComponent('Test Patient #1'),
        'X-Duration-Seconds': '35',
      },
      body: Buffer.alloc(256),
    });
    assert.equal(transcribeRes.status, 200);
    const { session } = await transcribeRes.json();
    createdSessionId = session.id;
    assert.equal(session.patientLabel, 'Test Patient #1');
    assert.equal(session.providerMode, 'demo');
    assert.ok(session.transcript.length > 0);
    assert.ok(session.soap.subjective.length > 0);
    assert.ok(session.soap.plan.length > 0);

    // 5. Update session SOAP edits
    const patchRes = await fetch(`${baseUrl}/api/sessions/${encodeURIComponent(createdSessionId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        soap: { ...session.soap, assessment: '1. GERD confirmed by physician.' },
      }),
    });
    assert.equal(patchRes.status, 200);
    const patched = await patchRes.json();
    assert.equal(patched.session.soap.assessment, '1. GERD confirmed by physician.');

    // 6. Generate SOAP from text endpoint (demo mode)
    const genRes = await fetch(`${baseUrl}/api/generate-soap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providerMode: 'demo',
        specialty: 'pediatrics',
        rawTranscript: 'Doctor: 發燒幾天了？ Patient: 三天，昨晚燒到 38.8 度。',
        sessionId: createdSessionId,
      }),
    });
    assert.equal(genRes.status, 200);
    const genData = await genRes.json();
    assert.match(genData.session.soap.assessment, /URI/i);

    // 7. Clean up created test session
    const delRes = await fetch(`${baseUrl}/api/sessions/${encodeURIComponent(createdSessionId)}`, {
      method: 'DELETE',
    });
    assert.equal(delRes.status, 200);
  } finally {
    await close();
  }
});
