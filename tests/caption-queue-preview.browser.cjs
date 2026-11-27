'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {mkdtemp, readFile, rm} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');

test('queue and media review use a fixture-only provider and preserve explicit saves', async t => {
  let out = process.env.WG_CAPTION_PREVIEW_DIST;
  if (!out) {
    out = await mkdtemp(path.join(tmpdir(), 'wg-caption-queue-'));
    t.after(() => rm(out, {recursive:true,force:true}));
    const {buildCaptionQueuePreview} = await import('../scripts/build-caption-queue-preview.mjs');
    await buildCaptionQueuePreview(out);
  }
  const launch = process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'};
  const browser = await chromium.launch({headless:true,...launch});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:410,height:860}});
  const requests = [], errors = [], unexpected = [];
  page.on('pageerror', error => errors.push(error.message));
  const origin = 'https://caption-preview.test';
  // Vercel protects the HTML, fixture images, and caption endpoint with the same session cookie.
  await page.addInitScript(() => {
    const fetchWithSession = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const request = new Request(input, init);
      if (request.credentials !== 'same-origin' || request.mode !== 'same-origin') {
        throw Error('Preview requests must carry the session cookie only to the preview origin.');
      }
      return fetchWithSession(request);
    };
  });
  const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a+UYAAAAASUVORK5CYII=', 'base64');
  const tags = ['#truckart','#stepside','#pickup','#garagelife','#wolfsGarage'];
  const captions = ['Red tin rides low.', 'Silver wheels set it off.'];
  let failProvider = false;
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && url.pathname === '/api/caption-preview' && route.request().method() === 'POST') {
      const payload = route.request().postDataJSON();
      requests.push(payload);
      if (failProvider) return route.fulfill({status:503,json:{error:'Unavailable'}});
      const caption = captions[requests.length - 1];
      return route.fulfill({json:{stop_reason:'end_turn',content:[{type:'text',text:JSON.stringify({caption,hashtags:tags})}]}});
    }
    if (url.origin === origin && url.pathname === '/fixtures/truck.png') return route.fulfill({body:picture,contentType:'image/png'});
    if (url.origin === origin && /^\/(social-queue\.html|queue\/[\w.-]+)$/.test(url.pathname)) {
      const mime = {'.html':'text/html','.js':'application/javascript','.css':'text/css'};
      return route.fulfill({body:await readFile(path.join(out,url.pathname.slice(1))),contentType:mime[path.extname(url.pathname)]});
    }
    unexpected.push(url.href);
    return route.abort();
  });
  await page.goto(origin + '/social-queue.html');
  const field = id => page.locator('#' + id);
  const action = id => page.locator('[data-act="' + id + '"]');
  const original = await field('capText').inputValue();
  await field('capSuggestion').fill('Shorter.');
  await action('save-feedback').click();
  await page.getByText('Suggestion saved for this post.').waitFor();
  await action('regenerate-caption').click();
  await field('capCandidate').waitFor();
  assert.equal(await field('capText').inputValue(), original);
  assert.match(await field('capCandidate').inputValue(), /Red tin rides low/);
  await action('use-generated').click();
  await action('use-caption').click();
  await page.getByText('Caption saved. No new voice example.').waitFor();
  await action('view-media').click();
  assert.equal(await field('mr-caption').inputValue(), captions[0]);
  assert.equal(await field('mr-suggestion').inputValue(), 'Shorter.');
  await field('mr-regenerate').click();
  await field('mr-new-caption').waitFor();
  assert.equal(await field('mr-caption').inputValue(), captions[0]);
  await field('mr-use-draft').click();
  await field('mr-save-changes').click();
  assert.equal(await field('mr-caption').inputValue(), captions[1]);
  await field('mr-close').click();
  assert.equal(await field('capText').inputValue(), captions[1]);

  failProvider = true;
  await field('capText').fill('Owner draft before outage.');
  await action('regenerate-caption').click();
  await page.getByText('Caption preview failed (HTTP 503).').waitFor();
  assert.equal(await field('capText').inputValue(), 'Owner draft before outage.');
  assert.equal(await field('capCandidate').count(), 0);
  assert.equal(requests.length, 3);
  for (const req of requests) {
    assert.equal(req.previewOperation, 'regenerate');
    assert.equal(req.previewSubject, 'truck');
    assert.match(req.system, /actual subject/);
    const [image,text] = req.messages[0].content;
    assert.deepEqual(image.source, {type:'base64',media_type:'image/png',data:picture.toString('base64')});
    assert.match(text.text, /Shorter\./);
  }
  await page.reload();
  assert.equal(await field('capText').inputValue(), original);
  assert.equal(await field('capSuggestion').inputValue(), '');
  assert.deepEqual(unexpected, []);
  assert.deepEqual(errors, []);
});
