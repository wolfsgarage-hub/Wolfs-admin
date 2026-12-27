'use strict';
// Real Chrome against the actual queue page. Every cloud request is a fixture.
// Run with WG_TEST_CHROME pointing to an existing Chrome/Chromium executable.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const ROOT = path.resolve(__dirname, '..');
const SERVICE = 'https://pcqoivjzcokgdtlvoona.supabase.co';
const REPORT = process.env.WG_TEST_REPORT_DIR || path.join(os.tmpdir(), 'wg-photo-order-tests');
const clone = value => JSON.parse(JSON.stringify(value));
const calls = [], errors = [], checks = [];
let browser, server, page, post, base, faults = {}, commits = 0;
const pass = message => { checks.push(message); console.log('PASS ' + message); };
const writes = () => calls.filter(call => call.name === 'social_post_media_reviewed');

function photo(id, width = 1080, height = 566) {
  return {path: base + '/fixtures/' + id + '.svg', source_id: id + '.jpg',
    source_sha256: id.repeat(64), sha256: id.toUpperCase().repeat(64),
    w: width, h: height, aspect: width > height ? '1.91:1' : '4:5', fit: 'contain',
    edit_tier: 'darkroom', crop: {x: 0, y: 0, w: 4000, h: 1848},
    custom: {keep: ['all', 'metadata', id]}};
}
function fixture() {
  return {id: 'fixture-photo-order', kind: 'car', status: 'pending', line_order: 10,
    attachment_edit_revision: 17, pinned_date: null, caption_final: 'Keep the whole picture.',
    caption_author: 'john', caption_options: [{register: 'hit', text: 'Keep the whole picture.'}],
    hashtags: ['#wolfsgarage'], facts: {make: 'Fixture', model: 'Fixture', keep: true},
    tags: {user_tags: [{username: 'fixture_person', x: 0.3, y: 0.4}], collaborators: [], handles_used: []},
    source_ids: ['a.jpg', 'b.jpg', 'c.jpg', 'historical-removed.jpg'],
    media: [photo('a'), photo('b'), photo('c')], story_media: photo('d', 800, 1000),
    created_by: 'fixture', created_at: '2026-12-21T00:00:00Z'};
}
function assertPreserved(before, after) {
  for (const key of ['id', 'kind', 'status', 'caption_final', 'caption_author', 'caption_options',
    'hashtags', 'tags', 'facts', 'source_ids', 'story_media', 'line_order', 'pinned_date']) {
    assert.deepEqual(after[key], before[key], 'unexpected change to ' + key);
  }
}
function svg(id) {
  const portrait = id === 'd', w = portrait ? 800 : 1080, h = portrait ? 1000 : 566;
  const color = {a: '#73402f', b: '#22506c', c: '#356843', d: '#714672'}[id] || '#444';
  return '<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'"><rect width="100%" height="100%" fill="'+color+'"/><rect x="5" y="5" width="'+(w-10)+'" height="'+(h-10)+'" fill="none" stroke="white" stroke-width="10"/><text x="50%" y="50%" text-anchor="middle" fill="white" font-size="100">PHOTO '+id.toUpperCase()+'</text></svg>';
}
function mime(file) {
  return file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' :
    file.endsWith('.js') ? 'application/javascript' : file.endsWith('.json') ? 'application/json' : 'application/octet-stream';
}
async function cloudFixture(route) {
  const request = route.request(), name = new URL(request.url()).pathname.split('/').pop();
  const body = JSON.parse(request.postData() || '{}');
  calls.push({name, body: clone(body)});
  try {
    assert.equal(body.p_key, 'fixture-only', 'only the disposable fixture key is permitted');
    let result;
    if (name === 'social_line') result = {ok: true, line: [clone(post)], counts: {pending: 1, approved: 0},
      settings: {live_publishing: 'off', line_depth: '10'}, slot_plan: []};
    else if (name === 'social_runs' || name === 'social_handles' || name === 'social_comments') result = [];
    else if (name === 'social_caption_context') result = {ok: true, samples: [], feedback: []};
    else if (name === 'social_post_get') {
      if (faults.failReads) {
        faults.failReads--;
        await route.fulfill({status: 503, contentType: 'application/json', body: JSON.stringify({message: 'fixture verification interrupted'})});
        return;
      }
      result = clone(post);
    } else if (name === 'social_post_media_reviewed') {
      assert.equal(post.status, 'pending');
      assert.equal(body.p_id, post.id);
      assert.equal(body.p_expected_revision, post.attachment_edit_revision);
      assert.deepEqual(body.p_expected_media, post.media);
      assert.deepEqual(body.p_expected_story, post.story_media);
      assert.equal(body.p_story, null);
      assert.equal(body.p_clear_story, false);
      assert.equal(Object.hasOwn(body, 'source_ids'), false);
      assert.equal(Object.hasOwn(body, 'p_caption'), false);
      assert.deepEqual(body.p_media.map(item => JSON.stringify(item)).sort(), post.media.map(item => JSON.stringify(item)).sort());
      if (faults.failBeforeCommit) {
        faults.failBeforeCommit--;
        await route.fulfill({status: 503, contentType: 'application/json', body: JSON.stringify({message: 'fixture write interrupted'})});
        return;
      }
      post.media = clone(body.p_media);
      post.attachment_edit_revision++;
      commits++;
      if (faults.failReadAfterCommit) { faults.failReadAfterCommit--; faults.failReads = 1; }
      if (faults.abortAfterCommit) { faults.abortAfterCommit--; await route.abort('failed'); return; }
      result = {ok: true};
    } else throw Error('Forbidden fixture operation: ' + name);
    await route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify(result)});
  } catch (error) {
    errors.push(error.stack || error.message);
    await route.fulfill({status: 500, contentType: 'application/json', body: JSON.stringify({message: 'fixture assertion failed'})});
  }
}
async function decoded() {
  await page.waitForFunction(() => {
    const image = document.querySelector('#mr-stage img');
    return image && image.complete && image.naturalWidth > 0 && document.querySelector('#mr-media-status').textContent.includes('viewed');
  });
}
async function open({decode = true} = {}) {
  await page.goto(base + '/social-queue.html');
  await page.waitForSelector('#capText');
  await page.locator('.detail-jump [data-act="view-media"]').click();
  await page.waitForSelector('#wg-media-review[open]');
  if (decode) await decoded();
}
async function close() {
  await page.locator('#mr-close').click();
  await page.waitForSelector('#wg-media-review', {state: 'detached'});
}
async function order() {
  return page.locator('#mr-order-strip img').evaluateAll(images => images.map(image => new URL(image.src).pathname.split('/').pop().split('.')[0]));
}
async function selected() {
  return page.locator('#mr-order-strip button').evaluateAll(buttons => buttons.findIndex(button => button.getAttribute('aria-pressed') === 'true'));
}
async function expandOrder() {
  if (!await page.locator('#mr-order-panel').evaluate(panel => panel.open)) {
    await page.locator('#mr-order-toggle').click();
  }
  assert.equal(await page.locator('#mr-order-panel').evaluate(panel => panel.open), true);
}
async function makeLastFirst() {
  await expandOrder();
  await page.locator('#mr-order-strip button').nth(2).click();
  await decoded();
  await page.locator('#mr-order-first').click();
  await decoded();
  assert.deepEqual(await order(), ['c', 'a', 'b']);
  assert.equal(await selected(), 0);
}
async function saved() {
  await page.waitForFunction(() => document.querySelector('#mr-order-status').textContent.startsWith('Photo order saved.'));
  await decoded();
}
async function locked() {
  await page.waitForSelector('#mr-order-check', {state: 'visible'});
  for (const id of ['mr-order-save', 'mr-order-reset', 'mr-order-earlier', 'mr-order-later', 'mr-order-first',
    'mr-prev', 'mr-next', 'mr-close', 'mr-enlarge', 'mr-remove', 'mr-save', 'mr-regenerate', 'mr-approve']) {
    assert.equal(await page.locator('#' + id).isDisabled(), true, id + ' must be held while the result is uncertain');
  }
  assert.equal(await page.locator('#mr-caption').evaluate(element => element.readOnly), true);
  assert.equal(await page.locator('#mr-order-strip button').evaluateAll(buttons => buttons.every(button => button.disabled)), true);
  await page.locator('#mr-order-toggle').click();
  assert.equal(await page.locator('#mr-order-panel').evaluate(panel => panel.open), true);
}

