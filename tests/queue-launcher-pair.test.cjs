/* Pairing exercises real UI and WebCrypto against an in-memory fixture service. */
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto, createHash} = require('node:crypto');
const {parseHTML} = require('linkedom');

const root = path.resolve(__dirname, '..');
const pageUrl = 'https://wolfsgarage-hub.github.io/Wolfs-admin/social-queue.html';
const attemptId = 'abee5567-5451-442b-8a9a-100d1b1c3bb1';
const sessionKey = 'wgQueueDeviceSession';
const scoped = 'wgq1.' + 'ab'.repeat(32);
const revokeOnly = 'wgqr1.' + createHash('sha256').update('wg_queue_revoke:v1:' + scoped).digest('hex');
const pendingRevoke = 'wgQueueRevokeOutbox:' + revokeOnly;
const captionOnly = 'wgcap1.' + 'cd'.repeat(32);
const master = 'manual-owner-fixture';
const code = '03578914';
const tags=['#divco','#trucks','#hotrods','#wolfsgarage','#vans'];
const post={id:'fixture',kind:'car',status:'pending',line_order:1,media:[{path:'data/demo/car/slide-1.jpg'}],
  caption_final:'A milk truck.',caption_author:'machine',caption_options:[],hashtags:tags,facts:{model:'Divco'},tags:{}};
const expiry = () => new Date(Date.now()+600000).toISOString();
const json = (body,status=200) => ({status, ok: status < 300, json: async () => body});
const denied = () => json({message:'unauthorized',code:'P0001'},400);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) {
  for (let i=0;i<50;i++) {
    if (check()) return;
    await sleep(3);
  }
  assert.ok(check(), 'Timed out waiting for the fixture UI');
}

function fixtureServer() {
  const service = {approved:false, revoked:false, denyRedemption:false, calls:[]};
  service.request = async (url, options) => {
    const name = new URL(url).pathname.split('/').pop();
    const body = JSON.parse(options.body);
    service.calls.push({url,name,body,headers:options.headers});
    if (service.intercept) {
      const override=await service.intercept(name,body);
      if (override) return override;
    }
    switch(name) {
      case 'wg_queue_pair_bind':
        assert.equal(body.p_attempt_id, attemptId);
        service.challenge = body.p_challenge;
        return json({code, expires_at:expiry()});
      case 'wg_queue_pair_redeem':
        assert.equal(body.p_attempt_id,attemptId);
        service.verifier = body.p_verifier;
        if(service.denyRedemption) return denied();
        if(!service.approved) return json({state:'waiting'});
        if(service.challenge !== createHash('sha256').update(service.verifier).digest('base64url')) return denied();
        return json({state:'approved',token:scoped,expires_at:expiry(),revoke_token:revokeOnly});
      case 'wg_queue_session_revoke':
        assert.ok([scoped,revokeOnly].includes(body.p_token));
        service.revoked = true;
        return json({ok:true});
      case 'anthropic-proxy':
        assert.equal(options.headers['x-wg-token'],captionOnly);
        return json({content:[{type:'text',text:JSON.stringify({caption:'Hood up. Milk truck on break.',hashtags:tags})}]});
    }
    const ownerValid = body.p_key === master || (body.p_key === scoped && !service.revoked);
    if (!ownerValid) return denied();
    if(name === 'wg_queue_pair_already_connected') {
      assert.equal(body.p_attempt_id,attemptId);
      return json({ok:true});
    }
    if(name === 'social_line') return json({ok:true,line:service.withPost?[post]:[],settings:{live_publishing:'off'},slot_plan:[]});
    if(['social_runs','social_handles','social_comments'].includes(name)) return json([]);
    if(name === 'social_post_get') return json(post);
    if(name === 'social_caption_context') return json({ok:true,samples:[],feedback:[]});
    if(name === 'wg_studio_caption_session') return json({token:captionOnly,expires_at:expiry()});
    assert.fail('Unexpected queue operation: ' + name);
  };
  return service;
}

