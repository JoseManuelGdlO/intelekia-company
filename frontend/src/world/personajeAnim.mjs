export const CLIP = {
  SIT: 'Sit',
  WALK: 'Walk',
  IDLE: 'Idle',
  TYPE: 'Type',
};

export const BLINK_HOLD = 0.12;
export const BLINK_MIN = 2;
export const BLINK_MAX = 6;

export function clipForMode(mode, present) {
  const has = (name) => present.has(name);
  if (mode === 'walking') return has(CLIP.WALK) ? CLIP.WALK : CLIP.IDLE;
  if (mode === 'atSpot') return CLIP.IDLE;
  if (has(CLIP.TYPE)) return CLIP.TYPE;
  if (has(CLIP.SIT)) return CLIP.SIT;
  return CLIP.IDLE;
}

export function blinkDelay(rng) {
  return BLINK_MIN + rng() * (BLINK_MAX - BLINK_MIN);
}