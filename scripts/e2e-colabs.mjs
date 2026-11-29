#!/usr/bin/env node
// End to end: Codegrill as a problem source of a Utkristi Colabs server, and Codegrill's
// questions pushed into Colabs rooms through Colabs' integrations API (API keys).
//
//   npm run e2e:colabs                # API and room-socket checks
//   npm run e2e:colabs -- --browser   # also drive the Problem card in headless Chrome
//
// Runs Codegrill's real API handler in-process (behind a partner API key) and starts the Colabs
// server from its own checkout in Colabs' E2E test mode: in-memory PGlite database, "uid|email"
// test sign-in for @test.example users, no outgoing requests except to this machine. So the
// LeetCode statement import and solution files on GitHub can't load there; those paths are
// covered by unit tests on both sides.
//
// COLABS_DIR: the Colabs checkout (default ../../rtm-code-editor next to this repo's folder).
// --browser needs Google Chrome (CHROME_PATH) and builds Colabs' test client (build-e2e/) when
// it is missing or older than its src/.
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiHandler } from '../server/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const COLABS = resolve(process.env.COLABS_DIR || join(ROOT, '..', '..', 'rtm-code-editor'));
const BROWSER = process.argv.includes('--browser');
const SOURCE_ID = 'codegrill';
const PARTNER_KEY = `pk-e2e-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
const isWin = process.platform === 'win32';
const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!existsSync(join(COLABS, 'server.js'))) {
  console.error(`Colabs checkout not found at ${COLABS}. Set COLABS_DIR.`);
  process.exit(1);
}
const colabsRequire = createRequire(join(COLABS, 'package.json'));

const freePort = () => new Promise((res, rej) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
  s.on('error', rej);
});

// --- Codegrill (in-process, behind a partner key) ------------------------------------------
async function startCodegrill() {
  const tmp = mkdtempSync(join(tmpdir(), 'codegrill-e2e-'));
  const handler = createApiHandler({ storePath: join(tmp, 'store.json'), requireAuth: false, partnerApiKeys: PARTNER_KEY });
  const server = http.createServer((req, res) => handler(req, res));
  const port = await freePort();
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${port}`, stop: () => { server.close(); rmSync(tmp, { recursive: true, force: true }); } };
}

// --- Colabs (its own checkout, E2E test mode) ----------------------------------------------
function ensurePglite() {
  const deps = join(COLABS, 'scripts', 'e2e', '.deps');
  const p = join(deps, 'node_modules', '@electric-sql', 'pglite');
  if (existsSync(join(p, 'package.json'))) return p;
  log('Installing PGlite into the Colabs checkout (scripts/e2e/.deps, once)...');
  mkdirSync(deps, { recursive: true });
  if (!existsSync(join(deps, 'package.json'))) writeFileSync(join(deps, 'package.json'), '{ "private": true }\n');
  const r = spawnSync(isWin ? 'npm.cmd' : 'npm', ['install', '@electric-sql/pglite@0.5', '--no-audit', '--no-fund'], { cwd: deps, stdio: 'inherit', shell: isWin });
  if (r.status !== 0) throw new Error('Could not install @electric-sql/pglite');
  return p;
}

function newest(dir) {
  let t = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return t;
}
function ensureColabsTestBuild() {
  const index = join(COLABS, 'build-e2e', 'index.html');
  if (existsSync(index) && statSync(index).mtimeMs > Math.max(newest(join(COLABS, 'src')), newest(join(COLABS, 'public')))) return;
  log('Building the Colabs test client (build-e2e/, a few minutes)...');
  const r = spawnSync(isWin ? 'npx.cmd' : 'npx', ['react-scripts', 'build'], {
    cwd: COLABS, stdio: 'inherit', shell: isWin,
    env: { ...process.env, REACT_APP_E2E: '1', BUILD_PATH: 'build-e2e', GENERATE_SOURCEMAP: 'false', CI: 'false', REACT_APP_BACKEND_URL: '' },
  });
  if (r.status !== 0) throw new Error('Colabs client build failed');
}