function storage(values) {
  return {get length(){return values.size;},key:i=>[...values.keys()][i]??null,getItem:key=>values.get(key) ?? null, setItem:(key,value)=>values.set(key,String(value)), removeItem:key=>values.delete(key)};
}
function makePage(service,{fragment='',session=new Map(),local=new Map()}={}) {
  const {document, Event} = parseHTML(fs.readFileSync(path.join(root,'social-queue.html'),'utf8'));
  const timers = new Map();
  const events = new EventTarget();
  const location = new URL(pageUrl + fragment);
  const ctx = {
    document, Event, location, history:{replaceState:(_state,_title,url)=>{location.href = new URL(url,location).href;}},
    URL, URLSearchParams, Uint8Array, TextEncoder, crypto:webcrypto, AbortController, btoa, atob,
    navigator:{}, localStorage:storage(local), sessionStorage:storage(session),
    addEventListener:events.addEventListener.bind(events), dispatchEvent:events.dispatchEvent.bind(events), requestAnimationFrame:cb=>cb(), console:{log(){}},
    clearInterval:id=>timers.delete(id), clearTimeout:id=>timers.delete(id),
    prompt:()=>assert.fail('Unexpected native key prompt'), confirm:()=>assert.fail('Unexpected confirmation'),
    fetch:(url,options)=>service.request(url,options)
  };
  function arm(cb,ms,repeating) {const id=Symbol();timers.set(id,{cb,ms,repeating});return id;}
  ctx.setInterval=(cb,ms)=>arm(cb,ms,true);
  ctx.setTimeout=(cb,ms)=>arm(cb,ms,false);
  ctx.window=ctx;
  vm.createContext(ctx);
  for(const script of document.querySelectorAll('script')) {
    const src=script.getAttribute('src');
    vm.runInContext(src?fs.readFileSync(path.join(root,src.split('?')[0]),'utf8'):script.textContent,ctx);
  }
  const el=id=>document.getElementById(id);
  async function tick() {
    for(const [id,timer] of [...timers]) {
      if(timer.ms>10000) continue;
      if(!timer.repeating)timers.delete(id);
      timer.cb();
    }
    await sleep(1);
  }
  return {ctx,el,local,session,tick,location,
    notifyStorage(key){const ev=new globalThis.Event('storage');Object.defineProperty(ev,'key',{value:key});events.dispatchEvent(ev);},
    submit(value){el('queueOwnerKey').value=value;el('queueSignIn').dispatchEvent(new Event('submit',{cancelable:true,bubbles:true}));}};
}

async function bind(service) {
  const page=makePage(service,{fragment:'#pair='+attemptId});
  await until(()=>page.el('queuePairCode')?.textContent.replace(/\D/g,'')===code);
  return page;
}
async function approve(page,service) {
  service.approved=true;
  await page.tick();
  await until(()=>!page.el('queueContent').hidden);
}

test('binding strips the URL fragment and waits for owner approval with matching code',async()=>{
  const svc=fixtureServer(), page=await bind(svc);
  assert.equal(page.location.hash,'');
  assert.equal(page.el('queueContent').hidden,true);
  assert.equal(page.el('liveBtn').disabled,true);
  assert.ok(!page.el('queuePairPanel').hidden);
  assert.deepEqual(Object.keys(svc.calls[0].body).sort(),['p_attempt_id','p_challenge']);
  await page.tick();
  assert.ok(svc.calls.some(call=>call.name==='wg_queue_pair_redeem'));
  assert.ok(svc.calls.every(call=>['wg_queue_pair_bind','wg_queue_pair_redeem'].includes(call.name)));
  assert.equal(page.session.size,0);
  assert.equal(page.local.size,0);
  assert.ok(!page.ctx.document.body.textContent.includes(svc.verifier));
  assert.ok(!JSON.stringify(svc.calls.map(call=>call.url)).includes(svc.verifier));
});

