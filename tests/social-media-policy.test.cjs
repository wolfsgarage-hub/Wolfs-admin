'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const context = {window:{}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../scripts/social-media-policy-v1.js'),'utf8'),context);
const policy = context.window.SQMediaPolicy;
const feed = (id, file, extra = {}) => ({source_id:id,path:file,...extra});

test('the motorcycle feed and differently cropped Story are one original picture', () => {
  const post = {
    id:'sp-20261129-01',
    media:[feed('20250816_092955.jpg','posts/sp-20261129-01/rendered/feed-digest/slide-1.jpg',{sha256:'feed-digest',w:1080,h:1080})],
    story_media:feed('20250816_092955.jpg','posts/sp-20261129-01/rendered/story-digest/story.jpg',{sha256:'story-digest',w:1080,h:1920})
  };
  const result = policy.inspect(post);
  assert.equal(result.ok,false);
  assert.equal(result.duplicates.length,1);
  assert.equal(result.duplicates[0].reason,'source_id');
  assert.equal(result.duplicates[0].duplicate.kind,'story');
  assert.match(result.message,/Story repeats Photo 1/);
  assert.throws(()=>policy.assertUnique(post),{code:'duplicate_post_media'});
});

test('a repeated file is detected even when source labels disagree or cache queries change', () => {
  const media = [feed('one','posts/p/photo.jpg?v=1'),feed('renamed','https://pcqoivjzcokgdtlvoona.supabase.co/storage/v1/object/public/social-media/posts/p/photo.jpg?v=2#preview')];
  const result = policy.inspect({media});
  assert.equal(result.duplicates.length,1);
  assert.equal(result.duplicates[0].reason,'path');
  assert.equal(result.duplicates[0].duplicate.slot,1);
});

test('signed and transformed Storage addresses retain the same original path identity', () => {
  const original = 'posts/p/photo.jpg';
  for (const route of ['object/sign','render/image/public','render/image/sign']) {
    assert.equal(policy.canonicalPath('https://pcqoivjzcokgdtlvoona.supabase.co/storage/v1/'+route+'/social-media/'+original+'?token=temporary&width=300'),original);
  }
  assert.equal(policy.canonicalPath(' ./posts\\p\\photo.jpg?width=300 '),original);
});

test('renamed originals and copied output files are detected by their byte hashes', () => {
  for (const hash of ['sha256','source_sha256']) {
    const result = policy.inspect({media:[feed('one','a.jpg',{[hash]:'ABC123'}),feed('two','b.jpg',{[hash]:'abc123'})]});
    assert.equal(result.ok,false);
    assert.equal(result.duplicates[0].reason,hash);
  }
});

test('different shots of the same subject remain separate and inspection never mutates media', () => {
  const post = {media:[feed('car-front','front.jpg'),feed('car-rear','rear.jpg')],story_media:feed('car-interior','inside.jpg')};
  const before = structuredClone(post);
  assert.equal(policy.inspect(post).ok,true);
  assert.equal(policy.assertUnique(post),post);
  assert.deepEqual(post,before);
  assert.equal(policy.inspect({media:[feed('a','https://one.example/photo.jpg'),feed('b','https://two.example/photo.jpg')]}).ok,true);
});

test('untouched legacy builder Stories repeat the first photo; edited legacy Stories need provenance', () => {
  const post = {id:'legacy',created_by:'builder',media:[feed('one','posts/legacy/slide-1.jpg')],story_media:{path:'posts/legacy/story.jpg'}};
  const result = policy.inspect(post);
  assert.equal(result.ok,false);
  assert.equal(result.duplicates.length,1);
  assert.equal(result.unverified.length,0);
  assert.throws(()=>policy.assertUnique(post),{code:'duplicate_post_media'});
  // A changed first slide must never be treated as proof of the old Story's source.
  post.attachment_edit_revision = 2;
  post.media[0].source_id = 'new-source';
  assert.equal(policy.inspect(post).unverified.length,1);
  assert.throws(()=>policy.assertUnique(post),{code:'media_source_required'});
  delete post.story_media;
  assert.equal(policy.inspect(post).ok,true);
});

test('hash-only provenance must be comparable with every feed item before it proves uniqueness', () => {
  const post = {id:'p',created_by:'builder',media:[feed('one','feed.jpg',{source_sha256:'aaa'})],story_media:{path:'posts/p/story.jpg',source_sha256:'bbb'}};
  assert.equal(policy.inspect(post).ok,true);
  delete post.media[0].source_sha256;
  assert.equal(policy.inspect(post).ok,false);
  post.story_media.source_id = 'two';
  assert.equal(policy.inspect(post).ok,true);
  delete post.media[0].source_id;
  assert.equal(policy.inspect(post).ok,false);
});

test('standalone Stories and real videos remain valid; a shared poster is not an attached duplicate', () => {
  assert.equal(policy.inspect({kind:'weekend_story',media:[],story_media:{path:'story.jpg'}}).ok,true);
  assert.equal(policy.inspect({kind:'reel',media:[{kind:'video',path:'reel.mp4',cover_path:'poster.jpg'}]}).ok,true);
  const post = {kind:'reel',media:[{kind:'video',path:'reel.mp4',source_id:'reel-original',cover_path:'poster.jpg'},{path:'poster.jpg',source_id:'poster-original'}]};
  assert.equal(policy.inspect(post).ok,true);
  post.media.push({kind:'video',path:'reel.mp4'});
  assert.equal(policy.inspect(post).ok,false);
});

test('two feed renders without original identity cannot be assumed to be different pictures', () => {
  const post = {media:[{path:'render-a.jpg',sha256:'aaa'},{path:'render-b.jpg',sha256:'bbb'}]};
  const result = policy.inspect(post);
  assert.equal(result.ok,false);
  assert.equal(result.duplicates.length,0);
  assert.equal(result.unverified.length,1);
  assert.match(result.message,/Photo 1 and Photo 2/);
  assert.throws(()=>policy.assertUnique(post),{code:'media_source_required'});
  post.media[0].source_id='car-front';post.media[1].source_id='car-side';
  assert.equal(policy.inspect(post).ok,true);
});

test('every original identity pair must be comparable, even when a bridging attachment has both kinds', () => {
  const post = {media:[{path:'a.jpg',source_id:'a'}, {path:'b.jpg',source_id:'b',source_sha256:'bbb'}, {path:'c.jpg',source_sha256:'ccc'}]};
  assert.equal(policy.inspect(post).ok,false);
  post.media[0].source_sha256='aaa';
  assert.equal(policy.inspect(post).ok,true);
});
