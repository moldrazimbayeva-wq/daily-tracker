import {
  INBOX_ID,
  parseTranscriptLocal,
  askLumiWithAI,
  askLumiWithGemini,
  detectCompanionIntent,
  extractTaskPortion,
  detectLanguage,
  speechLangFor,
  stripTriggerWord,
  suggestAreaName
} from './parser.js';
import {
  isSoundEnabled,
  setSoundEnabled,
  playWakeSound,
  playSoftPop,
  playTidySound,
  playSortedChime,
  playUndoSound,
  playBlushSound,
  playJoySound,
  playComfortSound,
  speakLumiReply,
  stopLumiSpeech
} from './sounds.js';
import { initLumiMascot } from './mascot.js';

const STORAGE_KEY = 'daily-tracker-v3';
const LEGACY_KEYS = ['tracker-v1', 'daily-tracker-v2'];
const API_KEY_STORAGE = 'tracker-key';
const GEMINI_KEY_STORAGE = 'lumi-gemini-key';
const AI_PROVIDER_STORAGE = 'lumi-ai-provider';
const LANG_STORAGE = 'tracker-lang';
const THEME_STORAGE = 'tracker-theme';
const BACKUP_TS_STORAGE = 'tracker-lastbackup';

const PALETTE = [
  '#0f766e', '#2563eb', '#16a34a', '#d97706',
  '#e11d48', '#0891b2', '#ea580c', '#db2777', '#4f46e5'
];

const EMOJI_CHOICES = [
  '🏃', '💼', '📚', '🌿', '🎸', '✍️', '📖', '🧘',
  '🎨', '🍳', '🏠', '💰', '🗣️', '💻', '🤝', '⭐'
];

