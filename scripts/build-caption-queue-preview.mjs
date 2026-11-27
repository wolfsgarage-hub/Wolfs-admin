// Assemble only the production queue's caption-editing paths. Authentication, publishing,
// live RPCs and the rest of the admin application never enter this preview bundle.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));

async function productionFile(rel) {
  try { return await readFile(path.join(repo, rel), 'utf8'); }
  catch (error) {
    // The handoff uses a sparse checkout. Read the pinned local Git object in that case.
    if (error.code !== 'ENOENT') throw error;
    return execFileSync('git', ['show', 'HEAD:' + rel], { cwd: repo, encoding: 'utf8' });
  }
}
function between(source, first, next) {
  const start = source.indexOf(first);
  const end = source.indexOf(next, start + first.length);
  if (start === -1 || end === -1 || source.indexOf(first, start + first.length) !== -1) {
    throw Error('Queue caption integration needs review near ' + first);
  }
  return source.slice(start, end);
}
function replaceOnce(source, oldText, newText) {
  if (source.split(oldText).length !== 2) throw Error('Expected one queue integration point: ' + oldText);
  return source.replace(oldText, () => newText);
}

export async function buildCaptionQueuePreview(outDir) {
  const output = path.resolve(outDir);
  const fixtures = path.join(repo, 'preview/captions');
  const queue = await productionFile('social-queue.html');
  const feedback = await productionFile('scripts/caption-feedback-v1.js');
  const coreStart = between(feedback, 'const POLICY=', 'const publicMedia =');
  const coreEnd = between(feedback, 'function retainedImages(post)', 'function onHostedStudio()');
  const transport = await readFile(path.join(fixtures, 'queue-transport.js'), 'utf8');
  const feedbackModule = "(function(root){'use strict';\n" + coreStart + transport + coreEnd +
    '\nroot.WGCaptionFeedback = {author, snapshot, generate, ask, saveNote, load};\n})(window);\n';

  // Reuse the same inputs, validation, candidate selection and save receipts as production.
  const openReview = between(queue, '  function openMediaReview(id,start)', '  function decide(');
  const localReview = replaceOnce(openReview,
    'approve:reviewApprove,\n      removeMedia:DEMO?null:function(op,checkOnly){return reviewRemove(op,checkOnly,reviewSession);},',
    'approve:null, removeMedia:null,');
  const captionHandlers = [
    between(queue, '  SQ.esc =', '  SQ.pacificToday ='),
    between(queue, '  SQ.parseHashtags =', '  SQ.fullCaption ='),
    between(queue, '  SQ.voiceCheck =', '  // D12:'),
    between(queue, '  function feedbackDraft(id)', '  var SB = '),
    between(queue, '  function reviewValues(d)', '  async function reviewApprove('),
    localReview,
    between(queue, '  function detailCaptionHtml(p)', '  function renderDetail()'),
    between(queue, '  async function saveCaption(p)', '  function bindDetailEvents()'),
  ].join('\n');
  const app = replaceOnce(await readFile(path.join(fixtures, 'queue-app.js'), 'utf8'),
    '/* PRODUCTION_CAPTION_HANDLERS */', captionHandlers);
  const files = {
    'social-queue.html': await readFile(path.join(fixtures, 'queue-page.html'), 'utf8'),
    'queue/caption-feedback.js': feedbackModule,
    'queue/app.js': app,
    'queue/queue.css': await readFile(path.join(fixtures, 'queue.css'), 'utf8'),
    'queue/media-review.js': await productionFile('scripts/social-media-review-v1.js'),
    'queue/media-review.css': await productionFile('scripts/social-media-review-v1.css'),
  };
  await mkdir(path.join(output, 'queue'), { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    if (/supabase\.co|anthropic-proxy|api\.openai\.com|wg_studio_caption_session|wg-ig-publish|localStorage|sessionStorage|eyJhbGci/.test(content)) {
      throw Error('Unexpected live dependency in ' + name);
    }
    await writeFile(path.join(output, name), content);
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw Error('Expected output directory');
  await buildCaptionQueuePreview(process.argv[2]);
}
