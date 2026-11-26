'use strict';
// Real local Chrome, a fresh browser context and the queue page's actual controls.
// Playwright serves repository assets at the canonical origin. All requests are intercepted.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');

const root = path.resolve(__dirname, '..');
const attempt = 'abee5567-5451-442b-8a9a-100d1b1c3bb1';
const secondAttempt = 'fadf445a-0cd5-4ea9-ba41-38bb2db55e04';
const token = 'wgq1.' + 'ac'.repeat(32);
const revoke = 'wgqr1.' + crypto.createHash('sha256').update('wg_queue_revoke:v1:' + token).digest('hex');
const fixtureComment = 'This comment belongs to the offline browser fixture.';
const expiry = () => new Date(Date.now() + 600000).toISOString();
const digest = value => crypto.createHash('sha256').update(value).digest('base64url');
const origin = 'https://wolfsgarage-hub.github.io';
const url = origin + '/Wolfs-admin/social-queue.html';

async function localAsset(route, pathname) {
  const prefix = '/Wolfs-admin/';
  if (!pathname.startsWith(prefix)) return route.abort();
  const target = path.resolve(root, pathname.slice(prefix.length));
  if (!target.startsWith(root + path.sep) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
    return route.fulfill({status:404,body:''});
  }
  return route.fulfill({path:target});
}

async function run() {
  let browser;
  try {
    browser = await chromium.launch(process.env.CHROME_PATH
      ? {executablePath:process.env.CHROME_PATH,headless:true} : {channel:'chrome',headless:true});
    const context = await browser.newContext();
    let challenge, verifier, approved = false, used = false, revoked = false;
    const calls = [], unexpected = [], errors = [], dialogs = [];
    const tabs = {line:'social_line', handles:'social_handles', comments:'social_comments', runs:'social_runs'};
    context.on('page',page=>{
      page.on('pageerror', err=>errors.push(err.message));
      page.on('dialog',async dialog=>{dialogs.push(dialog.type()); await dialog.dismiss();});
    });
    await context.route('**/*', async route => {
      const req = route.request(), dest = new URL(req.url());
      if (dest.origin === origin) return localAsset(route, dest.pathname);
      if (dest.hostname !== 'pcqoivjzcokgdtlvoona.supabase.co') return route.abort();
      const op = dest.pathname.split('/').pop();
      const body = req.postDataJSON() || {};
      calls.push(op);
      const answer = (result,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(result)});
      const denied = ()=>answer({code:'P0001',message:'unauthorized'},400);
      if (req.method() !== 'POST' || dest.search || dest.hash) {
        unexpected.push(op); return route.abort();
      }
      if (op === 'wg_queue_pair_bind') {
        if (body.p_attempt_id !== attempt || used) return denied();
        challenge = body.p_challenge;
        return answer({code:'03578914', expires_at:expiry()});
      }
      if (op === 'wg_queue_pair_redeem') {
        if (body.p_attempt_id !== attempt || used || digest(body.p_verifier) !== challenge) return denied();
        verifier = body.p_verifier;
        if (!approved) return answer({state:'waiting'});
        used=true; return answer({state:'approved',token,expires_at:expiry(),revoke_token:revoke});
      }
      if (op === 'wg_queue_session_revoke') {
        if (body.p_token !== token && body.p_token !== revoke) return denied();
        revoked=true; return answer({ok:true});
      }
      if (!Object.values(tabs).includes(op)) { unexpected.push(op); return route.abort(); }
      if (!used || revoked || body.p_key !== token) return denied();
      if (op === 'social_line') return answer({ok:true,line:[],settings:{live_publishing:'off'},slot_plan:[]});
      if (op === 'social_comments') return answer([{status:'new',username:'fixture',ig_comment_id:'fixture-id',text:fixtureComment,commented_at:'2026-11-25T01:00:00Z'}]);
      return answer([]);
    });
    const page = await context.newPage();
    await page.goto(url);
    assert.equal(await page.locator('#queueOpenLauncher').getAttribute('href'),'wolfsgarage-queue:open');
    assert.equal(await page.locator('#queueOwnerKey').isVisible(),false);
    assert.deepEqual(calls,[]);
    await page.goto(url+'?tab=comments#pair='+attempt);
    await page.waitForFunction(()=>document.querySelector('#queuePairCode').textContent.replace(/\s/g,'')==='03578914');
    assert.equal(new URL(page.url()).hash,'');
    assert.equal(await page.locator('#queueContent').isVisible(),false);
    assert.ok(calls.every(op=>op==='wg_queue_pair_bind' || op==='wg_queue_pair_redeem'));
    approved=true;
    await page.getByText(fixtureComment).waitFor();
    assert.match(challenge,/^[a-zA-Z0-9_-]{43}$/);
    assert.notEqual(challenge,verifier);
    assert.equal(await page.locator('#liveBtn').isDisabled(),true);
    for (const [tab,op] of Object.entries(tabs)) {
      const rpc = page.waitForResponse(r=>r.url().endsWith('/'+op));
      await page.locator('.tab[data-tab="'+tab+'"]').click();
      await rpc;
    }
    await page.reload();
    await page.getByText(fixtureComment).waitFor();
    const mirror = await context.newPage();
    await mirror.goto(url+'?tab=comments');
    await mirror.getByText(fixtureComment).waitFor();
    assert.equal(await page.evaluate(()=>localStorage.getItem('wgEvAdminKey')===null),true);
    const safeRender = await page.evaluate(()=>document.body.innerText+'\n'+location.href);
    for (const secret of [token,verifier,revoke]) assert.equal(safeRender.includes(secret),false);
    const revokeRpc=page.waitForResponse(r=>r.url().endsWith('/wg_queue_session_revoke'));
    await page.locator('#lockBtn').click();
    await revokeRpc;
    await mirror.locator('#queueOpenLauncher').waitFor();
    await page.locator('#queueOpenLauncher').waitFor();
    assert.equal(revoked,true);
    assert.equal(await page.locator('#queueContent').isVisible(),false);
    assert.equal(await mirror.getByText(fixtureComment).count(),0);
    await page.goto(url+'#pair='+secondAttempt);
    await page.locator('#queueOpenLauncher').waitFor();
    assert.equal(await page.locator('#queueContent').isVisible(),false);
    assert.equal(await page.locator('#queueOwnerKey').isVisible(),false);
    assert.deepEqual(unexpected,[]); assert.deepEqual(errors,[]); assert.deepEqual(dialogs,[]);
    console.log('PASS Chrome pairing, code confirmation, four tabs, fragment removal, reload and second tab, scoped controls, Lock/revoke and denied binding. All external traffic intercepted.');
  } finally {
    if (browser) await browser.close();
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
