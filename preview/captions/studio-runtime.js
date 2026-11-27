/* Build-time source template. Production prompt/interaction code is inserted by build-caption-preview.mjs. */
(() => {
'use strict';
const MAX_HASHTAGS = 5;
const root = window;
/* STATE_AND_CONTROLS */
/* WORKFLOW_UTILITIES */
/* FEEDBACK_UTILITIES */
window.WGCaptionFeedback = {POLICY, load, receipt, dataText, valid};

const fixtures = Object.freeze({
  truck: {label:'Pickup profile', topic:"A red stepside pickup with silver wheels, shown in profile."},
  wheel: {label:'Wheel detail', topic:"A silver steel wheel and red center cap in a black tire."},
  pinstripe: {label:'Pinstripe detail', topic:"Ivory and red pinstriping on a charcoal panel."},
});
const fixtureFiles = new Map();
const subjectsByFile = new WeakMap();
const sourceImages = new Map();
const preparedMedia = new Map();
let data;
const queue = new Map();
const bundles = new Map();
const checkpoints = new Map();
const savedDrafts = new Set();
function selectedSubject() { return $('studio-fixture').value; }
function tellUser(message) { studioStatus(message); }
async function copyText(value) {
  try { await navigator.clipboard.writeText(value); tellUser('Copied.'); }
  catch { tellUser('Select and copy the text from the package.'); }
}
function status(message) { $('ig-workflow-status').textContent = message; }
function selectedBatchFiles() {
  return [...$('batch-choices').querySelectorAll('input:checked')].map(choice => fixtureFiles.get(choice.value));
}
async function readFixture(file) {
  const subject = subjectsByFile.get(file);
  if (!subject) throw Error('Choose a built-in preview photo.');
  if (!preparedMedia.has(subject)) {
    preparedMedia.set(subject, imageFileToItem(file).then(item => ({...item, previewSubject:subject})));
  }
  return preparedMedia.get(subject);
}
async function saveDraft(pkg) {
  savedDrafts.add(pkg);
  const button = $('studio-save-draft');
  if (button && packageMedia.has(pkg) && $('studio-package-out').contains(button)) {
    button.textContent = 'Saved in preview';
  }
  return true;
}
const api = {
  captionError, fingerprint,
  async rpc(name) {
    if (name === 'social_caption_context') return {
      ok:true, policy_version:'synthetic-preview', samples:[],
      feedback:[{post_id:null,scope:'all',note:'Keep it specific to the subject and use a dry garage-floor voice.'}],
    };
    if (name === 'social_line') return {ok:true, line:[...queue.values()]};
    throw Error('This action is unavailable in the caption preview.');
  },
  coverage(line) { return {missing:14 - line.line.length}; },
  async findPhotoPost(media) { return queue.get(media.previewSubject); },
  async checkpoint(media, bundleKey) {
    if (bundleKey) checkpoints.set(media.previewSubject, bundleKey);
    return checkpoints.get(media.previewSubject);
  },
  async saveBundle(pkg, media) {
    const {hash} = await fingerprint(pkg, media);
    bundles.set(hash, {pkg, media});
    return hash;
  },
  async loadBundle(id) { return bundles.get(id); },
  async queuePackage(pkg, media, options) {
    const error = captionError(pkg) || mediaError(media);
    if (error) throw Error(error);
    if (!options.rightsConfirmed) throw Error('Confirm the sample photos first.');
    const subject = media[0].previewSubject;
    if (!Object.hasOwn(fixtures,subject)) throw Error('Unrecognized preview photo.');
    if (queue.has(subject)) return {already:true,status:'pending'};
    const fp = await fingerprint(pkg,media);
    queue.set(subject,{subject,pkg,status:'pending',source_ids:['studio-'+fp.sources[0]]});
    return {already:false,status:'pending'};
  }
};
window.WGIG = api;
function render(line) {
  const out = $('batch-results');
  const entries = line.line.map(({subject,pkg}) => {
    const card = document.createElement('article');
    const image = new Image();
    image.src='/fixtures/'+subject+'.png'; image.alt=fixtures[subject].label;
    const text = document.createElement('div');
    const heading = document.createElement('h3'); heading.textContent=fixtures[subject].label;
    const caption = document.createElement('p'); caption.textContent=pkg.caption;
    const tags = document.createElement('small'); tags.textContent=pkg.hashtags.join(' ');
    text.append(heading,caption,tags); card.append(image,text); return card;
  });
  out.replaceChildren(...entries);
}
async function requestCaption(operation,subject,system,userText,images,maxTokens) {
  if (studioRequest) throw Error('A caption request is already running.');
  if (!Object.hasOwn(fixtures,subject)) throw Error('Choose a preview photo.');
  const controller = new AbortController();
  studioRequest = controller;
  $('studio-fixture').disabled = true;
  $('ig-batch-start').disabled = true;
  const timeout = setTimeout(() => controller.abort(), 60000);
  try {
    const voice = await load(api.rpc,null);
    lastVoiceReceipt = receipt(voice);
    const content = [];
    for (const image of images) {
      if (!image || !image.base64) throw Error('Sample photo is unreadable.');
      // The original fixture bytes are stable across browsers. The normal Studio decoder
      // above still exercises its image-size and display validation.
      const source = sourceImages.get(subject);
      if (!source) throw Error('Sample photo is unavailable.');
      content.push({type:'image',source:{type:'base64',media_type:'image/png',data:source}});
    }
    content.push({type:'text',text:userText},{type:'text',text:dataText(voice)});
    const body = {
      previewOperation:operation,previewSubject:subject,system:system+'\n'+POLICY,
      messages:[{role:'user',content}],max_tokens:maxTokens || 2600,
    };
    if (operation === 'generate' && selScenes !== 'auto') body.sceneCount=Number(selScenes);
    const response = await fetch('/api/caption-preview',{
      method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',mode:'same-origin',redirect:'error',
      signal:controller.signal,body:JSON.stringify(body),
    });
    if (!response.ok) {
      const reason = ({400:'The sample request was rejected.', 413:'The sample request is too large.', 422:'The caption service could not finish the response.', 429:'Caption generation is rate-limited.'})[response.status] || 'Caption generation failed.';
      throw Error(reason+' HTTP '+response.status+'. Your previous result is still here.');
    }
    const result=await response.json();
    if (result.error || result.stop_reason==='max_tokens') throw Error('The response was incomplete. Your previous result is still here.');
    const text=(result.content || []).filter(b=>b.type==='text' && typeof b.text==='string').map(b=>b.text).join('\n');
    if (!text.trim()) throw Error('Caption generation returned no text.');
    return text;
  } catch(error) {
    if (error.name==='AbortError') throw Error('The caption preview timed out. Try again.');
    throw error;
  } finally {
    clearTimeout(timeout);studioRequest=null;
    $('studio-fixture').disabled=batchRunning;
    $('ig-batch-start').disabled=batchRunning;
  }
}
/* PROMPT_AND_RENDER */
/* STUDIO_ACTIONS */
/* BATCH_ACTION */
async function selectPhoto() {
  const subject = selectedSubject();
  const img = $('fixture-image');
  img.src='/fixtures/'+subject+'.png'; img.alt=fixtures[subject].label;
  const topic=$('studio-topic');
  if (!topic.value.trim() || Object.values(fixtures).some(f => f.topic===topic.value)) topic.value=fixtures[subject].topic;
  $('studio-generate').disabled=true;
  try {
    const media=await readFixture(fixtureFiles.get(subject));
    if (selectedSubject()!==subject) return;
    mediaItems=[media];
    $('studio-generate').disabled=batchRunning;
  } catch(error) { if (selectedSubject()===subject) {mediaItems=[];studioStatus(error.message);} }
}
async function initialize() {
  renderGoalChips();renderFormatChips();renderSceneChips();wireGenerate();
  $('studio-fixture').disabled = true;
  $('studio-topic').value=fixtures.truck.topic;
  $('studio-fixture').addEventListener('change',selectPhoto);
  $('ig-batch-stop').addEventListener('click',() => {batchStop=true;status('Stopping after the current photo.');});
  $('ig-batch-start').addEventListener('click',async () => {
    $('studio-fixture').disabled=true;
    try { await runBatch(); } finally { $('studio-fixture').disabled=false; }
  });
  try {
    await Promise.all(Object.entries(fixtures).map(async ([subject,info]) => {
      const response = await fetch('/fixtures/'+subject+'.png',{credentials:'same-origin',mode:'same-origin',redirect:'error'});
      if (!response.ok) throw Error('Could not load sample photo: '+info.label+'.');
      const blob = await response.blob();
      const file = new File([blob],subject+'.png',{type:'image/png'});
      const dataURL=await new Promise((resolve,reject)=>{
        const reader = new FileReader();reader.onload=()=>resolve(reader.result);
        reader.onerror=()=>reject(Error('Unreadable sample photo.'));reader.readAsDataURL(file);
      });
      sourceImages.set(subject,dataURL.split(',')[1]);
      fixtureFiles.set(subject,file);subjectsByFile.set(file,subject);
    }));
    for(const [subject,info] of Object.entries(fixtures)) {
      const label=document.createElement('label');
      const box=document.createElement('input');box.type='checkbox';box.value=subject;box.checked=true;
      const img=new Image();img.src='/fixtures/'+subject+'.png';img.alt='';
      const title=document.createElement('span');title.textContent=info.label;
      label.append(img,box,title);$('batch-choices').append(label);
    }
    await selectPhoto();
    $('studio-fixture').disabled=false;
    $('ig-batch-start').disabled=false;
  } catch(error) {studioStatus(error.message);status('Sample photos unavailable.');}
}
initialize().catch(error=>{studioStatus(error.message);});
})();
