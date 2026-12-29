/**
 * Casper-inspired Lazlu mascot animation controller.
 * Drives natural, non-robotic periodic blinking (every 3–5s) and smooth state transitions
 * while strictly honoring `prefers-reduced-motion: reduce`.
 */

const REDUCED_MOTION_QUERY =
  typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;

export function prefersReducedMotion() {
  return Boolean(REDUCED_MOTION_QUERY && REDUCED_MOTION_QUERY.matches);
}

/**
 * Starts organic 3–5 second blinking on Lazlu's eye elements.
 * Returns a cleanup function.
 */
export function initLumiMascot(cardEl) {
  if (!cardEl || typeof window === 'undefined') return () => {};

  let blinkTimer = null;
  let unblinkTimer = null;
  let doubleBlinkTimer = null;
  let destroyed = false;

  const scheduleNextBlink = () => {
    clearTimeout(blinkTimer);
    if (destroyed || prefersReducedMotion()) return;
    // Natural random interval between 3.0s and 5.0s
    const delay = 3000 + Math.random() * 2000;
    blinkTimer = window.setTimeout(triggerBlink, delay);
  };

  const triggerBlink = () => {
    if (destroyed || prefersReducedMotion()) return;
    if (document.hidden) {
      scheduleNextBlink();
      return;
    }

    const state = cardEl.dataset.state || 'idle';
    // Only blink in open-eyed states (idle, listening, comfort, chat)
    if (['idle', 'listening', 'comfort', 'chat', 'error'].includes(state)) {
      cardEl.classList.add('lumi-blinking');
      unblinkTimer = window.setTimeout(() => {
        cardEl.classList.remove('lumi-blinking');
        // Occasional soft double-blink (~18% chance in idle) feels extra alive
        if (state === 'idle' && Math.random() < 0.18 && !destroyed) {
          doubleBlinkTimer = window.setTimeout(() => {
            if (destroyed || prefersReducedMotion()) return;
            cardEl.classList.add('lumi-blinking');
            unblinkTimer = window.setTimeout(() => {
              cardEl.classList.remove('lumi-blinking');
            }, 135);
          }, 160);
        }
      }, 145);
    }

    scheduleNextBlink();
  };

  const onMotionChange = () => {
    clearTimeout(blinkTimer);
    clearTimeout(unblinkTimer);
    clearTimeout(doubleBlinkTimer);
    cardEl.classList.remove('lumi-blinking');
    if (!prefersReducedMotion()) scheduleNextBlink();
  };

  const onVisibilityChange = () => {
    if (!document.hidden && !prefersReducedMotion()) {
      scheduleNextBlink();
    }
  };

  if (REDUCED_MOTION_QUERY && REDUCED_MOTION_QUERY.addEventListener) {
    REDUCED_MOTION_QUERY.addEventListener('change', onMotionChange);
  }
  document.addEventListener('visibilitychange', onVisibilityChange);

  scheduleNextBlink();

  return () => {
    destroyed = true;
    clearTimeout(blinkTimer);
    clearTimeout(unblinkTimer);
    clearTimeout(doubleBlinkTimer);
    cardEl.classList.remove('lumi-blinking');
    if (REDUCED_MOTION_QUERY && REDUCED_MOTION_QUERY.removeEventListener) {
      REDUCED_MOTION_QUERY.removeEventListener('change', onMotionChange);
    }
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}
