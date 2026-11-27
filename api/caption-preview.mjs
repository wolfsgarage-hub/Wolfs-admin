// Vercel preview only. The transport is a local fixture. No SDK, credentials, upstream calls or storage.
import { createHash } from 'node:crypto';

const MODEL = 'gpt-4.1-mini';
const MAX_BYTES = 4 * 1024 * 1024;
const OPERATIONS = new Set(['generate', 'batch', 'regenerate', 'diagnostic']);
const SCENARIOS = new Set(['ok', 'rate-limit', 'incomplete', 'refusal', 'malformed']);
const MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const FIXTURE_HASHES = new Map([
  ['69c0fa0c18cd745edc11bcb39a1030abd6c28e5dd0d9b9f1260514d95cfdf964', 'truck'],
  ['e927978962aed382ddde6a0b5a2be20b6202349258498fe81ef757afa6f0ad96', 'wheel'],
  ['ce827d6b78c9de6a271c5b441757a8bd83845a336fd600e08f66042d42e84a5b', 'pinstripe'],
]);

class CaptionError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireInput(condition, message) {
  if (!condition) throw new CaptionError(400, message);
}

function parsePayload(raw) {
  if (Buffer.isBuffer(raw)) raw = raw.toString('utf8');
  if (typeof raw === 'string') {
    if (Buffer.byteLength(raw) > MAX_BYTES) throw new CaptionError(413, 'Fixture request is too large.');
    try { raw = JSON.parse(raw); } catch { throw new CaptionError(400, 'Invalid JSON request.'); }
  }
  requireInput(raw && typeof raw === 'object' && !Array.isArray(raw), 'Expected a JSON object.');
  if (Buffer.byteLength(JSON.stringify(raw)) > MAX_BYTES) throw new CaptionError(413, 'Fixture request is too large.');
  return raw;
}

function inputPart(part, imageSubjects) {
  if (part?.type === 'text') {
    requireInput(typeof part.text === 'string' && part.text.length <= 65536, 'Invalid caption text.');
    return { type: 'input_text', text: part.text };
  }
  const src = part?.source;
  requireInput(part?.type === 'image' && src?.type === 'base64' && MIME_TYPES.has(src.media_type),
    'Use an inline fixture image.');
  requireInput(typeof src.data === 'string' && src.data.length > 0 && src.data.length % 4 === 0,
    'Invalid fixture image data.');
  // Strict canonical encoding. Buffer.from alone silently drops invalid base64 characters.
  const bytes = Buffer.from(src.data, 'base64');
  requireInput(bytes.toString('base64') === src.data, 'Invalid fixture image encoding.');
  const subject = FIXTURE_HASHES.get(createHash('sha256').update(bytes).digest('hex'));
  requireInput(subject && src.media_type === 'image/png', 'Only the bundled preview images are accepted.');
  imageSubjects.add(subject);
  return { type: 'input_image', image_url: 'data:' + src.media_type + ';base64,' + src.data, detail: 'auto' };
}

// This is the POST /v1/responses request contract. The browser cannot select the model, tools, or URL.
export function buildResponsesRequest(payload, imageSubjects = new Set()) {
  requireInput(OPERATIONS.has(payload.previewOperation), 'Unknown preview operation.');
  requireInput(typeof payload.system === 'string' && payload.system.trim() && payload.system.length <= 65536,
    'Missing or oversized caption instructions.');
  requireInput(Array.isArray(payload.messages) && payload.messages.length === 1, 'Expected one caption request.');
  const message = payload.messages[0];
  requireInput(message?.role === 'user' && Array.isArray(message.content) && message.content.length <= 16,
    'Invalid user message.');
  const content = message.content.map(part => inputPart(part, imageSubjects));
  requireInput(content.some(part => part.type === 'input_text' && part.text.trim()),
    'A caption request needs text.');
  requireInput(content.filter(part => part.type === 'input_image').length <= 10, 'Use at most ten fixture images.');
  const maxTokens = payload.max_tokens ?? 2600;
  requireInput(Number.isInteger(maxTokens) && maxTokens >= 16 && maxTokens <= 8192, 'Invalid output limit.');
  return {
    model: MODEL,
    store: false,
    instructions: payload.system,
    input: [{ role: 'user', content }],
    max_output_tokens: maxTokens,
    text: { format: { type: payload.previewOperation === 'diagnostic' ? 'text' : 'json_object' } },
  };
}

