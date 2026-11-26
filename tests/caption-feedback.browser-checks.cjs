'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}

// Run through the page's normal touch handlers. The parent test owns the loopback
// server, real demo pictures and intercepted Supabase requests for this session.
module.exports = async function testFeedback({page, context, base, calls, getPost, pass}) {
  const tags = ['#wolfsgarage', '#classictrucks', '#c10', '#hotrods', '#pnwcars'];
  const savedSuggestions = new Map();
  const pendingReads = new Map();
  const contextReads = [];
  const suggestionWrites = [];
  const requests = [];
  let modelCaption = '';
  let alternateCaption;
  const service = 'https://pcqoivjzcokgdtlvoona.supabase.co';
  const intercept = async (pathname, respond) => {
    await context.route(service + pathname, async route => {
      const body = route.request().postDataJSON();
      await route.fulfill({json: await respond(body)});
    });
  };
  await intercept('/rest/v1/rpc/social_caption_context', async body => {
    contextReads.push(body.p_id);
    const feedback = [...savedSuggestions.values()];
    const delay = pendingReads.get(body.p_id);
    if (delay) await delay.promise;
    return {ok: true, samples: [{id: 84, source: 'page-edit', text: 'The budget pulled out early.'}], feedback};
  });
  await intercept('/rest/v1/rpc/social_caption_feedback', body => {
    const feedback = {post_id: body.p_id, scope: body.p_scope, note: body.p_note};
    suggestionWrites.push(feedback);
    savedSuggestions.set(body.p_id, feedback);
    return {ok: true, ...feedback};
  });
  await intercept('/functions/v1/anthropic-proxy', body => {
    requests.push(body);
    return {content: [{type: 'text', text: JSON.stringify({caption: modelCaption, alternate_caption: alternateCaption, hashtags: tags})}]};
  });

  await page.setViewportSize({width: 412, height: 915});
  await page.goto(base + '/social-queue.html');
  const act = name => page.locator('[data-act="' + name + '"]');
  const field = id => page.locator('#' + id);
  const captionWrites = () => calls.filter(call => call.a === 'social_post_caption_v2');
  const approvals = () => calls.filter(call => ['social_post_decide','social_post_approve_reviewed'].includes(call.a)).length;
  const initialWriteCount = captionWrites().length;
  const initialApprovals = approvals();
  const original = getPost().caption_final;

  async function waitText(id, match) {
    await page.waitForFunction(({id, pattern}) => {
      const node = document.getElementById(id);
      return node && new RegExp(pattern, 'i').test(node.textContent);
    }, {id, pattern: match}, {timeout: 6000});
  }
  async function waitCandidate(id, caption) {
    await page.waitForFunction(({id, caption}) => {
      const node = document.getElementById(id);
      return node && node.value.includes(caption) && node.getClientRects().length > 0;
    }, {id, caption}, {timeout: 6000});
  }
  function assertDraftOnly() {
    assert.equal(captionWrites().length, initialWriteCount);
    assert.equal(approvals(), initialApprovals);
    assert.equal(getPost().caption_final, original);
  }
  async function assertUnavailable(button) {
    assert.ok(!(await button.isVisible()) || !(await button.isEnabled()), 'old candidate remains actionable');
  }

  const note = 'Lead with the punch. Ease up on the guy who built it.';
  await field('capSuggestion').fill(note);
  await field('capRemember').check();
  await act('save-feedback').tap();
  await waitText('capFeedbackStatus', 'saved');
  assert.deepEqual(savedSuggestions.get(getPost().id), {post_id: getPost().id, scope: 'all', note});
  await page.reload();
  await page.waitForFunction(note => document.getElementById('capSuggestion')?.value === note, note);
  assert.equal(await field('capRemember').isChecked(), true);
  assertDraftOnly();
  pass('phone tap saves a global suggestion, restores it after reload and leaves the pending caption intact');

  modelCaption = 'That stance used up the lunch money.';
  await act('regenerate-caption').tap();
  await waitCandidate('capCandidate', modelCaption);
  assert.equal(await field('capText').inputValue(), original);
  assertDraftOnly();
  const firstRequest = JSON.stringify(requests.at(-1).messages);
  assert.ok(firstRequest.includes(note) && firstRequest.includes('The budget pulled out early.'));
  pass('phone Regenerate shows a separate candidate and sends the saved style note and owner example');

  modelCaption = original;
  await act('regenerate-caption').tap();
  await waitText('capFeedbackStatus', 'same wording');
  await assertUnavailable(act('use-generated'));
  assert.equal(await field('capText').inputValue(), original);
  assertDraftOnly();
  pass('queue editor reports repeated caption wording, clears the previous candidate and preserves the owner text');

  alternateCaption = 'That stance spent the lunch money.';
  const beforeAlternate = requests.length;
  await act('regenerate-caption').tap();
  await waitCandidate('capCandidate', alternateCaption);
  assert.equal(requests.length, beforeAlternate + 1);
  assert.equal(await field('capText').inputValue(), original);
  assertDraftOnly();
  pass('when the primary echoes the owner, the queue offers its fresh alternate from one generation request');
  await act('use-generated').tap();
  assert.equal(await field('capText').inputValue(), alternateCaption);
  alternateCaption = undefined;
  assertDraftOnly();
  await act('use-caption').tap();
  await waitText('msg', 'saved');
  assert.equal(captionWrites().length, initialWriteCount + 1);
  assert.equal(captionWrites().at(-1).body.p_author, 'machine');
  assert.equal(getPost().status, 'pending');
  assert.equal(approvals(), initialApprovals);
  pass('Use This Draft only changes the editor; a separate Save Caption tap stores machine attribution and preserves pending status');

  await act('view-media').first().tap();
  await page.waitForFunction(() => document.getElementById('mr-media-status')?.textContent.includes('viewed'));
  const savedCaption = getPost().caption_final;
  modelCaption = 'Low enough to ask the driveway first.';
  await field('mr-regenerate').tap();
  await waitCandidate('mr-new-caption', modelCaption);
  assert.equal(await field('mr-caption').inputValue(), savedCaption);
  assert.ok(await field('mr-stage').locator('img').evaluate(img => img.naturalWidth > 0));
  modelCaption = savedCaption;
  await field('mr-regenerate').tap();
  await waitText('mr-message', 'same wording');
  await assertUnavailable(field('mr-use-draft'));
  assert.equal(await field('mr-caption').inputValue(), savedCaption);
  assert.equal(await field('mr-approve').isDisabled(), true);
  assert.equal(captionWrites().length, initialWriteCount + 1);
  pass('photo dialog tap detects repeated wording and clears its stale candidate beside a decoded photo');

  const perPostNote = 'Keep this one to the first sentence.';
  await field('mr-suggestion').fill(perPostNote);
  await field('mr-remember').uncheck();
  await field('mr-feedback-save').tap();
  await waitText('mr-message', 'suggestion saved');
  assert.equal(savedSuggestions.get(getPost().id).scope, 'post');
  alternateCaption = 'Low enough to argue with the driveway.';
  const beforeModalAlternate = requests.length;
  await field('mr-regenerate').tap();
  await waitCandidate('mr-new-caption', alternateCaption);
  assert.equal(requests.length, beforeModalAlternate + 1);
  assert.equal(await field('mr-caption').inputValue(), savedCaption);
  assert.equal(captionWrites().length, initialWriteCount + 1);
  assert.equal(approvals(), initialApprovals);
  pass('photo review offers the alternate from the same request while the saved caption is still shown');
  await field('mr-use-draft').tap();
  assert.equal(await field('mr-caption').inputValue(), alternateCaption);
  assert.equal(await field('mr-confirm').isChecked(), false);
  assert.equal(await field('mr-approve').isDisabled(), true);
  await field('mr-caption').fill('That driveway just put in for overtime.');
  await field('mr-save').tap();
  await waitText('mr-message', 'caption saved');
  assert.equal(captionWrites().at(-1).body.p_author, 'john');
  assert.equal(getPost().status, 'pending');
  assert.equal(approvals(), initialApprovals);
  await field('mr-close').tap();
  pass('photo-dialog touch controls save a post-only note, stage a new draft, then save the owner rewrite for later drafts');

  const firstId = getPost().id, otherId = 'fixture-second-review';
  const otherNote = 'Let the truck get the last word.';
  savedSuggestions.set(otherId, {post_id: otherId, scope: 'all', note: otherNote});
  const otherRead = deferred(), photo = deferred();
  pendingReads.set(otherId, otherRead);
  const heldPhotoUrl = base + '/held-photo.jpg';
  await page.route(heldPhotoUrl, async route => {
    await photo.promise;
    await route.fulfill({path: path.join(__dirname, '../data/demo/car/slide-1.jpg'), contentType: 'image/jpeg'});
  });
  const lineUrl = service + '/rest/v1/rpc/social_line';
  await page.route(lineUrl, route => route.fulfill({json: {
    line: [{...getPost(), line_order: 1}, {...getPost(), id: otherId, line_order: 2,
      media: [{path: heldPhotoUrl, cover_path: 'data/demo/car/slide-1.jpg'}], story_media: null}],
    settings: {live_publishing: 'off'}
  }}));
  const waitValue = (id, value) => page.waitForFunction(({id, value}) =>
    document.getElementById(id)?.value === value, {id, value}, {timeout: 6000});
  const review = id => page.locator('button[data-act="approve"][data-id="' + id + '"]');
  const beforeWrites = [captionWrites().length, approvals(), suggestionWrites.length];
  await page.reload();
  await waitValue('capSuggestion', perPostNote);
  await review(otherId).tap();
  await waitText('mr-post', otherId);
  assert.equal(await field('mr-suggestion').inputValue(), '');
  otherRead.resolve();
  await waitValue('mr-suggestion', otherNote);
  assert.equal(contextReads.filter(id => id === otherId).length, 1);
  assert.equal(await field('mr-remember').isChecked(), true);
  assert.equal(await field('capSuggestion').inputValue(), perPostNote);
  assert.equal(await field('mr-stage').locator('img').evaluate(img => img.complete), false);
  assert.equal(await field('mr-confirm').isDisabled(), true);
  assert.equal(await field('mr-approve').isDisabled(), true);
  photo.resolve();
  await waitText('mr-media-status', 'viewed');
  await field('mr-close').tap();
  await page.unroute(heldPhotoUrl);
  pendingReads.delete(otherId);
  pass('Review Post opens an unselected card and restores its own delayed note and scope while its photo is still loading');

  const heldFirst = deferred();
  pendingReads.set(firstId, heldFirst);
  savedSuggestions.set(firstId, {post_id: firstId, scope: 'all', note});
  const firstReadsBefore = contextReads.filter(id => id === firstId).length;
  await page.reload();
  await review(firstId).tap();
  await waitText('mr-media-status', 'viewed');
  await field('mr-remember').check();
  await field('mr-remember').uncheck();
  heldFirst.resolve();
  await waitValue('mr-suggestion', note);
  assert.equal(contextReads.filter(id => id === firstId).length, firstReadsBefore + 1);
  assert.equal(await field('mr-remember').isChecked(), false);
  assert.equal(await field('capRemember').isChecked(), false);
  await field('mr-close').tap();
  assert.equal(await field('capSuggestion').inputValue(), note);
  pass('editor and photo review share one pending read; a scope-only edit survives while the stored note restores');

  const lastRead = deferred();
  pendingReads.set(firstId, lastRead);
  await page.reload();
  await review(firstId).tap();
  const typedNote = 'Keep my opening line.';
  await field('mr-suggestion').fill(typedNote);
  await field('mr-close').tap();
  await review(otherId).tap();
  await waitValue('mr-suggestion', otherNote);
  lastRead.resolve();
  await page.waitForFunction(() => document.getElementById('capRemember')?.checked === true);
  assert.equal(await field('mr-suggestion').inputValue(), otherNote);
  assert.equal(await field('capSuggestion').inputValue(), typedNote);
  assert.deepEqual([captionWrites().length, approvals(), suggestionWrites.length], beforeWrites);
  await field('mr-close').tap();
  await page.unroute(lineUrl);
  pass('typing before a late response preserves owner input, cannot overwrite another open card and makes no writes');
};
