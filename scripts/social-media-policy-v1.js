/* WG Social Queue media policy v1.0.0. One original picture per post. */
(function (root) {
  'use strict';
  var STORAGE = /^https?:\/\/pcqoivjzcokgdtlvoona\.supabase\.co\/storage\/v1\/(?:object\/(?:public|sign)|render\/image\/(?:public|sign))\/social-media\//i;
  function text(value) { return typeof value === 'string' ? value.trim() : ''; }
  function sourceId(asset) { return text(asset && asset.source_id).replace(/\\/g, '/'); }
  function canonicalPath(value) {
    var path = text(value).replace(/\\/g, '/').split(/[?#]/)[0];
    path = path.replace(STORAGE, '');
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) path = path.replace(/^(?:\.\/|\/)+/, '');
    return path;
  }
  function keys(asset) {
    asset = asset || {};
    var entries = [], source = sourceId(asset), path = canonicalPath(asset.path), digest = text(asset.sha256).toLowerCase(), originalDigest = text(asset.source_sha256).toLowerCase();
    if (source) entries.push({key:'source:' + source,reason:'source_id'});
    if (originalDigest) entries.push({key:'source_sha256:' + originalDigest,reason:'source_sha256'});
    if (path) entries.push({key:'path:' + path,reason:'path'});
    if (digest) entries.push({key:'sha256:' + digest,reason:'sha256'});
    return entries;
  }
  function storyIdentity(post) {
    var story = post.story_media, first = (post.media || [])[0];
    // Only untouched builder output has this guaranteed first-photo convention.
    // After a media edit, the current first slide cannot identify an old Story.
    if (story && !sourceId(story) && !text(story.source_sha256) && first && sourceId(first) && post.created_by === 'builder' &&
        !(post.attachment_edit_revision || 0) && canonicalPath(story.path) === 'posts/' + post.id + '/story.jpg') {
      return Object.assign({}, story, {source_id:sourceId(first),source_sha256:story.source_sha256 || first.source_sha256});
    }
    return story;
  }
  function label(item) { return item.kind === 'story' ? 'Story' : 'Photo ' + (item.slot + 1); }
  function inspect(post) {
    post = post || {};
    var items = (post.media || []).map(function (asset, slot) { return {asset:asset,kind:'feed',slot:slot}; });
    if (post.story_media) items.push({asset:post.story_media,kind:'story',slot:0});
    var seen = new Map(), duplicates = [], unverified = [], originals = [];
    items.forEach(function (item) {
      var identity = item.kind === 'story' ? storyIdentity(post) : item.asset;
      var identifiers = keys(identity), match = null;
      identifiers.some(function (id) {
        if (seen.has(id.key)) { match = {first:seen.get(id.key),duplicate:item,reason:id.reason}; return true; }
        return false;
      });
      if (match) duplicates.push(match);
      identifiers.forEach(function (id) { if (!seen.has(id.key)) seen.set(id.key, item); });
      // Different render paths or output hashes cannot prove different originals.
      // Check every attachment pair, including feed photos with no Story attached.
      if (!match) originals.forEach(function (previous) {
        var asset = previous.identity;
        var comparable = (sourceId(identity) && sourceId(asset)) ||
          (text(identity && identity.source_sha256) && text(asset && asset.source_sha256));
        if (!comparable) unverified.push({first:previous.item,item:item,reason:'media_source_missing'});
      });
      originals.push({item:item,identity:identity});
    });
    var message = '';
    if (duplicates.length === 1) {
      message = label(duplicates[0].duplicate) + ' repeats ' + label(duplicates[0].first) + '. Remove the repeated attachment before approving. Each picture can appear only once per post.';
    } else if (duplicates.length > 1) {
      message = 'This post contains ' + duplicates.length + ' repeated attachments. Remove them before approving. Each picture can appear only once per post.';
    } else if (unverified.length) {
      message = 'Cannot confirm that ' + label(unverified[0].first) + ' and ' + label(unverified[0].item) + ' are different pictures. Remove or replace the attachment with an unknown original before approving.';
    }
    return {ok:duplicates.length === 0 && unverified.length === 0,duplicates:duplicates,unverified:unverified,message:message};
  }
  function assertUnique(post) {
    var result = inspect(post);
    if (!result.ok) { var error = new Error(result.message); error.code = result.duplicates.length ? 'duplicate_post_media' : 'media_source_required'; throw error; }
    return post;
  }
  root.SQMediaPolicy = {version:'1.0.0',inspect:inspect,assertUnique:assertUnique,canonicalPath:canonicalPath,sourceId:sourceId};
})(typeof window !== 'undefined' ? window : globalThis);