const EMOJI_HINTS = [
  [/fit|gym|work\s*out|run|walk|sport|yoga|health|weight|exercise/i, '🏃'],
  [/work|job|office|career|business|client|code|coding|dev/i, '💼'],
  [/study|learn|school|uni|course|exam|homework|class/i, '📚'],
  [/personal|life|family|friend|social|self/i, '🌿'],
  [/music|guitar|piano|sing|drum|violin/i, '🎸'],
  [/read|book|novel/i, '📖'],
  [/writ|journal|blog|content|brand/i, '✍️'],
  [/meditat|mindful|breathe|rest|sleep/i, '🧘'],
  [/art|draw|paint|sketch|design/i, '🎨'],
  [/cook|food|meal|kitchen|diet/i, '🍳'],
  [/home|clean|chore|house|garden/i, '🏠'],
  [/money|budget|finance|save|invest/i, '💰'],
  [/lang|english|spanish|german|french|dutch|russian/i, '🗣️']
];

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));
const safeColor = (c) => (/^#[0-9a-f]{6}$/i.test(String(c || '')) ? c : PALETTE[0]);
const safeIcon = (i) => String(i || '✨').replace(/[<>&"']/g, '').trim().slice(0, 8) || '✨';
const makeId = (prefix = 'id') =>
  (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? `${prefix}_${crypto.randomUUID().slice(0, 12)}`
    : `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

const dateKey = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => dateKey(new Date());
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const mondayOf = (d) => {
  const x = new Date(d);
  x.setHours(12, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
};
const userLocale = () => {
  try {
    return localStorage.getItem(LANG_STORAGE) || navigator.language || 'en-GB';
  } catch (_) {
    return 'en-GB';
  }
};
const formatMin = (m) => {
  const n = Number(m);
  if (!n || n <= 0) return '';
  return n >= 60 ? `${Math.floor(n / 60)}h${n % 60 ? ' ' + (n % 60) + 'm' : ''}` : `${n}m`;
};

function guessEmoji(name) {
  const s = String(name || '');
  for (const [re, emoji] of EMOJI_HINTS) {
    if (re.test(s)) return emoji;
  }
  return '✨';
}

function guessTracksWeight(name, desc = '') {
  return /\b(?:fit|fitness|weight|weigh|gym|diet|body)\b/i.test(`${name} ${desc}`);
}

/* ---------------- State & Persistence ---------------- */

function emptyState() {
  return { schemaVersion: 3, areas: [], entries: [], ticks: {} };
}

function normalizeState(raw) {
  if (!raw || typeof raw !== 'object') return emptyState();

  // Migrate legacy v1/v2 tuple-based format only if it actually contained user data
  let areas = [];
  if (Array.isArray(raw.areas)) {
    areas = raw.areas.map((a, idx) => {
      if (Array.isArray(a)) {
        const id = String(a[0] || makeId('area'));
        const name = String(a[2] || 'Area').slice(0, 40);
        const desc = String(a[4] || '').slice(0, 160);
        return {
          id,
          icon: safeIcon(a[1]),
          name,
          color: safeColor(a[3] || PALETTE[idx % PALETTE.length]),
          description: desc,
          goalDays: Math.max(0, Math.min(7, parseInt(a[6], 10) || 0)),
          tracksWeight: id === 'fit' || guessTracksWeight(name, desc)
        };
      }
      if (a && typeof a === 'object' && a.name) {
        return {
          id: String(a.id || makeId('area')),
          icon: safeIcon(a.icon),
          name: String(a.name).slice(0, 40),
          color: safeColor(a.color || PALETTE[idx % PALETTE.length]),
          description: String(a.description || '').slice(0, 160),
          goalDays: Math.max(0, Math.min(7, parseInt(a.goalDays, 10) || 0)),
          tracksWeight: Boolean(a.tracksWeight)
        };
      }
      return null;
    }).filter(Boolean);
  }

  let entries = [];
  if (Array.isArray(raw.entries)) {
    entries = raw.entries.map((e) => {
      if (!e || typeof e !== 'object') return null;
      const areaId = String(e.areaId || e.area || INBOX_ID);
      const minVal = e.min != null && e.min !== '' ? Math.round(Number(e.min)) : null;
      const kgVal = e.kg != null && e.kg !== '' ? Number(e.kg) : null;
      return {
        id: String(e.id || makeId('ent')),
        date: String(e.date || today()),
        areaId,
        text: String(e.text || '').trim() || 'Activity',
        min: Number.isFinite(minVal) && minVal > 0 ? minVal : null,
        kg: Number.isFinite(kgVal) && kgVal > 0 ? kgVal : null,
        suggestedAreaName: e.suggestedAreaName ? String(e.suggestedAreaName).slice(0, 32) : null,
        updatedAt: e.updatedAt || null
      };
    }).filter(Boolean);
  }

  const ticks = (raw.ticks && typeof raw.ticks === 'object' && !Array.isArray(raw.ticks))
    ? { ...raw.ticks }
    : {};

  return { schemaVersion: 3, areas, entries, ticks };
}

function loadState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return normalizeState(JSON.parse(saved));
  } catch (_) {}
  // Completely empty default state — everyone starts fresh and creates their own sections
  return emptyState();
}

let state = loadState();
let openAreaId = null;
let editingEntryId = null;
let undoSnapshot = null;
let recentlyUpdatedIds = new Set();
let recentlyLandedAreaIds = new Set();
let assistantState = 'idle'; // idle | listening | processing | done | error
let doneResetTimer = null;
let greetingIndex = Math.floor(Math.random() * 4);

const IDLE_GREETINGS_EMPTY = [
  'Lumi is here! How can I help you today?',
  'Hey friend! Lumi is here — how was your day?',
  "Hi, I'm Lumi! Tap me and tell me what you've been up to.",
  'Lumi is ready whenever you are — how is your day going?'
];

const IDLE_GREETINGS_ACTIVE = [
  'Lumi is here! How was your day?',
  'Hey there! How can Lumi help you today?',
  'What have you been up to? Tap Lumi to share!',
  'Lumi is right here — tell me about your day!'
];

function nextIdleGreeting() {
  const pool = state.areas.length ? IDLE_GREETINGS_ACTIVE : IDLE_GREETINGS_EMPTY;
  const msg = pool[greetingIndex % pool.length];
  greetingIndex++;
  return msg;
}

function nextListenGreeting() {
  return "Oh, I'm listening...";
}

function saveState() {
  try {
    state.schemaVersion = 3;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (_) {}
  updateBackupInfo();
}

function cloneEntries(entries) {
  return entries.map((e) => ({ ...e }));
}

function cloneAreas(areas) {
  return areas.map((a) => ({ ...a }));
}

function getApiKey() {
  try { return localStorage.getItem(API_KEY_STORAGE) || ''; } catch (_) { return ''; }
}

function getGeminiKey() {
  try { return localStorage.getItem(GEMINI_KEY_STORAGE) || ''; } catch (_) { return ''; }
}

function getAiProvider() {
  try {
    const val = localStorage.getItem(AI_PROVIDER_STORAGE) || 'auto';
    return ['auto', 'gemini', 'anthropic', 'local'].includes(val) ? val : 'auto';
  } catch (_) {
    return 'auto';
  }
}

function getActiveAiProvider() {
  const pref = getAiProvider();
  const hasGemini = Boolean(getGeminiKey());
  const hasClaude = Boolean(getApiKey());
  if (pref === 'local') return 'local';
  if (pref === 'gemini') return hasGemini ? 'gemini' : 'local';
  if (pref === 'anthropic') return hasClaude ? 'anthropic' : 'local';
  if (hasGemini) return 'gemini';
  if (hasClaude) return 'anthropic';
  return 'local';
}

function getVoiceLang() {
  try { return localStorage.getItem(LANG_STORAGE) || navigator.language || 'en-US'; } catch (_) { return 'en-US'; }
}

/* ---------------- Assistant UI State Machine ---------------- */

function speakReply(text, lang = 'en') {
  if (!text) return;
  const card = $('#assistantCard');
  speakLumiReply(text, speechLangFor(lang), {
    onStart: () => { card.dataset.talking = 'true'; },
    onEnd: () => { delete card.dataset.talking; }
  });
}

function silenceLumi() {
  stopLumiSpeech();
  delete $('#assistantCard').dataset.talking;
}

function setAssistantUI(nextState, bubbleText, hintHtml = null) {
  assistantState = nextState;
  clearTimeout(doneResetTimer);

  const card = $('#assistantCard');
  const orbBtn = $('#orbBtn');
  const bubble = $('#assistantBubble');
  const hint = $('#assistantHint');
  const tidyBar = $('#tidyBar');
  const sortedBtn = $('#sortedBtn');
  const listenControls = $('#listenControls');
  const liveStage = $('#liveStage');

  card.dataset.state = nextState;
  orbBtn.setAttribute('aria-pressed', nextState === 'listening' ? 'true' : 'false');
  orbBtn.setAttribute('aria-label', nextState === 'listening' ? 'Tap Lumi to finish speaking' : 'Tap Lumi to speak');

  if (bubbleText != null) bubble.textContent = bubbleText;

  if (nextState === 'listening') {
    hint.innerHTML = `<span class="sound-bars" aria-hidden="true"><i></i><i></i><i></i><i></i></span><span>Just talk. I send it by myself after a short pause.</span>`;
    listenControls.hidden = false;
    liveStage.hidden = false;
    tidyBar.hidden = true;
    sortedBtn.disabled = false;
  } else if (nextState === 'processing') {
    hint.textContent = 'Lumi is zipping around and tucking everything in…';
    listenControls.hidden = true;
    liveStage.hidden = true;
    tidyBar.hidden = false;
    sortedBtn.disabled = true;
  } else if (nextState === 'blush') {
    hint.innerHTML = hintHtml || '<span>Lumi is glowing and blushing! Tap Lumi to chat or share your day.</span>';
    listenControls.hidden = true;
    liveStage.hidden = true;
    tidyBar.hidden = true;
    sortedBtn.disabled = false;
    doneResetTimer = setTimeout(() => {
      if (assistantState === 'blush') {
        setAssistantUI('idle', nextIdleGreeting());
      }
    }, 6200);
  } else if (nextState === 'joy') {
    hint.innerHTML = hintHtml || '<span>Lumi is sparkling with joy! Tap Lumi anytime.</span>';
    listenControls.hidden = true;
    liveStage.hidden = true;
    tidyBar.hidden = true;
    sortedBtn.disabled = false;
    doneResetTimer = setTimeout(() => {
      if (assistantState === 'joy') {
        setAssistantUI('idle', nextIdleGreeting());
      }
    }, 6200);
  } else if (nextState === 'comfort') {
    hint.innerHTML = hintHtml || '<span>Lumi is right here with you. Take it easy, friend.</span>';
    listenControls.hidden = true;
    liveStage.hidden = true;
    tidyBar.hidden = true;
    sortedBtn.disabled = false;
    doneResetTimer = setTimeout(() => {
      if (assistantState === 'comfort') {
        setAssistantUI('idle', nextIdleGreeting());
      }
    }, 7000);
  } else if (nextState === 'chat') {
    hint.innerHTML = hintHtml || '<span>Tap Lumi anytime to keep chatting or log an activity.</span>';
    listenControls.hidden = true;
    liveStage.hidden = true;
    tidyBar.hidden = true;
    sortedBtn.disabled = false;
    doneResetTimer = setTimeout(() => {
      if (assistantState === 'chat') {
        setAssistantUI('idle', nextIdleGreeting());
      }
    }, 6500);
  } else if (nextState === 'done') {
    hint.innerHTML = hintHtml || '<span>Tap Lumi anytime to add more or fix an entry.</span>';
    listenControls.hidden = true;
    liveStage.hidden = true;
    tidyBar.hidden = true;
    sortedBtn.disabled = false;
    doneResetTimer = setTimeout(() => {
      if (assistantState === 'done') {
        setAssistantUI('idle', nextIdleGreeting());
      }
    }, 5200);
  } else if (nextState === 'error') {
    hint.innerHTML = hintHtml || '<span>You can type below anytime instead.</span>';
    listenControls.hidden = true;
    liveStage.hidden = true;
    tidyBar.hidden = true;
    sortedBtn.disabled = false;
  } else {
    hint.innerHTML = hintHtml || (SpeechRec
      ? '<span>Tap <strong>Lumi</strong> to chat or log your day — any language!</span>'
      : '<span>Type to Lumi below to chat or log your day</span>');
    listenControls.hidden = true;
    liveStage.hidden = true;
    tidyBar.hidden = true;
    sortedBtn.disabled = false;
  }
}

function defaultIdleBubble() {
  return nextIdleGreeting();
}

function showBanner(text, { allowUndo = false, warn = false } = {}) {
  const banner = $('#statusBanner');
  $('#statusBannerText').textContent = text;
  banner.classList.toggle('warn', warn);
  $('#undoBtn').hidden = !allowUndo;
  banner.hidden = false;
}

function hideBanner() {
  $('#statusBanner').hidden = true;
}

function updateModeTag() {
  const active = getActiveAiProvider();
  const label = active === 'gemini'
    ? '✨ Gemini AI'
    : active === 'anthropic'
      ? '✨ Claude AI'
      : '⚡ Smart local';
  $('#modeTag').textContent = label;
}

/* ---------------- Voice Recognition (Continuous + Pause-Safe + Tap-to-Edit) ---------------- */

const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;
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

const PAUSE_MS = 2000; // quiet time before the countdown starts
const COUNT_FROM = 3;

function clearAutoSend() {
  clearTimeout(autoSendTimer);
  autoSendTimer = null;
  const note = $('#autoSendNote');
  if (note) note.textContent = '';
}

// Count down, then send what was heard. Any new speech restarts the wait.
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

// Stop the mic but give a moment to cancel or edit before sending.
function stopThenSend() {
  const heard = getCurrentSpokenText();
  if (!heard) { cancelListening(); return; }
  clearVoiceTimers();
  isListening = false;
  stopRecognitionInstance(false);
  committedBase = heard;
  sessionFinal = '';
  sessionInterim = '';
  updateLiveStageUI();
  scheduleAutoSend(0);
}

function clearVoiceTimers() {
  clearAutoSend();
  clearTimeout(interimTriggerTimer);
  clearTimeout(restartTimer);
  interimTriggerTimer = null;
  restartTimer = null;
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

function cancelListening({ quiet = false } = {}) {
  clearVoiceTimers();
  silenceLumi();
  userWantsListening = false;
  isListening = false;
  consecutiveRestartErrors = 0;
  stopRecognitionInstance(true);
  resetVoiceBuffers();
  $('#resumeMicBtn').hidden = true;

  if (!quiet) {
    playSoftPop();
    setAssistantUI('idle', 'Canceled! Tap Lumi anytime you want to share.');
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
    setAssistantUI('idle', 'Whenever you are ready — tap Lumi to talk!');
    return;
  }

  $('#say').value = fullText;
  handleSort();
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
      if (assistantState !== 'listening') {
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
        setAssistantUI('error', 'Mic access is blocked. Allow mic permission or type to Lumi below!');
      } else if (code === 'network') {
        setAssistantUI('error', preserved
          ? 'Voice had a brief hiccup — your words are saved below! Tap Send or Keep speaking.'
          : 'Voice had a network hiccup — tap Lumi to try again or type below.');
      } else {
        $('#typeDrawer').hidden = false;
        setAssistantUI('error', preserved
          ? 'Mic paused — your words are safely saved below!'
          : 'Could not start the mic — you can type to Lumi below instead!');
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
          setAssistantUI('idle', "Still here whenever you're ready — tap Lumi to talk!");
        }
      }
    };

    rec.start();
  } catch (_) {
    isListening = false;
    userWantsListening = false;
    $('#typeDrawer').hidden = false;
    setAssistantUI('error', 'Microphone could not start — you can type to Lumi below instead!');
  }
}

function startListening(initialBase = '') {
  if (assistantState === 'processing') return;
  silenceLumi();

  // Tap-out: tapping Lumi while listening finishes & sends what was said!
  if (userWantsListening || isListening) {
    finishListeningAndApply();
    return;
  }

  if (!SpeechRec) {
    playSoftPop();
    $('#typeDrawer').hidden = false;
    setAssistantUI('error', "Voice isn't supported in this browser — type to Lumi below instead!");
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

/* ---------------- Sorting, Auto-Correction & Applying ---------------- */

function playMoodSound(mood) {
  if (mood === 'blush') playBlushSound();
  else if (mood === 'joy') playJoySound();
  else if (mood === 'comfort') playComfortSound();
  else playWakeSound();
}

// When Lumi can't tell chat from an activity, ask instead of dropping the words.
function offerToSave(text) {
  const box = document.createElement('div');
  box.id = 'saveOffer';
  box.className = 'save-offer';
  const label = document.createElement('p');
  label.textContent = `Should I save “${text}”?`;
  const yes = document.createElement('button');
  yes.type = 'button'; yes.className = 'btn pri sm'; yes.textContent = 'Save it';
  const no = document.createElement('button');
  no.type = 'button'; no.className = 'btn sm'; no.textContent = 'Just chatting';
  yes.onclick = () => {
    box.remove();
    applyOperations(parseTranscriptLocal(text, state.areas, state.entries.filter((e) => e.date === today())));
  };
  no.onclick = () => box.remove();
  box.append(label, yes, no);
  $('#assistantBubble').after(box);
}

// A bigger reaction to sweet words: a copy of Lumi drifts around the screen.
function flyLumi() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || $('.lumi-flyer')) return;
  const orb = $('#orbBtn');
  const r = orb.getBoundingClientRect();
  const flyer = document.createElement('div');
  flyer.className = 'assistant-card lumi-flyer';
  flyer.dataset.state = 'blush';
  flyer.setAttribute('aria-hidden', 'true');
  const copy = orb.cloneNode(true);
  copy.removeAttribute('id');
  copy.tabIndex = -1;
  flyer.append(copy);
  Object.assign(flyer.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  document.body.append(flyer);
  orb.style.visibility = 'hidden';
  const at = (x, y, tilt, s) => ({
    transform: `translate(${x * innerWidth - r.left - r.width / 2}px, ${y * innerHeight - r.top - r.height / 2}px) rotate(${tilt}deg) scale(${s})`
  });
  const home = { transform: 'translate(0, 0) rotate(0deg) scale(1)' };
  const flight = flyer.animate(
    [home, at(0.22, 0.6, -14, 1.1), at(0.76, 0.76, 12, 0.95), at(0.72, 0.28, -10, 1.15), at(0.28, 0.2, 10, 1), home],
    { duration: 5200, easing: 'ease-in-out' }
  );
  const hearts = setInterval(() => {
    const b = flyer.getBoundingClientRect();
    const h = document.createElement('span');
    h.className = 'fly-heart';
    h.textContent = '💗';
    Object.assign(h.style, { left: `${b.left + b.width * Math.random()}px`, top: `${b.top + b.height * 0.6}px` });
    document.body.append(h);
    h.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-70px) scale(1.5)' }], { duration: 1300 }).onfinish = () => h.remove();
  }, 220);
  flight.onfinish = () => { clearInterval(hearts); flyer.remove(); orb.style.visibility = ''; };
}

function showCompanionReply(reply, { mood = 'chat', lang = 'en', aiFallbackWarning = null } = {}) {
  $('#saveOffer')?.remove();
  $('#say').value = '';
  $('#resumeMicBtn').hidden = true;
  if (SpeechRec) {
    $('#typeDrawer').hidden = true;
    $('#typeToggleBtn').textContent = '⌨️ Type instead';
  }
  const uiState = ['blush', 'joy', 'comfort'].includes(mood) ? mood : 'chat';
  playMoodSound(uiState);

  setAssistantUI(uiState, reply);
  if (uiState === 'blush') flyLumi();
  speakReply(reply, lang);
  if (aiFallbackWarning) showBanner(aiFallbackWarning, { warn: true });
}

async function handleSort() {
  if (assistantState === 'processing') return;

  if (userWantsListening || isListening) {
    finishListeningAndApply();
    return;
  }

  const rawText = $('#say').value.trim();
  const { text: cleanedText } = stripTriggerWord(rawText);

  if (!cleanedText) {
    playSoftPop();
    setAssistantUI('idle', 'Tell Lumi what you did today — or just say hi!');
    return;
  }

  const t = today();
  const todayEntries = state.entries.filter((e) => e.date === t);
  const activeProvider = getActiveAiProvider();
  const localIntent = detectCompanionIntent(cleanedText, state.areas, todayEntries);
  const detectedLang = localIntent?.lang || detectLanguage(cleanedText);

  // Instant playful companion reaction in local mode whenever there is no real task intent
  if (activeProvider === 'local' && localIntent && localIntent.isCompanionOnly) {
    hideBanner();
    showCompanionReply(localIntent.unsure ? "I'm not sure if that's something to log." : localIntent.reply, { mood: localIntent.mood, lang: detectedLang });
    if (localIntent.unsure) offerToSave(cleanedText);
    return;
  }

  $('#say').value = cleanedText;
  $('#resumeMicBtn').hidden = true;
  hideBanner();
  playTidySound();
  setAssistantUI('processing', 'Tidying up and putting everything in place...');

  const minBeat = new Promise((resolve) => setTimeout(resolve, 520));

  let aiResp = null;
  let aiFallbackWarning = null;

  try {
    if (activeProvider === 'gemini') {
      aiResp = await askLumiWithGemini(cleanedText, state.areas, todayEntries, getGeminiKey());
    } else if (activeProvider === 'anthropic') {
      aiResp = await askLumiWithAI(cleanedText, state.areas, todayEntries, getApiKey());
    }
  } catch (err) {
    const label = activeProvider === 'gemini' ? 'Gemini AI' : 'Claude AI';
    aiFallbackWarning = `${label} unavailable (${err.message || 'check API key'}) — Lumi handled it locally instead.`;
  }

  await minBeat;

  // AI companion mode returned pure chat/affection/question with no tracker ops
  if (aiResp && !aiResp.operations.length && aiResp.reply) {
    showCompanionReply(aiResp.reply, {
      mood: aiResp.mood || 'chat',
      lang: aiResp.lang || detectedLang
    });
    return;
  }

  // Fallback to local companion intent if AI failed on a non-task message
  if (!aiResp && localIntent && localIntent.isCompanionOnly) {
    showCompanionReply(localIntent.unsure ? "I'm not sure if that's something to log." : localIntent.reply, {
      mood: localIntent.mood,
      lang: detectedLang,
      aiFallbackWarning
    });
    if (localIntent.unsure) offerToSave(cleanedText);
    return;
  }

  const taskText = localIntent ? extractTaskPortion(cleanedText, state.areas, todayEntries) : cleanedText;
  const ops = aiResp ? aiResp.operations : parseTranscriptLocal(taskText, state.areas, todayEntries);

  if (!ops.length) {
    showCompanionReply(
      localIntent?.reply || "Lumi is right here listening! Say 'I did ...' anytime you want me to log a task.",
      { mood: localIntent?.mood || 'chat', lang: detectedLang, aiFallbackWarning }
    );
    return;
  }

  applyOperations(ops, {
    aiFallbackWarning,
    companionReply: aiResp?.reply || localIntent?.reply || null,
    companionMood: aiResp?.mood || localIntent?.mood || 'happy',
    replyLang: aiResp?.lang || detectedLang
  });
}

function applyOperations(ops, {
  aiFallbackWarning = null,
  companionReply = null,
  companionMood = 'happy',
  replyLang = 'en'
} = {}) {
  const t = today();
  undoSnapshot = {
    entries: cloneEntries(state.entries),
    areas: cloneAreas(state.areas),
    ticks: { ...state.ticks }
  };

  recentlyUpdatedIds = new Set();
  recentlyLandedAreaIds = new Set();
  const areaById = new Map(state.areas.map((a) => [a.id, a]));
  let addedCount = 0;
  let updatedCount = 0;
  let deletedCount = 0;
  let inboxCount = 0;
  const highlights = [];

  for (const op of ops) {
    if (op.action === 'delete' && op.targetId) {
      const idx = state.entries.findIndex((e) => e.id === op.targetId);
      if (idx >= 0) {
        const removed = state.entries.splice(idx, 1)[0];
        deletedCount++;
        highlights.push(`removed "${removed.text}"`);
      }
      continue;
    }

    if (op.action === 'update' && op.targetId) {
      const target = state.entries.find((e) => e.id === op.targetId);
      if (target) {
        const prevMin = target.min;
        target.areaId = op.areaId || target.areaId;
        target.text = op.text || target.text;
        target.min = op.min != null ? op.min : target.min;
        target.kg = op.kg != null ? op.kg : target.kg;
        target.updatedAt = new Date().toISOString();
        recentlyUpdatedIds.add(target.id);
        recentlyLandedAreaIds.add(target.areaId);
        updatedCount++;
        const areaName = areaById.get(target.areaId)?.name || 'Other / Inbox';
        const timeDelta = (prevMin !== target.min && target.min)
          ? ` (${prevMin ? formatMin(prevMin) + ' → ' : ''}${formatMin(target.min)})`
          : '';
        highlights.push(`updated ${areaName}${timeDelta}`);
        continue;
      }
    }

    // Add new entry
    const id = makeId('ent');
    const areaId = op.areaId && (op.areaId === INBOX_ID || areaById.has(op.areaId))
      ? op.areaId
      : INBOX_ID;
    state.entries.push({
      id,
      date: t,
      areaId,
      text: op.text,
      min: op.min ?? null,
      kg: op.kg ?? null,
      suggestedAreaName: areaId === INBOX_ID ? (op.suggestedAreaName || suggestAreaName(op.text)) : null,
      updatedAt: null
    });
    recentlyLandedAreaIds.add(areaId);
    addedCount++;
    if (areaId === INBOX_ID) inboxCount++;
  }

  $('#saveOffer')?.remove();
  if (companionMood === 'blush') flyLumi();
  saveState();
  $('#say').value = '';
  if (SpeechRec) {
    $('#typeDrawer').hidden = true;
    $('#typeToggleBtn').textContent = '⌨️ Type instead';
  }
  render();

  const summaryParts = [];
  if (updatedCount) summaryParts.push(highlights.filter((h) => h.startsWith('updated')).join(', '));
  if (addedCount - inboxCount > 0) summaryParts.push(`tucked ${addedCount - inboxCount} ${addedCount - inboxCount === 1 ? 'activity' : 'activities'} in`);
  if (inboxCount) summaryParts.push(`tucked ${inboxCount} ${inboxCount === 1 ? 'item' : 'items'} into Other / Inbox`);
  if (deletedCount) summaryParts.push(`removed ${deletedCount}`);

  const summaryText = summaryParts.length
    ? `Done! Lumi ${summaryParts.join('; ')}.`
    : 'All done!';

  const bubbleMessage = companionReply || summaryText;
  const finalState = ['blush', 'joy', 'comfort'].includes(companionMood) ? companionMood : 'done';

  if (finalState === 'done') playSortedChime();
  else playMoodSound(finalState);

  setAssistantUI(finalState, bubbleMessage);
  speakReply(bubbleMessage, replyLang);

  showBanner(
    aiFallbackWarning ? `${summaryText} (${aiFallbackWarning})` : summaryText,
    { allowUndo: true, warn: Boolean(aiFallbackWarning) }
  );
}

function handleUndo() {
  if (!undoSnapshot) return;
  playUndoSound();
  state.entries = cloneEntries(undoSnapshot.entries);
  state.areas = cloneAreas(undoSnapshot.areas);
  state.ticks = { ...undoSnapshot.ticks };
  undoSnapshot = null;
  recentlyUpdatedIds = new Set();
  recentlyLandedAreaIds = new Set();
  saveState();
  render();
  hideBanner();
  setAssistantUI('idle', 'Undone! Everything is back how it was.');
}

/* ---------------- Stats Helpers ---------------- */

const hasEntriesOn = (d, areaId) => state.entries.some((e) => e.date === d && e.areaId === areaId);
const isDoneOn = (d, areaId) => Boolean(state.ticks[`${d}|${areaId}`] || hasEntriesOn(d, areaId));

function areaStats(areaId, fromDate, toDate) {
  const entries = state.entries.filter((e) => e.areaId === areaId && e.date >= fromDate && e.date <= toDate);
  const days = new Set(entries.map((e) => e.date));
  for (const [key, val] of Object.entries(state.ticks)) {
    if (!val) continue;
    const [d, a] = key.split('|');
    if (a === areaId && d >= fromDate && d <= toDate) days.add(d);
  }
  return {
    min: entries.reduce((sum, e) => sum + (Number(e.min) || 0), 0),
    count: entries.length,
    days: days.size
  };
}

function weekText(areaId) {
  const s = areaStats(areaId, dateKey(mondayOf(new Date())), today());
  if (s.min) return `${formatMin(s.min)} this week`;
  return `${s.days} ${s.days === 1 ? 'day' : 'days'} this week`;
}

function last7Short(areaId) {
  const s = areaStats(areaId, dateKey(addDays(new Date(), -6)), today());
  return s.min ? formatMin(s.min) : `${s.days}d`;
}

function computeStreak() {
  if (!state.areas.length) return 0;
  let n = 0;
  let d = new Date();
  if (!state.areas.some((a) => isDoneOn(dateKey(d), a.id))) {
    d = addDays(d, -1);
  }
  while (state.areas.some((a) => isDoneOn(dateKey(d), a.id))) {
    n++;
    d = addDays(d, -1);
    if (n > 3650) break;
  }
  return n;
}

/* ---------------- Rendering ---------------- */

function areaOptionsHtml(selectedId) {
  const opts = state.areas.map(
    (a) => `<option value="${esc(a.id)}"${a.id === selectedId ? ' selected' : ''}>${a.icon} ${esc(a.name)}</option>`
  );
  opts.push(`<option value="${INBOX_ID}"${selectedId === INBOX_ID ? ' selected' : ''}>📥 Other / Inbox</option>`);
  return opts.join('');
}

function renderEntryRow(entry, { showDate = false } = {}) {
  const area = state.areas.find((a) => a.id === entry.areaId);
  const icon = area ? area.icon : '📥';
  const areaName = area ? area.name : 'Other / Inbox';
  const isUpdated = recentlyUpdatedIds.has(entry.id);

  if (editingEntryId === entry.id) {
    const showKg = Boolean(area?.tracksWeight || entry.kg != null);
    return `<li class="log-item" data-entry-id="${esc(entry.id)}">
      <form class="inline-edit" data-edit-form="${esc(entry.id)}">
        <select name="areaId" aria-label="Focus area">${areaOptionsHtml(entry.areaId)}</select>
        <input name="text" value="${esc(entry.text)}" required aria-label="Activity description" style="flex: 1 1 180px;">
        <input name="min" type="number" min="0" inputmode="numeric" value="${entry.min ?? ''}" placeholder="Min" aria-label="Minutes" style="width: 82px;">
        ${showKg ? `<input name="kg" type="number" step="0.1" inputmode="decimal" value="${entry.kg ?? ''}" placeholder="kg" aria-label="Weight kg" style="width: 82px;">` : ''}
        <button class="btn pri sm" type="submit">Save</button>
        <button class="btn sm" type="button" data-cancel-edit>Cancel</button>
      </form>
    </li>`;
  }

  return `<li class="log-item${isUpdated ? ' flash-updated' : ''}" data-entry-id="${esc(entry.id)}">
    <span class="log-icon" aria-hidden="true">${icon}</span>
    <div class="log-body">
      <div class="log-text">${esc(entry.text)}</div>
      <div class="log-meta">
        <span>${showDate ? esc(entry.date) : esc(areaName)}</span>
        ${entry.min ? `<span>· ${esc(formatMin(entry.min))}</span>` : ''}
        ${entry.kg ? `<span>· ${esc(entry.kg)} kg</span>` : ''}
        ${isUpdated ? '<span class="badge-updated">Updated</span>' : ''}
      </div>
    </div>
    <div class="log-actions">
      <button class="mini-act" type="button" data-edit-entry="${esc(entry.id)}" aria-label="Edit entry" title="Edit">✎</button>
      <button class="mini-act" type="button" data-del-entry="${esc(entry.id)}" aria-label="Delete entry" title="Delete">×</button>
    </div>
  </li>`;
}

function renderInbox() {
  const validAreaIds = new Set(state.areas.map((a) => a.id));
  const inboxEntries = state.entries.filter((e) => e.areaId === INBOX_ID || !validAreaIds.has(e.areaId));

  const section = $('#inboxSection');
  if (!inboxEntries.length) {
    section.hidden = true;
    return;
  }

  section.hidden = false;
  $('#inboxCount').textContent = `${inboxEntries.length} ${inboxEntries.length === 1 ? 'item' : 'items'}`;

  $('#inboxList').innerHTML = inboxEntries.map((entry) => {
    const suggested = entry.suggestedAreaName || suggestAreaName(entry.text);
    const moveOptions = state.areas.length
      ? `<select class="inbox-move-select" data-move-entry="${esc(entry.id)}" aria-label="Move to existing focus area">
          <option value="">Move to area…</option>
          ${state.areas.map((a) => `<option value="${esc(a.id)}">${a.icon} ${esc(a.name)}</option>`).join('')}
        </select>`
      : '';

    return `<li class="inbox-item">
      <div class="inbox-item-top">
        <div class="log-body">
          <div class="log-text">${esc(entry.text)}</div>
          <div class="log-meta">
            <span>${esc(entry.date === today() ? 'Today' : entry.date)}</span>
            ${entry.min ? `<span>· ${esc(formatMin(entry.min))}</span>` : ''}
            ${entry.kg ? `<span>· ${esc(entry.kg)} kg</span>` : ''}
          </div>
        </div>
        <button class="mini-act" type="button" data-del-entry="${esc(entry.id)}" aria-label="Delete inbox item" title="Delete">×</button>
      </div>
      <div class="inbox-item-actions">
        <button class="btn pri sm" type="button" data-promote-entry="${esc(entry.id)}" data-suggested-name="${esc(suggested)}">
          + Turn into "${esc(suggested)}" area
        </button>
        ${moveOptions}
      </div>
    </li>`;
  }).join('');
}

function renderHome() {
  const loc = userLocale();
  const t = today();

  $('#dateLabel').textContent = new Date().toLocaleDateString(loc, {
    weekday: 'long',
    day: 'numeric',
    month: 'long'
  });

  const streak = computeStreak();
  const streakChip = $('#streakChip');
  if (state.areas.length && streak > 0) {
    streakChip.textContent = `🔥 ${streak}-day streak`;
    streakChip.hidden = false;
  } else {
    streakChip.hidden = true;
  }

  updateModeTag();

  // Focus Areas (completely empty initial state when state.areas.length === 0)
  const hasAreas = state.areas.length > 0;
  $('#areasEmpty').hidden = hasAreas;
  $('#addAreaBtn').hidden = !hasAreas;
  $('#areasProgress').hidden = !hasAreas;

  if (hasAreas) {
    const doneCount = state.areas.filter((a) => isDoneOn(t, a.id)).length;
    $('#areasProgress').textContent = `${doneCount} of ${state.areas.length} focus ${state.areas.length === 1 ? 'area' : 'areas'} active today`;

    $('#areasGrid').innerHTML = state.areas.map((a) => {
      const done = isDoneOn(t, a.id);
      const todayEntries = state.entries.filter((e) => e.date === t && e.areaId === a.id);
      const todayMin = todayEntries.reduce((s, e) => s + (Number(e.min) || 0), 0);
      const todayLabel = done
        ? (todayMin ? `${formatMin(todayMin)} today` : (todayEntries.length ? `${todayEntries.length} logged` : 'Done today'))
        : 'Tap for stats';
      const goalTxt = a.goalDays
        ? ` · goal ${areaStats(a.id, dateKey(mondayOf(new Date())), t).days}/${a.goalDays}d`
        : '';

      const landed = recentlyLandedAreaIds.has(a.id);
      return `<div class="area-card${done ? ' done' : ''}${landed ? ' lumi-landed' : ''}" style="--c: ${safeColor(a.color)}">
        <span class="area-accent" aria-hidden="true"></span>
        <button class="area-tick" type="button" data-tick="${esc(a.id)}" aria-label="${done ? 'Marked active today' : 'Mark done today'}">${done ? '✓' : '○'}</button>
        <button class="area-open" type="button" data-open-area="${esc(a.id)}">
          <span class="area-name">${a.icon} ${esc(a.name)}</span>
          <span class="area-stat">${esc(todayLabel)} · ${esc(weekText(a.id))}${esc(goalTxt)}</span>
        </button>
        <button class="area-del" type="button" data-delete-area="${esc(a.id)}" aria-label="Delete ${esc(a.name)}" title="Delete section">×</button>
      </div>`;
    }).join('');
  } else {
    $('#areasGrid').innerHTML = '';
  }

  // Other / Inbox
  renderInbox();

  // Logged today (only valid focus-area entries; inbox items live in Other / Inbox)
  const validIds = new Set(state.areas.map((a) => a.id));
  const todayAreaEntries = state.entries.filter((e) => e.date === t && validIds.has(e.areaId));
  const showLogSection = hasAreas || todayAreaEntries.length > 0;
  $('#todayLogSection').hidden = !showLogSection;

  if (showLogSection) {
    $('#logList').innerHTML = todayAreaEntries.length
      ? todayAreaEntries.map((e) => renderEntryRow(e)).join('')
      : `<li class="log-item"><span class="sub">Nothing logged in your focus areas yet today. Tap the assistant above and speak!</span></li>`;
  }

  // 7-day overview (only shown once at least one focus area exists)
  $('#weekSection').hidden = !hasAreas;
  if (hasAreas) {
    const days = Array.from({ length: 7 }, (_, i) => addDays(new Date(), i - 6));
    $('#weekTable').innerHTML = `<table>
      <tr>
        <th></th>
        ${days.map((d) => `<th title="${esc(d.toLocaleDateString(loc, { weekday: 'long', day: 'numeric', month: 'long' }))}">${esc(d.toLocaleDateString(loc, { weekday: 'narrow' }))}<br><small>${d.getDate()}</small></th>`).join('')}
        <th>7d</th>
      </tr>
      ${state.areas.map((a) => `<tr style="--c: ${safeColor(a.color)}">
        <td title="${esc(a.name)}">${a.icon} ${esc(a.name)}</td>
        ${days.map((d) => `<td><span class="dot${isDoneOn(dateKey(d), a.id) ? ' y' : ''}"></span></td>`).join('')}
        <td>${esc(last7Short(a.id))}</td>
      </tr>`).join('')}
    </table>`;
  }
}

function renderDetail() {
  const area = state.areas.find((a) => a.id === openAreaId);
  if (!area) {
    closeDetail();
    return;
  }

  const loc = userLocale();
  const t = today();
  const m0 = mondayOf(new Date());
  const tw = areaStats(area.id, dateKey(m0), t);
  const lw = areaStats(area.id, dateKey(addDays(m0, -7)), dateKey(addDays(m0, -1)));
  const days = Array.from({ length: 7 }, (_, i) => addDays(new Date(), i - 6));
  const perDay = days.map((d) => areaStats(area.id, dateKey(d), dateKey(d)));
  const useMin = perDay.some((p) => p.min > 0);
  const vals = perDay.map((p) => (useMin ? p.min : p.count));
  const maxVal = Math.max(1, ...vals);

  const barsHtml = days.map((d, i) => `
    <div class="bar">
      <b>${vals[i] ? esc(useMin ? formatMin(vals[i]) : String(vals[i])) : ''}</b>
      <i style="height: ${Math.round((vals[i] / maxVal) * 70)}px"></i>
      <span>${esc(d.toLocaleDateString(loc, { weekday: 'narrow' }))}</span>
    </div>
  `).join('');

  const weeksHtml = [0, 1, 2, 3].map((i) => {
    const start = addDays(m0, -7 * i);
    const r = areaStats(area.id, dateKey(start), dateKey(addDays(start, 6)));
    return `<tr>
      <td>${i ? esc(start.toLocaleDateString(loc, { day: 'numeric', month: 'short' })) : 'This week'}</td>
      <td>${r.min ? esc(formatMin(r.min)) : '–'}</td>
      <td>${r.days}/7 days</td>
      <td>${r.count} logged</td>
    </tr>`;
  }).join('');

  let weightCard = '';
  if (area.tracksWeight) {
    const weighIns = state.entries
      .filter((e) => e.areaId === area.id && e.kg != null)
      .sort((a, b) => (a.date < b.date ? -1 : 1));
    if (weighIns.length) {
      const first = Number(weighIns[0].kg);
      const latest = Number(weighIns[weighIns.length - 1].kg);
      const diff = latest - first;
      weightCard = `<div class="stat-tile" style="margin-top: 10px;">
        <b>${esc(latest)} kg</b>
        <span>latest weigh-in${weighIns.length > 1 ? `, ${diff > 0 ? '+' : ''}${diff.toFixed(1)} kg since ${esc(weighIns[0].date)}` : ''}</span>
      </div>`;
    }
  }

  const recent = state.entries
    .filter((e) => e.areaId === area.id)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 12);

  $('#detail').innerHTML = `
    <div class="detail-topbar">
      <button class="btn sm" id="detailBack" type="button">← Back</button>
      <button class="btn sm danger" id="detailDeleteTop" type="button">Delete section</button>
    </div>
    <h1 style="margin-top: 14px;">${area.icon} ${esc(area.name)}</h1>
    ${area.description ? `<div class="sub" style="margin-top: 4px;">Keywords: ${esc(area.description)}</div>` : ''}

    <div class="stat-grid">
      <div class="stat-tile"><b>${tw.min ? esc(formatMin(tw.min)) : '–'}</b><span>this week</span></div>
      <div class="stat-tile"><b>${tw.days}/7</b><span>days active</span></div>
      <div class="stat-tile"><b>${tw.count}</b><span>entries</span></div>
    </div>
    <div class="sub">Last week: ${lw.min ? esc(formatMin(lw.min)) : 'no time logged'}, ${lw.days} days active.</div>
    ${weightCard}

    <div class="sec-head"><h2>Last 7 days</h2></div>
    <div class="card-box"><div class="bars" style="--c: ${safeColor(area.color)}">${barsHtml}</div></div>

    <div class="sec-head"><h2>Week by week</h2></div>
    <div class="card-box"><table>${weeksHtml}</table></div>

    <div class="sec-head"><h2>Add entry for today</h2></div>
    <form class="form-row" id="detailAddForm">
      <input class="field" id="detailText" placeholder="What did you do?" style="flex: 1 1 100%;">
      <input class="field" id="detailMin" type="number" min="0" inputmode="numeric" placeholder="Minutes" style="width: 108px;">
      ${area.tracksWeight ? `<input class="field" id="detailKg" type="number" step="0.1" inputmode="decimal" placeholder="Weight kg" style="width: 112px;">` : ''}
      <button class="btn pri sm" type="submit">Add</button>
    </form>

    <div class="sec-head"><h2>Recent entries</h2></div>
    <ul class="log-list" id="detailLogList">
      ${recent.length ? recent.map((e) => renderEntryRow(e, { showDate: true })).join('') : `<li class="log-item"><span class="sub">No entries yet for this area.</span></li>`}
    </ul>

    <div class="sec-head"><h2>Edit focus area</h2></div>
    <form class="card-box" id="detailEditAreaForm">
      <div class="form-row" style="margin-bottom: 10px;">
        <input class="field" id="editAreaIcon" value="${esc(area.icon)}" maxlength="8" style="width: 60px; text-align: center;" aria-label="Icon">
        <input class="field" id="editAreaName" value="${esc(area.name)}" maxlength="40" required style="flex: 1;" aria-label="Name">
        <input class="field" id="editAreaColor" type="color" value="${safeColor(area.color)}" style="width: 50px; padding: 3px;" aria-label="Colour">
      </div>
      <div class="form-row" style="margin-bottom: 10px;">
        <input class="field" id="editAreaDesc" value="${esc(area.description || '')}" maxlength="160" placeholder="Keywords for sorting (optional)" style="flex: 1;">
        <input class="field" id="editAreaGoal" type="number" min="0" max="7" value="${area.goalDays || 0}" style="width: 72px;" aria-label="Weekly goal days" title="Goal days per week">
      </div>
      <div class="form-row" style="justify-content: space-between;">
        <label class="check-row">
          <input id="editAreaWeight" type="checkbox"${area.tracksWeight ? ' checked' : ''}>
          <span>Track body weight (kg)</span>
        </label>
        <button class="btn pri sm" type="submit">Save changes</button>
      </div>
    </form>

    <div class="form-row" style="margin-top: 12px;">
      <button class="btn sm" id="moveAreaUp" type="button">↑ Move up</button>
      <button class="btn sm" id="moveAreaDown" type="button">↓ Move down</button>
      <button class="btn sm danger" id="removeAreaBtn" type="button">Delete section</button>
    </div>
  `;
}

function render() {
  renderHome();
  if (openAreaId) renderDetail();
}

function openDetail(areaId) {
  openAreaId = areaId;
  editingEntryId = null;
  document.body.classList.add('det');
  window.scrollTo(0, 0);
  try { history.pushState({ detail: areaId }, ''); } catch (_) {}
  renderDetail();
}

function closeDetail() {
  openAreaId = null;
  editingEntryId = null;
  document.body.classList.remove('det');
  window.scrollTo(0, 0);
  renderHome();
}

/* ---------------- Create Focus Area Modal ---------------- */

let selectedColor = PALETTE[0];

function openAreaModal(prefillName = '') {
  const modal = $('#areaModal');
  selectedColor = PALETTE[state.areas.length % PALETTE.length];
  $('#newAreaName').value = prefillName;
  $('#newAreaIcon').value = prefillName ? guessEmoji(prefillName) : EMOJI_CHOICES[state.areas.length % EMOJI_CHOICES.length];
  $('#newAreaDesc').value = '';
  $('#newAreaGoal').value = '0';
  $('#newAreaWeight').checked = guessTracksWeight(prefillName);
  $('#areaFormMsg').textContent = '';

  renderModalPickers();
  modal.hidden = false;
  $('#newAreaName').focus();
}

function closeAreaModal() {
  $('#areaModal').hidden = true;
}

function renderModalPickers() {
  const curIcon = $('#newAreaIcon').value;
  $('#emojiGrid').innerHTML = EMOJI_CHOICES.map(
    (e) => `<button type="button" class="emoji-pick${e === curIcon ? ' sel' : ''}" data-pick-emoji="${e}">${e}</button>`
  ).join('');
  $('#swatchRow').innerHTML = PALETTE.map(
    (c) => `<button type="button" class="swatch${c === selectedColor ? ' sel' : ''}" data-pick-color="${c}" style="background: ${c}" aria-label="Choose colour ${c}"></button>`
  ).join('');
}

function createFocusArea({ name, icon, color, description = '', goalDays = 0, tracksWeight = false }) {
  const cleanName = String(name || '').trim().slice(0, 40);
  if (!cleanName) return null;

  const existing = state.areas.find((a) => a.name.toLowerCase() === cleanName.toLowerCase());
  if (existing) return existing;

  const area = {
    id: makeId('area'),
    icon: safeIcon(icon || guessEmoji(cleanName)),
    name: cleanName,
    color: safeColor(color || PALETTE[state.areas.length % PALETTE.length]),
    description: String(description || '').trim().slice(0, 160),
    goalDays: Math.max(0, Math.min(7, parseInt(goalDays, 10) || 0)),
    tracksWeight: Boolean(tracksWeight)
  };
  state.areas.push(area);
  saveState();
  return area;
}

function promoteInboxEntry(entryId, suggestedName) {
  const entry = state.entries.find((e) => e.id === entryId);
  if (!entry) return;

  undoSnapshot = {
    entries: cloneEntries(state.entries),
    areas: cloneAreas(state.areas),
    ticks: { ...state.ticks }
  };

  const label = (suggestedName || entry.suggestedAreaName || suggestAreaName(entry.text)).trim();
  const area = createFocusArea({
    name: label,
    icon: guessEmoji(label),
    color: PALETTE[state.areas.length % PALETTE.length],
    tracksWeight: guessTracksWeight(label)
  });

  if (!area) return;

  // Move this entry and any other inbox items sharing the same suggested area name
  let moved = 0;
  for (const e of state.entries) {
    if (e.id === entryId || (e.areaId === INBOX_ID && (e.suggestedAreaName || '').toLowerCase() === label.toLowerCase())) {
      e.areaId = area.id;
      e.suggestedAreaName = null;
      moved++;
    }
  }

  saveState();
  render();
  showBanner(`Created "${area.name}" and moved ${moved} ${moved === 1 ? 'item' : 'items'} out of Inbox.`, { allowUndo: true });
}

/* ---------------- Settings & Theme ---------------- */

function updateBackupInfo() {
  const el = $('#backupInfo');
  if (!el) return;
  let last = null;
  try { last = localStorage.getItem(BACKUP_TS_STORAGE); } catch (_) {}
  el.textContent = `${state.areas.length} focus ${state.areas.length === 1 ? 'area' : 'areas'}, ${state.entries.length} ${state.entries.length === 1 ? 'entry' : 'entries'} stored locally. ${last ? `Last backup: ${last.slice(0, 10)}.` : 'No backup downloaded yet.'}`;
}

function openSettingsModal() {
  const hasGemini = Boolean(getGeminiKey());
  $('#geminiKeyInput').value = '';
  $('#geminiKeyInput').placeholder = hasGemini ? 'Gemini key saved — paste a new one to replace' : 'AIza…';
  $('#clearGeminiKeyBtn').hidden = !hasGemini;

  const hasKey = Boolean(getApiKey());
  $('#apiKeyInput').value = '';
  $('#apiKeyInput').placeholder = hasKey ? 'Key saved — paste a new one to replace' : 'sk-ant-…';
  $('#clearKeyBtn').hidden = !hasKey;

  $('#aiProviderSelect').value = getAiProvider();
  $('#settingsMsg').textContent = '';
  try { $('#voiceLangSelect').value = localStorage.getItem(LANG_STORAGE) || ''; } catch (_) {}
  updateBackupInfo();
  $('#settingsModal').hidden = false;
}

function closeSettingsModal() {
  $('#settingsModal').hidden = true;
}

function applyTheme(theme) {
  if (theme === 'dark' || theme === 'light') {
    document.documentElement.dataset.theme = theme;
  } else {
    delete document.documentElement.dataset.theme;
  }
}

function toggleTheme() {
  const cur = document.documentElement.dataset.theme;
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const next = cur ? (cur === 'dark' ? 'light' : 'dark') : (prefersDark ? 'light' : 'dark');
  applyTheme(next);
  try { localStorage.setItem(THEME_STORAGE, next); } catch (_) {}
}

/* ---------------- Event Listeners ---------------- */

$('#orbBtn').addEventListener('click', () => startListening());
$('#doneSpeakingBtn').addEventListener('click', () => stopThenSend());
$('#editLiveBtn').addEventListener('click', () => pauseListeningToEdit());
$('#cancelListenBtn').addEventListener('click', () => cancelListening());
$('#liveStage').addEventListener('click', () => {
  if (userWantsListening || isListening) pauseListeningToEdit();
});
$('#liveStage').addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && (userWantsListening || isListening)) {
    e.preventDefault();
    pauseListeningToEdit();
  }
});
$('#resumeMicBtn').addEventListener('click', () => {
  startListening($('#say').value.trim());
});
$('#typeToggleBtn').addEventListener('click', () => {
  const drawer = $('#typeDrawer');
  const nextHidden = !drawer.hidden;
  drawer.hidden = nextHidden;
  $('#typeToggleBtn').textContent = nextHidden ? '⌨️ Type instead' : '⌨️ Hide typing';
  if (!nextHidden) $('#say').focus();
});
$('#sortedBtn').addEventListener('click', handleSort);
$('#clearBtn').addEventListener('click', () => {
  cancelListening({ quiet: true });
  playSoftPop();
  $('#say').value = '';
  $('#resumeMicBtn').hidden = true;
  if (SpeechRec) {
    $('#typeDrawer').hidden = true;
    $('#typeToggleBtn').textContent = '⌨️ Type instead';
  }
  hideBanner();
  setAssistantUI('idle', nextIdleGreeting());
});
$('#undoBtn').addEventListener('click', handleUndo);

// Pressing Enter (without Shift) sends straight to Lumi
$('#say').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    handleSort();
  }
});

// Focus area modal triggers
$('#createFirstAreaBtn').addEventListener('click', () => openAreaModal());
$('#addAreaBtn').addEventListener('click', () => openAreaModal());
$('#closeAreaModal').addEventListener('click', closeAreaModal);
$('#cancelAreaModal').addEventListener('click', closeAreaModal);
$('#areaModal').addEventListener('click', (e) => {
  if (e.target === $('#areaModal')) closeAreaModal();
});

$('#newAreaName').addEventListener('input', (e) => {
  const val = e.target.value.trim();
  if (!val) return;
  const guessed = guessEmoji(val);
  if (guessed !== '✨') {
    $('#newAreaIcon').value = guessed;
    renderModalPickers();
  }
  $('#newAreaWeight').checked = guessTracksWeight(val, $('#newAreaDesc').value);
});

$('#emojiGrid').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-pick-emoji]');
  if (!btn) return;
  $('#newAreaIcon').value = btn.dataset.pickEmoji;
  renderModalPickers();
});

$('#swatchRow').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-pick-color]');
  if (!btn) return;
  selectedColor = btn.dataset.pickColor;
  renderModalPickers();
});

$('#areaForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('#newAreaName').value.trim();
  if (!name) return;
  if (state.areas.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
    $('#areaFormMsg').textContent = 'You already have a focus area with that name.';
    return;
  }
  createFocusArea({
    name,
    icon: $('#newAreaIcon').value,
    color: selectedColor,
    description: $('#newAreaDesc').value,
    goalDays: $('#newAreaGoal').value,
    tracksWeight: $('#newAreaWeight').checked
  });
  closeAreaModal();
  render();
  if (assistantState === 'idle') setAssistantUI('idle', defaultIdleBubble());
});

// Delete Focus Area Modal helpers
let pendingDeleteAreaId = null;

function openDeleteAreaModal(areaId) {
  const area = state.areas.find((a) => a.id === areaId);
  if (!area) return;
  pendingDeleteAreaId = areaId;

  const entryCount = state.entries.filter((e) => e.areaId === areaId).length;
  $('#deleteAreaPrompt').textContent = `Delete ${area.icon} "${area.name}"?`;
  $('#deleteAreaStats').textContent = entryCount
    ? `This section has ${entryCount} logged ${entryCount === 1 ? 'entry' : 'entries'}. You can undo right away if you change your mind.`
    : 'This section has no logged entries yet. You can undo right away if you change your mind.';
  $('#deleteKeepInbox').checked = false;
  $('#deleteKeepWrap').hidden = entryCount === 0;
  $('#deleteAreaModal').hidden = false;
}

function closeDeleteAreaModal() {
  pendingDeleteAreaId = null;
  $('#deleteAreaModal').hidden = true;
}

function confirmDeleteArea() {
  if (!pendingDeleteAreaId) return;
  const areaId = pendingDeleteAreaId;
  const area = state.areas.find((a) => a.id === areaId);
  if (!area) {
    closeDeleteAreaModal();
    return;
  }

  const keepInInbox = $('#deleteKeepInbox').checked;
  undoSnapshot = {
    entries: cloneEntries(state.entries),
    areas: cloneAreas(state.areas),
    ticks: { ...state.ticks }
  };

  state.areas = state.areas.filter((a) => a.id !== areaId);
  if (keepInInbox) {
    for (const entry of state.entries) {
      if (entry.areaId === areaId) {
        entry.areaId = INBOX_ID;
        entry.suggestedAreaName = area.name;
      }
    }
  } else {
    state.entries = state.entries.filter((e) => e.areaId !== areaId);
  }
  for (const key of Object.keys(state.ticks)) {
    if (key.endsWith(`|${areaId}`)) delete state.ticks[key];
  }

  const wasOpen = openAreaId === areaId;
  closeDeleteAreaModal();
  saveState();
  if (wasOpen) {
    closeDetail();
    if (history.state && history.state.detail) history.back();
  } else {
    render();
  }
  if (assistantState === 'idle') setAssistantUI('idle', defaultIdleBubble());
  showBanner(
    keepInInbox
      ? `Deleted "${area.name}" and kept its entries in Other / Inbox.`
      : `Deleted "${area.name}".`,
    { allowUndo: true }
  );
}

$('#closeDeleteAreaModal').addEventListener('click', closeDeleteAreaModal);
$('#cancelDeleteArea').addEventListener('click', closeDeleteAreaModal);
$('#confirmDeleteAreaBtn').addEventListener('click', confirmDeleteArea);
$('#deleteAreaModal').addEventListener('click', (e) => {
  if (e.target === $('#deleteAreaModal')) closeDeleteAreaModal();
});

// Focus area cards click (tick, open detail, or delete section)
$('#areasGrid').addEventListener('click', (e) => {
  const delBtn = e.target.closest('[data-delete-area]');
  if (delBtn) {
    openDeleteAreaModal(delBtn.dataset.deleteArea);
    return;
  }
  const openBtn = e.target.closest('[data-open-area]');
  if (openBtn) {
    openDetail(openBtn.dataset.openArea);
    return;
  }
  const tickBtn = e.target.closest('[data-tick]');
  if (!tickBtn) return;
  const areaId = tickBtn.dataset.tick;
  const t = today();
  if (hasEntriesOn(t, areaId)) {
    openDetail(areaId);
    return;
  }
  const key = `${t}|${areaId}`;
  state.ticks[key] = !state.ticks[key];
  saveState();
  renderHome();
});

// Inbox interactions (promote to focus area, move to existing area, delete)
$('#inboxList').addEventListener('click', (e) => {
  const promoteBtn = e.target.closest('[data-promote-entry]');
  if (promoteBtn) {
    promoteInboxEntry(promoteBtn.dataset.promoteEntry, promoteBtn.dataset.suggestedName);
    return;
  }
  const delBtn = e.target.closest('[data-del-entry]');
  if (delBtn) {
    state.entries = state.entries.filter((x) => x.id !== delBtn.dataset.delEntry);
    saveState();
    render();
  }
});

$('#inboxList').addEventListener('change', (e) => {
  const sel = e.target.closest('[data-move-entry]');
  if (!sel || !sel.value) return;
  const entry = state.entries.find((x) => x.id === sel.dataset.moveEntry);
  if (!entry) return;
  entry.areaId = sel.value;
  entry.suggestedAreaName = null;
  saveState();
  render();
});

// Shared inline edit / delete delegation for Today's Log and Detail Log
function handleLogClick(e) {
  const delBtn = e.target.closest('[data-del-entry]');
  if (delBtn) {
    state.entries = state.entries.filter((x) => x.id !== delBtn.dataset.delEntry);
    saveState();
    render();
    return;
  }
  const editBtn = e.target.closest('[data-edit-entry]');
  if (editBtn) {
    editingEntryId = editBtn.dataset.editEntry;
    render();
    return;
  }
  if (e.target.closest('[data-cancel-edit]')) {
    editingEntryId = null;
    render();
  }
}

function handleLogSubmit(e) {
  const form = e.target.closest('[data-edit-form]');
  if (!form) return;
  e.preventDefault();
  const entry = state.entries.find((x) => x.id === form.dataset.editForm);
  if (!entry) return;

  const fd = new FormData(form);
  entry.areaId = String(fd.get('areaId') || entry.areaId);
  entry.text = String(fd.get('text') || '').trim() || entry.text;
  const minRaw = fd.get('min');
  const minNum = minRaw !== '' && minRaw != null ? Math.round(Number(minRaw)) : null;
  entry.min = Number.isFinite(minNum) && minNum > 0 ? minNum : null;
  if (fd.has('kg')) {
    const kgRaw = fd.get('kg');
    const kgNum = kgRaw !== '' && kgRaw != null ? Number(kgRaw) : null;
    entry.kg = Number.isFinite(kgNum) && kgNum > 0 ? kgNum : null;
  }
  editingEntryId = null;
  saveState();
  render();
}

$('#logList').addEventListener('click', handleLogClick);
$('#logList').addEventListener('submit', handleLogSubmit);

// Area Detail View events
$('#detail').addEventListener('click', (e) => {
  if (e.target.id === 'detailBack') {
    if (history.state && history.state.detail) history.back();
    else closeDetail();
    return;
  }
  if (e.target.id === 'moveAreaUp' || e.target.id === 'moveAreaDown') {
    const idx = state.areas.findIndex((a) => a.id === openAreaId);
    const swap = idx + (e.target.id === 'moveAreaUp' ? -1 : 1);
    if (idx < 0 || swap < 0 || swap >= state.areas.length) return;
    [state.areas[idx], state.areas[swap]] = [state.areas[swap], state.areas[idx]];
    saveState();
    render();
    return;
  }
  if (e.target.id === 'removeAreaBtn' || e.target.id === 'detailDeleteTop') {
    openDeleteAreaModal(openAreaId);
    return;
  }
  handleLogClick(e);
});

$('#detail').addEventListener('submit', (e) => {
  if (e.target.id === 'detailAddForm') {
    e.preventDefault();
    const text = $('#detailText').value.trim();
    const minVal = Math.round(Number($('#detailMin').value)) || null;
    const kgEl = $('#detailKg');
    const kgVal = kgEl ? (Number(kgEl.value) || null) : null;
    if (!text && !minVal && !kgVal) return;
    state.entries.push({
      id: makeId('ent'),
      date: today(),
      areaId: openAreaId,
      text: text || (kgVal ? 'Weigh-in' : 'Session'),
      min: minVal > 0 ? minVal : null,
      kg: kgVal > 0 ? kgVal : null,
      suggestedAreaName: null,
      updatedAt: null
    });
    saveState();
    render();
    return;
  }
  if (e.target.id === 'detailEditAreaForm') {
    e.preventDefault();
    const area = state.areas.find((a) => a.id === openAreaId);
    if (!area) return;
    const name = $('#editAreaName').value.trim();
    if (!name) return;
    area.icon = safeIcon($('#editAreaIcon').value);
    area.name = name.slice(0, 40);
    area.color = safeColor($('#editAreaColor').value);
    area.description = $('#editAreaDesc').value.trim().slice(0, 160);
    area.goalDays = Math.max(0, Math.min(7, parseInt($('#editAreaGoal').value, 10) || 0));
    area.tracksWeight = $('#editAreaWeight').checked;
    saveState();
    render();
    return;
  }
  handleLogSubmit(e);
});

window.addEventListener('popstate', () => {
  if (openAreaId) closeDetail();
});

// Settings Modal & Header Actions
function syncSoundBtn() {
  const on = isSoundEnabled();
  const btn = $('#soundBtn');
  if (!btn) return;
  btn.textContent = on ? '🔊' : '🔇';
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  btn.title = on ? 'Lumi sounds: on' : 'Lumi sounds: muted';
}

$('#soundBtn').addEventListener('click', () => {
  const next = !isSoundEnabled();
  setSoundEnabled(next);
  syncSoundBtn();
  if (next) playWakeSound();
  else silenceLumi();
});
$('#themeBtn').addEventListener('click', toggleTheme);
$('#settingsBtn').addEventListener('click', openSettingsModal);
$('#closeSettingsModal').addEventListener('click', closeSettingsModal);
$('#doneSettingsBtn').addEventListener('click', closeSettingsModal);
$('#settingsModal').addEventListener('click', (e) => {
  if (e.target === $('#settingsModal')) closeSettingsModal();
});

$('#saveGeminiKeyBtn').addEventListener('click', () => {
  const val = $('#geminiKeyInput').value.trim();
  if (!val) {
    $('#settingsMsg').textContent = 'Paste a Gemini API key first (free at aistudio.google.com/apikey).';
    return;
  }
  try {
    localStorage.setItem(GEMINI_KEY_STORAGE, val);
    $('#geminiKeyInput').value = '';
    $('#geminiKeyInput').placeholder = 'Gemini key saved — paste a new one to replace';
    $('#clearGeminiKeyBtn').hidden = false;
    if (getAiProvider() === 'local') {
      localStorage.setItem(AI_PROVIDER_STORAGE, 'auto');
      $('#aiProviderSelect').value = 'auto';
    }
    $('#settingsMsg').textContent = 'Gemini API key saved locally in this browser! Lumi AI is ready.';
    updateModeTag();
  } catch (_) {
    $('#settingsMsg').textContent = 'Could not save key in this browser.';
  }
});

$('#clearGeminiKeyBtn').addEventListener('click', () => {
  try { localStorage.removeItem(GEMINI_KEY_STORAGE); } catch (_) {}
  $('#geminiKeyInput').placeholder = 'AIza…';
  $('#clearGeminiKeyBtn').hidden = true;
  $('#settingsMsg').textContent = 'Gemini API key removed.';
  updateModeTag();
});

$('#saveKeyBtn').addEventListener('click', () => {
  const val = $('#apiKeyInput').value.trim();
  if (!val) {
    $('#settingsMsg').textContent = 'Paste an Anthropic API key first.';
    return;
  }
  try {
    localStorage.setItem(API_KEY_STORAGE, val);
    $('#apiKeyInput').value = '';
    $('#apiKeyInput').placeholder = 'Key saved — paste a new one to replace';
    $('#clearKeyBtn').hidden = false;
    $('#settingsMsg').textContent = 'Anthropic API key saved locally in this browser.';
    updateModeTag();
  } catch (_) {
    $('#settingsMsg').textContent = 'Could not save key in this browser.';
  }
});

$('#clearKeyBtn').addEventListener('click', () => {
  try { localStorage.removeItem(API_KEY_STORAGE); } catch (_) {}
  $('#apiKeyInput').placeholder = 'sk-ant-…';
  $('#clearKeyBtn').hidden = true;
  $('#settingsMsg').textContent = 'Anthropic API key removed.';
  updateModeTag();
});

$('#aiProviderSelect').addEventListener('change', (e) => {
  const val = e.target.value;
  try { localStorage.setItem(AI_PROVIDER_STORAGE, val); } catch (_) {}
  updateModeTag();
  const active = getActiveAiProvider();
  if (val === 'gemini' && active !== 'gemini') {
    $('#settingsMsg').textContent = 'Paste a free Gemini API key above to activate Gemini AI.';
  } else if (val === 'anthropic' && active !== 'anthropic') {
    $('#settingsMsg').textContent = 'Paste an Anthropic API key above to activate Claude AI.';
  } else {
    $('#settingsMsg').textContent = `AI mode updated (${$('#modeTag').textContent}).`;
  }
});

$('#voiceLangSelect').addEventListener('change', (e) => {
  try {
    if (e.target.value) localStorage.setItem(LANG_STORAGE, e.target.value);
    else localStorage.removeItem(LANG_STORAGE);
  } catch (_) {}
  renderHome();
});

$('#exportBtn').addEventListener('click', () => {
  const payload = { ...state, schemaVersion: 3, exportedAt: new Date().toISOString() };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `lumi-backup-${today()}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  try { localStorage.setItem(BACKUP_TS_STORAGE, new Date().toISOString()); } catch (_) {}
  updateBackupInfo();
  $('#settingsMsg').textContent = 'Backup downloaded.';
});

$('#importInput').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed || (!Array.isArray(parsed.entries) && !Array.isArray(parsed.areas))) {
      throw new Error('invalid');
    }
    const normalized = normalizeState(parsed);
    const ok = confirm(
      `Replace your current data (${state.entries.length} entries) with this backup (${normalized.areas.length} areas, ${normalized.entries.length} entries)?`
    );
    if (!ok) {
      e.target.value = '';
      return;
    }
    state = normalized;
    saveState();
    render();
    $('#settingsMsg').textContent = 'Backup restored.';
  } catch (_) {
    $('#settingsMsg').textContent = 'That file does not look like a valid Lumi backup.';
  }
  e.target.value = '';
});

