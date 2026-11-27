// Assemble a deployable fixture preview in a new directory outside the source checkout.
import { copyFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildStudio } from './build-caption-preview.mjs';
import { buildCaptionQueuePreview } from './build-caption-queue-preview.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
if (!process.argv[2]) throw new Error('Specify an empty output directory outside the repository.');
const output = path.resolve(process.argv[2]);
const relative = path.relative(root, output);
if (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)) {
  throw new Error('Build outside the source checkout.');
}
await mkdir(output, { recursive: true });
if ((await readdir(output)).length) throw new Error('Preview output directory must be empty.');
await buildStudio(output);
await buildCaptionQueuePreview(output);
for (const subdir of ['api', 'fixtures']) await mkdir(path.join(output, subdir));
const files = [
  ['api/caption-preview.mjs', 'api/caption-preview.mjs'],
  ['preview/captions/vercel.json', 'vercel.json'],
  ...['truck', 'wheel', 'pinstripe'].map(subject => [
    'preview/captions/fixtures/' + subject + '.png', 'fixtures/' + subject + '.png',
  ]),
];
for (const [source, dest] of files) await copyFile(path.join(root, source), path.join(output, dest));
console.log('Built fixture-only caption preview in ' + output);
