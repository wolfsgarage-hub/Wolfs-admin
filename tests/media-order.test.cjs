'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const context={window:{}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../scripts/social-media-review-v1.js'),'utf8'),context);
const review=context.window.SQMediaReview;
const photo=(id)=>({path:'photos/'+id+'.jpg',source_id:id,source_sha256:'source-'+id,sha256:'render-'+id,w:1080,h:1080,crop:{left:0,top:0,width:1,height:1},extra:{keep:['all',id]}});

test('moving a selected photo to the cover changes order without changing any asset metadata',()=>{
  const media=['a','b','c'].map(photo),before=structuredClone(media);
  const after=review.movePhoto(media,2,0);
  assert.deepEqual(after.map(p=>p.source_id),['c','a','b']);
  assert.deepEqual(media,before);
  assert.equal(after[0],media[2]);
  assert.equal(review.samePhotoSet(media,after),true);
});

test('earlier and later moves keep the chosen photo at the requested position',()=>{
  const media=['a','b','c','d'].map(photo);
  const later=review.movePhoto(media,1,2);
  assert.deepEqual(later.map(p=>p.source_id),['a','c','b','d']);
  const earlier=review.movePhoto(later,2,1);
  assert.deepEqual(earlier,media);
  assert.deepEqual(review.movePhoto(media,0,3).map(p=>p.source_id),['b','c','d','a']);
});

test('invalid positions cannot remove, duplicate, or append an attachment',()=>{
  const media=['a','b'].map(photo);
  for(const [from,to] of [[-1,0],[0,-1],[2,0],[0,2],[0,.5],[NaN,0]])assert.throws(()=>review.movePhoto(media,from,to));
  assert.deepEqual(review.movePhoto(media,0,0),media);
  assert.equal(review.samePhotoSet(media,[media[0],media[0]]),false);
  assert.equal(review.samePhotoSet(media,[media[0]]),false);
  assert.equal(review.samePhotoSet(media,[...media,photo('c')]),false);
});

test('same-photo-set verification includes nested metadata and duplicate multiplicity',()=>{
  const a=photo('a'),b=photo('b');
  assert.equal(review.samePhotoSet([a,b],[b,{...a,w:500}]),false);
  assert.equal(review.samePhotoSet([a,b],[b,{...a,crop:{...a.crop,left:.2}}]),false);
  assert.equal(review.samePhotoSet([a,a,b],[a,b,b]),false);
  assert.equal(review.samePhotoSet([a,b],[{extra:b.extra,crop:b.crop,h:b.h,w:b.w,sha256:b.sha256,source_sha256:b.source_sha256,source_id:b.source_id,path:b.path},a]),true);
});

test('reordering is available only for pending multi-photo feed posts',()=>{
  const post={kind:'car',status:'pending',media:['a','b'].map(photo)};
  assert.equal(review.canReorder(post),true);
  for(const status of ['approved','published','publishing','failed','killed'])assert.equal(review.canReorder({...post,status}),false);
  assert.equal(review.canReorder({...post,media:[photo('a')]}),false);
  assert.equal(review.canReorder({...post,media:[]}),false);
  assert.equal(review.canReorder({...post,kind:'reel'}),false);
  assert.equal(review.canReorder({...post,media:[photo('a'),{path:'movie.mp4'}]}),false);
});

test('the first feed photo is the cover and Story stays separate from the reorderable array',()=>{
  const post={kind:'car',status:'pending',media:['a','b'].map(photo),story_media:photo('story'),source_ids:['a','b'],tags:{user_tags:[{username:'person',x:.2,y:.4}]}};
  const before=structuredClone(post);
  const after={...post,media:review.movePhoto(post.media,1,0)};
  const items=review.mediaList(after);
  assert.match(items[0].label,/Cover/);
  assert.equal(items[0].asset.source_id,'b');
  assert.equal(items[2].kind,'story');
  assert.equal(items[2].asset.source_id,'story');
  assert.deepEqual(post,before);
  assert.deepEqual(after.source_ids,before.source_ids);
  assert.deepEqual(after.tags,before.tags);
});
