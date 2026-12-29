/**
 * Voice recognition module for Lazlu Tracker.
 * Continuous, pause-safe Web Speech API capture with hands-free auto-send countdown and tap-to-edit.
 */

import { stripTriggerWord } from './parser.js';
import { playWakeSound, playSoftPop } from './sounds.js';

export const SpeechRec = typeof window !== 'undefined'
  ? (window.SpeechRecognition || window.webkitSpeechRecognition || null)
  : null;

export function isVoiceSupported() {
  return Boolean(SpeechRec);
}

const PAUSE_MS = 2000; // quiet time before the countdown starts
const COUNT_FROM = 3;

export function createVoiceController({
  $,
  getVoiceLang,
  getAssistantState,
  setAssistantUI,
  nextListenGreeting,
  hideBanner,
  silenceCompanion,
  onTranscriptReady
}) {
  let recognition = null;
  let isListening = false;
  let userWantsListening = false;
  let committedBase = '';
  let sessionFinal = '';
  let sessionInterim = '';
  let interimTriggerTimer = null;
  let restartTimer = null;
  let consecutiveRestartErrors = 0;
  let autoSendTimer = null;

  function clearAutoSend() {
    clearTimeout(autoSendTimer);
    autoSendTimer = null;
    const note = $('#autoSendNote');
    if (note) note.remove();
  }

  function getCommittedSpokenText() {
    return [committedBase.trim(), sessionFinal.trim()].filter(Boolean).join(' ').trim();
  }

  function getCurrentSpokenText() {
    return [committedBase.trim(), sessionFinal.trim(), sessionInterim.trim()].filter(Boolean).join(' ').trim();
  }

  function updateLiveStageUI() {
    const committed = getCommittedSpokenText();
    const interim = sessionInterim.trim();
    $('#liveCommitted').textContent = committed ? `${committed}${interim ? ' ' : ''}` : '';
    $('#liveText').textContent = interim;
  }

  function resetVoiceBuffers() {
    committedBase = '';
    sessionFinal = '';
    sessionInterim = '';
    updateLiveStageUI();
  }

  function clearVoiceTimers() {
    clearAutoSend();
    clearTimeout(interimTriggerTimer);
    clearTimeout(restartTimer);
    interimTriggerTimer = null;
    restartTimer = null;
  }

  function stopRecognitionInstance(abort = false) {
    const rec = recognition;
    recognition = null;
    if (!rec) return;
    rec.onstart = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    try {
      if (abort && rec.abort) rec.abort();
      else rec.stop();
    } catch (_) {}
  }

  // Count down during hands-free silence, then send what was heard. Any new speech restarts the wait.
  function scheduleAutoSend(delay = PAUSE_MS) {
    clearAutoSend();
    let left = COUNT_FROM;
    const tick = () => {
      if (!userWantsListening || !getCurrentSpokenText()) return;
      if (left === 0) { finishListeningAndApply(); return; }
      let note = $('#autoSendNote');
      if (!note) {
        note = document.createElement('p');
        note.id = 'autoSendNote';
        note.setAttribute('role', 'status');
        note.style.cssText = 'width:100%;margin:0;text-align:center';
        $('#listenControls').prepend(note);
      }
      note.textContent = `Sending in ${left}…`;
      left--;
      autoSendTimer = setTimeout(tick, 1000);
    };
    autoSendTimer = setTimeout(tick, delay);
  }

  function cancelListening({ quiet = false } = {}) {
    clearVoiceTimers();
    silenceCompanion();
    userWantsListening = false;
    isListening = false;
    consecutiveRestartErrors = 0;
    stopRecognitionInstance(true);
    resetVoiceBuffers();
    $('#resumeMicBtn').hidden = true;

    if (!quiet) {
      playSoftPop();
      setAssistantUI('idle', 'Canceled! Tap Lazlu anytime you want to share.');
    }
  }

  function pauseListeningToEdit() {
    const captured = getCurrentSpokenText();
    clearVoiceTimers();
    userWantsListening = false;
    isListening = false;
    stopRecognitionInstance(false);
    resetVoiceBuffers();

    playSoftPop();
    $('#say').value = captured;
    $('#typeDrawer').hidden = false;
    $('#typeToggleBtn').textContent = '⌨️ Hide typing';
    $('#resumeMicBtn').hidden = !SpeechRec;
    setAssistantUI(
      'idle',
      captured
        ? 'Fix any word below, then tap Send — or keep speaking!'
        : 'Type what you want to say, or tap Keep speaking!'
    );
    const input = $('#say');
    input.focus();
    try { input.setSelectionRange(input.value.length, input.value.length); } catch (_) {}
  }

  function finishListeningAndApply(overrideText = null) {
    clearVoiceTimers();
    userWantsListening = false;
    const fullText = (overrideText != null ? overrideText : getCurrentSpokenText()).trim();
    isListening = false;
    consecutiveRestartErrors = 0;
    stopRecognitionInstance(false);
    resetVoiceBuffers();
    $('#resumeMicBtn').hidden = true;

    if (!fullText) {
      playSoftPop();
      setAssistantUI('idle', 'Whenever you are ready — tap Lazlu to talk!');
      return;
    }

    $('#say').value = fullText;
    onTranscriptReady();
  }

  // Stop the mic and immediately finalize & send the transcript straight to Lazlu (no countdown).
  function stopThenSend() {
    const heard = getCurrentSpokenText();
    if (!heard) {
      cancelListening({ quiet: true });
      playSoftPop();
      setAssistantUI('idle', 'Whenever you are ready — tap Lazlu to talk!');
      return;
    }
    finishListeningAndApply(heard);
  }

  function launchRecognitionSession() {
    if (!userWantsListening || !SpeechRec) return;

    stopRecognitionInstance(false);
    sessionFinal = '';
    sessionInterim = '';

    try {
      const rec = new SpeechRec();
      recognition = rec;
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.lang = getVoiceLang();

      rec.onstart = () => {
        if (recognition !== rec) return;
        isListening = true;
        consecutiveRestartErrors = 0;
        if (getAssistantState() !== 'listening') {
          setAssistantUI('listening', nextListenGreeting());
        }
        updateLiveStageUI();
      };

      rec.onresult = (event) => {
        if (recognition !== rec) return;
        consecutiveRestartErrors = 0;
        clearTimeout(interimTriggerTimer);
        interimTriggerTimer = null;

        // Rebuild the full current session transcript from index 0 so pauses never drop words
        const finals = [];
        const interims = [];
        let prevFinalNorm = '';

        for (let i = 0; i < event.results.length; i++) {
          const res = event.results[i];
          const chunk = (res[0]?.transcript || '').trim();
          if (!chunk) continue;

          if (res.isFinal) {
            const norm = chunk.toLowerCase();
            // Guard against Android Chrome repeating identical consecutive final results
            if (norm !== prevFinalNorm) {
              finals.push(chunk);
              prevFinalNorm = norm;
            }
          } else {
            interims.push(chunk);
          }
        }

        sessionFinal = finals.join(' ');
        sessionInterim = interims.join(' ');
        updateLiveStageUI();
        scheduleAutoSend();

        // Support the optional "sorted" voice trigger word for hands-free finish
        const combined = getCurrentSpokenText();
        const check = stripTriggerWord(combined);

        if (check.triggered) {
          if (!sessionInterim) {
            finishListeningAndApply(check.text);
            return;
          }
          interimTriggerTimer = setTimeout(() => {
            const latestCheck = stripTriggerWord(getCurrentSpokenText());
            if (latestCheck.triggered && userWantsListening) {
              finishListeningAndApply(latestCheck.text);
            }
          }, 450);
        }
      };

      rec.onerror = (event) => {
        if (recognition !== rec) return;
        const code = event?.error || 'unknown';
        if (code === 'aborted' && !userWantsListening) return;

        // Natural silence pause in mobile/desktop browsers -> keep listening seamlessly
        if (code === 'no-speech' && userWantsListening) {
          return;
        }

        // Preserve anything the user already spoke so nothing is ever lost!
        const preserved = getCurrentSpokenText();
        clearVoiceTimers();
        userWantsListening = false;
        isListening = false;
        stopRecognitionInstance(false);
        resetVoiceBuffers();

        if (preserved) {
          $('#say').value = preserved;
          $('#typeDrawer').hidden = false;
          $('#typeToggleBtn').textContent = '⌨️ Hide typing';
          $('#resumeMicBtn').hidden = !SpeechRec;
        }

        if (code === 'not-allowed' || code === 'service-not-allowed') {
          $('#typeDrawer').hidden = false;
          setAssistantUI('error', 'Mic access is blocked. Allow mic permission or type to Lazlu below!');
        } else if (code === 'network') {
          setAssistantUI('error', preserved
            ? 'Voice had a brief hiccup — your words are saved below! Tap Send or Keep speaking.'
            : 'Voice had a network hiccup — tap Lazlu to try again or type below.');
        } else {
          $('#typeDrawer').hidden = false;
          setAssistantUI('error', preserved
            ? 'Mic paused — your words are safely saved below!'
            : 'Could not start the mic — you can type to Lazlu below instead!');
        }
      };

      rec.onend = () => {
        if (recognition !== rec) return;
        isListening = false;

        // Commit everything captured in this session before deciding whether to continue
        const capturedSoFar = getCurrentSpokenText();
        committedBase = capturedSoFar;
        sessionFinal = '';
        sessionInterim = '';
        updateLiveStageUI();

        // If user hasn't tapped Done/Cancel/Edit, cleanly restart so thinking pauses never cut them off!
        if (userWantsListening) {
          consecutiveRestartErrors++;
          if (consecutiveRestartErrors <= 4) {
            restartTimer = setTimeout(() => {
              if (userWantsListening) launchRecognitionSession();
            }, 120);
            return;
          }
          // Too many consecutive restarts without new speech -> preserve transcript for editing
          userWantsListening = false;
          if (capturedSoFar) {
            pauseListeningToEdit();
          } else {
            setAssistantUI('idle', "Still here whenever you're ready — tap Lazlu to talk!");
          }
        }
      };

      rec.start();
    } catch (_) {
      isListening = false;
      userWantsListening = false;
      $('#typeDrawer').hidden = false;
      setAssistantUI('error', 'Microphone could not start — you can type to Lazlu below instead!');
    }
  }

  function startListening(initialBase = '') {
    if (getAssistantState() === 'processing') return;
    silenceCompanion();

    // Tap-out: tapping Lazlu while listening finishes & sends what was said!
    if (userWantsListening || isListening) {
      finishListeningAndApply();
      return;
    }

    if (!SpeechRec) {
      playSoftPop();
      $('#typeDrawer').hidden = false;
      setAssistantUI('error', "Voice isn't supported in this browser — type to Lazlu below instead!");
      $('#say').focus();
      return;
    }

    playWakeSound();
    hideBanner();
    clearVoiceTimers();
    userWantsListening = true;
    consecutiveRestartErrors = 0;
    committedBase = typeof initialBase === 'string' ? initialBase.trim() : '';
    sessionFinal = '';
    sessionInterim = '';
    $('#typeDrawer').hidden = true;
    $('#typeToggleBtn').textContent = '⌨️ Type instead';
    $('#resumeMicBtn').hidden = true;
    setAssistantUI('listening', nextListenGreeting());
    updateLiveStageUI();
    launchRecognitionSession();
  }

  function isActive() {
    return userWantsListening || isListening;
  }

  function bindVoiceEvents() {
    $('#orbBtn').addEventListener('click', () => startListening());
    $('#doneSpeakingBtn').addEventListener('click', () => stopThenSend());
    $('#editLiveBtn').addEventListener('click', () => pauseListeningToEdit());
    $('#cancelListenBtn').addEventListener('click', () => cancelListening());
    $('#liveStage').addEventListener('click', () => {
      if (isActive()) pauseListeningToEdit();
    });
    $('#liveStage').addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && isActive()) {
        e.preventDefault();
        pauseListeningToEdit();
      }
    });
    $('#resumeMicBtn').addEventListener('click', () => {
      startListening($('#say').value.trim());
    });
  }

  return {
    startListening,
    stopThenSend,
    pauseListeningToEdit,
    cancelListening,
    finishListeningAndApply,
    isActive,
    bindVoiceEvents
  };
}