async function startColabs(codegrillBase) {
  const port = await freePort();
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(DATABASE_URL|NEON_|REDIS_URL|PROBLEM_SOURCES)/.test(k)) delete env[k];
  Object.assign(env, {
    E2E_TEST_MODE: '1', NODE_ENV: 'test', PORT: String(port), PGLITE_PATH: ensurePglite(), DATABASE_URL: 'pglite:memory', LOG_FORMAT: 'text', CORS_ORIGINS: '',
    APP_URL: `http://127.0.0.1:${port}`,
    PROBLEM_SOURCES: JSON.stringify([{ id: SOURCE_ID, name: 'Codegrill', url: `${codegrillBase}/api`, apiKey: PARTNER_KEY, codeHosts: ['raw.githubusercontent.com'], linkHosts: ['codegrill.vercel.app'] }]),
  });
  const proc = spawn(process.execPath, ['server.js'], { cwd: COLABS, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = [];
  const keep = (c) => { out.push(String(c)); if (out.length > 400) out.shift(); };
  proc.stdout.on('data', keep);
  proc.stderr.on('data', keep);
  const base = `http://127.0.0.1:${port}`;
  const end = Date.now() + 90000;
  for (;;) {
    if (proc.exitCode != null) throw new Error(`Colabs exited (${proc.exitCode}):\n${out.join('')}`);
    try { const r = await fetch(`${base}/api/ping`); if (r.ok && (await r.json()).db === 'ready') break; } catch { /* starting */ }
    if (Date.now() > end) throw new Error(`Colabs did not become ready:\n${out.join('')}`);
    await sleep(250);
  }
  return { base, proc, output: () => out.join('') };
}

// --- Helpers --------------------------------------------------------------------------------
const token = (uid) => `${uid}|${uid}@test.example`;
async function call(base, method, path, { as, key, partner, body } = {}) {
  const headers = { ...(body ? { 'Content-Type': 'application/json' } : {}) };
  if (as) headers.Authorization = `Bearer ${token(as)}`;
  if (key) headers.Authorization = `Bearer ${key}`;
  if (partner) headers.Authorization = `Bearer ${partner}`;
  const res = await fetch(`${base}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* text */ }
  return { status: res.status, data };
}
const ok = (r, what) => { assert.ok(r.status >= 200 && r.status < 300, `${what}: HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`); return r.data; };

// A room socket, joined (and signed in when `as` is given).
async function joinRoom(base, roomId, { as, name }) {
  const { io } = colabsRequire('socket.io-client');
  const socket = io(base, { transports: ['websocket'], forceNew: true, reconnection: false });
  const events = [];
  socket.onAny((ev, payload) => events.push([ev, payload]));
  await new Promise((res, rej) => { socket.once('connect', res); socket.once('connect_error', rej); });
  socket.emit('join', { roomId, userName: name, clientId: `e2e-${name}`, idToken: as ? token(as) : undefined, userProfile: as ? { uid: as } : undefined });
  const end = Date.now() + 15000;
  while (!events.some(([ev, p]) => ev === 'joined' && p?.socketId === socket.id)) {
    const denied = events.find(([ev, p]) => ev === 'room-access' && p?.status !== 'in');
    if (denied) throw new Error(`${name} could not join: ${JSON.stringify(denied[1])}`);
    if (Date.now() > end) throw new Error(`${name} did not join ${roomId}`);
    await sleep(50);
  }
  return { socket, events };
}

const results = [];
async function check(name, fn) {
  const t = Date.now();
  try { await fn(); results.push({ name, ok: true }); log(`  ok   ${name} (${Date.now() - t} ms)`); }
  catch (err) { results.push({ name, ok: false }); log(`  FAIL ${name}\n       ${String(err.stack || err).split('\n').slice(0, 5).join('\n       ')}`); process.exitCode = 1; }
}

// --- The run --------------------------------------------------------------------------------
async function main() {
  log(`Colabs checkout: ${COLABS}`);
  if (BROWSER) ensureColabsTestBuild();
  const cg = await startCodegrill();
  log(`Codegrill API: ${cg.base} (partner key required)`);
  const colabs = await startColabs(cg.base);
  const C = colabs.base;
  log(`Colabs (E2E test mode): ${C}`);
  const sockets = [];
  try {
    for (const uid of ['alice', 'carol']) ok(await call(C, 'POST', '/api/user/sync', { as: uid, body: { uid, email: `${uid}@test.example`, name: uid } }), `sync ${uid}`);
    const startsAt = new Date(Date.now() + 2 * 60000).toISOString();
    const { meeting } = ok(await call(C, 'POST', '/api/meetings', { as: 'alice', body: { title: 'Codegrill interview', startsAt, durationMin: 60, invitees: ['carol@test.example'], access: 'public' } }), 'create meeting');
    const room = meeting.roomId;
    log(`Seeded alice (interviewer) and carol (candidate); live interview in room ${room}\n`);

    await check('Codegrill question API needs the partner key', async () => {
      assert.equal((await call(cg.base, 'GET', '/api/questions?q=two')).status, 401);
      assert.equal((await call(cg.base, 'GET', '/api/questions/two-sum', { partner: 'not-the-key-000000' })).status, 401);
      const q = ok(await call(cg.base, 'GET', '/api/questions/two-sum', { partner: PARTNER_KEY }), 'question');
      assert.equal(q.id, 'two-sum');
      assert.ok(q.solutions.length > 0 && q.solutions.every((s) => s.codeUrl.startsWith('https://raw.githubusercontent.com/')));
    });

    await check('Colabs lists Codegrill as a problem source, without its key', async () => {
      const r = ok(await call(C, 'GET', '/api/problem-sources'), 'sources');
      assert.deepEqual(r.sources, [{ id: SOURCE_ID, name: 'Codegrill' }]);
      assert.equal(JSON.stringify(r).includes(PARTNER_KEY), false);
    });

    await check('search through Colabs reaches Codegrill and returns no solutions', async () => {
      const r = ok(await call(C, 'GET', `/api/problem-sources/${SOURCE_ID}/questions?q=two%20sum`), 'search');
      assert.ok(r.questions.some((q) => q.id === 'two-sum'), JSON.stringify(r).slice(0, 300));
      assert.ok(r.topics.length > 0);
      assert.doesNotMatch(JSON.stringify(r), /raw\.githubusercontent|codeUrl|approach/);
      const cf = ok(await call(C, 'GET', `/api/problem-sources/${SOURCE_ID}/questions?platform=codeforces&difficulty=easy`), 'filtered');
      assert.ok(cf.questions.length > 0 && cf.questions.every((q) => q.platform === 'codeforces' && q.difficulty === 'Easy'));
    });

    let imported;
    await check('import gives the room a statement link, and no solution data', async () => {
      imported = ok(await call(C, 'GET', `/api/problem-sources/${SOURCE_ID}/questions/two-sum/import`), 'import');
      assert.deepEqual(imported.link, { source: SOURCE_ID, id: 'two-sum', title: 'Two Sum', url: 'https://codegrill.vercel.app/problems?problem=two-sum' });
      assert.match(imported.text, /leetcode\.com\/problems\/two-sum/); // LeetCode itself is unreachable in test mode
      assert.doesNotMatch(JSON.stringify(imported), /raw\.githubusercontent|codeUrl|One-Pass|approach/i);
    });

    await check('the room gets the problem live; where it came from never reaches the room', async () => {
      const alice = await joinRoom(C, room, { as: 'alice', name: 'Alice' });
      const guest = await joinRoom(C, room, { name: 'Guest' });
      sockets.push(alice.socket, guest.socket);
      alice.socket.emit('problem-change', { roomId: room, text: imported.text, by: 'Alice', tests: imported.tests, harness: imported.harness, link: imported.link });
      const end = Date.now() + 10000;
      while (!guest.events.some(([ev, p]) => ev === 'problem-change' && p?.text?.includes('two-sum'))) {
        if (Date.now() > end) throw new Error('guest did not receive the problem');
        await sleep(50);
      }
      assert.doesNotMatch(JSON.stringify(guest.events), /codegrill\.vercel\.app\/problems|"link"/);
      await sleep(400); // the room saves where it came from
    });

    await check('during the interview: guests and the candidate are refused solutions, the interviewer sees them', async () => {
      const guest = await call(C, 'GET', `/api/rooms/${room}/solutions`);
      assert.equal(guest.status, 401);
      const carol = await call(C, 'GET', `/api/rooms/${room}/solutions`, { as: 'carol' });
      assert.equal(carol.status, 403);
      assert.equal(carol.data.reason, 'interview');
      assert.equal((await call(C, 'GET', `/api/rooms/${room}/solutions/code?language=python`, { as: 'carol' })).status, 403);
      const alice = ok(await call(C, 'GET', `/api/rooms/${room}/solutions`, { as: 'alice' }), 'organiser solutions');
      assert.equal(alice.link.name, 'Codegrill');
      assert.equal(alice.link.url, 'https://codegrill.vercel.app/problems?problem=two-sum');
      assert.ok(alice.question.approach, 'approach shown to the interviewer');
      assert.ok(alice.question.solutions.some((s) => s.language === 'python'));
      assert.doesNotMatch(JSON.stringify(alice), /codeUrl/, 'file URLs stay on the server');
      // The file itself is on GitHub, which test mode can't reach: a clear error, not a leak.
      const code = await call(C, 'GET', `/api/rooms/${room}/solutions/code?language=python`, { as: 'alice' });
      assert.equal(code.status, 502, JSON.stringify(code.data));
    });

    let key;
    let pushedRoom;
    const pushedCode = '# Valid Anagram (from Codegrill)\nclass Solution:\n    def isAnagram(self, s, t):\n        return sorted(s) == sorted(t)\n';
    await check('integrations API: an API key created in Colabs pushes a Codegrill question into a new room', async () => {
      const made = ok(await call(C, 'POST', '/api/integrations/keys', { as: 'alice', body: { name: 'Codegrill e2e' } }), 'create key');
      key = made.key;
      assert.match(key, /^ucl_/);
      const listed = ok(await call(C, 'GET', '/api/integrations/keys', { as: 'alice' }), 'list keys');
      assert.equal(JSON.stringify(listed).includes(key), false, 'the key is shown only once');
      assert.equal((await call(C, 'GET', '/api/integrations/keys', { as: 'carol' })).data.keys.length, 0);
      // What a system holding the key does: read the question from Codegrill, push it to Colabs.
      const q = ok(await call(cg.base, 'GET', '/api/questions/valid-anagram', { partner: PARTNER_KEY }), 'question');
      const r = ok(await call(C, 'POST', '/api/v1/rooms', { key, body: {
        name: 'Anagram interview', language: 'python', access: 'invite', invitees: ['carol@test.example'],
        problem: {
          title: q.title, difficulty: q.difficulty, tags: [q.topicLabel], statement: `Decide whether t is an anagram of s.\n\nStatement: ${q.problemUrl}`,
          examples: [{ input: '"anagram"\n"nagaram"', output: 'true' }],
          source: { name: 'Codegrill', id: q.id, url: q.url },
          solutions: [{ language: 'python', label: 'Python', code: pushedCode, url: q.solutions.find((s) => s.language === 'python')?.url }],
        },
      } }), 'create room');
      pushedRoom = r.roomId;
      assert.equal(r.url, `${C}/editor/${pushedRoom}`);
      const got = ok(await call(C, 'GET', `/api/v1/rooms/${pushedRoom}/problem`, { key }), 'room problem');
      assert.match(got.text, /# Valid Anagram/);
      assert.deepEqual(got.examples, [{ input: '"anagram"\n"nagaram"', output: 'true' }]);
      assert.equal(got.source.solutions, 1);
      assert.equal(JSON.stringify(got).includes('sorted(s)'), false, 'the API never returns solution code');
    });

    await check('pushed solutions: the room owner sees the code, the candidate and guests do not', async () => {
      const code = ok(await call(C, 'GET', `/api/rooms/${pushedRoom}/solutions/code?language=python`, { as: 'alice' }), 'owner code');
      assert.equal(code.code, pushedCode);
      assert.equal((await call(C, 'GET', `/api/rooms/${pushedRoom}/solutions`, { as: 'carol' })).status, 403);
      assert.equal((await call(C, 'GET', `/api/rooms/${pushedRoom}/solutions`)).status, 401);
    });

    await check('API keys: scope, ownership and revocation are enforced', async () => {
      assert.equal((await call(C, 'GET', '/api/v1/me')).status, 401);
      const ro = ok(await call(C, 'POST', '/api/integrations/keys', { as: 'alice', body: { name: 'read only', scopes: ['rooms:read'] } }), 'ro key');
      assert.equal((await call(C, 'PUT', `/api/v1/rooms/${pushedRoom}/problem`, { key: ro.key, body: { problem: { title: 'x' } } })).status, 403);
      const carolKey = ok(await call(C, 'POST', '/api/integrations/keys', { as: 'carol', body: { name: 'carol' } }), 'carol key');
      assert.equal((await call(C, 'GET', `/api/v1/rooms/${pushedRoom}/problem`, { key: carolKey.key })).status, 404, "someone else's key can't read the room");
      assert.equal((await call(C, 'PUT', `/api/v1/rooms/${room}/problem`, { key: carolKey.key, body: { problem: { title: 'Hijack' } } })).status, 404, "nor change the interview room");
      const keys = ok(await call(C, 'GET', '/api/integrations/keys', { as: 'alice' }), 'keys');
      const id = keys.keys.find((k) => k.name === 'Codegrill e2e').id;
      ok(await call(C, 'DELETE', `/api/integrations/keys/${id}`, { as: 'alice' }), 'revoke');
      assert.equal((await call(C, 'GET', '/api/v1/me', { key })).status, 401, 'revoked');
    });

    if (BROWSER) await browserChecks(C);
  } finally {
    for (const s of sockets) s.close();
    colabs.proc.kill();
    cg.stop();
    const errs = colabs.output().split('\n').filter((l) => /Unhandled|TypeError|ReferenceError/.test(l));
    if (errs.length) log(`\nColabs server errors:\n  ${errs.slice(0, 20).join('\n  ')}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  log(`\n${results.length - failed}/${results.length} checks passed.`);
  if (failed) process.exitCode = 1;
}

// --- Headless Chrome: the Problem card ------------------------------------------------------
async function browserChecks(C) {
  const { Browser } = colabsRequire('./scripts/e2e/cdp.js');
  const shots = join(ROOT, 'scripts', '.e2e-shots');
  rmSync(shots, { recursive: true, force: true });
  mkdirSync(shots, { recursive: true });
  const browser = await Browser.launch({ headless: true });
  try {
    const alice = await browser.newPage();
    const roomId = `cg-e2e-${Date.now().toString(36)}`;
    await check('browser: a Codegrill room link imports the question, and its organiser sees the solution bar', async () => {
      await alice.goto(`${C}/login`);
      await alice.click('[data-e2e-user="alice"]');
      await alice.waitFor('location.pathname === "/dashboard"', { what: 'signed in' });
      await alice.goto(`${C}/editor/${roomId}?import=${SOURCE_ID}:two-sum`);
      await alice.waitFor('document.querySelector(\'[data-card="problem"] .pb-view\')?.innerText.includes("two-sum")', { timeout: 40000, what: 'imported problem' });
      await alice.waitFor('!new URLSearchParams(location.search).has("import")', { what: 'import param removed' });
      await alice.waitFor('!!document.querySelector(".ps-sol-toggle")', { timeout: 15000, what: 'solution bar for the room owner' });
      await alice.click('.ps-sol-toggle');
      await alice.waitFor('document.querySelector(".ps-sol-facts")?.innerText.includes("Approach")', { what: 'approach' });
      await alice.screenshot(join(shots, '01-owner-solution.png'));
    });
    const guest = await browser.newPage();
    await check('browser: a guest in the same room sees the problem but no solution bar', async () => {
      await guest.goto(`${C}/editor/${roomId}`);
      await guest.fill('#room-guest', 'Guest Gwen');
      await guest.click('button[type="submit"]', 'Join room');
      await guest.waitFor('!!document.querySelector(\'[data-card="code"]\')', { timeout: 40000, what: 'room for the guest' });
      // A plain room link: open the Problem card from the room's bar, as a person would.
      await guest.waitFor('(() => { if (document.querySelector(\'[data-card="problem"]\')) return true; const b = [...document.querySelectorAll("button")].find((x) => x.innerText.trim() === "problem"); if (b) b.click(); return false; })()', { timeout: 15000, what: 'problem card opened' });
      await guest.waitFor('document.querySelector(\'[data-card="problem"] .pb-view\')?.innerText.includes("two-sum")', { timeout: 20000, what: 'problem for the guest' });
      await sleep(2500);
      assert.equal(await guest.eval('!!document.querySelector(".ps-sol-toggle")'), false);
      await guest.screenshot(join(shots, '02-guest-no-solution.png'));
    });
    await check('browser: the Problem card searches Codegrill and imports a pick', async () => {
      await alice.click('[data-card="problem"] button[aria-label="Import problem"]');
      await alice.click('.pb-import-from button', 'Codegrill');
      await alice.fill('input[aria-label="Search Codegrill"]', 'valid anagram');
      await alice.waitFor('!!document.querySelector(\'button[aria-label="Import Valid Anagram"]\')', { timeout: 15000, what: 'search result' });
      await alice.screenshot(join(shots, '03-picker.png'));
      await alice.click('button[aria-label="Import Valid Anagram"]');
      await alice.waitFor('document.querySelector(\'[data-card="problem"] .pb-view\')?.innerText.includes("valid-anagram")', { timeout: 30000, what: 'imported pick' });
      await guest.waitFor('document.querySelector(\'[data-card="problem"] .pb-view\')?.innerText.includes("valid-anagram")', { timeout: 15000, what: 'guest sees the new problem' });
    });
    await check('browser: Settings > API keys creates a key and shows it once', async () => {
      await alice.goto(`${C}/settings?section=api`);
      await alice.fill('input[aria-label="API key name"]', 'Browser key');
      await alice.click('.ak-form button[type="submit"]');
      const shown = await alice.waitFor('document.querySelector(\'[aria-label="New API key"]\')?.innerText', { what: 'new key' });
      assert.match(shown, /^ucl_/);
      await alice.screenshot(join(shots, '04-api-key.png'));
      await alice.click('.ak-new button', 'Done');
      await alice.waitFor('document.querySelector(\'[aria-label="Your API keys"]\')?.innerText.includes("Browser key") && !document.body.innerText.includes(' + JSON.stringify(shown) + ')', { what: 'listed without the key' });
    });
    log(`  screenshots: ${shots}`);
  } finally { await browser.close(); }
}

main().catch((err) => { console.error(err.stack || err); process.exit(1); });