$('#resetDataBtn').addEventListener('click', () => {
  const ok = confirm('Clear all focus areas and logged entries from this browser? This cannot be undone unless you downloaded a backup.');
  if (!ok) return;
  playUndoSound();
  state = emptyState();
  undoSnapshot = null;
  recentlyUpdatedIds = new Set();
  try {
    localStorage.removeItem(STORAGE_KEY);
    LEGACY_KEYS.forEach((k) => localStorage.removeItem(k));
  } catch (_) {}
  closeSettingsModal();
  if (openAreaId) closeDetail();
  hideBanner();
  render();
  setAssistantUI('idle', defaultIdleBubble());
});

// Escape closes modals or cancels listening
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (userWantsListening || isListening) { cancelListening(); return; }
  if (!$('#areaModal').hidden) closeAreaModal();
  if (!$('#deleteAreaModal').hidden) closeDeleteAreaModal();
  if (!$('#settingsModal').hidden) closeSettingsModal();
});

/* ---------------- Init ---------------- */

try {
  const savedTheme = localStorage.getItem(THEME_STORAGE);
  if (savedTheme) applyTheme(savedTheme);
} catch (_) {}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

if (!SpeechRec) {
  $('#typeDrawer').hidden = false;
  $('#typeToggleBtn').hidden = true;
}

syncSoundBtn();
initLumiMascot($('#assistantCard'));
setAssistantUI('idle', defaultIdleBubble());
render();
