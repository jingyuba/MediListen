import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function runWithStdin(command, args, inputText) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error(`${command} exited with code ${code}: ${stderr.trim() || stdout.trim()}`));
      }
    });
    child.stdin.write(inputText, 'utf8');
    child.stdin.end();
  });
}

export function escapeAppleScriptString(str) {
  return String(str).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function escapeWindowsSendKeys(str) {
  // SendKeys special characters: + ^ % ~ ( ) { } [ ]
  return String(str).replace(/([+^%~(){}[\]])/g, '{$1}');
}

export async function copyToClipboard(text, platform = process.platform) {
  const payload = String(text ?? '');
  if (platform === 'darwin') {
    await runWithStdin('pbcopy', [], payload);
    return { platform, copied: true };
  }

  if (platform === 'win32') {
    // Base64-encode UTF-16LE or pipe UTF-8 stdin directly into PowerShell Set-Clipboard
    const psScript =
      '[Console]::InputEncoding = [System.Text.Encoding]::UTF8; $t = [Console]::In.ReadToEnd(); Set-Clipboard -Value $t';
    await runWithStdin(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-Command', psScript],
      payload
    );
    return { platform, copied: true };
  }

  // Linux fallback
  try {
    await runWithStdin('xclip', ['-selection', 'clipboard'], payload);
    return { platform, copied: true };
  } catch {
    await runWithStdin('xsel', ['--clipboard', '--input'], payload);
    return { platform, copied: true };
  }
}

async function sendPasteKeystroke(platform = process.platform) {
  if (platform === 'darwin') {
    try {
      await execFileAsync('osascript', [
        '-e',
        'tell application "System Events" to keystroke "v" using command down',
      ]);
    } catch (err) {
      const msg = err.stderr || err.message || '';
      if (msg.includes('1002') || msg.toLowerCase().includes('not allowed to send keystrokes')) {
        throw new Error(
          'macOS Accessibility permission required: open System Settings -> Privacy & Security -> Accessibility and allow your Terminal / Node app to control the computer. (Note: the text has already been copied to your clipboard, so you can press Cmd+V directly.)'
        );
      }
      throw err;
    }
    return;
  }

  if (platform === 'win32') {
    const psScript = '$ws = New-Object -ComObject WScript.Shell; $ws.SendKeys("^v")';
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript]);
    return;
  }

  // Linux fallback
  await execFileAsync('xdotool', ['key', 'ctrl+v']);
}

async function sendTabKeystroke(platform = process.platform) {
  if (platform === 'darwin') {
    await execFileAsync('osascript', [
      '-e',
      'tell application "System Events" to key code 48',
    ]);
    return;
  }

  if (platform === 'win32') {
    const psScript = '$ws = New-Object -ComObject WScript.Shell; $ws.SendKeys("{TAB}")';
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript]);
    return;
  }

  await execFileAsync('xdotool', ['key', 'Tab']);
}

async function typeTextKeystrokes(text, platform = process.platform) {
  const lines = String(text ?? '').split(/\r?\n/);

  if (platform === 'darwin') {
    const scriptLines = ['tell application "System Events"'];
    lines.forEach((line, idx) => {
      if (line.length > 0) {
        scriptLines.push(`  keystroke "${escapeAppleScriptString(line)}"`);
      }
      if (idx < lines.length - 1) {
        scriptLines.push('  key code 36');
      }
    });
    scriptLines.push('end tell');
    try {
      await execFileAsync('osascript', ['-e', scriptLines.join('\n')]);
    } catch (err) {
      const msg = err.stderr || err.message || '';
      if (msg.includes('1002') || msg.toLowerCase().includes('not allowed to send keystrokes')) {
        throw new Error(
          'macOS Accessibility permission required for simulated typing. Enable it in System Settings -> Privacy & Security -> Accessibility.'
        );
      }
      throw err;
    }
    return;
  }

  if (platform === 'win32') {
    const encoded = lines.map((line) => escapeWindowsSendKeys(line)).join('{ENTER}');
    const psScript =
      '[Console]::InputEncoding = [System.Text.Encoding]::UTF8; $keys = [Console]::In.ReadToEnd(); $ws = New-Object -ComObject WScript.Shell; $ws.SendKeys($keys)';
    await runWithStdin(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      encoded
    );
    return;
  }

  await execFileAsync('xdotool', ['type', '--delay', '5', '--clearmodifiers', String(text ?? '')]);
}

export async function insertIntoEmr(text, options = {}) {
  const method = options.method || 'paste';
  const delayMs = Math.max(0, Number(options.delaySeconds ?? 3) * 1000);
  const platform = options.platform || process.platform;

  if (!String(text ?? '').trim()) {
    throw new Error('Nothing to insert into EMR: text is empty.');
  }

  // Copy immediately so even if the user manually presses Cmd+V/Ctrl+V early, it is ready
  await copyToClipboard(text, platform);

  if (delayMs > 0) {
    await sleep(delayMs);
  }

  if (method === 'type') {
    await typeTextKeystrokes(text, platform);
  } else {
    await sendPasteKeystroke(platform);
  }

  return {
    ok: true,
    platform,
    method,
    charactersInserted: text.length,
  };
}

export async function tabFillSoapIntoEmr(soap, options = {}) {
  const method = options.method || 'paste';
  const delayMs = Math.max(0, Number(options.delaySeconds ?? 3) * 1000);
  const tabDelayMs = Math.max(80, Number(options.tabDelayMs ?? 250));
  const platform = options.platform || process.platform;
  const order = Array.isArray(options.fields) && options.fields.length > 0
    ? options.fields
    : ['subjective', 'objective', 'assessment', 'plan'];

  const values = order.map((key) => String(soap?.[key] ?? '').trim());
  if (values.every((v) => !v)) {
    throw new Error('SOAP note is empty; nothing to fill.');
  }

  if (delayMs > 0) {
    await sleep(delayMs);
  }

  for (let i = 0; i < values.length; i++) {
    const val = values[i];
    if (val) {
      if (method === 'type') {
        await typeTextKeystrokes(val, platform);
      } else {
        await copyToClipboard(val, platform);
        await sleep(60);
        await sendPasteKeystroke(platform);
      }
    }
    if (i < values.length - 1) {
      await sleep(tabDelayMs);
      await sendTabKeystroke(platform);
      await sleep(tabDelayMs);
    }
  }

  return {
    ok: true,
    platform,
    method,
    fieldsFilled: order,
  };
}

export function getEmrPlatformCapabilities(platform = process.platform) {
  if (platform === 'darwin') {
    return {
      platform: 'macOS',
      pasteShortcut: 'Cmd+V',
      supportsAutoPaste: true,
      supportsAutoType: true,
      supportsTabFill: true,
      permissionHint:
        'macOS 首次使用「自動寫入看診系統」時，請於「系統設定 → 隱私權與安全性 → 輔助使用」勾選允許終端機（Terminal）或 Node。',
    };
  }
  if (platform === 'win32') {
    return {
      platform: 'Windows',
      pasteShortcut: 'Ctrl+V',
      supportsAutoPaste: true,
      supportsAutoType: true,
      supportsTabFill: true,
      permissionHint:
        'Windows 診間電腦若看診系統以系統管理員身分執行，請同樣以系統管理員身分啟動 MediListen 以確保可自動貼上。',
    };
  }
  return {
    platform,
    pasteShortcut: 'Ctrl+V',
    supportsAutoPaste: true,
    supportsAutoType: true,
    supportsTabFill: true,
    permissionHint: 'Requires xclip/xsel and xdotool on Linux.',
  };
}
