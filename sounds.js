/**
 * Gentle, whimsical Web Audio sound synthesizer for Lumi.
 * Zero external audio files — works 100% offline with soft chimes & bubbly companion tones.
 */

const SOUND_PREF_KEY = 'lumi-sound';
let audioCtx = null;

export function isSoundEnabled() {
  try {
    return localStorage.getItem(SOUND_PREF_KEY) !== 'off';
  } catch (_) {
    return true;
  }
}

export function setSoundEnabled(enabled) {
  try {
    localStorage.setItem(SOUND_PREF_KEY, enabled ? 'on' : 'off');
  } catch (_) {}
}

function getContext() {
  if (!isSoundEnabled()) return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctx();
    } catch (_) {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(ctx, {
  type = 'sine',
  startFreq,
  endFreq = startFreq,
  delay = 0,
  duration = 0.16,
  gain = 0.08
}) {
  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(startFreq, now);
  if (endFreq !== startFreq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
  }

  amp.gain.setValueAtTime(0.0001, now);
  amp.gain.linearRampToValueAtTime(gain, now + Math.min(0.02, duration * 0.25));
  amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(amp);
  amp.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + duration + 0.02);
}

/**
 * Cute friendly "oo-oop!" wake-up chirp when Lumi starts listening.
 */
export function playWakeSound() {
  try {
    const ctx = getContext();
    if (!ctx) return;
    playTone(ctx, { type: 'sine', startFreq: 490, endFreq: 660, delay: 0, duration: 0.11, gain: 0.065 });
    playTone(ctx, { type: 'sine', startFreq: 660, endFreq: 880, delay: 0.085, duration: 0.13, gain: 0.06 });
    playTone(ctx, { type: 'triangle', startFreq: 1320, endFreq: 1320, delay: 0.09, duration: 0.11, gain: 0.02 });
  } catch (_) {}
}

/**
 * Soft bubbly pop when tapping Lumi to pause/stop.
 */
export function playSoftPop() {
  try {
    const ctx = getContext();
    if (!ctx) return;
    playTone(ctx, { type: 'sine', startFreq: 560, endFreq: 410, delay: 0, duration: 0.1, gain: 0.05 });
  } catch (_) {}
}

/**
 * Playful twinkling sparkle flutter while Lumi tidies and sorts.
 */
export function playTidySound() {
  try {
    const ctx = getContext();
    if (!ctx) return;
    const notes = [659.25, 783.99, 987.77]; // E5, G5, B5
    notes.forEach((freq, i) => {
      playTone(ctx, { type: 'sine', startFreq: freq, endFreq: freq * 1.03, delay: i * 0.075, duration: 0.14, gain: 0.05 });
      playTone(ctx, { type: 'triangle', startFreq: freq * 2, endFreq: freq * 2, delay: i * 0.075, duration: 0.1, gain: 0.015 });
    });
  } catch (_) {}
}

/**
 * Magical uplifting Casper-like floating chime when Lumi finishes sorting & flies up!
 */
export function playSortedChime() {
  try {
    const ctx = getContext();
    if (!ctx) return;
    const chord = [523.25, 659.25, 783.99, 1046.5]; // C5, E5, G5, C6
    chord.forEach((freq, i) => {
      playTone(ctx, {
        type: 'sine',
        startFreq: freq,
        endFreq: freq * 1.015,
        delay: i * 0.065,
        duration: 0.28 + i * 0.04,
        gain: 0.055
      });
      playTone(ctx, {
        type: 'triangle',
        startFreq: freq * 2,
        endFreq: freq * 2,
        delay: i * 0.065 + 0.01,
        duration: 0.2,
        gain: 0.016
      });
    });
  } catch (_) {}
}

/**
 * Soft descending chime for Undo or removing a section.
 */
export function playUndoSound() {
  try {
    const ctx = getContext();
    if (!ctx) return;
    playTone(ctx, { type: 'sine', startFreq: 587.33, endFreq: 523.25, delay: 0, duration: 0.1, gain: 0.045 });
    playTone(ctx, { type: 'sine', startFreq: 493.88, endFreq: 440, delay: 0.08, duration: 0.14, gain: 0.04 });
  } catch (_) {}
}