(async () => {
  try {
    fs.mkdirSync(REPORT, {recursive: true});
    server = http.createServer((request, response) => {
      const url = new URL(request.url, 'http://localhost');
      const match = url.pathname.match(/^\/fixtures\/([a-d])\.svg$/);
      if (match || url.pathname === '/assets/wolf-logo.png') {
        response.writeHead(200, {'content-type': 'image/svg+xml'}).end(svg(match ? match[1] : 'a'));
        return;
      }
      const file = path.resolve(ROOT, '.' + decodeURIComponent(url.pathname));
      if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        response.writeHead(404).end('fixture not found'); return;
      }
      response.writeHead(200, {'content-type': mime(file)}).end(fs.readFileSync(file));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({headless: true, ...(process.env.WG_TEST_CHROME ? {executablePath: process.env.WG_TEST_CHROME} : {channel: 'chrome'})});
    const context = await browser.newContext({viewport: {width: 1366, height: 768}, hasTouch: true, serviceWorkers: 'block'});
    await context.addInitScript(() => localStorage.setItem('wgEvAdminKey', 'fixture-only'));
    // Only this loopback server may pass through. All cloud requests are intercepted or blocked.
    await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort('blockedbyclient'));
    await context.route(SERVICE + '/**', cloudFixture);
    page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', async dialog => { errors.push('Unexpected native dialog: ' + dialog.type()); await dialog.dismiss(); });

    for (const [width, height] of [[1366, 768], [1229, 608], [1024, 600], [412, 915], [360, 640], [852, 393], [412, 450]]) {
      post = fixture(); faults = {};
      await page.setViewportSize({width, height}); await open();
      const geometry = await page.evaluate(() => {
        const caption = document.querySelector('#mr-caption').getBoundingClientRect();
        const copy = document.querySelector('.mr-copy').getBoundingClientRect();
        const image = document.querySelector('#mr-stage img'), rect = image.getBoundingClientRect();
        const panel = document.querySelector('#mr-order-panel'), toggle = document.querySelector('#mr-order-toggle').getBoundingClientRect();
        return {captionVisiblePixels: Math.max(0, Math.min(caption.bottom, copy.bottom, innerHeight) - Math.max(caption.top, copy.top, 0)),
          imageVisible: rect.top >= 0 && rect.bottom <= innerHeight + 1 && rect.height > 30,
          fit: getComputedStyle(image).objectFit, toggleHeight: toggle.height, expanded: panel.open};
      });
      assert.ok(geometry.captionVisiblePixels > 0, width + 'x' + height + ': caption must be visible before expanding photo order');
      assert.ok(geometry.imageVisible); assert.equal(geometry.fit, 'contain'); assert.ok(geometry.toggleHeight >= 44);
      assert.equal(geometry.expanded, width >= 1024 && height >= 700);
      await page.screenshot({path: path.join(REPORT, 'initial-layout-' + width + '-' + height + '.png')});
      await expandOrder(); assert.equal(await page.locator('#mr-order-strip').isVisible(), true);
      await close();
      pass(width + 'x' + height + ': initial picture and caption visible; accessible photo-order disclosure expands');
    }

    for (const [width, height] of [[1366, 768], [412, 915], [360, 640]]) {
      post = fixture(); faults = {};
      const beforeWrites = writes().length;
      await page.setViewportSize({width, height}); await open();
      assert.deepEqual(await order(), ['a', 'b', 'c']);
      assert.equal(await selected(), 0);
      assert.equal(await page.locator('#mr-order-earlier').isDisabled(), true);
      assert.equal(await page.locator('#mr-order-first').isDisabled(), true);
      const initial = await page.locator('#mr-stage').boundingBox();
      const geom = await page.evaluate(() => {
        const image = document.querySelector('#mr-stage img'), rect = image.getBoundingClientRect(), dialog = document.querySelector('#wg-media-review');
        return {fit: getComputedStyle(image).objectFit, natural: image.naturalWidth,
          visible: rect.top >= 0 && rect.bottom <= innerHeight + 1 && rect.height > 30,
          overflow: dialog.scrollWidth > dialog.clientWidth + 1,
          orderInCopy: !!document.querySelector('.mr-copy .mr-order-panel')};
      });
      assert.equal(geom.fit, 'contain'); assert.ok(geom.natural > 100); assert.ok(geom.visible);
      assert.equal(geom.overflow, false); assert.equal(geom.orderInCopy, true);
      await expandOrder();
      await page.locator('#mr-order-strip button').nth(1).focus();
      await page.keyboard.press('Enter'); await decoded();
      await page.locator('#mr-order-earlier').click(); await decoded();
      assert.deepEqual(await order(), ['b', 'a', 'c']); assert.equal(await selected(), 0);
      await page.locator('#mr-order-later').click(); await decoded();
      assert.deepEqual(await order(), ['a', 'b', 'c']); assert.equal(await selected(), 1);
      assert.equal(await page.locator('#mr-order-save').isDisabled(), true);
      await makeLastFirst();
      assert.equal(await page.locator('#mr-order-cover-warning').isVisible(), true);
      assert.equal(await page.locator('#mr-order-save').isEnabled(), true);
      assert.equal(await page.locator('#mr-remove').isDisabled(), true);
      assert.equal(await page.locator('#mr-regenerate').isDisabled(), true);
      await page.locator('#mr-order-toggle').click();
      assert.equal(await page.locator('#mr-order-panel').evaluate(panel => panel.open), true);
      await page.locator('.mr-copy').evaluate(element => { element.scrollTop = 0; });
      await page.screenshot({path: path.join(REPORT, 'photo-order-' + width + '.png')});
      await page.locator('#mr-caption').fill('An unsaved caption can stay beside this order.');
      assert.equal(await page.locator('#mr-save').isDisabled(), true);
      assert.equal(await page.locator('#mr-approve').isDisabled(), true);
      const after = await page.locator('#mr-stage').boundingBox();
      assert.ok(Math.abs(initial.height - after.height) <= 1, 'order controls must not shrink the photo stage');
      await page.locator('#mr-order-reset').click(); await decoded();
      assert.deepEqual(await order(), ['a', 'b', 'c']); assert.equal(await selected(), 2);
      assert.equal(await page.locator('#mr-order-save').isDisabled(), true);
      await page.locator('#mr-order-toggle').click();
      assert.equal(await page.locator('#mr-order-panel').evaluate(panel => panel.open), false);
      assert.equal(writes().length, beforeWrites);
      assert.deepEqual(post.media, fixture().media);
      await close();
      assert.equal(await page.locator('#capText').inputValue(), 'An unsaved caption can stay beside this order.');
      pass(width + 'x' + height + ': keyboard selection, earlier/later/first, reset, cover warning, full-frame layout and no writes');
    }

    await page.setViewportSize({width: 1366, height: 768});
    post = fixture(); faults = {}; await open();
    while (await page.locator('#mr-next').isEnabled()) { await page.locator('#mr-next').click(); await decoded(); }
    assert.match(await page.locator('#mr-media-status').textContent(), /Story attachment/);
    assert.equal(await page.locator('#mr-order-first').isDisabled(), true);
    await page.locator('#mr-confirm').check(); assert.equal(await page.locator('#mr-approve').isEnabled(), true);
    await makeLastFirst();
    assert.equal(await page.locator('#mr-confirm').isChecked(), false);
    assert.equal(await page.locator('#mr-confirm').isDisabled(), true);
    assert.equal(await page.locator('#mr-approve').isDisabled(), true);
    await page.locator('#mr-order-reset').click(); await close();
    pass('Story stays separate and every local move invalidates completed review/approval confirmation');

    post = fixture(); const original = clone(post); const priorWrites = writes().length;
    await open(); await page.locator('#mr-caption').fill('My unsaved words survive a photo-order save.');
    await makeLastFirst(); await page.locator('#mr-order-save').click(); await saved();
    assert.equal(writes().length, priorWrites + 1);
    assert.deepEqual(post.media, [original.media[2], original.media[0], original.media[1]]);
    assertPreserved(original, post); assert.equal(post.attachment_edit_revision, 18);
    assert.equal(await page.locator('#mr-caption').inputValue(), 'My unsaved words survive a photo-order save.');
    assert.equal(await page.locator('#mr-order-cover-warning').isVisible(), true);
    assert.equal(await page.locator('#mr-confirm').isChecked(), false);
    await close(); assert.equal(await page.locator('#capText').inputValue(), 'My unsaved words survive a photo-order save.');
    assert.equal(await page.locator('.card[data-id="fixture-photo-order"] > img').getAttribute('src'), original.media[2].path);
    assert.equal(await page.locator('#slides .slide img').first().getAttribute('src'), original.media[2].path);
    await open(); assert.deepEqual(await order(), ['c', 'a', 'b']);
    assert.equal(await page.locator('#mr-stage img').getAttribute('src'), original.media[2].path);
    await close();
    assert.equal(writes().length, priorWrites + 1);
    pass('save/reopen persists an exact metadata permutation and new queue/detail cover, preserving Story, source ledger, tags, caption and unsaved caption draft');

    post = fixture(); faults = {}; await open(); const closeWrites = writes().length;
    await page.locator('#mr-caption').fill('Keep this caption after discarding my order.');
    await makeLastFirst(); await page.locator('#mr-enlarge').click(); await page.locator('#mr-close').click();
    assert.equal(await page.locator('#mr-order-close-prompt').isVisible(), true);
    assert.equal(await page.locator('#mr-enlarge').isDisabled(), true);
    await page.locator('#mr-order-toggle').click();
    assert.equal(await page.locator('#mr-order-panel').evaluate(panel => panel.open), true);
    await page.locator('#mr-order-keep').click(); assert.deepEqual(await order(), ['c', 'a', 'b']);
    await page.locator('#mr-close').click(); await page.locator('#mr-order-discard').click();
    await page.waitForSelector('#wg-media-review', {state: 'detached'});
    assert.equal(await page.locator('#capText').inputValue(), 'Keep this caption after discarding my order.');
    assert.equal(writes().length, closeWrites); assert.deepEqual(post.media, fixture().media);
    pass('dirty close has inline keep/discard choices; discarded order never writes and caption edits survive');

    post = fixture(); faults = {abortAfterCommit: 1}; await open(); await makeLastFirst();
    const lostWrites = writes().length; await page.locator('#mr-order-save').click(); await saved();
    assert.equal(writes().length, lostWrites + 1); assert.equal(post.attachment_edit_revision, 18);
    await close(); pass('lost save response after commit is recovered by exact readback without a second write');

    post = fixture(); faults = {failReadAfterCommit: 1}; await open(); await makeLastFirst();
    const readbackWrites = writes().length; await page.locator('#mr-order-save').click(); await locked();
    assert.equal(post.attachment_edit_revision, 18);
    await page.locator('#mr-order-check').click(); await saved();
    assert.equal(writes().length, readbackWrites + 1); await close();
    pass('missing verification read locks navigation/editing/close; Check confirms the committed order without another write');

    post = fixture(); faults = {failBeforeCommit: 1}; await open(); await makeLastFirst();
    const retryStart = writes().length, commitsBeforeRetry = commits;
    await page.locator('#mr-order-save').click(); await locked();
    assert.equal(post.attachment_edit_revision, 17);
    await page.locator('#mr-order-check').click(); await locked();
    assert.equal(writes().length, retryStart + 1);
    await page.locator('#mr-order-retry').click(); await saved();
    assert.equal(writes().length, retryStart + 2); assert.equal(commits, commitsBeforeRetry + 1);
    assert.deepEqual(writes()[retryStart].body, writes()[retryStart + 1].body);
    await close(); pass('failure before commit: Check is read-only and Retry resends exactly the same intended order once');

    post = fixture(); faults = {}; await open(); await makeLastFirst(); const conflictWrites = writes().length;
    post.status = 'approved';
    await page.locator('#mr-order-save').click();
    await page.waitForFunction(() => document.querySelector('#mr-post').textContent.includes('approved'));
    assert.equal(writes().length, conflictWrites); assert.deepEqual(post.media, fixture().media);
    assert.equal(await page.locator('.mr-order-panel').isVisible(), false);
    assert.equal(await page.locator('#mr-approve').isDisabled(), true);
    await close(); pass('concurrent approval is adopted without any order write over the newer state');

    for (const kind of ['single', 'reel', 'video']) {
      post = fixture(); faults = {}; post.story_media = null;
      if (kind === 'single') post.media = [post.media[0]];
      if (kind === 'reel') post.kind = 'reel';
      if (kind === 'video') post.media[1] = {kind: 'video', path: base + '/fixtures/not-played.mp4', source_id: 'video.mp4'};
      await open(); assert.equal(await page.locator('.mr-order-panel').isVisible(), false); await close();
      pass(kind + ': photo-order controls are unavailable');
    }

    assert.deepEqual(errors, []);
    const allowed = new Set(['social_line', 'social_runs', 'social_handles', 'social_comments', 'social_caption_context', 'social_post_get', 'social_post_media_reviewed']);
    assert.equal(calls.every(call => allowed.has(call.name)), true);
    pass('all cloud RPCs were intercepted; no approval, publishing, setting, upload or caption mutations occurred');
    const testedFiles = ['social-queue.html', 'scripts/social-media-review-v1.js', 'scripts/social-media-review-v1.css', 'tests/media-order.browser.cjs'];
    const sourceHashes = Object.fromEntries(testedFiles.map(file => [file, crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, file))).digest('hex')]));
    const report = {passed: checks.length, failed: 0, browser: browser.version(), playwright: require('playwright/package.json').version,
      cloud: 'intercepted fixtures only', liveMutations: 0, fixtureOrderCommits: commits, sourceHashes, checks};
    fs.writeFileSync(path.join(REPORT, 'media-order-report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
  } catch (error) {
    console.error(error.stack || error); if (errors.length) console.error(JSON.stringify(errors)); process.exitCode = 1;
    if (page) await page.screenshot({path: path.join(REPORT, 'media-order-failure.png')}).catch(() => {});
  } finally {
    if (browser) await browser.close();
    if (server) await new Promise(resolve => server.close(resolve));
  }
})();
