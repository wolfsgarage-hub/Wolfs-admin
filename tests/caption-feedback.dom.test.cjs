// DOM fixtures only. Real browser image decoding/layout is a separate browser suite.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),vm=require('vm');
const {parseHTML}=require('linkedom');const root=path.resolve(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const turn=()=>new Promise(r=>setImmediate(r));
const tags=['#wolfsgarage','#c10','#trucks','#hotrods','#pnwcars'];
const pkg={caption:'So much for the parts budget.',hashtags:tags};
async function queue(){
 const html=read('social-queue.html'),{document,Event,HTMLElement}=parseHTML(html);document.readyState='loading';
 let post={id:'fixture',kind:'car',status:'pending',line_order:1,media:[{path:'data/demo/car/slide-1.jpg'}],caption_final:'Machine original.',caption_author:'machine',caption_options:[{text:'Machine option.',register:'hit'}],hashtags:tags,facts:{model:'C10'},tags:{}};
 const calls=[],data=new Map([['wgEvAdminKey','fixture-only']]);let failure='',modelDelay=null;
 const ctx={document,Event,HTMLElement,console:{log(){}},location:{search:'',href:'https://fixture.test/social-queue.html',origin:'https://fixture.test'},URL,Intl,Date,Map,Set,Promise,AbortController,requestAnimationFrame:f=>f(),setTimeout:()=>1,clearTimeout(){},setInterval(){},navigator:{clipboard:{writeText:async()=>{}}},addEventListener(){},localStorage:{getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)},prompt(){throw Error('unexpected prompt');},confirm(){throw Error('unexpected confirmation');}};ctx.window=ctx;
 ctx.fetch=async(url,options)=>{let body=JSON.parse(options.body||'{}'),name=url.split('/').pop();calls.push({name,body});let out;
 if(name==='social_line')out={line:[post],settings:{live_publishing:'off'},slot_plan:[]};
 else if(name==='social_runs'||name==='social_handles')out=[];
 else if(name==='social_caption_context')out={ok:true,samples:[{id:7,source:'page-edit',text:'The budget left first.'}],feedback:[]};
 else if(name==='social_post_get')out=JSON.parse(JSON.stringify(post));
 else if(name==='social_post_caption_v2'){if(failure==='save')return {ok:true,status:200,json:async()=>({ok:false})};post={...post,caption_final:body.p_text,caption_author:body.p_author,hashtags:body.p_hashtags};out={...post,ok:true,voice_sample_id:body.p_author==='john' && failure!=='receipt'?8:null};}
 else if(name==='social_caption_feedback')out={ok:true,post_id:body.p_id,note:body.p_note,scope:body.p_scope};
 else if(name==='anthropic-proxy'){if(modelDelay)await modelDelay;if(failure==='generate')throw Error('fixture generation failed');out={content:[{type:'text',text:JSON.stringify(pkg)}]};}
 else throw Error('Unpermitted endpoint: '+name);
 return {ok:true,status:200,json:async()=>out};};
 vm.createContext(ctx);for(const p of ['scripts/instagram-workflow-v39.js','scripts/caption-feedback-v1.js','scripts/social-media-review-v1.js'])vm.runInContext(read(p),ctx);
 vm.runInContext(html.match(/<script id="sq-logic">([\s\S]*?)<\/script>/)[1],ctx);
 let app=html.match(/<script id="sq-app">([\s\S]*?)<\/script>/)[1],cut=app.lastIndexOf('})();');app=app.slice(0,cut)+'window.__test={state,selected,saveCaption,feedbackAction,feedbackDraft,renderDetail,openMediaReview};\n'+app.slice(cut);vm.runInContext(app,ctx);await turn();await turn();
 return {ctx,document,calls,get post(){return post;},setFailure:x=>failure=x,setDelay:x=>modelDelay=x,input(id,value){const el=document.getElementById(id);el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));},act:async act=>ctx.__test.feedbackAction(ctx.__test.selected(),act),save:async()=>ctx.__test.saveCaption(ctx.__test.selected())};
}
test('queue regeneration preserves caption until explicit draft selection and save',async()=>{const q=await queue();q.input('capSuggestion','Less harsh.');await q.act('regenerate-caption');assert.equal(q.document.getElementById('capText').value,'Machine original.');assert.equal(q.post.caption_final,'Machine original.');assert.equal(q.calls.filter(c=>c.name==='social_post_caption_v2').length,0);await q.act('use-generated');assert.equal(q.document.getElementById('capText').value,pkg.caption);assert.equal(q.post.caption_final,'Machine original.');await q.save();assert.equal(q.post.caption_author,'machine');assert.equal(q.post.status,'pending');assert.equal(q.calls.filter(c=>/decide|setting|publish/.test(c.name)).length,0);});
test('manual edit is saved as owner words with snapshot; failure keeps draft and reports failure',async()=>{const q=await queue();q.input('capText','Well damn. There goes the budget.');q.setFailure('save');await q.save();assert.equal(q.document.getElementById('capText').value,'Well damn. There goes the budget.');assert.match(q.document.getElementById('msg').textContent,/Save failed/);q.setFailure('');await q.save();const call=q.calls.filter(c=>c.name==='social_post_caption_v2').at(-1);assert.equal(call.body.p_author,'john');assert.equal(call.body.p_expected.caption_final,'Machine original.');assert.match(q.document.getElementById('msg').textContent,/example #8/);});
test('typing after regeneration prevents candidate overwriting newer words',async()=>{const q=await queue();await q.act('regenerate-caption');q.input('capText','New owner draft.');await q.act('use-generated');assert.equal(q.document.getElementById('capText').value,'New owner draft.');assert.match(q.document.getElementById('msg').textContent,/changed/);});
test('generation failure preserves caption and suggestion',async()=>{const q=await queue();q.input('capText','My draft.');q.input('capSuggestion','Shorter.');q.setFailure('generate');await q.act('regenerate-caption');assert.equal(q.document.getElementById('capText').value,'My draft.');assert.equal(q.document.getElementById('capSuggestion').value,'Shorter.');assert.match(q.document.getElementById('capFeedbackStatus').textContent,/failed/);});
test('suggestion save has no caption, approval or publishing side effects',async()=>{const q=await queue();q.input('capSuggestion','Dry humor.');q.document.getElementById('capRemember').checked=true;await q.act('save-feedback');const c=q.calls.find(c=>c.name==='social_caption_feedback');assert.equal(c.body.p_scope,'all');assert.equal(q.post.caption_final,'Machine original.');assert.equal(q.post.status,'pending');});
test('photo review stays fail closed without decoded media; generated edit clears confirmation',async()=>{const q=await queue(),ctx=q.ctx;ctx.HTMLDialogElement=ctx.HTMLElement;ctx.HTMLElement.prototype.showModal=function(){this.open=true;};ctx.HTMLElement.prototype.close=function(){this.open=false;this.dispatchEvent(new ctx.Event('close'));};ctx.__test.openMediaReview('fixture',0);const el=id=>q.document.getElementById(id);assert.equal(el('mr-approve').disabled,true);await el('mr-regenerate').onclick();assert.equal(el('mr-caption').value,'Machine original.');el('mr-confirm').checked=true;el('mr-use-draft').onclick();assert.equal(el('mr-caption').value,pkg.caption);assert.equal(el('mr-confirm').checked,false);assert.equal(el('mr-approve').disabled,true);assert.equal(q.post.status,'pending');el('mr-close').onclick();assert.equal(el('capText').value,pkg.caption);});
function studio(){
 const html=read('index.html'),{document,Event}=parseHTML(html);document.readyState='loading';let unavailable=false;const calls=[];
 const ctx={document,Event,console,location:{origin:'https://fixture.test'},URL,Intl,Date,Map,Set,Promise,AbortController,TextEncoder,Uint8Array,setTimeout:()=>1,clearTimeout(){},localStorage:{getItem:k=>k==='wgEvAdminKey'?'fixture-only':null},alert(){},navigator:{},addEventListener(){}};ctx.window=ctx;
 ctx.fetch=async(url,options)=>{const body=JSON.parse(options.body);calls.push({url,body});if(url.endsWith('/social_caption_context'))return {ok:true,status:200,json:async()=>unavailable?{ok:false}:{ok:true,samples:[{id:9,source:'page-edit',text:'A new owner expression.'}],feedback:[{post_id:'fixture',scope:'all',note:'Less harsh.'}]}};if(url.endsWith('/anthropic-proxy'))return {ok:true,status:200,json:async()=>({content:[{type:'text',text:body.max_tokens===32?'WG_DIAGNOSTIC_OK':JSON.stringify(pkg)}]})};throw Error('unexpected URL');};
 vm.createContext(ctx);vm.runInContext(read('scripts/instagram-workflow-v39.js'),ctx);vm.runInContext(read('scripts/caption-feedback-v1.js'),ctx);
 let code=[...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].at(-1)[1],cut=code.lastIndexOf('})();');code=code.slice(0,cut)+'window.__studio={callClaude,buildSystem};'+code.slice(cut);vm.runInContext(code,ctx);return {ctx,calls,fail:()=>unavailable=true};
}
test('real Studio single and photo-batch adapters retrieve owner style before calling the model',async()=>{const s=studio();await s.ctx.__studio.callClaude(s.ctx.__studio.buildSystem(),'Owner topic.',[],900);const p=await s.ctx.WGStudioBridge.generatePhoto({base64:'Zml4dHVyZQ==',mediaType:'image/jpeg'});assert.equal(s.calls.filter(c=>c.url.endsWith('social_caption_context')).length,2);for(const c of s.calls.filter(c=>c.url.endsWith('anthropic-proxy'))){assert.match(JSON.stringify(c.body.messages),/A new owner expression/);assert.match(JSON.stringify(c.body.messages),/Less harsh/);assert.ok(!c.body.system.includes('A new owner expression'));}assert.deepEqual(Array.from(p._voiceContext.sample_ids),[9]);});
test('Studio fails before the model when context is unavailable, but diagnostic connection test works',async()=>{const s=studio();s.fail();await assert.rejects(s.ctx.__studio.callClaude('System.','Topic.',[],900),/unavailable/);assert.equal(s.calls.filter(c=>c.url.endsWith('anthropic-proxy')).length,0);assert.equal(await s.ctx.__studio.callClaude('Connectivity test.','Reply.',[],32,true),'WG_DIAGNOSTIC_OK');});

test('a missing owner sample receipt leaves the words in the editor and cannot claim a voice sample', async () => {
  const q = await queue();
  q.input('capText','Still waiting on that last bolt.');
  q.setFailure('receipt');
  await q.save();
  assert.match(q.document.getElementById('msg').textContent,/Voice sample receipt missing/);
  assert.equal(q.document.getElementById('capText').value,'Still waiting on that last bolt.');
  assert.equal(q.post.status,'pending');
});

const captionSessionFixture = 'wgcap1.' + '0123456789abcdef'.repeat(4);
const hostedPages = 'https://wolfsgarage-hub.github.io';
function signedInStudio() {
  const s = studio();
  const values = new Map([['wgEvAdminKey','fixture-owner'],['wgProxyToken','fixture-upload']]);
  const requests = [];
  s.ctx.location.origin = hostedPages;
  s.ctx.localStorage = {getItem:key=>values.get(key)||null};
  const fallback = s.ctx.fetch;
  const issue = () => ({
    token:captionSessionFixture,
    expires_at:new Date(Date.now()+600000).toISOString()
  });
  let mint = issue;
  s.ctx.fetch = async (url,options) => {
    requests.push({url,options});
    if (!url.endsWith('/wg_studio_caption_session')) return fallback(url,options);
    return {ok:true,status:200,json:async()=>mint()};
  };
  return {...s,values,requests,replaceMint:fn=>{mint=fn;}};
}
test('hosted Studio, photo builder, diagnostics and queue obtain a fresh generation-only token for each request',async()=>{
  const s=signedInStudio();
  await s.ctx.__studio.callClaude(s.ctx.__studio.buildSystem(),'Owner topic.',[],900);
  await s.ctx.WGStudioBridge.generatePhoto({base64:'Zml4dHVyZQ==',mediaType:'image/jpeg'});
  await s.ctx.__studio.callClaude('Connectivity test.','Reply.',[],32,true);
  await s.ctx.WGCaptionFeedback.ask('System','Caption');
  const sessions=s.requests.filter(r=>r.url.endsWith('/wg_studio_caption_session'));
  const models=s.requests.filter(r=>r.url.endsWith('/anthropic-proxy'));
  assert.equal(sessions.length,4);
  assert.equal(models.length,4);
  for (const {options} of sessions) assert.deepEqual(JSON.parse(options.body),{p_key:'fixture-owner'});
  for (const {options} of models) {
    assert.equal(options.headers['x-wg-token'],captionSessionFixture);
    assert.doesNotMatch(JSON.stringify(options),/fixture-owner|fixture-upload/);
  }
});
test('expired, malformed and failed session exchanges stop before inference',async()=>{
  for (const result of [null,{token:'something-else',expires_at:'2099-01-01'},
      {token:'wgcap1.short',expires_at:'2099-01-01'},
      {token:captionSessionFixture.toUpperCase(),expires_at:'2099-01-01'},
      {token:captionSessionFixture,expires_at:'2001-01-01'},{token:captionSessionFixture}]) {
    const s=signedInStudio();
    s.replaceMint(()=>result);
    await assert.rejects(s.ctx.WGCaptionFeedback.ask('System','Caption'),/caption session/);
    assert.equal(s.requests.length,1);
  }
  const s=signedInStudio();
  s.replaceMint(()=>{throw Error('server failed');});
  await assert.rejects(s.ctx.WGCaptionFeedback.ask('System','Caption'),/verify the saved queue sign-in/);
  assert.equal(s.requests.length,1);
});
test('changing or clearing the owner sign-in during mint cancels that request',async()=>{
  for(const replacement of ['', 'replacement-owner']){
    const s=signedInStudio();
    s.replaceMint(()=>{s.values.set('wgEvAdminKey',replacement);
      return {token:captionSessionFixture,expires_at:'2099-01-01'};});
    await assert.rejects(s.ctx.WGCaptionFeedback.ask('System','Caption'),/sign-in changed/);
    assert.equal(s.requests.length,1);
  }
});
test('Pages with no owner key requires an explicit Studio credential, other origins keep shared-token behavior',async()=>{
  const s=signedInStudio();
  s.values.delete('wgEvAdminKey');
  await assert.rejects(s.ctx.__studio.callClaude('Connectivity test.','Reply.',[],32,true),/Queue connection/);
  assert.equal(s.requests.length,0);
  s.values.set('wgpost:key','fixture-explicit-studio');
  await s.ctx.__studio.callClaude('Connectivity test.','Reply.',[],32,true);
  assert.equal(s.requests.length,1);
  assert.equal(s.requests[0].options.headers['x-wg-token'],'fixture-explicit-studio');
  s.ctx.location.origin='https://fixture.test';
  s.values.delete('wgpost:key');
  assert.equal(await s.ctx.WGCaptionFeedback.generationToken(),'fixture-upload');
});

test('hosted Studio signs in through Queue connection and generates on the same page',async()=>{
  const s=signedInStudio(), doc=s.ctx.document;
  s.values.clear();
  s.ctx.localStorage.setItem=(key,value)=>s.values.set(key,value);
  const send=s.ctx.fetch;
  s.ctx.fetch=async(url,options)=>{
    if(url.endsWith('/social_line')) return {ok:true,status:200,json:async()=>({ok:true,line:[],settings:{},slot_plan:[]})};
    return send(url,options);
  };
  doc.readyState='complete';
  vm.runInContext(read('scripts/instagram-studio-v39.js'),s.ctx);
  const connection=doc.getElementById('ig-connect'), workflow=doc.getElementById('ig-workflow');
  assert.ok(connection);
  assert.equal(workflow.querySelector('a[href*="githack"]'),null);
  connection.querySelector('#ig-admin-key').value='fixture-owner';
  connection.querySelector('button').click();
  await turn();
  assert.equal(s.values.get('wgEvAdminKey'),'fixture-owner');
  assert.equal(connection.querySelector('#ig-admin-key').value,'');
  assert.equal(s.values.has('wgProxyToken'),false);
  await s.ctx.__studio.callClaude('Connectivity test.','Reply.',[],32,true);
  assert.equal(s.requests.filter(r=>r.url.endsWith('/wg_studio_caption_session')).length,1);
  assert.equal(s.requests.filter(r=>r.url.endsWith('/anthropic-proxy')).length,1);
});

test('locking during photo review closes the dialog and discards its unsubmitted caption', async () => {
  const q = await queue();
  const {ctx, document} = q;
  ctx.HTMLDialogElement = ctx.HTMLElement;
  ctx.HTMLElement.prototype.showModal = function() { this.open = true; };
  ctx.HTMLElement.prototype.close = function() { this.open = false; this.dispatchEvent(new ctx.Event('close')); };
  ctx.__test.openMediaReview('fixture', 0);
  q.input('mr-caption', 'Private unsaved caption in the photo review.');
  document.getElementById('lockBtn').click();
  await turn();
  assert.equal(document.getElementById('wg-media-review'), null);
  assert.equal(document.getElementById('queueContent').hidden, true);
  assert.equal(document.getElementById('capText'), null);
  assert.equal(ctx.__test.state.selectedId, null);
  assert.equal(ctx.__test.state.captionText, null);
  assert.equal(q.post.caption_final, 'Machine original.');
  assert.equal(q.calls.some(c => /caption_v2|decide|publish/.test(c.name)), false);
});

async function queueRemoval(mode='success', kind='car', revision=0) {
  const q=await queue(), {ctx, document}=q;
  ctx.crypto=require('node:crypto').webcrypto;
  ctx.HTMLDialogElement=ctx.HTMLElement;
  ctx.HTMLElement.prototype.showModal=function(){this.open=true;};
  ctx.HTMLElement.prototype.close=function(){this.open=false;this.dispatchEvent(new ctx.Event('close'));};
  const shared='data/demo/car/slide-1.jpg';
  Object.assign(q.post,{kind,attachment_edit_revision:revision,media:[{path:shared,id:'first'},{path:shared,id:'second'}],story_media:{path:shared,id:'story'}});
  const cloud=structuredClone(q.post), removes=[], reads=[], mutations=[];
  const originalFetch=ctx.fetch;
  ctx.fetch=async (url,options)=>{
    const name=url.split('/').pop(), body=JSON.parse(options.body);
    const result=data=>({ok:true,status:200,json:async()=>structuredClone(data)});
    if(name==='social_line') return result({ok:true,line:[cloud],settings:{live_publishing:'off'},slot_plan:[]});
    if(name==='social_post_get'){reads.push(body.p_id);return result(cloud);}
    if(name==='social_post_remove_media'){
      removes.push(body);
      assert.deepEqual(body.p_expected,{media:cloud.media,story_media:cloud.story_media,attachment_edit_revision:cloud.attachment_edit_revision || 0});
      if(mode==='unconfirmed') throw new Error('Fixture connection lost before commit');
      if(mode==='conflict') {
        cloud.media=[{path:'data/demo/car/slide-3.jpg',id:'new review'}];
        cloud.attachment_edit_revision=1;
        return {ok:false,status:400,json:async()=>({code:'P0001',message:'post_changed'})};
      }
      if(body.p_kind==='story') cloud.story_media=null;
      else cloud.media.splice(body.p_index,1);
      cloud.attachment_edit_revision=(cloud.attachment_edit_revision||0)+1;
      if(mode==='lostReceipt') throw new Error('Fixture response lost after commit');
      return result({...cloud,ok:true,request_id:body.p_request_id,replayed:false});
    }
    if(!['social_handles','social_runs','social_caption_context','anthropic-proxy'].includes(name))mutations.push(name);
    return originalFetch(url, options);
  };
  ctx.__test.openMediaReview('fixture',1);
  const el=id=>document.getElementById('mr-'+id);
  await turn();
  const act=async id=>{el(id).click();await turn();};
  ctx.innerHeight=700;
  Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});
  async function markVisible() {
    const img=el('stage').querySelector('img');
    Object.defineProperties(img,{complete:{value:true},naturalWidth:{value:200},naturalHeight:{value:200}});
    img.getBoundingClientRect=()=>({height:200,top:50,bottom:250});
    img.dispatchEvent(new ctx.Event('load'));
    await turn();
  }
  return {q,el,act,markVisible,cloud,removes,reads,mutations,changeMode:value=>{mode=value;}};
}

test('confirmation targets one duplicate attachment and preserves the owner draft, suggestion and original voice',async()=>{
  const x=await queueRemoval();
  x.q.input('mr-caption','Typed by Wolf, still unsaved.');
  x.q.input('mr-suggestion','Less polished. Shorter first line.');
  await x.act('regenerate');
  assert.equal(x.el('candidate').hidden,false);
  await x.act('remove');
  assert.match(x.el('remove-prompt').textContent,/photo 2 of 2/i);
  await x.act('remove-cancel');
  assert.equal(x.removes.length,0);
  await x.act('remove');
  await x.act('remove-confirm');
  assert.equal(x.removes.length,1);
  assert.deepEqual(x.cloud.media.map(m=>m.id),['first']);
  assert.equal(x.cloud.story_media.id,'story');
  assert.equal(x.cloud.caption_final,'Machine original.');
  assert.equal(x.cloud.caption_author,'machine');
  assert.equal(x.el('caption').value,'Typed by Wolf, still unsaved.');
  assert.equal(x.el('suggestion').value,'Less polished. Shorter first line.');
  assert.equal(x.el('candidate').hidden,true);
  assert.equal(x.el('confirm').checked,false);
  assert.equal(x.el('approve').disabled,true);
  assert.deepEqual(x.mutations,[]);
});

test('an unverified removal never executes a second write until an explicit retry with the same request ID',async()=>{
  const x=await queueRemoval('unconfirmed');
  x.q.input('mr-caption','Save this typed caption later.');
  await x.act('remove');await x.act('remove-confirm');
  assert.equal(x.removes.length,1);
  assert.equal(x.el('caption').value,'Save this typed caption later.');
  assert.equal(x.el('approve').disabled,true);
  assert.ok(x.el('remove-check'));
  await x.act('remove-check');
  assert.equal(x.removes.length,1);
  assert.equal(x.cloud.media.length,2);
  x.changeMode('success');
  await x.act('remove-retry');
  assert.equal(x.removes.length,2);
  assert.equal(x.removes[0].p_request_id,x.removes[1].p_request_id);
  assert.equal(x.cloud.media.length,1);
  assert.deepEqual(x.mutations,[]);
});

test('a lost confirmation after a committed removal is reconciled without removing another photo',async()=>{
  const x=await queueRemoval('lostReceipt');
  await x.act('remove');await x.act('remove-confirm');
  if(x.el('remove-check') && !x.el('remove-check').hidden && !x.el('remove-check').disabled) await x.act('remove-check');
  assert.deepEqual(x.cloud.media.map(m=>m.id),['first']);
  assert.equal(x.removes.length,1);
  assert.ok(x.reads.length>=1);
  assert.equal(x.el('approve').disabled,true);
  assert.deepEqual(x.mutations,[]);
});

test('removing Story blocks a weekend_story even after all remaining feed images are reviewed',async()=>{
  const x=await queueRemoval('success','weekend_story');
  await x.act('next');
  await x.act('remove');await x.act('remove-confirm');
  assert.equal(x.removes[0].p_kind,'story');
  assert.equal(x.cloud.story_media,null);
  assert.equal(x.cloud.media.length,2);
  await x.markVisible();await x.act('prev');await x.markVisible();
  assert.match(x.el('media-status').textContent,/2 of 2 viewed/);
  assert.equal(x.el('confirm').disabled,true);
  assert.equal(x.el('approve').disabled,true);
  assert.deepEqual(x.mutations,[]);
});


test('a stale removal shows the newer server attachments without dropping the replacement at the old slot',async()=>{
  const x=await queueRemoval('conflict');
  x.q.input('mr-caption','My draft, keep it here.');
  await x.act('remove');await x.act('remove-confirm');
  assert.equal(x.removes.length,1);
  assert.deepEqual(x.cloud.media.map(m=>m.id),['new review']);
  assert.match(x.el('remove-status').textContent,/post changed/i);
  assert.equal(x.el('remove-retry').hidden,true);
  assert.equal(x.el('caption').value,'My draft, keep it here.');
  assert.equal(x.el('approve').disabled,true);
  assert.deepEqual(x.mutations,[]);
});


test('approval includes the reviewed snapshot and leaves a concurrently edited post pending',async()=>{
  const x=await queueRemoval('success','car',2);
  await x.act('prev');await x.markVisible();
  await x.act('next');await x.markVisible();
  await x.act('next');await x.markVisible();
  assert.equal(x.el('confirm').disabled,false);
  x.el('confirm').checked=true;
  x.el('confirm').dispatchEvent(new x.q.ctx.Event('change'));
  assert.equal(x.el('approve').disabled,false);
  const forward=x.q.ctx.fetch, decisions=[];
  x.q.ctx.fetch=async (url,options)=>{
    if(!url.endsWith('/social_post_approve_reviewed'))return forward(url,options);
    const body=JSON.parse(options.body);
    decisions.push(body);
    assert.equal(body.p_id,'fixture');
    assert.deepEqual(body.p_expected.media,x.cloud.media);
    assert.equal(body.p_expected.caption_final,x.cloud.caption_final);
    assert.equal(body.p_expected.kind,x.cloud.kind);
    assert.equal(body.p_expected.attachment_edit_revision,2);
    // The other reviewer commits after the preflight read and before this decision.
    x.cloud.media.pop();x.cloud.attachment_edit_revision++;
    return {ok:false,status:400,json:async()=>({code:'P0001',message:'post_changed'})};
  };
  await x.act('approve');
  assert.equal(decisions.length,1);
  assert.equal(x.cloud.status,'pending');
  assert.deepEqual(x.mutations,[]);
  assert.equal(x.el('confirm').checked,false);
  assert.equal(x.el('approve').disabled,true);
});


for (const surface of ['inline', 'photo review']) {
  test(surface + ' regenerates a short and edgy preview, and preserves the edit when the next pair fails', async () => {
    const q = await queue();
    const {ctx, document} = q;
    const modal = surface === 'photo review';
    const el = id => document.getElementById(id);
    const captionId = modal ? 'mr-caption' : 'capText';
    const noteId = modal ? 'mr-suggestion' : 'capSuggestion';
    const candidateId = modal ? 'mr-new-caption' : 'capCandidate';
    const grounded = 'Old Blown. Speed bumps can file a complaint.';
    const catalogue = '"Old Blown" is painted on the fender and the turbo LS under the hood agrees. Wilwood, Summit, a Muscle Machine of the Year plaque, and slammed copper-and-cream paint. The flair is not accidental.';
    const modelCalls = [];
    const forward = ctx.fetch;
    let alternate = grounded;
    const facts = {subject:'Old Blown lettering on a slammed copper and cream GMC pickup.', visible:'Wilwood, Summit and a turbo LS.'};
    Object.assign(q.post, {facts});
    Object.assign(ctx.__test.selected(), {facts});
    ctx.fetch = async (url, options) => {
      if (!url.endsWith('/anthropic-proxy')) return forward(url, options);
      modelCalls.push(JSON.parse(options.body));
      const response = {caption:catalogue, alternate_caption:alternate, hashtags:tags};
      return {ok:true,status:200,json:async()=>({content:[{type:'text',text:JSON.stringify(response)}]})};
    };
    if (modal) {
      ctx.HTMLDialogElement = ctx.HTMLElement;
      ctx.HTMLElement.prototype.showModal = function() { this.open = true; };
      ctx.HTMLElement.prototype.close = function() { this.open = false; this.dispatchEvent(new ctx.Event('close')); };
      ctx.__test.openMediaReview('fixture', 0);
      await turn();
    }
    const generate = () => modal ? el('mr-regenerate').onclick() : q.act('regenerate-caption');
    q.input(captionId, 'My own unfinished caption.');
    q.input(noteId, 'short and edgy');
    await generate();
    assert.equal(el(candidateId)?.value, grounded + '\n\n' + tags.join(' '));
    assert.equal(el(captionId).value, 'My own unfinished caption.');
    assert.equal(Boolean(el(modal ? 'mr-remember' : 'capRemember').checked), false);
    alternate = 'Built different. Enough said.';
    await generate();
    assert.equal(modal ? el('mr-candidate').hidden : !el(candidateId), true);
    assert.match(el(modal ? 'mr-message' : 'capFeedbackStatus').textContent,/short|suggestion|style|parts|list|stock tagline|subject-specific/i);
    assert.equal(el(noteId).value, 'short and edgy');
    assert.equal(el(captionId).value, 'My own unfinished caption.');
    assert.equal(modelCalls.length, 2);
    assert.equal(q.post.caption_final, 'Machine original.');
    assert.equal(q.post.status, 'pending');
    if (modal) assert.equal(el('mr-approve').disabled, true);
    assert.equal(q.calls.some(c=>/social_caption_feedback|caption_v2|decide|approve|setting|publish/.test(c.name)), false);
  });
}

async function fullyViewedCaptionReview() {
  const x = await queueRemoval();
  // End on the second feed photo, with both feeds and the separate Story viewed.
  for (const action of ['prev', 'next', 'next', 'prev']) {
    await x.act(action);
    await x.markVisible();
  }
  assert.match(x.el('media-status').textContent, /Photo 2 of 2.*3 of 3 viewed/i);
  return x;
}

function mockCaptionSave(x, onWrite) {
  const {ctx} = x.q, forward = ctx.fetch, writes = [];
  ctx.fetch = async (url, options) => {
    if (!url.endsWith('/social_post_caption_v2')) return forward(url, options);
    const body = JSON.parse(options.body);
    writes.push(body);
    assert.equal(body.p_expected.caption_final, x.cloud.caption_final);
    if (onWrite) await onWrite(writes.length);
    Object.assign(x.cloud, {caption_final:body.p_text, caption_author:body.p_author, hashtags:body.p_hashtags});
    return {ok:true,status:200,json:async()=>({ok:true,voice_sample_id:body.p_author === 'john' ? 42 : null})};
  };
  return writes;
}

test('photo review offers Save Caption beside the approval warning and verifies the owner edit before enabling confirmation', async () => {
  const x = await fullyViewedCaptionReview();
  const el = x.el;
  x.q.input('mr-suggestion', 'gritty');
  assert.equal(el('confirm').disabled, false);
  const save = el('save-changes');
  assert.ok(save, 'the review warning needs its own Save Caption action');
  assert.match(save.textContent, /save caption/i);
  assert.equal(save.hidden, true, 'a suggestion alone is not an edited caption');
  el('confirm').checked = true;
  el('confirm').dispatchEvent(new x.q.ctx.Event('change'));
  x.q.input('mr-caption','That fender already met the pavement.');
  assert.equal(el('confirm').checked,false);
  assert.equal(el('confirm').disabled,true);
  assert.equal(el('approve').disabled,true);
  assert.equal(save.hidden,false);
  assert.equal(save.disabled,false);
  const region = el('message').parentElement;
  const actions = [...region.querySelectorAll('button, [role="status"], #mr-confirm')];
  assert.ok(actions.indexOf(el('message')) < actions.indexOf(save) && actions.indexOf(save) < actions.indexOf(el('confirm')),
    'place the save action between the status and the review confirmation');
  let releaseWrite;
  const hold = new Promise(resolve=>{releaseWrite=resolve;});
  const writes = mockCaptionSave(x, ()=>hold);
  const pending = save.onclick();
  await turn();
  assert.equal(save.disabled,true);
  assert.equal(el('save').disabled,true);
  await el('save').onclick();
  assert.equal(writes.length,1, 'overlapping save controls must share one in-flight write');
  releaseWrite();
  await pending;
  assert.equal(writes[0].p_author,'john');
  assert.equal(x.cloud.caption_final,'That fender already met the pavement.');
  assert.equal(x.cloud.status,'pending');
  assert.equal(save.hidden,true);
  assert.equal(el('suggestion').value,'gritty');
  assert.equal(el('confirm').disabled,false);
  assert.equal(el('confirm').checked,false);
  assert.equal(el('approve').disabled,true);
  el('confirm').checked = true;
  el('confirm').dispatchEvent(new x.q.ctx.Event('change'));
  assert.equal(el('approve').disabled,false);
  assert.deepEqual(x.mutations,[]);
});

test('saving a generated draft at the warning supports retry and keeps its machine attribution', async () => {
  const x = await fullyViewedCaptionReview();
  x.q.input('mr-suggestion','gritty');
  await x.act('regenerate');
  assert.equal(x.el('candidate').hidden,false);
  await x.act('use-draft');
  assert.equal(x.el('caption').value,pkg.caption);
  const save = x.el('save-changes');
  assert.ok(save && !save.hidden && !save.disabled, 'Use This Draft should offer a local save action');
  const writes = mockCaptionSave(x, n=>{if(n===1) throw Error('Fixture save unavailable');});
  await save.onclick();
  assert.match(x.el('message').textContent,/unavailable/i);
  assert.equal(save.hidden,false);
  assert.equal(save.disabled,false);
  assert.equal(x.el('caption').value,pkg.caption);
  assert.equal(x.el('suggestion').value,'gritty');
  assert.equal(x.el('confirm').disabled,true);
  assert.equal(x.el('approve').disabled,true);
  assert.equal(x.cloud.caption_final,'Machine original.');
  await save.onclick();
  assert.deepEqual(writes.map(w=>w.p_author),['machine','machine']);
  assert.deepEqual(x.cloud.hashtags,tags);
  assert.equal(x.cloud.caption_final,pkg.caption);
  assert.equal(x.cloud.status,'pending');
  assert.equal(save.hidden,true);
  assert.equal(x.el('confirm').checked,false);
  assert.equal(x.el('approve').disabled,true);
  assert.deepEqual(x.mutations,[]);
});

test('opening photo review with an existing caption edit exposes the same inline save action immediately', async () => {
  const x = await queueRemoval();
  await x.act('close');
  x.q.input('capText','A caption started in the queue.');
  x.q.ctx.__test.openMediaReview('fixture', 0);
  assert.equal(x.el('caption').value,'A caption started in the queue.');
  assert.ok(x.el('save-changes') && !x.el('save-changes').hidden && !x.el('save-changes').disabled);
  assert.equal(x.el('approve').disabled,true);
  assert.deepEqual(x.mutations,[]);
});
