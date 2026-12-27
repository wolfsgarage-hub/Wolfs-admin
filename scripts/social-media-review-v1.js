/* WG Social Queue media review v1.9.0. No approval on open, load or navigation. */
(function (root) {
  'use strict';
  var active = null;
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function stable(x) { if (Array.isArray(x)) return '['+x.map(stable).join(',')+']'; if(x && typeof x==='object')return '{'+Object.keys(x).sort().map(function(k){return JSON.stringify(k)+':'+stable(x[k]);}).join(',')+'}'; return JSON.stringify(x); }
  function snapshot(p) { var o={}; ['id','kind','status','caption_final','caption_author','caption_options','hashtags','media','story_media','attachment_edit_revision','tags','facts','pinned_date'].forEach(function(k){o[k]=k==='attachment_edit_revision'?(p[k]||0):(p[k]==null?null:p[k]);}); return o; }
  function signature(p) { return stable(snapshot(p)); }
  function mediaList(p) { var m=(p.media||[]).map(function(x,i){return {asset:x,kind:'feed',slot:i,label:(isVideo(x)?'Video ':'Photo ')+(i+1)+' of '+p.media.length+(i===0&&!isVideo(x)?' · Cover':'')};}); if(p.story_media)m.push({asset:p.story_media,kind:'story',slot:0,label:'Story attachment'}); return m; }
  function attachments(p) {
    return {media:p.media || [],story_media:p.story_media || null};
  }
  function matchesAttachments(a,b) { return stable(attachments(a)) === stable(attachments(b)); }
  function remainingAttachments(p, kind, slot) {
    var next = clone(attachments(p));
    if (kind === 'story' && slot === 0 && next.story_media) next.story_media = null;
    else if (kind === 'feed' && Number.isInteger(slot) && slot >= 0 && slot < next.media.length) next.media.splice(slot,1);
    else throw Error('This attachment is no longer in the review.');
    return next;
  }
  function isVideo(m) { return /video/i.test(String(m.kind||m.media_type||m.type||m.content_type||'')) || /\.(mp4|mov|webm|m4v)(?:[?#]|$)/i.test(String(m.path||'')); }
  function canReorder(p) { return p.status==='pending' && p.kind!=='reel' && Array.isArray(p.media) && p.media.length>1 && p.media.every(function(m){return !isVideo(m);}); }
  function movePhoto(media, from, to) {
    if(!Array.isArray(media) || !Number.isInteger(from) || !Number.isInteger(to) || from<0 || to<0 || from>=media.length || to>=media.length)throw Error('Choose a photo and a valid position.');
    var next=media.slice(), photo=next.splice(from,1)[0];next.splice(to,0,photo);return next;
  }
  function samePhotoSet(a,b) { return Array.isArray(a) && Array.isArray(b) && a.length===b.length && stable(a.map(stable).sort())===stable(b.map(stable).sort()); }
  function safeUrl(path,resolve) { if(!path || typeof path!=='string')throw Error('No media file is attached.'); var u=new URL(resolve(path),location.href); if(u.protocol!=='https:' && !(u.origin===location.origin && u.protocol==='http:'))throw Error('This media address cannot be previewed safely.'); if(u.username||u.password)throw Error('Invalid media address.'); return u.href; }
  function open(opts) {
    if(active) { active.focus(); return; }
    if(!root.HTMLDialogElement || !HTMLDialogElement.prototype.showModal)throw Error('This browser cannot open the media review. Nothing was approved.');
    var post=clone(opts.post),items=mediaList(post),seen=new Set(),index=Math.max(0,Math.min(Number(opts.start)||0,items.length-1));
    var orderMedia=clone(post.media||[]),orderOperation=null,closeOrder=false,reviewCover=stable((post.media||[])[0]);
    var savedCaption=String(opts.savedCaption==null?opts.caption||'':opts.savedCaption),savedTags=(opts.savedHashtags||opts.hashtags||[]).join(' '),epoch=0,busy=false,loaded=false,observer=null,timer=null;
    var dialog=document.createElement('dialog');dialog.id='wg-media-review';dialog.className='mr-dialog';dialog.setAttribute('aria-labelledby','mr-title');
    dialog.innerHTML='<div class="mr-header"><div><h2 id="mr-title">REVIEW THIS POST</h2><p id="mr-post"></p></div><button type="button" id="mr-close" class="act">CLOSE</button></div>'+
      '<div class="mr-body"><section class="mr-gallery" aria-label="Actual post media"><div id="mr-stage" class="mr-stage"></div><div class="mr-media-tools"><button type="button" class="act" id="mr-prev">PREVIOUS</button><span id="mr-count"></span><button type="button" class="act" id="mr-next">NEXT</button><button type="button" class="act" id="mr-enlarge">FULL PHOTO</button></div><p id="mr-media-status" role="status"></p></section>'+
      '<section class="mr-copy" aria-label="Caption and approval"><label for="mr-caption">CAPTION</label><textarea id="mr-caption" spellcheck="true"></textarea><label for="mr-tags">HASHTAGS</label><input id="mr-tags" type="text"><div class="btns"><button type="button" class="act" id="mr-save">SAVE CAPTION</button></div><p class="hint">Saving edits this draft only. It does not approve or publish it.</p><p id="mr-media-warning" class="mr-media-warning" role="status" aria-live="polite" hidden></p><p id="mr-message" role="status" aria-live="polite"></p><label class="mr-confirm"><input type="checkbox" id="mr-confirm"> I have reviewed the pictures and this caption.</label><button type="button" class="act primary" id="mr-approve" disabled>APPROVE THIS POST</button><p class="hint">Approval puts this post in the existing publishing line. Opening this screen does not change publishing settings.</p></section></div>';
    var approvalSave;
    if(opts.regenerate){
      var controlsHost=dialog.querySelector('.mr-copy'),controlsBox=document.createElement('div');
      controlsBox.innerHTML='<label for="mr-suggestion">WHAT SHOULD CHANGE?</label><textarea id="mr-suggestion" maxlength="1000"></textarea><label><input id="mr-remember" type="checkbox"> Apply to future captions too</label><div class="btns"><button type="button" class="act" id="mr-feedback-save">SAVE SUGGESTION</button><button type="button" class="act" id="mr-regenerate">REGENERATE CAPTION</button></div><div id="mr-candidate" hidden><label for="mr-new-caption">NEW DRAFT</label><textarea id="mr-new-caption" readonly></textarea><button type="button" class="act" id="mr-use-draft">USE THIS DRAFT</button></div>';
      controlsHost.insertBefore(controlsBox,dialog.querySelector('#mr-message'));
      approvalSave=document.createElement('button');
      approvalSave.id='mr-save-changes';
      approvalSave.type='button';
      approvalSave.className='act';
      approvalSave.textContent='Save Caption';
      approvalSave.hidden=true;
      dialog.querySelector('#mr-message').after(approvalSave);
      dialog.querySelector('#mr-suggestion').value=opts.suggestion||'';
      dialog.querySelector('#mr-remember').checked=opts.scope==='all';
    }
    var candidate=null,candidateBase=null,operation=null,showStory=false;
    var gallery=dialog.querySelector('.mr-gallery'),toolbar=dialog.querySelector('.mr-media-tools');
    var removeButton=document.createElement('button');
    removeButton.id='mr-remove';removeButton.type='button';removeButton.className='act kill';
    removeButton.textContent='Remove from this post';toolbar.appendChild(removeButton);
    var removePanel=document.createElement('div');removePanel.className='mr-remove-panel';
    removePanel.innerHTML='<div id="mr-remove-prompt" hidden><p id="mr-remove-question"></p><div class="mr-media-tools"><button type="button" class="act" id="mr-remove-cancel">Cancel</button><button type="button" class="act kill" id="mr-remove-confirm">Confirm removal</button></div></div>'+
      '<p id="mr-remove-status" role="status" aria-live="polite"></p><div class="mr-media-tools"><button type="button" class="act" id="mr-remove-check" hidden>Check removal</button><button type="button" class="act" id="mr-remove-retry" hidden>Retry same removal</button><button type="button" class="act" id="mr-review-story" hidden>Review Story</button></div>';
    gallery.appendChild(removePanel);
    var orderPanel=document.createElement('details');orderPanel.id='mr-order-panel';orderPanel.className='mr-order-panel';orderPanel.setAttribute('aria-label','Photo order');
    orderPanel.open=!!(root.matchMedia&&root.matchMedia('(min-width:1024px) and (min-height:700px)').matches);
    orderPanel.innerHTML='<summary id="mr-order-toggle"><span class="mr-order-title">PHOTO ORDER</span><span class="mr-order-help">Arrange photos</span></summary><p class="hint" id="mr-order-hint">Photo 1 is the cover. Select a photo, then move it.</p><div id="mr-order-strip" role="group" aria-label="Select a photo to move"></div>'+
      '<div class="mr-order-actions"><button type="button" class="act" id="mr-order-earlier">Move earlier</button><button type="button" class="act" id="mr-order-later">Move later</button><button type="button" class="act" id="mr-order-first">Make first</button></div>'+
      '<p id="mr-order-cover-warning" class="hint" hidden>People tags stay on the first photo. Check their positions after changing the cover.</p>'+
      '<div class="mr-order-actions"><button type="button" class="act primary" id="mr-order-save">Save photo order</button><button type="button" class="act" id="mr-order-reset">Reset order</button></div>'+
      '<p id="mr-order-status" role="status" aria-live="polite"></p><div class="mr-order-actions"><button type="button" class="act" id="mr-order-check" hidden>Check order</button><button type="button" class="act" id="mr-order-retry" hidden>Retry same order</button></div>'+
      '<div id="mr-order-close-prompt" hidden><p>Discard the unsaved photo order and close? Your caption edits stay in the editor.</p><div class="mr-order-actions"><button type="button" class="act" id="mr-order-keep">Keep editing</button><button type="button" class="act kill" id="mr-order-discard">Discard order and close</button></div></div>';
    var copyColumn=dialog.querySelector('.mr-copy');copyColumn.insertBefore(orderPanel,copyColumn.firstChild);
    document.body.appendChild(dialog);active=dialog;
    function el(id){return dialog.querySelector('#'+id);}
    el('mr-post').textContent=post.id+' | '+post.status;
    el('mr-caption').value=String(opts.caption||'');el('mr-tags').value=(opts.hashtags||[]).join(' ');
    function draft(){return {caption:el('mr-caption').value.trim(),hashtags:el('mr-tags').value.trim()};}
    function dirty(){var d=draft();return d.caption!==savedCaption.trim() || d.hashtags!==savedTags.trim();}
    function orderDirty(){return stable(orderMedia)!==stable(post.media||[]);}
    function actionsHeld(){return busy||!!operation||!!orderOperation||closeOrder||orderDirty();}
    function orderStatus(message){el('mr-order-status').textContent=message;}
    function workingPost(){return Object.assign({},post,{media:orderMedia});}
    function note(text){el('mr-message').textContent=text;}
    function requiredMedia(p){return !!(root.WGIG && root.WGIG.hasRequiredMedia && root.WGIG.hasRequiredMedia(p));}
    function mediaPolicy(p){return root.SQMediaPolicy ? root.SQMediaPolicy.inspect(p) : {ok:false,message:'Photo duplicate check did not load. Reload this page before approving.'};}
    function controls(){
      var policy=mediaPolicy(workingPost());
      el('mr-media-warning').hidden=policy.ok;
      el('mr-media-warning').textContent=policy.message;
      if(!policy.ok)el('mr-confirm').checked=false;
      var pending=post.status==='pending',all=policy.ok && requiredMedia(post) && seen.size===items.length&&loaded;
      var held=busy||!!operation||!!orderOperation||closeOrder,editingOrder=orderDirty(),writeHeld=held||editingOrder;
      el('mr-remove').disabled=writeHeld||!pending||!items.length||!opts.removeMedia||!root.WGIG||!root.WGIG.hasRequiredMedia;
      el('mr-remove').title=opts.removeMedia?'':'Preview only. Attachments cannot be changed here.';
      el('mr-remove-prompt').hidden=!operation||operation.sent;
      el('mr-remove-confirm').disabled=busy;
      el('mr-remove-cancel').disabled=busy;
      el('mr-remove-check').hidden=el('mr-remove-retry').hidden=!operation||!operation.sent||busy;
      el('mr-review-story').hidden=held||!showStory||!post.story_media;

      el('mr-prev').disabled=held||index<=0;el('mr-next').disabled=held||index>=items.length-1;
      var unsaved=dirty();
      el('mr-save').disabled=writeHeld||!pending||!unsaved;
      if(approvalSave){
        approvalSave.hidden=!pending||!unsaved;
        approvalSave.disabled=el('mr-save').disabled;
      }
      el('mr-caption').readOnly=held||!pending;el('mr-tags').readOnly=held||!pending;
      el('mr-confirm').disabled=writeHeld||!pending||!all||unsaved;
      el('mr-approve').disabled=writeHeld||!pending||!all||unsaved||!el('mr-confirm').checked||!draft().caption;
      if(opts.regenerate){['mr-feedback-save','mr-regenerate','mr-use-draft','mr-suggestion','mr-remember'].forEach(function(id){el(id).disabled=writeHeld||!pending;});}
      el('mr-close').disabled=busy||!!orderOperation;el('mr-enlarge').disabled=busy||!!orderOperation||closeOrder||!items.length;
      var ordering=canReorder(post)&&!!opts.reorderMedia,selectedFeed=items[index]&&items[index].kind==='feed';
      orderPanel.hidden=!ordering;
      if(ordering&&(editingOrder||orderOperation||closeOrder))orderPanel.open=true;
      el('mr-order-earlier').disabled=el('mr-order-first').disabled=held||!ordering||!selectedFeed||index===0;
      el('mr-order-later').disabled=held||!ordering||!selectedFeed||index>=orderMedia.length-1;
      el('mr-order-save').disabled=held||!ordering||!editingOrder||!policy.ok;
      el('mr-order-reset').disabled=held||!ordering||!editingOrder;
      el('mr-order-check').hidden=el('mr-order-retry').hidden=!orderOperation||!orderOperation.sent||busy;
      el('mr-order-close-prompt').hidden=!closeOrder;
      el('mr-order-hint').textContent=selectedFeed?'Photo 1 is the cover. Select a photo, then move it.':'The Story stays separate. Select a feed photo to change its position.';
      el('mr-order-cover-warning').hidden=!(post.tags&&Array.isArray(post.tags.user_tags)&&post.tags.user_tags.length&&stable(orderMedia[0])!==reviewCover);
      el('mr-order-strip').querySelectorAll('button').forEach(function(button,slot){button.disabled=held;button.setAttribute('aria-pressed',String(selectedFeed&&slot===index));});
      el('mr-count').textContent=items.length?(index+1)+' / '+items.length:'0 / 0';
      if(!pending)note('This post is '+post.status+'. Review only; no approval or edits from this screen.');
    }
    function unconfirm(){el('mr-confirm').checked=false;controls();}
    function cleanup(){epoch++;clearTimeout(timer);if(observer)observer.disconnect();var v=el('mr-stage').querySelector('video');if(v){v.pause();v.removeAttribute('src');v.load();}}
    function draw(){
      cleanup();var n=epoch;loaded=false;unconfirm();var stage=el('mr-stage');stage.replaceChildren();
      if(!items.length){stage.textContent='No pictures attached. Approval is blocked.';el('mr-media-status').textContent='Attach actual media before approval.';controls();return;}
      var item=items[index],asset=item.asset||{},video=isVideo(asset),media=document.createElement(video?'video':'img');
      function fail(){if(n!==epoch)return;clearTimeout(timer);loaded=false;seen.delete(index);unconfirm();stage.replaceChildren();var p=document.createElement('p');p.textContent='This '+(video?'video':'picture')+' did not load. Approval is blocked.';var retry=document.createElement('button');retry.type='button';retry.className='act';retry.textContent='RETRY MEDIA';retry.onclick=draw;stage.append(p,retry);el('mr-media-status').textContent=item.label+' | NOT LOADED';}
      function mark(){if(n!==epoch||!dialog.open||document.visibilityState!=='visible')return;var rect=media.getBoundingClientRect(),visible=Math.max(0,Math.min(innerHeight,rect.bottom)-Math.max(0,rect.top));if(!rect.height||visible<rect.height*.5)return;if(video){if(media.readyState<2||!media.videoWidth||media.paused)return;}else if(!media.complete||!media.naturalWidth||!media.naturalHeight)return;clearTimeout(timer);loaded=true;seen.add(index);el('mr-media-status').textContent=item.label+' | '+seen.size+' of '+items.length+' viewed'+(video?' | Video playing':'');controls();}
      el('mr-media-status').textContent=item.label+' | '+(video?'Play the actual video to review it.':'Loading actual picture...');
      media.addEventListener('error',fail);if(video){media.controls=true;media.playsInline=true;media.preload='metadata';media.addEventListener('playing',mark);}else{media.alt=item.label+' for '+post.id;media.addEventListener('load',function(){Promise.resolve(media.decode?media.decode():null).then(function(){requestAnimationFrame(mark);}).catch(fail);});}
      try{media.src=safeUrl(asset.path,opts.mediaUrl);}catch(e){fail();return;}
      stage.appendChild(media);if('IntersectionObserver' in root){observer=new IntersectionObserver(mark,{threshold:[0,.5,1]});observer.observe(media);}else{stage.onscroll=mark;}
      timer=setTimeout(function(){if(n===epoch&&!loaded&&!video)fail();},20000);
      controls();
    }
    function renderOrderStrip(){
      var strip=el('mr-order-strip');strip.replaceChildren();
      if(!canReorder(post)||!opts.reorderMedia)return;
      orderMedia.forEach(function(asset,slot){
        var button=document.createElement('button');button.type='button';button.className='mr-order-thumb';
        button.setAttribute('aria-label','Select photo '+(slot+1)+(slot===0?', cover':''));
        var thumb=document.createElement('img');thumb.alt='';thumb.loading='lazy';
        try{thumb.src=safeUrl(asset.path,opts.mediaUrl);}catch(error){thumb.hidden=true;}
        var number=document.createElement('span');number.textContent=(slot+1)+(slot===0?' · Cover':'');button.append(thumb,number);
        button.onclick=function(){if(!busy&&!operation&&!orderOperation&&!closeOrder){index=slot;draw();}};
        strip.appendChild(button);
      });
    }
    function resetCandidate(){
      candidate=null;candidateBase=null;
      if(opts.regenerate){el('mr-candidate').hidden=true;el('mr-new-caption').value='';}
    }
    function moveOrder(to){
      if(busy||operation||orderOperation||closeOrder||!canReorder(post)||!opts.reorderMedia||!items[index]||items[index].kind!=='feed'||to===index)return;
      orderMedia=movePhoto(orderMedia,index,to);index=to;items=mediaList(workingPost());seen.clear();resetCandidate();
      orderStatus(orderDirty()?'Photo order changed. Save it when ready.':'Back to the saved photo order.');
      renderOrderStrip();draw();
      var thumb=el('mr-order-strip').querySelectorAll('button')[index];if(thumb)thumb.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    function resetOrder(){
      if(busy||operation||orderOperation||closeOrder||!orderDirty())return;
      var selected=items[index], selectedKey=selected&&stable(selected.asset);
      orderMedia=clone(post.media||[]);items=mediaList(post);
      var restored=items.findIndex(function(item){return item.kind===(selected&&selected.kind)&&stable(item.asset)===selectedKey;});
      index=restored>=0?restored:Math.min(index,Math.max(0,items.length-1));seen.clear();resetCandidate();
      orderStatus('Photo order reset to the saved order.');renderOrderStrip();draw();
    }
    async function finishOrder(checkOnly){
      if(busy||operation||closeOrder||!opts.reorderMedia)return;
      if(!orderOperation){
        if(checkOnly||!canReorder(post)||!orderDirty()||!mediaPolicy(workingPost()).ok)return;
        if(!samePhotoSet(post.media,orderMedia)){orderStatus('The attachments changed. Reopen this post before saving the order.');return;}
        orderOperation={post:clone(post),after:{media:clone(orderMedia),story_media:clone(post.story_media||null)},sent:false,
          selectedAsset:items[index]?clone(items[index].asset):null,selectedKind:items[index]?items[index].kind:'feed'};
      }
      var op=orderOperation;op.sent=true;busy=true;unconfirm();
      orderStatus(checkOnly?'Checking the saved photo order…':'Saving the photo order…');
      try{
        var result=await opts.reorderMedia(op,checkOnly);
        if(!dialog.open||active!==dialog)return;
        if(result&&result.uncertain){orderStatus(result.message||'The saved order is not confirmed. Check order or retry the same change.');return;}
        var fresh=result&&result.post;
        if(!fresh||fresh.id!==op.post.id||!Array.isArray(fresh.media)||!Object.prototype.hasOwnProperty.call(fresh,'story_media'))throw Error('The saved order could not be verified. Check order before making another change.');
        var saved=matchesAttachments(fresh,op.after);
        if(post.caption_final!==fresh.caption_final||stable(post.caption_options)!==stable(fresh.caption_options)){
          var untouched=el('mr-caption').value===savedCaption;
          savedCaption=fresh.caption_final||((fresh.caption_options||[])[0]||{}).text||'';
          if(untouched)el('mr-caption').value=savedCaption;
        }
        if(stable(post.hashtags)!==stable(fresh.hashtags)){
          var keepTags=el('mr-tags').value!==savedTags;savedTags=(fresh.hashtags||[]).join(' ');
          if(!keepTags)el('mr-tags').value=savedTags;
        }
        post=clone(fresh);orderMedia=clone(post.media);items=mediaList(post);
        var selected=items.findIndex(function(item){return item.kind===op.selectedKind&&stable(item.asset)===stable(op.selectedAsset);});
        index=selected>=0?selected:Math.min(index,Math.max(0,items.length-1));
        seen.clear();orderOperation=null;resetCandidate();el('mr-post').textContent=post.id+' | '+post.status;
        renderOrderStrip();draw();
        var message=saved?(result.message||'Photo order saved. Review the photos in their new order.'):'The post changed. Review its current photo order.';
        orderStatus(message);note(message);
      }catch(error){
        if(dialog.open&&active===dialog)orderStatus(error.message||'The saved order could not be verified. Check order or retry the same change.');
      }finally{busy=false;unconfirm();}
    }
    el('mr-order-earlier').onclick=function(){if(index>0)moveOrder(index-1);};
    el('mr-order-later').onclick=function(){if(index<orderMedia.length-1)moveOrder(index+1);};
    el('mr-order-first').onclick=function(){moveOrder(0);};
    el('mr-order-reset').onclick=resetOrder;
    el('mr-order-save').onclick=function(){return finishOrder(false);};
    el('mr-order-check').onclick=function(){if(orderOperation&&orderOperation.sent)return finishOrder(true);};
    el('mr-order-retry').onclick=function(){if(orderOperation&&orderOperation.sent)return finishOrder(false);};
    el('mr-order-toggle').onclick=function(event){if(orderPanel.open&&(orderDirty()||orderOperation||closeOrder))event.preventDefault();};
    orderPanel.addEventListener('toggle',function(){if(!orderPanel.open&&(orderDirty()||orderOperation||closeOrder))orderPanel.open=true;});
    function removeStatus(message){ el('mr-remove-status').textContent=message; }
    function startRemoval(){
      if(actionsHeld()||!opts.removeMedia||post.status!=='pending'||!items[index])return;
      var item=items[index],next=remainingAttachments(post,item.kind,item.slot);
      operation={post:clone(post),kind:item.kind,slot:item.slot,label:item.label,after:next,sent:false};
      var message=item.kind==='story'?'Remove the Story attachment from this post?':'Remove '+item.label.toLowerCase()+' from this post?';
      if(!requiredMedia(Object.assign({},post,next))) {
        message+=post.kind==='weekend_story'?' This post will need a Story attachment before approval.':' This post will need a feed photo before approval.';
      }
      message+=' The original file stays in your media.';
      el('mr-remove-question').textContent=message;
      removeStatus('');unconfirm();el('mr-remove-cancel').focus();
    }
    async function finishRemoval(checkOnly){
      if(busy||!operation||!opts.removeMedia)return;
      var op=operation;
      if(!op.requestId) {
        if(!root.crypto || typeof root.crypto.randomUUID !== 'function'){removeStatus('Reload the secure Social Queue page to remove an attachment.');return;}
        op.requestId=root.crypto.randomUUID();
      }
      op.sent=true;busy=true;unconfirm();
      removeStatus(checkOnly?'Checking the current attachments…':'Removing the selected attachment…');
      try{
        var result=await opts.removeMedia(op,checkOnly);
        if(!dialog.open || active!==dialog) return;
        if(result.uncertain){ removeStatus(result.message);return; }
        var fresh=result.post;
        if(post.caption_final!==fresh.caption_final || stable(post.caption_options)!==stable(fresh.caption_options)){
          var untouched=el('mr-caption').value===savedCaption;
          savedCaption=fresh.caption_final||((fresh.caption_options||[])[0]||{}).text||'';
          if(untouched)el('mr-caption').value=savedCaption;
        }
        if(stable(post.hashtags)!==stable(fresh.hashtags)){
          var keepTags=el('mr-tags').value!==savedTags;
          savedTags=(fresh.hashtags||[]).join(' ');
          if(!keepTags)el('mr-tags').value=savedTags;
        }
        post=clone(fresh);orderMedia=clone(post.media||[]);
        items=mediaList(post);seen.clear();
        index=Math.min(index,Math.max(0,items.length-1));
        showStory=op.kind==='feed' && !!post.story_media;
        operation=null;
        if(opts.regenerate){candidate=null;candidateBase=null;el('mr-candidate').hidden=true;el('mr-new-caption').value='';}
        el('mr-post').textContent=post.id+' | '+post.status;
        renderOrderStrip();draw();
        var showing=items.length?' Now showing '+items[index].label+'.':'';
        var hold=requiredMedia(post)?'':(post.kind==='weekend_story'?' A Story attachment is required for approval.':' A feed photo is required for approval.');
        removeStatus(result.message+showing+hold);
      }catch(error){
        if(dialog.open && active===dialog) removeStatus(error.message || 'The removal could not be verified. Check the current attachments.');
      }finally{
        busy=false;unconfirm();
        if(!operation && !el('mr-remove').disabled)el('mr-remove').focus();
      }
    }
    el('mr-remove').onclick=startRemoval;
    el('mr-remove-cancel').onclick=function(){if(!busy&&operation&&!operation.sent){operation=null;removeStatus('');controls();el('mr-remove').focus();}};
    el('mr-remove-confirm').onclick=function(){if(operation&&!operation.sent)return finishRemoval(false);};
    el('mr-remove-check').onclick=function(){if(operation&&operation.sent)return finishRemoval(true);};
    el('mr-remove-retry').onclick=function(){if(operation&&operation.sent)return finishRemoval(false);};
    el('mr-review-story').onclick=function(){if(!busy&&!operation&&!orderOperation&&!closeOrder&&post.story_media){index=items.length-1;showStory=false;removeStatus('Reviewing the separate Story attachment.');draw();}};
    function changed(){unconfirm();note(dirty()?(orderDirty()?'Save or reset the photo order before saving your caption.':'Unsaved caption changes. Save before approving.'):'');}
    if(opts.regenerate){
      function clearCandidate() {
        candidate = null;
        el('mr-candidate').hidden = true;
        el('mr-new-caption').value = '';
      }
      el('mr-regenerate').onclick = async function() {
        if (actionsHeld() || post.status !== 'pending') return;
        busy = true;
        clearCandidate();
        controls();
        note('Writing a new draft...');
        try {
          candidateBase = draft();
          candidate = await opts.regenerate(clone(post), candidateBase, el('mr-suggestion').value);
          el('mr-new-caption').value = candidate.caption + '\n\n' + candidate.hashtags.join(' ');
          el('mr-candidate').hidden = false;
          note('New draft ready. Choose USE THIS DRAFT to put it in the editor.');
        } catch (error) {
          note(error.message || 'Regeneration failed.');
        } finally {
          busy = false;
          controls();
        }
      };
      el('mr-use-draft').onclick = function() {
        if (actionsHeld() || post.status !== 'pending' || !candidate) return;
        if (JSON.stringify(draft()) !== JSON.stringify(candidateBase)) {
          clearCandidate();
          note('Your caption changed. Regenerate again to use your latest edits.');
          return;
        }
        el('mr-caption').value = candidate.caption;
        el('mr-tags').value = candidate.hashtags.join(' ');
        if (opts.onUseGenerated) opts.onUseGenerated(candidate.caption);
        clearCandidate();
        changed();
      };
      el('mr-feedback-save').onclick=async function(){if(actionsHeld()||post.status!=='pending')return;busy=true;controls();try{await opts.saveSuggestion(post.id,el('mr-suggestion').value,el('mr-remember').checked?'all':'post');note('Suggestion saved. Caption and approval unchanged.');}catch(e){note(e.message||'Suggestion save failed.');}finally{busy=false;controls();}};
      el('mr-suggestion').addEventListener('input', function() {
        if (opts.onSuggestion) opts.onSuggestion('note', this.value);
      });
      el('mr-remember').addEventListener('change', function() {
        if (opts.onSuggestion) opts.onSuggestion('scope', this.checked ? 'all' : 'post');
      });
    }
    el('mr-caption').addEventListener('input',changed);el('mr-tags').addEventListener('input',changed);
    el('mr-confirm').addEventListener('change',controls);
    el('mr-prev').onclick=function(){if(index>0&&!busy&&!operation&&!orderOperation&&!closeOrder){index--;draw();}};el('mr-next').onclick=function(){if(index<items.length-1&&!busy&&!operation&&!orderOperation&&!closeOrder){index++;draw();}};
    el('mr-enlarge').onclick=function(){if(busy||orderOperation||closeOrder)return;var on=dialog.classList.toggle('mr-expanded');this.textContent=on?'PHOTO + CAPTION':'FULL PHOTO';};
    async function saveCaption(){
      if(actionsHeld()||post.status!=='pending'||!dirty())return;
      busy=true;controls();note('Saving this caption...');
      try{
        var d=draft(),updated=await opts.save(clone(post),d);
        post=clone(updated);orderMedia=clone(post.media||[]);savedCaption=d.caption;savedTags=d.hashtags;
        note('Caption saved. Review it with the pictures before approving.');
      }catch(e){
        note(e.message||'Save failed. Your edits are still here.');
      }finally{
        busy=false;unconfirm();
      }
    }
    el('mr-save').onclick=saveCaption;
    if(approvalSave)approvalSave.onclick=saveCaption;
    el('mr-approve').onclick=async function(){if(this.disabled||actionsHeld()||post.status!=='pending'||!mediaPolicy(post).ok||!requiredMedia(post)||!items.length||seen.size!==items.length||!loaded||dirty()||!el('mr-confirm').checked)return;busy=true;controls();note('Checking the current post before approval...');try{var updated=await opts.approve(clone(post),draft());post=clone(updated);note('Approved. Publishing settings were not changed.');el('mr-post').textContent=post.id+' | '+post.status;}catch(e){note(e.message||'Approval could not be verified. Check the queue before retrying.');}finally{busy=false;unconfirm();}};
    function requestClose(){
      if(busy)return;
      if(orderOperation){orderStatus('Check the saved photo order before closing.');return;}
      if(orderDirty()){
        closeOrder=true;dialog.classList.remove('mr-expanded');el('mr-enlarge').textContent='FULL PHOTO';unconfirm();
        el('mr-order-close-prompt').scrollIntoView({block:'nearest'});el('mr-order-keep').focus();return;
      }
      dialog.close();
    }
    function protectOrder(event){if(orderDirty()||orderOperation){event.preventDefault();event.returnValue='';}}
    el('mr-order-keep').onclick=function(){closeOrder=false;controls();};
    el('mr-order-discard').onclick=function(){if(closeOrder&&!busy&&!orderOperation){orderMedia=clone(post.media||[]);closeOrder=false;dialog.close();}};
    dialog.addEventListener('cancel',function(e){e.preventDefault();requestClose();});
    dialog.addEventListener('close',function(){var d=draft();cleanup();root.removeEventListener('beforeunload',protectOrder);if(opts.onClose)opts.onClose(d,dirty());dialog.remove();if(active===dialog)active=null;});
    el('mr-close').onclick=requestClose;
    root.addEventListener('beforeunload',protectOrder);
    renderOrderStrip();dialog.showModal();draw();
    if(post.status==='pending'&&dirty())changed();
    if (opts.regenerate && opts.loadSuggestion) {
      opts.loadSuggestion().then(function(f) {
        if (active !== dialog || !dialog.open) return;
        if (el('mr-suggestion').value !== f.note) el('mr-suggestion').value = f.note;
        el('mr-remember').checked = f.scope === 'all';
      }).catch(function() {
        if (active === dialog && dialog.open && !el('mr-message').textContent) {
          note('Could not load the saved suggestion. Reopen the post to retry.');
        }
      });
    }
  }
  root.SQMediaReview={version:'1.9.0',open:open,snapshot:snapshot,signature:signature,matchesAttachments:matchesAttachments,mediaList:mediaList,isVideo:isVideo,canReorder:canReorder,movePhoto:movePhoto,samePhotoSet:samePhotoSet};
})(window);