test('approved browser reads the queue, can generate captions and cannot arm publishing',async()=>{
  const svc=fixtureServer(), page=await bind(svc);
  svc.withPost=true;
  await approve(page,svc);
  assert.equal(page.session.size,0);
  assert.equal(page.local.has('wgEvAdminKey'),false);
  assert.equal(JSON.parse(page.local.get(sessionKey)).token,scoped);
  assert.ok(!page.el('queueSessionLabel').hidden);
  assert.equal(page.el('liveBtn').disabled,true);
  page.el('liveBtn').dispatchEvent(new page.ctx.Event('click',{bubbles:true}));
  await until(()=>page.ctx.document.querySelector('[data-act="regenerate-caption"]'));
  page.ctx.document.querySelector('[data-act="regenerate-caption"]').click();
  await until(()=>page.el('capCandidate'));
  assert.match(page.el('capCandidate').value,/Hood up/);
  assert.equal(page.el('capText').value,post.caption_final);
  const inference=svc.calls.find(call=>call.name==='anthropic-proxy');
  assert.ok(!JSON.stringify(inference).includes(scoped));
  assert.ok(!page.ctx.document.body.textContent.includes(scoped));
  assert.ok(!page.location.href.includes(scoped));
  const permitted=['wg_queue_pair_bind','wg_queue_pair_redeem','social_line','social_runs','social_handles','social_post_get','social_caption_context','wg_studio_caption_session','anthropic-proxy'];
  assert.ok(svc.calls.every(call=>permitted.includes(call.name)));
});

test('declined redemption never unlocks the queue or persists a credential',async()=>{
  const svc=fixtureServer(), page=await bind(svc);
  svc.denyRedemption=true;
  await page.tick();
  await until(()=>!page.el('queueSignIn').hidden && !page.el('queueUnlock').disabled);
  assert.equal(page.el('queueContent').hidden,true);
  assert.equal(page.session.size,0);
  assert.equal(page.local.size,0);
  const calls=svc.calls.length;
  await page.tick();
  assert.equal(svc.calls.length,calls);
});

test('a paired reload reuses its scoped session and Lock revokes it',async()=>{
  const svc=fixtureServer(), initial=await bind(svc);
  await approve(initial,svc);
  const saved=initial.local.get(sessionKey);
  const next=makePage(svc,{local:initial.local});
  await until(()=>!next.el('queueContent').hidden);
  assert.equal(svc.calls.filter(call=>call.name==='wg_queue_pair_bind').length,1);
  next.el('lockBtn').click();
  await until(()=>svc.revoked);
  assert.equal(next.el('queueContent').hidden,true);
  assert.equal(next.local.has(sessionKey),false);
  initial.notifyStorage(sessionKey);
  await until(()=>initial.el('queueContent').hidden);
  const restored=makePage(svc,{local:new Map([[sessionKey,saved]])});
  await until(()=>!restored.local.has(sessionKey));
  assert.equal(restored.el('queueContent').hidden,true);
  assert.equal(svc.calls.filter(call=>call.name==='wg_queue_session_revoke').length,1);
});

test('absent a launcher fragment, manual owner credentials still unlock the normal queue',async()=>{
  const svc=fixtureServer(), page=makePage(svc);
  assert.equal(svc.calls.length,0);
  page.submit(master);
  await until(()=>!page.el('queueContent').hidden);
  assert.equal(page.local.get('wgEvAdminKey'),master);
  assert.equal(page.session.has(sessionKey),false);
  assert.ok(svc.calls.every(call=>['social_line','social_runs','social_handles'].includes(call.name)));
});


test('canceling a waiting attempt stops polling without saving a session',async()=>{
  const svc=fixtureServer(), page=await bind(svc);
  page.el('queuePairCancel').click();
  await sleep(1);
  const before=svc.calls.length;
  svc.approved=true;
  await page.tick();
  assert.equal(page.el('queueContent').hidden,true);
  assert.equal(page.local.has(sessionKey),false);
  assert.equal(svc.calls.length,before);
});