export function readResponsesReply(status, response) {
  if (status === 429) throw new CaptionError(429, 'Caption service rate limit reached.');
  if (status < 200 || status >= 300) throw new CaptionError(502, 'Caption service unavailable.');
  if (response?.status === 'incomplete') throw new CaptionError(422, 'Caption response was incomplete.');
  if (response?.object !== 'response' || response.status !== 'completed' || response.error || !Array.isArray(response.output)) {
    throw new CaptionError(502, 'Invalid caption service response.');
  }
  const texts = [];
  for (const message of response.output) {
    if (message?.type !== 'message' || message.role !== 'assistant') continue;
    if (message.status !== 'completed' || !Array.isArray(message.content)) {
      throw new CaptionError(502, 'Invalid caption message.');
    }
    for (const part of message.content) {
      if (part?.type === 'refusal') throw new CaptionError(422, 'Caption request was declined.');
      if (part?.type === 'output_text' && typeof part.text === 'string' && part.text.trim()) texts.push(part.text);
    }
  }
  if (!texts.length) throw new CaptionError(502, 'Caption service returned no text.');
  return { content: [{ type: 'text', text: texts.join('\n') }], stop_reason: 'end_turn' };
}

const EXAMPLES = {
  truck: {
    detail: 'the red stepside', closeup: 'the silver wheel', tags: ['#Stepside', '#PickupTruck', '#TruckStance', '#CustomTrucks', '#WolfsGarage'],
    lines: ['That red stepside sits low enough to make a curb look ambitious.', 'Silver wheels. Red stepside. Plenty to look at from the curb.', 'Follow that running board and see how little daylight is left underneath.'],
    short: ['Red stepside. Very little daylight.', 'The stance does the heavy lifting.'],
    focus: [/wheel|silver/i, 'Silver wheels jump right out against the red.'],
  },
  wheel: {
    detail: 'the steel wheel', closeup: 'the red center cap', tags: ['#SteelWheels', '#CenterCap', '#WheelDetail', '#GarageDetails', '#WolfsGarage'],
    lines: ['All that silver, and the little red cap gets first billing.', 'Start at the red center. The steel rim does the rest.', 'Black tire, silver steel, one red spot you keep coming back to.'],
    short: ['Red cap. Good aim.', 'Silver steel frames that red center.'],
    focus: [/cap|red|center/i, 'That little red cap pulls your eye straight to the middle.'],
  },
  pinstripe: {
    detail: 'the striped panel', closeup: 'the ivory and red lines', tags: ['#Pinstriping', '#CustomPaint', '#PinstripeArt', '#PaintDetail', '#WolfsGarage'],
    lines: ['Stand back and follow that ivory line. The red one keeps it company.', 'Dark panel, fine stripes. There is nowhere for a wobble to hide.', 'Red and ivory take the long way across that panel.'],
    short: ['Fine lines. Steady hands.', 'Ivory and red on charcoal.'],
    focus: [/ivory|color|red/i, 'Ivory draws the eye first. Then that red line pulls it along.'],
  },
};

