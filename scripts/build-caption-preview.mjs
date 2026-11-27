import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function section(source, start, end) {
  const i = source.indexOf(start);
  const j = i < 0 ? -1 : source.indexOf(end, i + start.length);
  if (i < 0 || j < 0 || source.indexOf(start, i + start.length) !== -1) {
    throw Error('Studio source changed. Review preview boundary: ' + start);
  }
  return source.slice(i, j);
}
function replaceOnce(source, from, to) {
  if (!source.includes(from) || source.indexOf(from) !== source.lastIndexOf(from)) {
    throw Error('Studio source changed. Review preview substitution: ' + from);
  }
  return source.replace(from, () => to);
}

export async function buildStudio(outDir) {
  const read = file => readFile(path.join(repo, file), 'utf8');
  const [index, workflow, batchUI, feedback, template] = await Promise.all([
    read('index.html'), read('scripts/instagram-workflow-v39.js'),
    read('scripts/instagram-studio-v39.js'), read('scripts/caption-feedback-v1.js'),
    read('preview/captions/studio-runtime.js'),
  ]);
  const studio = index.slice(index.indexOf('<!-- ============== STUDIO MODULE ============== -->'));
  // Extract the same prompt builders, event handlers, validators and result rendering used
  // in Admin. Only the fixture boundary, transport and persistence are replaced.
  const stateAndControls = [
    section(studio, '  var TRENDS =', '  function setLS('),
    section(studio, '  function esc(', '  function tellUser('),
    section(studio, '  function loadImageEl(', '  function drawToJpeg('),
    section(studio, '  async function imageFileToItem(', '  function videoFileToItem('),
    section(studio, '  function renderGoalChips()', '  function renderTrends()'),
    section(studio, '    var studioRequest =', '    function errorMessage('),
  ].join('\n');
  const packRender = section(studio, '  function parseJSON(text)', '    var draftReadError =');
  let wire = section(studio, '    function wireGenerate()', '  var initialized =');
  wire = replaceOnce(wire, "      $('studio-add-media').addEventListener('click', function () { $('studio-media-input').click(); });", '');
  wire = replaceOnce(wire, "      $('studio-media-input').addEventListener('change', function () { addFiles(this.files); this.value = ''; });", '');
  wire = replaceOnce(wire, 'await callClaude(buildSystem()', "await requestCaption('generate', selectedSubject(), buildSystem()");
  wire = replaceOnce(wire, "await callClaude(prompt,'Create the photo", "await requestCaption('batch',media.previewSubject,prompt,'Create the photo");
  wire = replaceOnce(wire, 'readPhoto:imageFileToItem', 'readPhoto:readFixture');
  wire = replaceOnce(wire, 'Package ready. Save this package to keep its attached photos, or add the actual photos and caption to the cloud review queue below. Nothing was published.', 'Preview package ready.');
  let runBatch = section(batchUI, 'var batchStop=false,batchRunning=false;', 'function showPackage(');
  runBatch = replaceOnce(runBatch, "Array.from($('ig-batch-files').files||[])", 'selectedBatchFiles()');
  runBatch = replaceOnce(runBatch, ' new cloud drafts verified. Review the photos, facts and five hashtag suggestions in the queue. Nothing was approved or published.', ' new preview drafts. Captions are shown below.');
  runBatch = replaceOnce(runBatch, ' cloud post. It was not recreated.', ' preview draft. Skipped.');
  const snippets = {
    'STATE_AND_CONTROLS': stateAndControls,
    'PROMPT_AND_RENDER': packRender,
    'STUDIO_ACTIONS': wire,
    'BATCH_ACTION': runBatch,
    'WORKFLOW_UTILITIES': section(workflow, 'function captionError(', 'async function queuePackage('),
    'FEEDBACK_UTILITIES': section(feedback, 'const POLICY=', 'async function saveNote(')
  };
  let script = template;
  for (const [key, source] of Object.entries(snippets)) script = replaceOnce(script, '/* '+key+' */', source);
  await mkdir(outDir, {recursive:true});
  await Promise.all([
    writeFile(path.join(outDir, 'studio.js'), script),
    copyFile(path.join(repo, 'preview/captions/studio-page.html'), path.join(outDir, 'index.html')),
    copyFile(path.join(repo, 'preview/captions/studio-style.css'), path.join(outDir, 'studio.css')),
    copyFile(path.join(repo, 'scripts/fonts/BebasNeue-Regular.ttf'), path.join(outDir, 'studio-display.ttf')),
  ]);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw Error('Specify a preview output directory.');
  await buildStudio(path.resolve(process.argv[2]));
}