test('an approved response racing cancellation is revoked and never saved',async()=>{
  const svc=fixtureServer(), page=await bind(svc);
  let finish;
  svc.intercept=name=>name==='wg_queue_pair_redeem'?new Promise(resolve=>{finish=resolve;}):null;
  await page.tick();
  await until(()=>typeof finish==='function');
  page.el('queuePairCancel').click();
  finish(json({state:'approved',token:scoped,expires_at:expiry(),revoke_token:revokeOnly}));
  await until(()=>svc.revoked);
  assert.equal(page.el('queueContent').hidden,true);
  assert.equal(page.local.has(sessionKey),false);
  assert.equal(svc.calls.some(call=>call.name==='social_line'),false);
});

test('an expired device session is removed before any remote request',async()=>{
  const svc=fixtureServer();
  const local=new Map([[sessionKey,JSON.stringify({token:scoped,expires_at:'2001-01-01T00:00:00Z'})]]);
  const page=makePage(svc,{local});
  await sleep(1);
  assert.equal(local.has(sessionKey),false);
  assert.equal(page.el('queueContent').hidden,true);
  assert.equal(svc.calls.length,0);
});

test('a discarded browser attempt cannot be resumed by reopening the canonical queue',async()=>{
  const svc=fixtureServer(), pending=await bind(svc);
  const before=svc.calls.length;
  const reopened=makePage(svc,{local:pending.local,session:pending.session});
  await reopened.tick();
  assert.equal(reopened.el('queueContent').hidden,true);
  assert.equal(svc.calls.length,before);
  assert.equal(reopened.location.hash,'');
});


for (const kind of ['manual','device']) {
  test('the launcher reopens an already-connected '+kind+' browser without a new grant',async()=>{
    const svc=fixtureServer();
    const local=kind==='manual' ? new Map([['wgEvAdminKey',master]])
      : new Map([[sessionKey,JSON.stringify({token:scoped,expires_at:expiry(),revoke_token:revokeOnly})]]);
    const page=makePage(svc,{fragment:'#pair='+attemptId,local});
    await until(()=>svc.calls.some(c=>c.name==='wg_queue_pair_already_connected'));
    assert.equal(page.location.hash,'');
    assert.equal(page.el('queueContent').hidden,false);
    assert.equal(page.el('queuePairPanel').hidden,true);
    const check=svc.calls.find(c=>c.name==='wg_queue_pair_already_connected');
    assert.equal(check.body.p_key,kind==='manual'?master:scoped);
    assert.ok(svc.calls.every(c=>['social_line','social_runs','social_handles','wg_queue_pair_already_connected'].includes(c.name)));
  });
}


test('offline Lock leaves only a revocation receipt and a reopened browser confirms it on reconnect',async()=>{
  const svc=fixtureServer(), initial=await bind(svc);
  await approve(initial,svc);
  let offline=true;
  svc.intercept=name=>{
    if(name==='wg_queue_session_revoke' && offline) throw Error('Fixture offline');
  };
  initial.el('lockBtn').click();
  assert.equal(initial.el('queueContent').hidden,true);
  assert.equal(initial.local.has(sessionKey),false);
  await until(()=>initial.local.has(pendingRevoke));
  assert.equal(initial.local.get(pendingRevoke),'1');
  assert.ok(!JSON.stringify([...initial.local]).includes(scoped));
  const before=svc.calls.length;
  const second=makePage(svc,{local:initial.local});
  await until(()=>svc.calls.length>before);
  assert.ok(second.el('queueContent').hidden);
  assert.equal(svc.revoked,false);
  offline=false;
  second.ctx.dispatchEvent(new globalThis.Event('online'));
  await until(()=>svc.revoked && !second.local.has(pendingRevoke));
  const retryCalls=svc.calls.slice(before);
  assert.ok(retryCalls.every(c=>c.name==='wg_queue_session_revoke' && c.body.p_token===revokeOnly));
  const completed=svc.calls.length;
  second.ctx.dispatchEvent(new globalThis.Event('online'));
  await sleep(1);
  assert.equal(svc.calls.length,completed);
});
