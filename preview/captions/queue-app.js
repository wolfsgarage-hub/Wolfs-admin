// The preview RPC implements only the read and edit contracts used by the caption controls.
(function () {
  'use strict';
  const owner = Symbol('preview-session');
  const DEMO = false; // Run the normal editing handlers against the private in-memory fixture.
  const CF = window.WGCaptionFeedback;
  const feedbackDrafts = Object.create(null);
  const SQ = {};
  const $ = id => document.getElementById(id);
  const clone = value => JSON.parse(JSON.stringify(value));
  const fixture = {
    id:'preview-truck', kind:'car', status:'pending', caption_final:'This truck wears its red paint low.',
    caption_author:'machine', hashtags:['#TruckArt','#Stepside','#Pickup','#GarageLife','#WolfsGarage'],
    caption_options:[], facts:{subject:'Red stepside pickup illustration, silver wheels, side view.'},
    media:[{path:'truck.png', kind:'photo'}], story_media:null, attachment_edit_revision:1,
    tags:{}, pinned_date:null,
  };
  let post = clone(fixture);
  const state = {line:[clone(post)], selectedId:post.id, captionText:null, hashText:null, captionPick:null};
  const feedback = {samples:[{id:1,source:'page-edit',text:'Nothing quite as loud as a quiet parking lot.'}],feedback:[]};
  const currentSession = session => { if (session !== owner) throw Error('Preview session changed.'); };
  const toast = message => { $('queue-status').textContent = message; };
  const selected = () => state.line[0];
  const select = id => { if (id !== post.id) throw Error('Unknown fixture post.'); };
  const loadLine = async () => { state.line = [clone(post)]; renderDetail(); };
  async function rpc(action, params) {
    if (params.p_id !== post.id) throw Error('Unknown fixture post.');
    switch (action) {
      case 'social_caption_context':
        return {ok:true, samples:clone(feedback.samples), feedback:clone(feedback.feedback)};
      case 'social_post_get':
        return clone(post);
      case 'social_caption_feedback': {
        const {p_scope:scope,p_note:note} = params;
        if (!['post','all'].includes(scope) || typeof note !== 'string' || note.length > 1000) throw Error('Invalid fixture suggestion.');
        feedback.feedback = note ? [{post_id:post.id,scope,note}] : [];
        return {ok:true,post_id:post.id,scope,note};
      }
      case 'social_post_caption_v2': {
        if (JSON.stringify(CF.snapshot(post)) !== JSON.stringify(params.p_expected)) throw Error('The test draft changed. Open it again.');
        let sampleId = null;
        if (params.p_author === 'john') {
          const existing = feedback.samples.find(sample => sample.text === params.p_text);
          sampleId = existing ? existing.id : feedback.samples.length + 1;
          if (!existing) feedback.samples.unshift({id:sampleId,source:'page-edit',text:params.p_text});
        }
        post = {...post,caption_final:params.p_text,caption_author:params.p_author,hashtags:[...params.p_hashtags]};
        return {ok:true,voice_sample_id:sampleId};
      }
      default: throw Error('Unsupported caption preview operation.');
    }
  }

  /* PRODUCTION_CAPTION_HANDLERS */

  SQ.mediaUrl = key => {
    if (key !== 'truck.png') throw Error('Only the included test picture is available.');
    return '/fixtures/truck.png';
  };
  const esc = SQ.esc;
  function renderDetail() {
    $('detailCol').innerHTML = detailCaptionHtml(selected());
    loadSuggestion(post.id).catch(error => toast(error.message));
  }
  $('detailCol').addEventListener('input', event => {
    const input = event.target;
    if (input.id === 'capSuggestion') editSuggestion(post.id, 'note', input.value);
    if (input.id === 'capRemember') editSuggestion(post.id, 'scope', input.checked ? 'all' : 'post');
    if (input.id === 'capText') state.captionText = input.value;
    if (input.id === 'hashText') {
      state.hashText = input.value;
      const parsed = SQ.parseHashtags(input.value);
      $('hashHint').textContent = parsed.ok ? parsed.tags.length + ' tags' : parsed.errors.join(' · ');
    }
  });
  $('detailCol').addEventListener('click', async event => {
    const button = event.target.closest('button[data-act]');
    if (!button) return;
    const action = button.dataset.act;
    if (['save-feedback','regenerate-caption','use-generated'].includes(action)) {
      await feedbackAction(selected(), action);
    } else if (action === 'use-caption') {
      button.disabled = true;
      try { await saveCaption(selected()); } finally { button.disabled = false; }
    } else if (action === 'reset-caption') {
      state.captionText = state.hashText = state.captionPick = null;
      renderDetail();
    }
  });
  document.querySelector('[data-act="view-media"]').addEventListener('click', () => openMediaReview(post.id, 0));
  renderDetail();
}());
