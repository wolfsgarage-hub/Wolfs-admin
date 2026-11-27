// Only the bundled truck illustration is eligible to supply image bytes to Regenerate.
const fixturePath = '/fixtures/truck.png';
function publicAsset(key, extension) {
  return key === 'truck.png' && extension.test(key) ? fixturePath : null;
}
async function ask(system, user, imagePaths) {
  if (imagePaths.length !== 1 || imagePaths[0] !== fixturePath) {
    throw Error('Regenerate requires the truck fixture.');
  }
  const picture = await fetch(fixturePath, { credentials:'same-origin',mode:'same-origin', redirect:'error' });
  if (!picture.ok) throw Error('The fixture photo did not load.');
  const blob = await picture.blob();
  if (blob.type !== 'image/png' || blob.size > 1024 * 1024) throw Error('Unexpected fixture photo.');
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(Error('Could not read the fixture photo.'));
    reader.readAsDataURL(blob);
  });
  const content = [
    {type:'image',source:{type:'base64',media_type:'image/png',data}},
    {type:'text',text:user},
  ];
  const response = await fetch('/api/caption-preview', {
    method:'POST', credentials:'same-origin',mode:'same-origin', redirect:'error', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({previewOperation:'regenerate',previewSubject:'truck',system,
      messages:[{role:'user',content}],max_tokens:900}),
    signal:AbortSignal.timeout(30000),
  });
  if (!response.ok) throw Error('Caption preview failed (HTTP ' + response.status + ').');
  const payload = await response.json();
  if (payload.error || payload.stop_reason === 'max_tokens' || !Array.isArray(payload.content)) {
    throw Error('The caption preview returned an incomplete draft.');
  }
  return payload.content.filter(block => block.type === 'text').map(block => block.text).join('\n');
}