function examplePackage(request, payload, subject) {
  const sample = EXAMPLES[subject];
  const parts = request.input[0].content.filter(part => part.type === 'input_text').map(part => part.text);
  let direction = '';
  let previous = '';
  for (const text of parts) {
    for (const line of text.split('\n')) {
      // Existing caption clients serialize their current suggestion and candidate as JSON data.
      if (!line.startsWith('{')) continue;
      let record;
      try { record = JSON.parse(line); } catch { continue; }
      if (typeof record?.current_suggestion === 'string') direction = record.current_suggestion;
      if (typeof record?.previous_candidate === 'string') previous = record.previous_candidate;
    }
  }
  let choices = sample.lines;
  if (payload.previewOperation === 'regenerate') {
    if (/short|brief|fewer|less word|one.liner/i.test(direction)) choices = sample.short;
    else if (sample.focus[0].test(direction)) choices = [sample.focus[1], ...sample.lines];
    else choices = [...sample.lines.slice(1), sample.lines[0]];
  }
  const captions = choices.filter(caption => caption !== previous);
  const caption = captions[0];
  const hashtags = sample.tags;
  if (payload.previewOperation === 'regenerate') return {
    caption, alternate_caption: captions[1] ?? sample.lines.find(line => line !== caption), hashtags,
    reserve_hashtags: ['#GarageArt', '#GarageCulture'],
  };
  if (payload.previewOperation === 'batch') return { caption, hashtags, format_used: 'Photo post' };
  // Read only the scene-count directive in the existing system instructions, never from a user's topic.
  const match = request.instructions.match(/Beat count: produce EXACTLY (\d+) beats/);
  const count = payload.sceneCount ?? (match ? Number(match[1]) : 4);
  requireInput(Number.isInteger(count) && count >= 1 && count <= 10, 'Use a scene count from 1 to 10.');
  const beats = Array.from({ length: count }, (_, i) => {
    const last = i === count - 1;
    const directions = [
      'Open on ' + sample.detail + ' in the full illustration.',
      'Move in on ' + sample.closeup + '.',
      'Hold the detail before returning to the full view.',
      'Follow the contour through the frame.',
      'Pause on the meeting point of the colors.',
      'Pan back across the shape in the opposite direction.',
      'Crop the composition to bring the texture forward.',
      'Ease out to show the surrounding negative space.',
      'Hold the complete illustration for a final look.',
    ];
    return {
      time: 'Slide ' + (i + 1),
      direction: last ? 'Return to ' + sample.detail + ' for the Wolf\'s Garage closing frame.' : directions[i],
      on_screen_text: last ? 'wolfsgarage.com' : (i === 0 ? caption : sample.closeup),
      is_brand_outro: last,
    };
  });
  return {
    hook: caption, format_used: 'Detail study', why_it_works: 'A close view gives the small details their own frame.',
    content_type: 'carousel', beats, caption, hashtags, audio: 'Quiet instrumental under the slides.', cta: '',
  };
}

// Simulate the upstream *wire format*. The same decoder handles successful and rejected fixtures.
function simulate(request, payload, subject, scenario) {
  const base = { object: 'response', model: request.model, status: 'completed', error: null };
  if (scenario === 'rate-limit') return [429, { error: { code: 'rate_limit_exceeded' } }];
  if (scenario === 'malformed') return [200, { ...base, output: null }];
  if (scenario === 'incomplete') return [200, { ...base, status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }];
  const content = scenario === 'refusal'
    ? [{ type: 'refusal', refusal: 'Preview refusal.' }]
    : [{ type: 'output_text', text: payload.previewOperation === 'diagnostic' ? 'WG_DIAGNOSTIC_OK'
      : JSON.stringify(examplePackage(request, payload, subject)), annotations: [] }];
  return [200, { ...base, output: [{ type: 'message', role: 'assistant', status: 'completed', content }] }];
}

export function handleCaptionPreview(raw) {
  try {
    const payload = parsePayload(raw);
    const scenario = payload.previewScenario ?? 'ok';
    requireInput(SCENARIOS.has(scenario), 'Unknown fixture scenario.');
    const imageSubjects = new Set();
    const request = buildResponsesRequest(payload, imageSubjects);
    const subject = payload.previewSubject ?? imageSubjects.values().next().value ?? 'truck';
    requireInput(typeof subject === 'string' && Object.hasOwn(EXAMPLES, subject), 'Unknown fixture subject.');
    requireInput(!imageSubjects.size || imageSubjects.has(subject), 'Fixture subject does not match the attached illustration.');
    const [status, response] = simulate(request, payload, subject, scenario);
    return { status: 200, body: readResponsesReply(status, response) };
  } catch (error) {
    if (error instanceof CaptionError) return { status: error.status, body: { error: error.message } };
    return { status: 500, body: { error: 'Caption preview could not process the request.' } };
  }
}

export default function captionPreview(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Use POST for caption previews.' });
  }
  const mediaType = String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();
  if (mediaType !== 'application/json') {
    return res.status(415).json({ error: 'Use application/json.' });
  }
  const result = handleCaptionPreview(req.body);
  return res.status(result.status).json(result.body);
}
