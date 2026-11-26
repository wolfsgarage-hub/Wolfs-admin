/* Exercise the deployed queue's sign-in form, tab listeners and poll using isolated RPC responses. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');

const root = path.resolve(__dirname, '..');
const owner = 'fixture-owner';
const retired = 'fixture-retired';
const comment = 'Private fixture comment.';
const signInKey = 'wgEvAdminKey';
const settle = () => new Promise(resolve => setImmediate(resolve));
const response = (body, status = 200) => ({ok: status < 300, status, json: async () => body});
const unauthorized = () => response({code: 'P0001', message: 'unauthorized'}, 400);

async function openQueue({ cached, search = '', intercept } = {}) {
  const html = fs.readFileSync(path.join(root, 'social-queue.html'), 'utf8');
  const { document, Event } = parseHTML(html);
  const values = new Map(cached ? [[signInKey, cached]] : []);
  const requests = [];
  const polls = [];
  const timers = new Map();
  const events = new EventTarget();
  const comments = [{status: 'new', username: 'fixture', text: comment,
    ig_comment_id: 'fixture-comment', commented_at: '2026-11-25T01:00:00Z'}];
  const fixtures = {
    social_line: {ok: true, line: [], settings: {live_publishing: 'off'}, slot_plan: []},
    social_comments: comments,
    social_runs: [],
    social_handles: []
  };
  const api = {intercept};
  const ctx = {
    document, Event, URL, URLSearchParams, AbortController, navigator: {},
    location: new URL('https://queue.invalid/social-queue.html' + search),
    console: {log(){}},
    requestAnimationFrame: cb => cb(),
    setInterval: (cb, ms) => { if (ms === 60000) polls.push(cb); return 1; },
    clearInterval(){},
    setTimeout(callback, ms) {
      const id = Symbol();
      timers.set(id, {callback, ms});
      return id;
    },
    clearTimeout: id => timers.delete(id),
    addEventListener: events.addEventListener.bind(events),
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: key => values.delete(key)
    },
    prompt: () => assert.fail('Unexpected native credential prompt'),
    confirm: () => assert.fail('Unexpected confirmation'),
    async fetch(url, options) {
      const name = new URL(url).pathname.split('/').pop();
      const body = JSON.parse(options.body);
      requests.push({name, body});
      const override = await api.intercept?.(name, body, options.signal);
      if (override) return override;
      if (body.p_key !== owner) return unauthorized();
      assert.ok(Object.hasOwn(fixtures, name), 'Unexpected operation: ' + name);
      return response(fixtures[name]);
    }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const script of document.querySelectorAll('script')) {
    const src = script.getAttribute('src');
    const code = src
      ? fs.readFileSync(path.join(root, src.split('?')[0]), 'utf8')
      : script.textContent;
    vm.runInContext(code, ctx);
  }
  const el = id => document.getElementById(id);
  await settle();
  return Object.assign(api, {
    el, values, requests, events, timers,
    async poll() { for (const cb of polls) cb(); await settle(); },
    async submit(value) {
      el('queueOwnerKey').value = value;
      el('queueSignIn').dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
      await settle();
    },
    async tab(name) { document.querySelector('.tab[data-tab="'+name+'"]').click(); await settle(); },
    locked() {
      assert.equal(el('queueContent').hidden, true);
      assert.equal(el('queueSignIn').hidden, false);
      assert.equal(el('queueOwnerKey').type, 'password');
      assert.ok(el('queueAuthStatus').textContent.trim());
      assert.equal(el('liveBtn').disabled, true);
    }
  });
}

test('a fresh queue waits for an explicit sign-in, including during idle polls', async () => {
  const page = await openQueue({search: '?tab=comments'});
  page.locked();
  await page.poll();
  await page.poll();
  assert.equal(page.requests.length, 0);
  await page.submit(owner);
  assert.equal(page.el('queueContent').hidden, false);
  assert.equal(page.el('queueSignIn').hidden, true);
  assert.equal(page.values.get(signInKey), owner);
  assert.ok(page.el('paneComments').classList.contains('on'));
  assert.match(page.el('tabComments').textContent, /Private fixture comment/);
});

test('a rejected cached key is retired once and sign-in restores the requested tab', async () => {
  const page = await openQueue({cached: retired, search: '?tab=comments'});
  page.locked();
  assert.equal(page.values.has(signInKey), false);
  assert.equal(page.requests.length, 1);
  await page.poll();
  assert.equal(page.requests.length, 1);
  await page.submit(retired);
  page.locked();
  assert.equal(page.values.has(signInKey), false);
  await page.submit(owner);
  assert.equal(page.el('queueContent').hidden, false);
  assert.match(page.el('tabComments').textContent, /Private fixture comment/);
});

test('explicit lock clears the private panes and cached credentials and keeps the queue idle', async () => {
  const page = await openQueue({cached: owner, search: '?tab=comments'});
  assert.match(page.el('tabComments').textContent, /Private fixture comment/);
  page.values.set('wgProxyToken', 'fixture-proxy');
  page.values.set('wg:proxytok', 'fixture-legacy-proxy');
  page.el('lockBtn').click();
  await settle();
  page.locked();
  for (const key of [signInKey, 'wgProxyToken', 'wg:proxytok']) assert.equal(page.values.has(key), false);
  assert.doesNotMatch(page.el('queueContent').textContent, /Private fixture comment/);
  const before = page.requests.length;
  await page.poll();
  assert.equal(page.requests.length, before);
});

test('when authorization fails during Skip, re-entry restores Comments without repeating the change', async () => {
  const page = await openQueue({cached: owner});
  await page.tab('comments');
  page.intercept = name => name === 'social_comment_set' ? unauthorized() : null;
  page.el('tabComments').querySelector('[data-act="c-skip"]').click();
  await settle();
  page.locked();
  await page.submit(owner);
  assert.ok(page.el('paneComments').classList.contains('on'));
  assert.match(page.el('tabComments').textContent, /Private fixture comment/);
  assert.deepEqual(page.requests.filter(r => r.name === 'social_comment_set').map(r => r.body.p_status), ['skipped']);
  assert.equal(page.requests.some(r => /setting_set|decide|publish|comment_reply/.test(r.name)), false);
});

test('a temporary service failure preserves the cached owner key', async () => {
  const page = await openQueue({cached: owner, intercept: name =>
    name === 'social_line' ? response({message: 'Temporary outage'}, 503) : null});
  assert.equal(page.values.get(signInKey), owner);
  assert.doesNotMatch(page.el('queueAuthStatus').textContent, /invalid|incorrect|rejected|bad key/i);
  assert.equal(page.el('queueContent').hidden, true);
  assert.equal(page.el('queueRetry').hidden, false);
  page.intercept = null;
  page.el('queueRetry').click();
  await settle();
  assert.equal(page.el('queueContent').hidden, false);
  assert.equal(page.values.get(signInKey), owner);
});

test('a key entered during an outage is persisted only after its retry succeeds', async () => {
  const page = await openQueue({intercept: name =>
    name === 'social_line' ? response({message: 'Temporary outage'}, 503) : null});
  await page.submit(owner);
  assert.equal(page.values.has(signInKey), false);
  assert.equal(page.el('queueContent').hidden, true);
  page.intercept = null;
  page.el('queueRetry').click();
  await settle();
  assert.equal(page.el('queueContent').hidden, false);
  assert.equal(page.values.get(signInKey), owner);
});

for (const status of [200, 400]) {
  test('a late HTTP '+status+' from a locked session cannot affect its replacement', async () => {
    const page = await openQueue({cached: owner, search: '?tab=comments'});
    let finish;
    page.intercept = name => name === 'social_comments' ? new Promise(resolve => { finish = resolve; }) : null;
    await page.tab('comments');
    assert.equal(typeof finish, 'function');
    page.el('lockBtn').click();
    await settle();
    page.intercept = null;
    await page.submit(owner);
    assert.match(page.el('tabComments').textContent, /Private fixture comment/);
    finish(status === 200 ? response([]) : unauthorized());
    await settle();
    assert.equal(page.el('queueContent').hidden, false);
    assert.equal(page.values.get(signInKey), owner);
    assert.match(page.el('tabComments').textContent, /Private fixture comment/);
  });
}

test('clearing the shared key in another tab immediately hides private comments', async () => {
  const page = await openQueue({cached: owner, search: '?tab=comments'});
  assert.match(page.el('tabComments').textContent, /Private fixture comment/);
  page.values.delete(signInKey);
  const change = new Event('storage');
  Object.defineProperty(change, 'key', {value: signInKey});
  page.events.dispatchEvent(change);
  await settle();
  page.locked();
  assert.doesNotMatch(page.el('queueContent').textContent, /Private fixture comment/);
  const before = page.requests.length;
  await page.poll();
  assert.equal(page.requests.length, before);
});

test('a gateway unauthorized response is distinct from an owner-key rejection', async () => {
  const page = await openQueue({cached: owner});
  page.intercept = name => name === 'social_comments' ? response({message: 'Unauthorized'}, 401) : null;
  await page.tab('comments');
  assert.equal(page.el('queueContent').hidden, false);
  assert.equal(page.values.get(signInKey), owner);
  assert.match(page.el('tabComments').textContent, /failed/i);
});


test('a stalled validation body times out, offers retry and never replays a write', async () => {
  const page = await openQueue({cached: owner, intercept: (name, body, signal) =>
    name === 'social_line' ? {
      ok: true, status: 200,
      json: () => new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {once: true});
      })
    } : null});
  assert.equal(page.el('queueContent').hidden, true);
  assert.equal(page.el('queueUnlock').disabled, true);
  const deadline = [...page.timers.values()].find(timer => timer.ms === 15000);
  assert.ok(deadline);
  deadline.callback();
  await settle();
  assert.equal(page.el('queueRetry').hidden, false);
  assert.equal(page.el('queueUnlock').disabled, false);
  assert.equal(page.values.get(signInKey), owner);
  await page.poll();
  assert.deepEqual(page.requests.map(r => r.name), ['social_line']);
  page.intercept = null;
  page.el('queueRetry').click();
  await settle();
  assert.equal(page.el('queueContent').hidden, false);
  assert.ok(page.requests.every(r => ['social_line', 'social_runs', 'social_handles'].includes(r.name)));
});
