const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');

async function load() {
  const url = pathToFileURL(path.join(__dirname, '../../frontend/src/world/personajeAnim.mjs'));
  return import(url.href);
}

test('sentado usa Type si existe', async () => {
  const { clipForMode, CLIP } = await load();
  const present = new Set([CLIP.SIT, CLIP.WALK, CLIP.IDLE, CLIP.TYPE]);
  assert.equal(clipForMode('seated', present), CLIP.TYPE);
  assert.equal(clipForMode('toSit', present), CLIP.TYPE);
  assert.equal(clipForMode('toStand', present), CLIP.TYPE);
});

test('sin Type el escritorio usa Sit', async () => {
  const { clipForMode, CLIP } = await load();
  const present = new Set([CLIP.SIT, CLIP.WALK, CLIP.IDLE]);
  assert.equal(clipForMode('seated', present), CLIP.SIT);
});

test('sin Sit ni Type el escritorio usa Idle', async () => {
  const { clipForMode, CLIP } = await load();
  assert.equal(clipForMode('seated', new Set([CLIP.IDLE, CLIP.WALK])), CLIP.IDLE);
});

test('caminar usa Walk y el café usa Idle', async () => {
  const { clipForMode, CLIP } = await load();
  const present = new Set([CLIP.SIT, CLIP.WALK, CLIP.IDLE, CLIP.TYPE]);
  assert.equal(clipForMode('walking', present), CLIP.WALK);
  assert.equal(clipForMode('atSpot', present), CLIP.IDLE);
});

test('sin Walk, caminar usa Idle', async () => {
  const { clipForMode, CLIP } = await load();
  assert.equal(clipForMode('walking', new Set([CLIP.IDLE, CLIP.SIT])), CLIP.IDLE);
});

test('el parpadeo espera entre 2 y 6 segundos', async () => {
  const { blinkDelay, BLINK_HOLD, BLINK_MIN, BLINK_MAX } = await load();
  assert.equal(BLINK_HOLD, 0.12);
  assert.equal(blinkDelay(() => 0), BLINK_MIN);
  assert.equal(blinkDelay(() => 1), BLINK_MAX);
  assert.equal(blinkDelay(() => 0.5), 4);
});