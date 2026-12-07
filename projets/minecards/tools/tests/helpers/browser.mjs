/**
 * Browser harness shared by the save editor tests: a loopback server for the project, a throwaway
 * headless Chrome driven over the DevTools Protocol, and two helpers to run JavaScript in its page.
 *
 * The editor is one large DOM module: the only way to test it is to run it, and the pages need a
 * Node with a global `WebSocket` (22+). `findChrome()` answers null when the machine has none, so
 * each test can skip instead of failing.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Root of the project the pages are served from. */
export const PROJECT_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

/** Waits for a number of milliseconds. */
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Chrome binary, from `CHROME_PATH` or the usual locations. */
export function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : null,
    process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : null,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean);
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found) return found;
  for (const name of ['google-chrome', 'chromium', 'chromium-browser']) {
    const probe = spawnSync('which', [name], { encoding: 'utf8' });
    if (probe.status === 0 && probe.stdout.trim() !== '') return probe.stdout.trim();
  }
  return null;
}

/** Serves the project over loopback, uncached, on an ephemeral port. */
export async function serveProject(root = PROJECT_ROOT) {
  const server = http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const file = path.resolve(root, '.' + (pathname.endsWith('/') ? `${pathname}index.html` : pathname));
    if (!file.startsWith(root)) return response.writeHead(403).end();
    fsp.readFile(file).then(
      (data) => response
        .writeHead(200, {
          'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
          'cache-control': 'no-store',
        })
        .end(data),
      () => response.writeHead(404).end()
    );
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return { server, port: server.address().port };
}

/**
 * Starts headless Chrome on a throwaway profile and speaks DevTools on its first page target: no
 * browser session, no per-command timer (the test timeout bounds the whole scenario).
 */
export async function openChrome(executable) {
  const profile = await fsp.mkdtemp(path.join(os.tmpdir(), 'mc-editor-smoke-'));
  const child = spawn(
    executable,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--mute-audio',
      '--disable-gpu',
      '--host-resolver-rules=MAP localhost 127.0.0.1',
      'about:blank',
    ],
    { stdio: 'ignore', windowsHide: true }
  );

  let target = null;
  for (let attempt = 0; attempt < 150 && !target; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Chrome exited with ${child.exitCode}.`);
    const portFile = path.join(profile, 'DevToolsActivePort');
    if (existsSync(portFile)) {
      const port = (await fsp.readFile(portFile, 'utf8')).split('\n')[0].trim();
      const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json(), () => []);
      target = list.find((entry) => entry.type === 'page' && entry.webSocketDebuggerUrl) ?? null;
    }
    if (!target) await sleep(100);
  }
  if (!target) throw new Error('Chrome did not expose a page target.');

  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));
  const exceptions = [];
  const pending = new Map();
  let nextId = 0;
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    } else if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails;
      exceptions.push(details.exception?.description ?? details.text);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, (message) => (message.error ? reject(new Error(message.error.message)) : resolve(message.result)));
    socket.send(JSON.stringify({ id, method, params }));
  });
  await send('Runtime.enable');

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await send('Browser.close').catch(() => {});
    socket.close();
    child.kill();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      try {
        await fsp.rm(profile, { recursive: true, force: true });
        break;
      } catch {
        await sleep(200);
      }
    }
  };
  return { send, close, exceptions };
}

/** Evaluates an expression in the page and returns its JSON value. */
export async function evaluate(send, expression, awaitPromise = false) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
  if (result.exceptionDetails) {
    throw new Error(`Page error: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`);
  }
  return result.result?.value;
}

/**
 * Unlocks the admin save editor with its local bypass password.
 *
 * The password handler belongs to the editor module, so a click can land before it is wired: the
 * form would then submit natively and reload the page. A dispatched `submit` event cannot navigate,
 * so it is repeated until the handler answers by opening the app - no fixed delay, no reload case.
 */
export async function unlockSaveEditor(send) {
  await until(
    send,
    `(() => {
      const app = document.getElementById('app');
      const form = document.getElementById('lock-form');
      const input = document.getElementById('lock-input');
      if (!app) return false;
      if (!app.hidden) return true;
      if (!form || !input) return false;
      input.value = '--skip';
      form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
      return !app.hidden;
    })()`,
    20000,
    'the editor to unlock'
  );
  await until(
    send,
    `document.querySelectorAll('.editor-tab').length > 0
      && !(document.getElementById('key-status')?.textContent ?? '').includes('Chargement')`,
    30000,
    'the editor catalogues to load'
  );
}

/** Polls an expression until it is truthy, failing at the deadline. */
export async function until(send, expression, timeoutMs, label, awaitPromise = false) {
  const deadline = Date.now() + timeoutMs;
  do {
    if (await evaluate(send, expression, awaitPromise).catch(() => false)) return;
    await sleep(150);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${label}.`);
}
