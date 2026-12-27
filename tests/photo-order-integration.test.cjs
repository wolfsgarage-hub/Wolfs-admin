'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),html=fs.readFileSync(path.join(root,'social-queue.html'),'utf8'),win={};
new Function('window',fs.readFileSync(path.join(root,'scripts/social-media-policy-v1.js'),'utf8'))(win);
new Function('window',html.match(/<script id="sq-logic">([\s\S]*?)<\/script>/)[1])(win);
const SQ=win.SQ,clone=x=>JSON.parse(JSON.stringify(x));
const adapter=html.match(/  async function reviewReorder\(op, checkOnly, session\) \{[\s\S]*?\n  \}\n(?=  if \(pair\))/)[0];
const photo=(id)=>({path:'posts/fixture/'+id+'.jpg',source_id:id+'.jpg',source_sha256:id.repeat(64),sha256:id.repeat(64),w:1080,h:566,fit:'contain',crop:{x:0,y:0,w:4000,h:1848},custom:{keep:'metadata-'+id}});
const fixture=()=>({id:'fixture-photo-order',kind:'car',status:'pending',media:[photo('a'),photo('b'),photo('c')],story_media:{...photo('d'),path:'posts/fixture/unique-story.jpg'},attachment_edit_revision:0,source_ids:['a.jpg','b.jpg','c.jpg','historical-removed.jpg'],caption_final:'Keep my caption.',hashtags:['#wolfsgarage'],facts:{keep:true},tags:{user_tags:[]}});
const opFor=p=>({post:clone(p),after:{media:[p.media[2],p.media[0],p.media[1]].map(clone),story_media:clone(p.story_media)},sent:true});
function harness(initial,options={}){
 let current=clone(initial),reads=0;const session={},calls=[],adopted=[];
 const mediaRpc=async(name,args,passed)=>{
  assert.equal(passed,session);calls.push({name,args:clone(args)});
  if(name==='social_post_get'){
   reads++;if(options.failReadAt===reads)throw Error('fixture disconnected');
   return clone(current);
  }
  assert.equal(name,'social_post_media_reviewed');
  assert.deepEqual(args.p_expected_media,current.media);
  assert.deepEqual(args.p_expected_story,current.story_media);
  assert.equal(args.p_expected_revision,current.attachment_edit_revision);
  assert.equal(args.p_clear_story,false);assert.equal(args.p_story,null);
  if(options.rejectWrite)throw Error(options.rejectWrite);
  current.media=clone(args.p_media);current.attachment_edit_revision++;
  if(options.afterWrite)options.afterWrite(current);
  if(options.loseResponse)throw Error('fixture lost response');
  return {ok:true};
 };
 const run=new Function('SQ','DEMO','mediaRpc','currentSession','absorbReviewedPost',adapter+';return reviewReorder;')(SQ,false,mediaRpc,s=>assert.equal(s,session),p=>adopted.push(clone(p)));
 return {run:(op,check=false)=>run(op,check,session),calls,adopted,get:()=>clone(current),set:p=>{current=clone(p);}};
}
test('order request moves complete assets, preserves separate Story and historical source ledger',()=>{
 const p=fixture(),before=clone(p),op=opFor(p),r=SQ.photoOrderRequest(p,op.after);
 assert.equal(r.changed,true);assert.equal(r.revision,1);
 assert.deepEqual(r.args.p_media,[before.media[2],before.media[0],before.media[1]]);
 assert.deepEqual(r.args.p_expected_story,before.story_media);
 assert.equal(r.args.p_story,null);assert.equal(r.args.p_clear_story,false);
 assert.equal(Object.hasOwn(r.args,'source_ids'),false);assert.deepEqual(p,before);
});
test('reorder rejects replacement, deletion, changed asset metadata and Story mutation',()=>{
 const p=fixture();
 for(const alter of [a=>a.media.pop(),a=>a.media[1]=clone(a.media[0]),a=>a.media[1].crop.x=12,a=>a.story_media=null]){
  const after=opFor(p).after;alter(after);assert.throws(()=>SQ.photoOrderRequest(p,after));
 }
 for(const status of ['approved','publishing','published','killed'])assert.throws(()=>SQ.photoOrderRequest({...p,status},opFor(p).after),/pending/);
 const reel={...p,kind:'reel'};assert.throws(()=>SQ.photoOrderRequest(reel,opFor(reel).after),/multiple photos/);
});
test('saving order advances initial revision and preserves caption, tags, facts and source ledger',async()=>{
 const p=fixture(),h=harness(p),r=await h.run(opFor(p));
 assert.match(r.message,/Photo order saved/);assert.equal(r.post.attachment_edit_revision,1);
 for(const field of ['caption_final','hashtags','facts','tags','source_ids','story_media','status'])assert.deepEqual(r.post[field],p[field]);
 assert.deepEqual(r.post.media.map(x=>x.source_id),['c.jpg','a.jpg','b.jpg']);
 assert.equal(h.calls.filter(c=>c.name==='social_post_media_reviewed').length,1);
 assert.equal(h.adopted.length,1);
});
test('reopen reads the saved order and retry of the same operation sends no second write',async()=>{
 const p=fixture(),op=opFor(p),h=harness(p);await h.run(op);
 const saved=h.get();assert.deepEqual(saved.media,op.after.media);
 const retried=await h.run(op);assert.match(retried.message,/Photo order saved/);
 assert.equal(h.calls.filter(c=>c.name==='social_post_media_reviewed').length,1);
});
test('stale photo or revision preflight adopts newer state without overwriting it',async()=>{
 for(const change of [p=>p.media.reverse(),p=>p.attachment_edit_revision++,p=>p.status='approved']){
  const original=fixture(),newer=fixture();change(newer);const h=harness(newer),r=await h.run(opFor(original));
  assert.match(r.message,/post changed/i);assert.deepEqual(r.post,newer);
  assert.equal(h.calls.filter(c=>c.name==='social_post_media_reviewed').length,0);
 }
});
test('lost write response is resolved from exact readback rather than a duplicate write',async()=>{
 const p=fixture(),h=harness(p,{loseResponse:true}),r=await h.run(opFor(p));
 assert.match(r.message,/Photo order saved/);assert.equal(r.post.attachment_edit_revision,1);assert.equal(h.adopted.length,1);
});
test('failed write retains uncertain operation; check never writes, retry safely saves',async()=>{
 const p=fixture(),op=opFor(p),options={rejectWrite:'fixture offline'},h=harness(p,options);
 assert.equal((await h.run(op)).uncertain,true);assert.equal(h.adopted.length,0);
 assert.equal((await h.run(op,true)).uncertain,true);
 assert.equal(h.calls.filter(c=>c.name==='social_post_media_reviewed').length,1);
 delete options.rejectWrite;assert.match((await h.run(op)).message,/Photo order saved/);
 assert.equal(h.get().attachment_edit_revision,1);
});
test('lost verification read never claims success; check resolves it without another write',async()=>{
 const p=fixture(),op=opFor(p),h=harness(p,{failReadAt:2});
 await assert.rejects(h.run(op),/disconnected/);assert.equal(h.adopted.length,0);
 assert.match((await h.run(op,true)).message,/Photo order saved/);
 assert.equal(h.calls.filter(c=>c.name==='social_post_media_reviewed').length,1);
});
test('concurrent caption changes survive while current attachment edits invalidate save',async()=>{
 const p=fixture(),newer=fixture();newer.caption_final='Newer saved words.';newer.hashtags=['#new'];
 const h=harness(newer),r=await h.run(opFor(p));assert.equal(r.post.caption_final,'Newer saved words.');assert.deepEqual(r.post.hashtags,['#new']);
 const h2=harness(p,{afterWrite:row=>{row.media.reverse();row.attachment_edit_revision++;}}),r2=await h2.run(opFor(p));
 assert.match(r2.message,/changed again/);assert.deepEqual(r2.post,h2.get());
});
