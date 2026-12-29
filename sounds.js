/**
 * Gentle, whimsical Web Audio sound synthesizer for Lazlu.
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
 * Cute friendly "oo-oop!" wake-up chirp when Lazlu starts listening.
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
 * Soft bubbly pop when tapping Lazlu to pause/stop.
 */
export function playSoftPop() {
  try {
    const ctx = getContext();
    if (!ctx) return;
    playTone(ctx, { type: 'sine', startFreq: 560, endFreq: 410, delay: 0, duration: 0.1, gain: 0.05 });
  } catch (_) {}
}

/**
 * Playful twinkling sparkle flutter while Lazlu tidies and sorts.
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
 * Magical uplifting Casper-like floating chime when Lazlu finishes sorting & flies up!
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

/**
 * Playful shy giggle-chime when Lazlu blushes rosy pink/red!
 */
export function playBlushSound() {
  try {
    const ctx = getContext();
    if (!ctx) return;
    const notes = [
      { f1: 620, f2: 740, d: 0 },
      { f1: 740, f2: 880, d: 0.075 },
      { f1: 880, f2: 1046.5, d: 0.15 }
    ];
    notes.forEach(({ f1, f2, d }) => {
      playTone(ctx, { type: 'sine', startFreq: f1, endFreq: f2, delay: d, duration: 0.12, gain: 0.055 });
      playTone(ctx, { type: 'triangle', startFreq: f2 * 1.5, endFreq: f2 * 1.5, delay: d + 0.01, duration: 0.09, gain: 0.015 });
    });
  } catch (_) {}
}

/**
 * Playful sparkling twinkle arpeggio when Lazlu spins with joy!
 */
export function playJoySound() {
  try {
    const ctx = getContext();
    if (!ctx) return;
    const notes = [587.33, 739.99, 880, 1174.66]; // D5, F#5, A5, D6
    notes.forEach((f, i) => {
      playTone(ctx, { type: 'sine', startFreq: f, endFreq: f * 1.04, delay: i * 0.055, duration: 0.18, gain: 0.055 });
      playTone(ctx, { type: 'triangle', startFreq: f * 2, endFreq: f * 2, delay: i * 0.055, duration: 0.12, gain: 0.015 });
    });
  } catch (_) {}
}

/**
 * Soft, warm lullaby chord when Lazlu comforts you on a tiring or tough day.
 */
export function playComfortSound() {
  try {
    const ctx = getContext();
    if (!ctx) return;
    playTone(ctx, { type: 'sine', startFreq: 392, endFreq: 392, delay: 0, duration: 0.42, gain: 0.04 });
    playTone(ctx, { type: 'sine', startFreq: 493.88, endFreq: 493.88, delay: 0.07, duration: 0.45, gain: 0.035 });
    playTone(ctx, { type: 'sine', startFreq: 587.33, endFreq: 587.33, delay: 0.15, duration: 0.5, gain: 0.03 });
  } catch (_) {}
}

export function stopLumiSpeech() {
  try {
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
  } catch (_) {}
}

/**
 * Speaks Lazlu's reply aloud in a sweet, gentle companion voice matching the user's language.
 */
export function speakLumiReply(text, langCode = 'en-US', { onStart, onEnd } = {}) {
  try {
    if (!isSoundEnabled()) return;
    if (typeof window === 'undefined' || !window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') {
      return;
    }

    const clean = String(text || '')
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) return;

    const synth = window.speechSynthesis;
    synth.cancel();

    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = langCode || 'en-US';
    utter.pitch = 1.15;
    utter.rate = 1.02;
    utter.volume = 0.92;

    const voices = synth.getVoices ? synth.getVoices() : [];
    if (voices.length) {
      const prefix = String(langCode || 'en').slice(0, 2).toLowerCase();
      const matching = voices.filter((v) => (v.lang || '').toLowerCase().startsWith(prefix));
      const preferred =
        matching.find((v) => /natural|neural|google|samantha|karen|moira|milena|xander|claire/i.test(v.name)) ||
        matching[0] ||
        null;
      if (preferred) utter.voice = preferred;
    }

    utter.onstart = () => { if (onStart) onStart(); };
    utter.onend = () => { if (onEnd) onEnd(); };
    utter.onerror = () => { if (onEnd) onEnd(); };

    synth.speak(utter);
  } catch (_) {
    if (onEnd) onEnd();
  }
}

