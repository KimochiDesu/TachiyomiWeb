// The player's sound: louder than the video's own 100%, and loud and quiet parts evened out so voices come through.
export interface Sound {
  /** 1 to 3 */
  boost: number;
  even: boolean;
}
export const PLAIN: Sound = { boost: 1, even: false };
export const BOOSTS = [1, 1.5, 2, 3];
/** Safari gives a page no sound of the streams it plays by itself: going through Web Audio would silence them. */
export const CAN_SHAPE = typeof AudioContext !== 'undefined' && !('webkitSetPresentationMode' in HTMLVideoElement.prototype);

export function savedSound(): Sound {
  try {
    const s = JSON.parse(localStorage.getItem('playerSound') ?? 'null');
    return { boost: BOOSTS.includes(s?.boost) ? s.boost : 1, even: s?.even === true };
  } catch {
    return PLAIN;
  }
}

interface Chain {
  ctx: AudioContext;
  from: MediaElementAudioSourceNode;
  even: DynamicsCompressorNode;
  gain: GainNode;
  limit: DynamicsCompressorNode;
}
const chains = new WeakMap<HTMLMediaElement, Chain>();

/** Once a video's sound goes this way it stays: so nothing is set up until it's asked for. Call it after a tap or while it plays. */
export function shapeSound(el: HTMLMediaElement, s: Sound) {
  let c = chains.get(el);
  if (!c) {
    if (!CAN_SHAPE || (s.boost === 1 && !s.even)) return;
    const ctx = new AudioContext();
    c = { ctx, from: ctx.createMediaElementSource(el), even: ctx.createDynamicsCompressor(), gain: ctx.createGain(), limit: ctx.createDynamicsCompressor() };
    c.even.threshold.value = -40;
    c.even.knee.value = 20;
    c.even.ratio.value = 6;
    // the loudest moments don't crackle
    c.limit.threshold.value = -2;
    c.limit.knee.value = 0;
    c.limit.ratio.value = 20;
    c.limit.attack.value = 0.002;
    c.gain.connect(c.limit).connect(ctx.destination);
    chains.set(el, c);
  }
  c.from.disconnect();
  c.even.disconnect();
  if (s.even) c.from.connect(c.even).connect(c.gain);
  else c.from.connect(c.gain);
  c.gain.gain.setTargetAtTime(s.boost, c.ctx.currentTime, 0.05);
  void c.ctx.resume();
}
