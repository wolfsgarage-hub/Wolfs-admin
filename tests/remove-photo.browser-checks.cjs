'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const clone = value => structuredClone(value);

module.exports = async function testRemoval({context, page, base, calls, getPost, pass}) {
  const endpoint = 'https://pcqoivjzcokgdtlvoona.supabase.co/rest/v1/rpc/social_post_remove_media';
  const original = clone(getPost());
  const before = calls.length;
  const writes = [];
  const device = 'wgq1.' + 'ab'.repeat(32);
  const receipt = 'wgqr1.' + crypto.createHash('sha256').update('wg_queue_revoke:v1:' + device).digest('hex');
  const modal = id => page.locator('#mr-' + id);
  const decoded = () => page.waitForFunction(() =>
    document.querySelector('#mr-stage img')?.naturalWidth > 0 &&
    document.querySelector('#mr-media-status').textContent.includes('viewed'));
  const remove = async function() {
    await modal('remove').click();
    assert.ok(await modal('remove-prompt').isVisible());
    await modal('remove-confirm').click();
  };
  const rpc = async route => {
    const body = route.request().postDataJSON(), post = getPost();
    assert.ok([device,'fixture-only'].includes(body.p_key));
    assert.equal(body.p_id,post.id);
    assert.deepEqual(body.p_expected,{media:post.media,story_media:post.story_media,attachment_edit_revision:post.attachment_edit_revision || 0});
    assert.match(body.p_request_id,/^[0-9a-f-]{36}$/i);
    assert.ok(!writes.some(w=>w.p_request_id===body.p_request_id));
    writes.push(body);
    if(body.p_kind==='feed') {
      assert.ok(Number.isInteger(body.p_index) && body.p_index>=0 && body.p_index<post.media.length);
      post.media.splice(body.p_index,1);
    } else {
      assert.equal(body.p_kind,'story');assert.equal(body.p_index,0);
      post.story_media=null;
    }
    post.attachment_edit_revision=(post.attachment_edit_revision||0)+1;
    await route.fulfill({json:{...post,ok:true,request_id:body.p_request_id,replayed:false}});
  };
  await context.route(endpoint,rpc);
  try {
    const post=getPost();
    const samePath='data/demo/car/slide-1.jpg';
    post.media=[{path:samePath,source_id:'fixture-first',marker:'keep first'},{path:samePath,source_id:'fixture-first',marker:'remove second'}, {path:'data/demo/car/slide-2.jpg',source_id:'fixture-second'}];
    post.story_media={path:samePath,source_id:'fixture-first',marker:'independent story'};
    post.status='pending';
    post.line_order=2;
    const decoy={...clone(post),id:'first-card-do-not-edit',line_order:1,caption_final:'First card, different post.'};
    const lineEndpoint=endpoint.replace('social_post_remove_media','social_line');
    const cards=route=>route.fulfill({json:{ok:true,line:[decoy,post],slot_plan:[],settings:{live_publishing:'off'}}});
    await page.route(lineEndpoint,cards);
    await page.setViewportSize({width:412,height:915});
    await page.goto(base+'/social-queue.html');
    await page.waitForFunction(()=>document.getElementById('capText')?.value==='First card, different post.');
    await page.locator('[data-act="approve"][data-id="'+post.id+'"]').tap();
    assert.match(await modal('post').innerText(),new RegExp(post.id));
    await page.unroute(lineEndpoint,cards);
    await decoded();
    while(await modal('next').isEnabled()) {await modal('next').tap();await decoded();}
    assert.ok(await modal('confirm').isDisabled());
    assert.ok(await modal('approve').isDisabled());
    assert.match(await modal('media-warning').innerText(),/2 repeated attachments/);
    await modal('prev').tap();await decoded();
    await modal('prev').tap();await decoded();
    await modal('remove').tap();
    assert.match(await modal('remove-prompt').innerText(),/photo 2 of 3/i);
    assert.equal(writes.length,0);
    await modal('remove-cancel').tap();
    assert.equal(writes.length,0);
    await remove();
    await page.waitForFunction(()=>document.querySelector('#mr-media-status').textContent.includes('1 of 3 viewed'));
    await decoded();
    assert.equal(writes.length,1);
    assert.equal(writes[0].p_kind,'feed');
    assert.equal(writes[0].p_index,1);
    assert.deepEqual(post.media.map(m=>m.marker),['keep first',undefined]);
    assert.deepEqual(post.story_media,{path:samePath,source_id:'fixture-first',marker:'independent story'});
    assert.match(await modal('media-status').innerText(),/1 of 3 viewed/);
    assert.equal(await modal('confirm').isChecked(),false);
    assert.equal(await modal('confirm').isDisabled(),true);
    assert.equal(await modal('approve').isDisabled(),true);
    pass('duplicate feed and Story cannot approve; touch removal changes only the selected slot and resets photo review');

    await modal('caption').fill('Private unsaved wording.');
    await modal('suggestion').fill('Keep it short.');
    await modal('next').tap();
    await decoded();
    await modal('remove').tap();
    assert.match(await modal('remove-prompt').innerText(),/story/i);
    await modal('remove-confirm').tap();
    await page.waitForFunction(()=>document.querySelector('#mr-media-status').textContent.includes('1 of 2 viewed'));
    assert.equal(writes[1].p_kind,'story');
    assert.equal(post.story_media,null);
    assert.equal(post.media.length,2);
    assert.equal(await modal('caption').inputValue(),'Private unsaved wording.');
    assert.equal(await modal('suggestion').inputValue(),'Keep it short.');
    assert.equal(post.caption_final,original.caption_final);
    pass('removing Story leaves both feed photos and keeps the unsaved caption and suggestion in the reviewer');
    await modal('close').click();

    // A separately authenticated browser tab shares only disposable fixture media.
    post.media=[{path:samePath,source_id:'fixture-first'}];post.story_media={path:samePath,source_id:'fixture-first'};
    const paired=await context.newPage();
    try {
      await paired.addInitScript(({device,receipt})=>{
        localStorage.removeItem('wgEvAdminKey');
        localStorage.setItem('wgQueueDeviceSession',JSON.stringify({
          token:device, revoke_token:receipt, expires_at:new Date(Date.now()+86400000).toISOString()
        }));
      },{device,receipt});
      await paired.goto(base+'/social-queue.html');
      await paired.locator('[data-act="approve"]').first().click();
      await paired.locator('#mr-remove').click();
      await paired.locator('#mr-remove-confirm').click();
      await paired.waitForFunction(()=>document.getElementById('mr-media-status').textContent.includes('1 of 1 viewed'));
      assert.equal(writes.at(-1).p_key,device);
      assert.equal(post.media.length,0);assert.ok(post.story_media);
      assert.ok(await paired.locator('#mr-approve').isDisabled());
      assert.ok(await paired.locator('#mr-confirm').isDisabled());
      pass('a paired browser can remove the last feed photo and a remaining Story cannot approve the car post');
      await paired.locator('#mr-close').click();
    } finally {
      await paired.evaluate(()=>localStorage.removeItem('wgQueueDeviceSession'));
      await paired.close();
    }

    await page.goto(base+'/social-queue.html?demo=1');
    await page.locator('[data-act="approve"]').first().click();
    assert.ok(await modal('remove').isDisabled());
    assert.equal(writes.length,3);
    assert.ok(!calls.slice(before).some(c=>['social_post_caption_v2','social_post_decide','social_post_approve_reviewed','social_post_media','wg-ig-publish','social_setting_set','social_caption_feedback'].includes(c.a)));
    pass('demo review and opening or cancelling the confirmation never write media, voice samples, approvals, or publishing settings');
    await modal('close').click();
  } finally {
    for (const key of Object.keys(getPost())) if (!Object.hasOwn(original,key)) delete getPost()[key];
    Object.assign(getPost(),original);
    await context.unroute(endpoint,rpc);
  }
};
