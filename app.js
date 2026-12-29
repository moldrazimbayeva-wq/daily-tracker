import {
  INBOX_ID,
  parseTranscriptLocal,
  extractRemindersLocal,
  hasTaskIntent,
  detectCompanionIntent,
  extractTaskPortion,
  detectLanguage,
  speechLangFor,
  stripTriggerWord,
  suggestAreaName,
  suggestAreasFromTranscript,
  inferEnergyLevel,
  normalizeUnit,
  shiftDateKey,
  parseDateKeyLocal
} from './parser.js';
import {
  SCHEMA_VERSION,
  STORAGE_KEY,
  LEGACY_KEYS,
  PALETTE,
  STARTER_PACKS,
  safeColor,
  safeIcon,
  makeId,
  normalizeMetric,
  emptyState,
  persistStateToStorage,
  BACKUP_REMINDER_DAYS,
  shouldShowBackupReminder,
  normalizeState,
  getActiveRemindersForView,
  areaMetricOnDate,
  entryMetricValueForArea,
  formatMetricShort,
  formatNumberCompact
} from './state-schema.js';
import {
  STORAGE_KEYS as AI_KEYS,
  getProxyEndpoint,
  getTrialRemaining,
  resolveActiveProvider,
  getProviderDisplayInfo,
  askLumiUnified,
  generateWeeklyRecapWithAI
} from './ai-client.js';
import {
  buildWeeklyRecapStats,
  composeLocalWeeklyRecap,
  renderInsightsView
} from './insights.js';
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

const API_KEY_STORAGE = AI_KEYS.anthropicKey;
const GEMINI_KEY_STORAGE = AI_KEYS.geminiKey;
const AI_PROVIDER_STORAGE = AI_KEYS.provider;
const LANG_STORAGE = 'tracker-lang';
const THEME_STORAGE = 'tracker-theme';
const BACKUP_TS_STORAGE = 'tracker-lastbackup';
const BACKUP_DISMISS_STORAGE = 'tracker-backup-dismissed';
const LAST_ENTRY_TS_STORAGE = 'tracker-lastentry';

const ICON_CATEGORIES = [
  {
    label: 'Movement & Health',
    icons: ['🏃', '🏋️', '🧘', '🚶', '🚴', '🏊', '💧', '🥗', '⚖️', '💊', '😴', '🩺']
  },
  {
    label: 'Study & Languages',
    icons: ['📚', '📖', '🗣️', '🇮🇹', '🧠', '✍️', '💻', '🎯', '📝', '🎓', '🌍', '🎧']
  },
  {
    label: 'Work & Productivity',
    icons: ['💼', '📅', '⚡', '📧', '🚀', '💡', '🎨', '🎵', '📷', '🎸', '📊', '🛠️']
  },
  {
    label: 'Home, Finance & Self-Care',
    icons: ['🧹', '🛒', '🍳', '☕', '🌿', '🧴', '🛁', '💰', '✈️', '🏠', '❤️', '⭐', '✨']
  }
];

const EMOJI_CHOICES = ICON_CATEGORIES.flatMap((c) => c.icons);

const normalizeEmoji = (e) => String(e || '').trim().replace(/\uFE0F/g, '');

function renderIconPickerMarkup(selectedIcon, dataAttr = 'data-pick-emoji') {
  const selNorm = normalizeEmoji(selectedIcon);
  return ICON_CATEGORIES.map((cat) => `
    <div class="emoji-cat-group">
      <div class="emoji-cat-label">${esc(cat.label)}</div>
      <div class="emoji-grid">
        ${cat.icons.map((icon) => {
          const isSel = selNorm && normalizeEmoji(icon) === selNorm;
          return `<button type="button" class="emoji-pick${isSel ? ' sel' : ''}" ${dataAttr}="${icon}" aria-pressed="${isSel ? 'true' : 'false'}" aria-label="Choose icon ${icon}">${icon}</button>`;
        }).join('')}
      </div>
    </div>
  `).join('');
}

const EMOJI_HINTS = [
  [/gym|lift|strength|muscle|weight\s*train/i, '🏋️'],
  [/yoga|meditat|mindful|breathe|stretch/i, '🧘'],
  [/walk|steps|stroll/i, '🚶'],
  [/bike|cycl|spin/i, '🚴'],
  [/swim|pool/i, '🏊'],
  [/fit|work\s*out|run|sport|exercise|move/i, '🏃'],
  [/weight|weigh|scale|kg/i, '⚖️'],
  [/water|hydrat|glass|drink/i, '💧'],
  [/salad|veggie|diet|protein|nourish|nutrition/i, '🥗'],
  [/vitamin|med|pill|supplement/i, '💊'],
  [/sleep|nap|bed|rest/i, '😴'],
  [/italian|italia/i, '🇮🇹'],
  [/lang|english|spanish|german|french|dutch|russian|speak/i, '🗣️'],
  [/code|coding|dev|program|tech/i, '💻'],
  [/work|job|office|career|business|client/i, '💼'],
  [/study|learn|school|uni|course|exam|homework|class/i, '📚'],
  [/personal|life|family|friend|social|self|calm/i, '🌿'],
  [/music|guitar|piano|sing|drum|violin/i, '🎵'],
  [/read|book|novel|page/i, '📖'],
  [/writ|journal|blog|content|brand/i, '✍️'],
  [/art|draw|paint|sketch|design/i, '🎨'],
  [/cook|food|meal|kitchen/i, '🍳'],
  [/coffee|tea|cafe/i, '☕'],
  [/clean|chore|tidy|laundry/i, '🧹'],
  [/grocer|shop|market/i, '🛒'],
  [/home|house|garden/i, '🏠'],
  [/skin|care|serum|beauty/i, '🧴'],
  [/bath|spa|relax/i, '🛁'],
  [/money|budget|finance|save|invest/i, '💰'],
  [/travel|trip|flight/i, '✈️']
];

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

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

/* ---------------- State & Persistence ---------------- */

function loadState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return normalizeState(JSON.parse(saved), today());
  } catch (_) {}
  return emptyState();
}

let state = loadState();
let selectedDate = today();
let activeView = 'today'; // 'today' | 'insights'
let openAreaId = null;
let editingEntryId = null;
let undoSnapshot = null;
let pendingSuggestedAreas = []; // talk-first cold-start area suggestions
let recentlyUpdatedIds = new Set();
let recentlyLandedAreaIds = new Set();
let assistantState = 'idle';
let doneResetTimer = null;
let greetingIndex = Math.floor(Math.random() * 4);

const IDLE_GREETINGS_EMPTY = [
  'Lazlu is here. Tap me and tell me one thing you did today — no setup needed.',
  'Hey friend. Just speak naturally and Lazlu will gently organize your day.',
  'Hi, I am Lazlu. Tell me about your day, or pick a gentle starter space below.',
  'Ready whenever you are — showing up counts, even in small moments.'
];

const IDLE_GREETINGS_ACTIVE = [
  'Lazlu is here. How is your day feeling?',
  'Tap Lazlu to log a moment, backfill yesterday, or just say hi.',
  'What have you been up to? Showing up counts, big or small.',
  'Lazlu is right beside you — tell me a little about your day.'
];

function nextIdleGreeting() {
  const pool = state.areas.length ? IDLE_GREETINGS_ACTIVE : IDLE_GREETINGS_EMPTY;
  const msg = pool[greetingIndex % pool.length];
  greetingIndex++;
  return msg;
}

function nextListenGreeting() {
  return "I'm listening...";
}

let saveErrorMessage = null;

function getBrowserStorage() {
  try {
    return window.localStorage;
  } catch (_) {
    return null;
  }
}

function renderSaveWarning() {
  const banner = $('#saveWarningBanner');
  if (!banner) return;
  if (saveErrorMessage) {
    const textEl = $('#saveWarningText');
    if (textEl) textEl.textContent = saveErrorMessage;
    banner.hidden = false;
  } else {
    banner.hidden = true;
  }
}

function markEntryActivity() {
  try {
    localStorage.setItem(LAST_ENTRY_TS_STORAGE, new Date().toISOString());
  } catch (_) {}
}

function renderBackupReminder() {
  const section = $('#backupReminder');
  if (!section) return;
  if (saveErrorMessage) {
    section.hidden = true;
    return;
  }
  let lastBackupAt = null;
  let lastEntryAt = null;
  let dismissedAt = null;
  try {
    lastBackupAt = localStorage.getItem(BACKUP_TS_STORAGE);
    lastEntryAt = localStorage.getItem(LAST_ENTRY_TS_STORAGE);
    dismissedAt = localStorage.getItem(BACKUP_DISMISS_STORAGE);
  } catch (_) {}

  const show = shouldShowBackupReminder({
    entries: state.entries,
    lastBackupAt,
    lastEntryAt,
    dismissedAt,
    intervalDays: BACKUP_REMINDER_DAYS
  });
  section.hidden = !show;
  if (show) {
    const textEl = $('#backupReminderText');
    if (textEl) {
      textEl.textContent = lastBackupAt
        ? "It's been over 14 days since your last backup, and you have new notes. Save a quick copy whenever you'd like."
        : 'You have new notes saved only in this browser. Download a quick backup anytime to keep a safe copy.';
    }
  }
}

function dismissBackupReminder() {
  try {
    localStorage.setItem(BACKUP_DISMISS_STORAGE, new Date().toISOString());
  } catch (_) {}
  renderBackupReminder();
}

function downloadBackup({ fromSettings = false } = {}) {
  const payload = { ...state, schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString() };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `lazlu-backup-${today()}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  try {
    localStorage.setItem(BACKUP_TS_STORAGE, new Date().toISOString());
    localStorage.removeItem(BACKUP_DISMISS_STORAGE);
  } catch (_) {}
  updateBackupInfo();
  renderBackupReminder();
  if (fromSettings) {
    const msg = $('#settingsMsg');
    if (msg) msg.textContent = 'Backup downloaded.';
  } else {
    showBanner('Backup file downloaded.');
  }
}

function saveState() {
  const result = persistStateToStorage(getBrowserStorage(), state, STORAGE_KEY);
  saveErrorMessage = result.ok ? null : result.reason;
  renderSaveWarning();
  updateBackupInfo();
  renderBackupReminder();
  return result.ok;
}

function cloneEntries(entries) {
  return entries.map((e) => ({ ...e }));
}

function cloneAreas(areas) {
  return areas.map((a) => ({ ...a, metric: a.metric ? { ...a.metric } : undefined }));
}

function cloneDailyMeta(meta) {
  const out = {};
  for (const [k, v] of Object.entries(meta || {})) {
    out[k] = { ...v };
  }
  return out;
}

function cloneReminders(reminders) {
  return (reminders || []).map((r) => ({ ...r }));
}

function takeUndoSnapshot() {
  return {
    entries: cloneEntries(state.entries),
    areas: cloneAreas(state.areas),
    ticks: { ...state.ticks },
    dailyMeta: cloneDailyMeta(state.dailyMeta),
    reminders: cloneReminders(state.reminders),
    remindersExpanded
  };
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
    return ['auto', 'trial', 'gemini', 'anthropic', 'local'].includes(val) ? val : 'auto';
  } catch (_) {
    return 'auto';
  }
}

function getActiveAiProvider() {
  return resolveActiveProvider({
    pref: getAiProvider(),
    geminiKey: getGeminiKey(),
    anthropicKey: getApiKey(),
    proxyEndpoint: getProxyEndpoint(),
    trialRemaining: getTrialRemaining()
  });
}

function getVoiceLang() {
  try { return localStorage.getItem(LANG_STORAGE) || navigator.language || 'en-US'; } catch (_) { return 'en-US'; }
}

function getEnergyForDate(d) {
  return state.dailyMeta?.[d]?.energy || null;
}

function setEnergyForDate(d, energy, { announce = false } = {}) {
  if (!state.dailyMeta || typeof state.dailyMeta !== 'object') state.dailyMeta = {};
  if (!energy) {
    delete state.dailyMeta[d];
  } else {
    state.dailyMeta[d] = { ...(state.dailyMeta[d] || {}), energy };
  }
  saveState();
  renderEnergyStrip();

  if (announce && energy === 'low') {
    playComfortSound();
    setAssistantUI('comfort', 'Resting counts too. Take today at a gentle pace — Lazlu is right here.');
  } else if (announce && energy === 'steady') {
    playSoftPop();
    setAssistantUI('idle', 'A calm, steady pace goes a long way.');
  } else if (announce && energy === 'high') {
    playWakeSound();
    setAssistantUI('joy', 'Lovely bright energy today! Enjoy it without rushing.');
  }
}

function formatDateHeading(dKey) {
  const t = today();
  if (dKey === t) return 'Today';
  if (dKey === shiftDateKey(t, -1)) return 'Yesterday';
  const d = parseDateKeyLocal(dKey);
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function formatFriendlyDateRef(dKey) {
  const t = today();
  if (dKey === t) return 'today';
  if (dKey === shiftDateKey(t, -1)) return 'yesterday';
  const d = parseDateKeyLocal(dKey);
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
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

let postLogCaptionTimer = null;

function clearPostLogReaction() {
  clearTimeout(postLogCaptionTimer);
  postLogCaptionTimer = null;
  const card = $('#assistantCard');
  if (card) {
    card.classList.remove('lazlu-post-log', 'lazlu-keep-caption');
  }
}

function triggerPostLogReaction() {
  const card = $('#assistantCard');
  if (!card) return;
  clearPostLogReaction();
  // Force reflow so rapid consecutive logs replay the 360° spin & caption cleanly
  void card.offsetWidth;
  card.classList.add('lazlu-post-log', 'lazlu-keep-caption');
  postLogCaptionTimer = setTimeout(() => {
    card.classList.remove('lazlu-keep-caption');
    if (card.dataset.state === 'idle') {
      card.classList.remove('lazlu-post-log');
    }
    postLogCaptionTimer = null;
  }, 2150);
}

function setAssistantUI(nextState, bubbleText, hintHtml = null) {
  assistantState = nextState;
  clearTimeout(doneResetTimer);
  clearPostLogReaction();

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
  orbBtn.setAttribute('aria-label', nextState === 'listening' ? 'Tap Lazlu to finish speaking' : 'Tap Lazlu to speak');

  if (bubbleText != null) bubble.textContent = bubbleText;

  if (nextState === 'listening') {
    hint.innerHTML = `<span class="sound-bars" aria-hidden="true"><i></i><i></i><i></i><i></i></span><span>Just talk. I send it by myself after a short pause.</span>`;
    listenControls.hidden = false;
    liveStage.hidden = false;
    tidyBar.hidden = true;
    sortedBtn.disabled = false;
  } else if (nextState === 'processing') {
    hint.textContent = 'Lazlu is zipping around and tucking everything in…';
    listenControls.hidden = true;
    liveStage.hidden = true;
    tidyBar.hidden = false;
    sortedBtn.disabled = true;
  } else if (nextState === 'blush') {
    hint.innerHTML = hintHtml || '<span>Lazlu is glowing and blushing! Tap Lazlu to chat or share your day.</span>';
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
    hint.innerHTML = hintHtml || '<span>Lazlu is sparkling with joy! Tap Lazlu anytime.</span>';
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
    hint.innerHTML = hintHtml || '<span>Lazlu is right here with you. Take it easy, friend.</span>';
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
    hint.innerHTML = hintHtml || '<span>Tap Lazlu anytime to keep chatting or log an activity.</span>';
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
    hint.innerHTML = hintHtml || '<span>Tap Lazlu anytime to add more or fix an entry.</span>';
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
      ? '<span>Tap <strong>Lazlu</strong> to chat or log your day — any language!</span>'
      : '<span>Type to Lazlu below to chat or log your day</span>');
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
  const trialRemaining = getTrialRemaining();
  const info = getProviderDisplayInfo(active, { trialRemaining });
  const pill = $('#aiModePill');
  if (pill) {
    pill.textContent = info.badge;
    pill.dataset.mode = active;
    pill.title = `${info.detail} — tap to configure`;
  }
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
  if (note) note.remove();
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
  if (assistantState === 'processing') return;
  silenceLumi();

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

/* ---------------- Sorting, Auto-Correction & Applying ---------------- */

function playMoodSound(mood) {
  if (mood === 'blush') playBlushSound();
  else if (mood === 'joy') playJoySound();
  else if (mood === 'comfort') playComfortSound();
  else playWakeSound();
}

// When Lazlu can't tell chat from an activity, ask instead of dropping the words.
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
    const dayEntries = state.entries.filter((e) => e.date === selectedDate);
    const ops = parseTranscriptLocal(text, state.areas, dayEntries, { activeDate: selectedDate, todayDate: today() });
    applyOperations(ops, { sourceTranscript: text });
  };
  no.onclick = () => box.remove();
  box.append(label, yes, no);
  $('#assistantBubble').after(box);
}

// A gentle reaction to sweet words: a copy of Lazlu drifts around the screen.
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

function showCompanionReply(reply, { mood = 'chat', lang = 'en', energy = null, aiFallbackWarning = null } = {}) {
  $('#saveOffer')?.remove();
  $('#say').value = '';
  $('#resumeMicBtn').hidden = true;
  if (SpeechRec) {
    $('#typeDrawer').hidden = true;
    $('#typeToggleBtn').textContent = '⌨️ Type instead';
  }
  if (energy) {
    setEnergyForDate(selectedDate, energy, { announce: false });
  }
  const uiState = energy === 'low'
    ? 'comfort'
    : (['blush', 'joy', 'comfort'].includes(mood) ? mood : 'chat');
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
    setAssistantUI('idle', 'Tell Lazlu a little about your day — or just say hi.');
    return;
  }

  const t = today();
  const activeDayEntries = state.entries.filter((e) => e.date === selectedDate);
  const activeProvider = getActiveAiProvider();
  const localIntent = detectCompanionIntent(cleanedText, state.areas, activeDayEntries);
  const detectedLang = localIntent?.lang || detectLanguage(cleanedText);
  const localEnergy = localIntent?.energy || inferEnergyLevel(cleanedText);

  // Instant gentle companion reaction in local mode whenever there is no real task intent
  if (activeProvider === 'local' && localIntent && localIntent.isCompanionOnly) {
    hideBanner();
    showCompanionReply(
      localIntent.unsure ? "I'm not sure if that's something to log." : localIntent.reply,
      { mood: localIntent.mood, lang: detectedLang, energy: localEnergy }
    );
    if (localIntent.unsure) offerToSave(cleanedText);
    return;
  }

  $('#say').value = cleanedText;
  $('#resumeMicBtn').hidden = true;
  hideBanner();
  playTidySound();
  setAssistantUI('processing', 'Gently tucking everything into place...');

  const minBeat = new Promise((resolve) => setTimeout(resolve, 480));

  let aiResp = null;
  let aiFallbackWarning = null;

  try {
    if (activeProvider !== 'local') {
      aiResp = await askLumiUnified({
        transcript: cleanedText,
        areas: state.areas,
        existingEntries: activeDayEntries,
        activeDate: selectedDate,
        todayDate: t,
        provider: activeProvider,
        geminiKey: getGeminiKey(),
        anthropicKey: getApiKey(),
        proxyEndpoint: getProxyEndpoint()
      });
    }
  } catch (err) {
    const label = activeProvider === 'gemini'
      ? 'Gemini AI'
      : activeProvider === 'anthropic'
        ? 'Claude AI'
        : 'Trial AI';
    aiFallbackWarning = err?.quotaExceeded
      ? 'Free Trial AI limit reached — add a free Gemini key in Settings or keep using Smart local mode.'
      : `${label} unavailable (${err.message || 'check Settings'}) — Lazlu handled it locally instead.`;
    updateModeTag();
  }

  await minBeat;
  updateModeTag();

  const resolvedEnergy = aiResp?.energy || localEnergy || null;
  const aiReminders = Array.isArray(aiResp?.reminders) ? aiResp.reminders : [];

  // AI companion mode returned pure chat/affection/empathy with no tracker ops or reminders
  if (aiResp && !aiResp.operations.length && !aiReminders.length && aiResp.reply) {
    showCompanionReply(aiResp.reply, {
      mood: aiResp.mood || (resolvedEnergy === 'low' ? 'comfort' : 'chat'),
      lang: aiResp.lang || detectedLang,
      energy: resolvedEnergy
    });
    return;
  }

  // Fallback to local companion intent if AI failed on a non-task message
  if (!aiResp && localIntent && localIntent.isCompanionOnly) {
    showCompanionReply(
      localIntent.unsure ? "I'm not sure if that's something to log." : localIntent.reply,
      {
        mood: localIntent.mood,
        lang: detectedLang,
        energy: resolvedEnergy,
        aiFallbackWarning
      }
    );
    if (localIntent.unsure) offerToSave(cleanedText);
    return;
  }

  const localRem = aiResp
    ? { reminders: [], remainingTranscript: cleanedText }
    : extractRemindersLocal(cleanedText, { todayDate: t });
  const remindersToAdd = aiResp ? aiReminders : localRem.reminders;
  let localHabitText = '';
  if (!aiResp && localRem.remainingTranscript) {
    const cleanedHabit = localIntent
      ? extractTaskPortion(localRem.remainingTranscript, state.areas, activeDayEntries)
      : localRem.remainingTranscript;
    if (cleanedHabit && (!localRem.reminders.length || hasTaskIntent(cleanedHabit, state.areas, activeDayEntries))) {
      localHabitText = cleanedHabit;
    }
  }
  const ops = aiResp
    ? aiResp.operations
    : (localHabitText
        ? parseTranscriptLocal(localHabitText, state.areas, activeDayEntries, { activeDate: selectedDate, todayDate: t })
        : []);

  if (!ops.length && !remindersToAdd.length) {
    showCompanionReply(
      localIntent?.reply || "Lazlu is right here listening. Tell me anything you did whenever you're ready.",
      { mood: localIntent?.mood || 'chat', lang: detectedLang, energy: resolvedEnergy, aiFallbackWarning }
    );
    return;
  }

  applyOperations(ops, {
    sourceTranscript: localHabitText || cleanedText,
    aiFallbackWarning,
    companionReply: aiResp?.reply || localIntent?.reply || null,
    companionReplyFromAi: Boolean(aiResp?.reply),
    remindersAugmented: Boolean(aiResp?.remindersAugmented),
    companionMood: aiResp?.mood || localIntent?.mood || (resolvedEnergy === 'low' ? 'comfort' : 'happy'),
    replyLang: aiResp?.lang || detectedLang,
    inferredEnergy: resolvedEnergy,
    aiSuggestedAreas: aiResp?.suggestedAreas || [],
    remindersToAdd
  });
}

function applyOperations(ops, {
  sourceTranscript = '',
  aiFallbackWarning = null,
  companionReply = null,
  companionReplyFromAi = false,
  remindersAugmented = false,
  companionMood = 'happy',
  replyLang = 'en',
  inferredEnergy = null,
  aiSuggestedAreas = [],
  remindersToAdd = []
} = {}) {
  const wasColdStart = state.areas.length === 0;
  undoSnapshot = takeUndoSnapshot();

  recentlyUpdatedIds = new Set();
  recentlyLandedAreaIds = new Set();
  const areaById = new Map(state.areas.map((a) => [a.id, a]));
  let addedCount = 0;
  let updatedCount = 0;
  let deletedCount = 0;
  let inboxCount = 0;
  const routedDates = new Set();
  const highlights = [];

  for (const op of ops) {
    const opDate = op.date || selectedDate;
    routedDates.add(opDate);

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
        if (op.metricValue != null) {
          target.metricValue = op.metricValue;
          target.metricUnit = op.metricUnit || target.metricUnit;
        }
        if (op.kg != null) {
          target.kg = op.kg;
          if (target.metricValue == null) {
            target.metricValue = op.kg;
            target.metricUnit = 'kg';
          }
        }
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
    const areaObj = areaById.get(areaId);
    let metricValue = op.metricValue ?? op.kg ?? null;
    let metricUnit = op.metricUnit ?? (op.kg != null ? 'kg' : null);
    if (metricValue == null && op.min != null && areaObj?.metric?.enabled && normalizeUnit(areaObj.metric.unit) === 'min') {
      metricValue = op.min;
      metricUnit = areaObj.metric.unit;
    }
    const kgVal = op.kg ?? (metricValue != null && normalizeUnit(metricUnit) === 'kg' ? metricValue : null);

    state.entries.push({
      id,
      date: opDate,
      areaId,
      text: op.text,
      min: op.min ?? null,
      kg: kgVal,
      metricValue,
      metricUnit: metricValue != null ? (metricUnit || areaObj?.metric?.unit || null) : null,
      suggestedAreaName: areaId === INBOX_ID ? (op.suggestedAreaName || suggestAreaName(op.text)) : null,
      updatedAt: null
    });
    recentlyLandedAreaIds.add(areaId);
    addedCount++;
    if (areaId === INBOX_ID) inboxCount++;
  }

  // Save gentle reminders (Today or Tomorrow) without logging them as completed habits
  if (!Array.isArray(state.reminders)) state.reminders = [];
  const addedReminders = [];
  const todayKeyNow = today();
  const tomorrowKeyNow = shiftDateKey(todayKeyNow, 1);
  for (const rem of remindersToAdd || []) {
    const cleanText = String(rem?.text || '').trim().slice(0, 140);
    if (!cleanText) continue;
    const remDate = /^\d{4}-\d{2}-\d{2}$/.test(String(rem?.date || '')) ? String(rem.date) : todayKeyNow;
    const dup = state.reminders.find(
      (r) => r.status !== 'done' && r.date === remDate && r.text.toLowerCase() === cleanText.toLowerCase()
    );
    if (dup) continue;
    const item = {
      id: makeId('rem'),
      text: cleanText,
      date: remDate,
      status: 'open',
      createdAt: new Date().toISOString()
    };
    state.reminders.push(item);
    addedReminders.push(item);
  }

  if (addedReminders.length > 0) {
    remindersExpanded = true;
  }

  // Apply inferred daily energy quietly to the primary logged date
  const primaryDate = [...routedDates][0] || selectedDate;
  if (inferredEnergy) {
    if (!state.dailyMeta || typeof state.dailyMeta !== 'object') state.dailyMeta = {};
    state.dailyMeta[primaryDate] = { ...(state.dailyMeta[primaryDate] || {}), energy: inferredEnergy };
  }

  // Zero-friction cold-start: suggest 2-4 clean focus areas right after first voice/text log
  if (wasColdStart && addedCount > 0) {
    const rawSuggestions = aiSuggestedAreas.length >= 2
      ? aiSuggestedAreas
      : suggestAreasFromTranscript(sourceTranscript, ops);
    pendingSuggestedAreas = rawSuggestions.map((s) => ({ ...s, selected: true }));
  }

  $('#saveOffer')?.remove();
  if (companionMood === 'blush') flyLumi();
  if (addedCount > 0 || updatedCount > 0) markEntryActivity();
  saveState();
  $('#say').value = '';
  if (SpeechRec) {
    $('#typeDrawer').hidden = true;
    $('#typeToggleBtn').textContent = '⌨️ Type instead';
  }
  render();

  // Gently note if entries were routed to a past date (e.g. "yesterday")
  const otherDates = [...routedDates].filter((d) => d !== selectedDate);
  const dateConfirmTxt = otherDates.length === 1
    ? ` for ${formatFriendlyDateRef(otherDates[0])}`
    : (otherDates.length > 1 ? ` across ${routedDates.size} days` : '');

  const summaryParts = [];
  if (updatedCount) summaryParts.push(highlights.filter((h) => h.startsWith('updated')).join(', '));
  if (addedCount - inboxCount > 0) summaryParts.push(`tucked ${addedCount - inboxCount} ${addedCount - inboxCount === 1 ? 'note' : 'notes'} in${dateConfirmTxt}`);
  if (inboxCount) summaryParts.push(`saved ${inboxCount} ${inboxCount === 1 ? 'item' : 'items'}${dateConfirmTxt} to Other / Inbox`);
  if (deletedCount) summaryParts.push(`removed ${deletedCount}`);
  if (addedReminders.length === 1) {
    const r = addedReminders[0];
    const when = r.date === tomorrowKeyNow ? 'tomorrow' : (r.date === todayKeyNow ? 'today' : formatFriendlyDateRef(r.date));
    summaryParts.push(`added "${r.text}" to Remind me for ${when}`);
  } else if (addedReminders.length > 1) {
    summaryParts.push(`added ${addedReminders.length} items to Remind me`);
  }

  const summaryText = summaryParts.length
    ? `Saved! Lazlu ${summaryParts.join('; ')}.`
    : 'Saved gently.';

  const formatReminderConfirm = () => {
    if (addedReminders.length === 1) {
      const r = addedReminders[0];
      const when = r.date === tomorrowKeyNow ? 'tomorrow' : (r.date === todayKeyNow ? 'today' : formatFriendlyDateRef(r.date));
      return `I'll keep "${r.text}" in Remind me for ${when}.`;
    }
    return `I saved ${addedReminders.length} gentle reminders in Remind me for you.`;
  };

  let bubbleMessage = companionReply || summaryText;
  if (!companionReply && addedReminders.length) {
    if (!addedCount && !updatedCount && !deletedCount) {
      bubbleMessage = `Got it — ${formatReminderConfirm()}`;
    } else {
      bubbleMessage = `Logged${dateConfirmTxt}! ${formatReminderConfirm()}`;
    }
  } else if (companionReply && addedReminders.length && (!companionReplyFromAi || remindersAugmented)) {
    const firstText = addedReminders[0].text.toLowerCase();
    const mentionsRem = /remind|напомн|recordat|erinner|rappel|herinner|ricord|еске/i.test(companionReply)
      || companionReply.toLowerCase().includes(firstText);
    if (!mentionsRem) {
      bubbleMessage = `${companionReply} ${formatReminderConfirm()}`;
    }
  } else if (!companionReply && wasColdStart && pendingSuggestedAreas.length) {
    bubbleMessage = `Logged${dateConfirmTxt}! I also suggested a few focus areas below if you'd like to keep them.`;
  } else if (!companionReply && otherDates.length === 1) {
    bubbleMessage = `Tucked into ${formatFriendlyDateRef(otherDates[0])} — showing up counts.`;
  } else if (!companionReply && inferredEnergy === 'low') {
    bubbleMessage = 'Got it saved for you. Small steps count on low-energy days — rest whenever you need.';
  }

  const finalState = inferredEnergy === 'low'
    ? 'comfort'
    : (['blush', 'joy', 'comfort'].includes(companionMood) ? companionMood : 'done');

  if (finalState === 'done') playSortedChime();
  else playMoodSound(finalState);

  setAssistantUI(finalState, bubbleMessage);
  if (addedCount > 0 || updatedCount > 0 || addedReminders.length > 0) {
    triggerPostLogReaction();
  }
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
  state.dailyMeta = cloneDailyMeta(undoSnapshot.dailyMeta);
  state.reminders = cloneReminders(undoSnapshot.reminders);
  remindersExpanded = Boolean(undoSnapshot.remindersExpanded);
  undoSnapshot = null;
  pendingSuggestedAreas = [];
  recentlyUpdatedIds = new Set();
  recentlyLandedAreaIds = new Set();
  saveState();
  render();
  hideBanner();
  setAssistantUI('idle', 'Undone — everything is right back where it was.');
}

/* ---------------- Stats Helpers (Calm Weekly Rhythm — No Guilt Streaks) ---------------- */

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

function weekText(areaId, refDateKey = selectedDate) {
  const refDate = parseDateKeyLocal(refDateKey);
  const monKey = dateKey(mondayOf(refDate));
  const endKey = dateKey(addDays(mondayOf(refDate), 6));
  const s = areaStats(areaId, monKey, endKey);
  if (s.min) return `${formatMin(s.min)} this week`;
  return `${s.days} ${s.days === 1 ? 'day' : 'days'} this week`;
}

function last7Short(areaId) {
  const s = areaStats(areaId, dateKey(addDays(new Date(), -6)), today());
  return s.min ? formatMin(s.min) : `${s.days}d`;
}

function computeWeeklyActiveDays() {
  if (!state.areas.length) return 0;
  const mon = mondayOf(new Date());
  let count = 0;
  for (let i = 0; i < 7; i++) {
    const dk = dateKey(addDays(mon, i));
    if (dk > today()) break;
    if (state.areas.some((a) => isDoneOn(dk, a.id))) count++;
  }
  return count;
}

/* ---------------- Rendering ---------------- */

function areaOptionsHtml(selectedId) {
  const opts = state.areas.map(
    (a) => `<option value="${esc(a.id)}"${a.id === selectedId ? ' selected' : ''}>${a.icon} ${esc(a.name)}</option>`
  );
  opts.push(`<option value="${INBOX_ID}"${selectedId === INBOX_ID ? ' selected' : ''}>📥 Other / Inbox</option>`);
  return opts.join('');
}

function renderEntryMetricBadge(entry, area) {
  const mv = entry.metricValue ?? entry.kg ?? null;
  const mu = entry.metricUnit ?? (entry.kg != null ? 'kg' : (area?.metric?.enabled ? area.metric.unit : null));
  const parts = [];
  if (entry.min) parts.push(`· ${esc(formatMin(entry.min))}`);
  if (mv != null && (!entry.min || normalizeUnit(mu) !== 'min')) {
    parts.push(`· ${esc(formatMetricShort(mv, mu))}`);
  }
  return parts.map((p) => `<span>${p}</span>`).join('');
}

function renderSparklineSvg(area) {
  if (!area?.metric?.enabled) return '';
  const ref = parseDateKeyLocal(selectedDate);
  const pts = [];
  for (let i = 13; i >= 0; i--) {
    const dk = dateKey(addDays(ref, -i));
    const v = areaMetricOnDate(area, state.entries, dk);
    if (v != null) pts.push(v);
  }
  if (pts.length < 2) return '';
  const minV = Math.min(...pts);
  const maxV = Math.max(...pts);
  const span = maxV - minV || 1;
  const w = 56;
  const h = 18;
  const coords = pts.map((v, idx) => {
    const x = pts.length === 1 ? w / 2 : (idx / (pts.length - 1)) * (w - 4) + 2;
    const y = h - 2 - ((v - minV) / span) * (h - 5);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const lastCoord = coords[coords.length - 1].split(',');
  return `<svg class="area-sparkline" viewBox="0 0 ${w} ${h}" aria-hidden="true">
    <polyline fill="none" stroke="${safeColor(area.color)}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" opacity="0.85" points="${coords.join(' ')}"/>
    <circle cx="${lastCoord[0]}" cy="${lastCoord[1]}" r="2.2" fill="${safeColor(area.color)}"/>
  </svg>`;
}

function renderEntryRow(entry, { showDate = false } = {}) {
  const area = state.areas.find((a) => a.id === entry.areaId);
  const icon = area ? area.icon : '📥';
  const areaName = area ? area.name : 'Other / Inbox';
  const isUpdated = recentlyUpdatedIds.has(entry.id);

  if (editingEntryId === entry.id) {
    const metricUnit = area?.metric?.enabled ? area.metric.unit : (entry.metricUnit || (entry.kg != null ? 'kg' : ''));
    const showMetricInput = Boolean(metricUnit && normalizeUnit(metricUnit) !== 'min');
    const curMetricVal = entry.metricValue ?? entry.kg ?? '';
    return `<li class="log-item" data-entry-id="${esc(entry.id)}">
      <form class="inline-edit" data-edit-form="${esc(entry.id)}">
        <select name="areaId" aria-label="Focus area">${areaOptionsHtml(entry.areaId)}</select>
        <input name="text" value="${esc(entry.text)}" required aria-label="Activity description" style="flex: 1 1 180px;">
        <input name="min" type="number" min="0" inputmode="numeric" value="${entry.min ?? ''}" placeholder="Min" aria-label="Minutes" style="width: 82px;">
        ${showMetricInput ? `<input name="metricValue" type="number" step="any" min="0" inputmode="decimal" value="${curMetricVal}" placeholder="${esc(metricUnit)}" aria-label="${esc(metricUnit)}" style="width: 90px;"><input type="hidden" name="metricUnit" value="${esc(metricUnit)}">` : ''}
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
        <span>${showDate ? esc(formatFriendlyDateRef(entry.date)) : esc(areaName)}</span>
        ${renderEntryMetricBadge(entry, area)}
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
            <span>${esc(formatDateHeading(entry.date))}</span>
            ${renderEntryMetricBadge(entry, null)}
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

function renderDateSwitcher() {
  const t = today();
  if (selectedDate > t) selectedDate = t;
  const label = $('#dateLabel');
  if (label) label.textContent = formatDateHeading(selectedDate);
  const picker = $('#datePickerInput');
  if (picker) {
    picker.max = t;
    picker.value = selectedDate;
  }
  const nextBtn = $('#nextDayBtn');
  if (nextBtn) nextBtn.disabled = selectedDate >= t;
  const jumpBtn = $('#jumpTodayBtn');
  if (jumpBtn) jumpBtn.hidden = selectedDate === t;
}

function renderEnergyStrip() {
  const cur = getEnergyForDate(selectedDate);
  document.querySelectorAll('#energyStrip .energy-pill').forEach((btn) => {
    btn.setAttribute('aria-pressed', btn.dataset.energy === cur ? 'true' : 'false');
  });
}

function renderSuggestedAreas() {
  const card = $('#suggestedAreasCard');
  if (!card) return;
  if (!pendingSuggestedAreas.length || state.areas.length > 0) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  $('#suggestedChips').innerHTML = pendingSuggestedAreas.map((s, idx) => {
    const meta = s.metric?.enabled && s.metric.unit
      ? ` · ${s.metric.unit}`
      : (s.goalDays ? ` · ${s.goalDays}d/wk` : '');
    return `<button type="button" class="suggested-chip${s.selected ? ' selected' : ''}" data-toggle-suggested="${idx}" aria-pressed="${s.selected ? 'true' : 'false'}">
      <span>${s.selected ? '✓' : '+'}</span>
      <span>${s.icon} ${esc(s.name)}</span>
      ${meta ? `<span class="suggested-chip-meta">${esc(meta)}</span>` : ''}
    </button>`;
  }).join('');
}

function renderStarterPacks() {
  const grid = $('#starterPacksGrid');
  if (!grid) return;
  grid.innerHTML = STARTER_PACKS.map((pack) => `
    <button type="button" class="starter-pack-card" data-starter-pack="${esc(pack.id)}">
      <span class="starter-pack-icon" aria-hidden="true">${pack.icon}</span>
      <span class="starter-pack-title">${esc(pack.title)}</span>
      <span class="starter-pack-desc">${esc(pack.tagline)}</span>
    </button>
  `).join('');
}

function renderViewVisibility() {
  const isInsights = activeView === 'insights';
  $('#todayView').hidden = isInsights;
  $('#insightsView').hidden = !isInsights;
  const dateRow = $('#dateBarRow');
  if (dateRow) dateRow.hidden = isInsights;
  const insightsBtn = $('#insightsBtn');
  if (insightsBtn) {
    insightsBtn.classList.toggle('active', isInsights);
    insightsBtn.setAttribute('aria-pressed', isInsights ? 'true' : 'false');
    insightsBtn.title = isInsights ? 'Back to Today' : 'Insights & history';
  }
}

let remindersExpanded = false;

function renderReminders() {
  const section = $('#remindSection');
  if (!section) return;
  const t = today();
  const { todayItems, tomorrowItems, allActive } = getActiveRemindersForView(state.reminders, t);
  const hasAny = allActive.length > 0;

  section.classList.toggle('is-empty', !hasAny);

  const summary = $('#remindSummary');
  const count = $('#remindCount');
  const chevron = $('#remindChevron');
  const toggleBtn = $('#remindToggleBtn');
  const body = $('#remindBody');
  const list = $('#remindList');

  if (!hasAny) {
    remindersExpanded = false;
    summary.textContent = 'Remind me';
    count.hidden = true;
    chevron.hidden = true;
    toggleBtn.setAttribute('aria-expanded', 'false');
    body.hidden = true;
    list.innerHTML = '';
    return;
  }

  const topItem = todayItems[0] || tomorrowItems[0];
  summary.textContent = todayItems.length ? topItem.text : `Tomorrow · ${topItem.text}`;
  count.textContent = String(allActive.length);
  count.hidden = false;
  chevron.hidden = false;
  toggleBtn.setAttribute('aria-expanded', remindersExpanded ? 'true' : 'false');
  body.hidden = !remindersExpanded;

  list.innerHTML = allActive.map((r) => {
    const tagHtml = r.rolloverLabel
      ? `<span class="remind-item-tag">${esc(r.rolloverLabel)}</span>`
      : '';
    return `<li class="remind-item" data-rem-id="${esc(r.id)}">
      <div class="remind-item-main">
        <span class="remind-item-text">${esc(r.text)}</span>
        ${tagHtml}
      </div>
      <div class="remind-item-actions">
        <button class="remind-act done" type="button" data-rem-done="${esc(r.id)}" aria-label="Done: ${esc(r.text)}" title="Done">✓</button>
        <button class="remind-act tomorrow" type="button" data-rem-tomorrow="${esc(r.id)}" aria-label="Move to tomorrow: ${esc(r.text)}" title="Tomorrow">→</button>
        <button class="remind-act drop" type="button" data-rem-drop="${esc(r.id)}" aria-label="Let go: ${esc(r.text)}" title="Let go">✕</button>
      </div>
    </li>`;
  }).join('');
}

function renderHome() {
  const loc = userLocale();
  const t = today();
  const activeDay = selectedDate;
  const isViewingToday = activeDay === t;

  renderDateSwitcher();
  renderEnergyStrip();
  renderViewVisibility();
  renderBackupReminder();
  renderReminders();

  // Calm weekly rhythm indicator (no punishing daily streaks)
  const weeklyDays = computeWeeklyActiveDays();
  const rhythmChip = $('#rhythmChip');
  if (rhythmChip) {
    if (state.areas.length && weeklyDays > 0) {
      rhythmChip.textContent = weeklyDays >= 3
        ? `🌿 Steady week · ${weeklyDays}/7 days`
        : `🌿 ${weeklyDays} active ${weeklyDays === 1 ? 'day' : 'days'} this week`;
      rhythmChip.hidden = false;
    } else {
      rhythmChip.hidden = true;
    }
  }

  renderSuggestedAreas();

  const hasAreas = state.areas.length > 0;
  $('#areasEmpty').hidden = hasAreas;
  $('#areasProgress').hidden = !hasAreas;
  const countMeta = $('#areasCountMeta');

  if (!hasAreas) {
    if (countMeta) countMeta.hidden = true;
    renderStarterPacks();
    $('#areasGrid').innerHTML = '';
  } else {
    const doneCount = state.areas.filter((a) => isDoneOn(activeDay, a.id)).length;
    if (countMeta) {
      countMeta.textContent = `${doneCount}/${state.areas.length} active`;
      countMeta.hidden = false;
    }
    $('#areasProgress').textContent = `${doneCount} of ${state.areas.length} focus ${state.areas.length === 1 ? 'area' : 'areas'} active ${formatFriendlyDateRef(activeDay)} · tap any tile for details`;

    const formatTileNumeric = (val, unit) => {
      if (val == null || !Number.isFinite(Number(val))) return '';
      if (normalizeUnit(unit) === 'min') {
        const m = Math.round(Number(val));
        return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? `${m % 60}m` : ''}` : `${m}m`;
      }
      return formatNumberCompact(val);
    };

    const tilesHtml = state.areas.map((a) => {
      const done = isDoneOn(activeDay, a.id);
      const dayMetricVal = a.metric?.enabled ? areaMetricOnDate(a, state.entries, activeDay) : null;
      const tileVal = dayMetricVal != null ? formatTileNumeric(dayMetricVal, a.metric.unit) : '';
      const landed = recentlyLandedAreaIds.has(a.id);

      const ariaStatus = dayMetricVal != null && a.metric?.enabled
        ? `${formatMetricShort(dayMetricVal, a.metric.unit)} logged`
        : (done ? `active ${formatFriendlyDateRef(activeDay)}` : 'tap to open');

      return `<button
        class="area-tile${done ? ' done' : ''}${tileVal ? ' has-val' : ''}${landed ? ' lumi-landed' : ''}"
        type="button"
        style="--c: ${safeColor(a.color)}"
        data-open-area="${esc(a.id)}"
        title="${esc(a.name)}"
        aria-label="${esc(`${a.name} — ${ariaStatus}`)}"
      >
        ${tileVal ? `<span class="area-tile-val">${esc(tileVal)}</span>` : ''}
        ${done ? '<span class="area-tile-check" aria-hidden="true">✓</span>' : ''}
        <span class="area-tile-icon" aria-hidden="true">${a.icon}</span>
        <span class="area-tile-name">${esc(a.name)}</span>
      </button>`;
    }).join('');

    const addTileHtml = `<button
      class="area-tile area-tile-add"
      type="button"
      data-add-area="true"
      title="New focus area"
      aria-label="New focus area"
    ><span class="area-tile-plus" aria-hidden="true">+</span></button>`;

    $('#areasGrid').innerHTML = tilesHtml + addTileHtml;
  }

  // Other / Inbox
  renderInbox();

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

  const useMetric = Boolean(area.metric?.enabled && area.metric.unit);
  const perDay = days.map((d) => {
    const dk = dateKey(d);
    const st = areaStats(area.id, dk, dk);
    const mv = useMetric ? areaMetricOnDate(area, state.entries, dk) : null;
    return { ...st, metricVal: mv };
  });
  const useMin = !useMetric && perDay.some((p) => p.min > 0);
  const vals = perDay.map((p) => (useMetric ? (p.metricVal || 0) : (useMin ? p.min : p.count)));
  const maxVal = Math.max(1, ...vals);

  const barsHtml = days.map((d, i) => {
    const v = vals[i];
    const barLabel = !v
      ? ''
      : (useMetric ? formatNumberCompact(v) : (useMin ? formatMin(v) : String(v)));
    return `
      <div class="bar">
        <b>${esc(barLabel)}</b>
        <i style="height: ${Math.round((v / maxVal) * 70)}px"></i>
        <span>${esc(d.toLocaleDateString(loc, { weekday: 'narrow' }))}</span>
      </div>
    `;
  }).join('');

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

  let metricCard = '';
  if (useMetric) {
    const metricEntries = state.entries
      .filter((e) => e.areaId === area.id && entryMetricValueForArea(e, area) != null)
      .sort((a, b) => (a.date < b.date ? -1 : 1));
    if (metricEntries.length) {
      if (area.metric.mode === 'latest') {
        const first = entryMetricValueForArea(metricEntries[0], area);
        const latest = entryMetricValueForArea(metricEntries[metricEntries.length - 1], area);
        const diff = latest - first;
        metricCard = `<div class="stat-tile" style="margin-top: 10px;">
          <b>${esc(formatMetricShort(latest, area.metric.unit))}</b>
          <span>latest logged${metricEntries.length > 1 ? ` · ${diff > 0 ? '+' : ''}${diff.toFixed(1)} ${esc(area.metric.unit)} since ${esc(metricEntries[0].date)}` : ''}</span>
        </div>`;
      } else {
        const weekTotal = state.entries
          .filter((e) => e.areaId === area.id && e.date >= dateKey(m0) && e.date <= t)
          .reduce((s, e) => s + (entryMetricValueForArea(e, area) || 0), 0);
        const targetTxt = area.metric.target ? ` · daily target ${formatNumberCompact(area.metric.target)} ${area.metric.unit}` : '';
        metricCard = `<div class="stat-tile" style="margin-top: 10px;">
          <b>${esc(formatMetricShort(weekTotal, area.metric.unit))}</b>
          <span>logged this week${esc(targetTxt)}</span>
        </div>`;
      }
    }
  }

  const recent = state.entries
    .filter((e) => e.areaId === area.id)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 12);

  const showCustomMetricInput = useMetric && normalizeUnit(area.metric.unit) !== 'min';

  $('#detail').innerHTML = `
    <div class="detail-topbar">
      <button class="btn sm" id="detailBack" type="button">← Back</button>
      <div class="detail-topbar-actions">
        <button class="btn sm" id="detailEditTop" type="button" aria-label="Edit focus area">✏️ Edit</button>
        <button class="btn sm danger" id="detailDeleteTop" type="button">Remove area</button>
      </div>
    </div>
    <h1 style="margin-top: 14px;">${area.icon} ${esc(area.name)}</h1>
    ${area.description ? `<div class="sub" style="margin-top: 4px;">Keywords: ${esc(area.description)}</div>` : ''}

    <div class="stat-grid">
      <div class="stat-tile"><b>${tw.min ? esc(formatMin(tw.min)) : '–'}</b><span>this week</span></div>
      <div class="stat-tile"><b>${tw.days}${area.goalDays ? `/${area.goalDays}` : '/7'}</b><span>${area.goalDays ? 'weekly goal' : 'days active'}</span></div>
      <div class="stat-tile"><b>${tw.count}</b><span>entries</span></div>
    </div>
    <div class="sub">Last week: ${lw.min ? esc(formatMin(lw.min)) : 'resting week'}, ${lw.days} active ${lw.days === 1 ? 'day' : 'days'}.</div>
    ${metricCard}

    <div class="sec-head"><h2>Last 7 days${useMetric ? ` (${esc(area.metric.unit)})` : ''}</h2></div>
    <div class="card-box"><div class="bars" style="--c: ${safeColor(area.color)}">${barsHtml}</div></div>

    <div class="sec-head"><h2>Week by week</h2></div>
    <div class="card-box"><table>${weeksHtml}</table></div>

    <div class="sec-head"><h2>Add note for ${esc(formatFriendlyDateRef(selectedDate))}</h2></div>
    <form class="form-row" id="detailAddForm">
      <input class="field" id="detailText" placeholder="What did you do?" style="flex: 1 1 100%;">
      <input class="field" id="detailMin" type="number" min="0" inputmode="numeric" placeholder="Minutes" style="width: 108px;">
      ${showCustomMetricInput ? `<input class="field" id="detailMetricVal" type="number" step="any" min="0" inputmode="decimal" placeholder="${esc(area.metric.unit)}" style="width: 116px;">` : ''}
      <button class="btn pri sm" type="submit">Add</button>
    </form>

    <div class="sec-head"><h2>Recent notes</h2></div>
    <ul class="log-list" id="detailLogList">
      ${recent.length ? recent.map((e) => renderEntryRow(e, { showDate: true })).join('') : `<li class="log-item"><span class="sub">No notes here yet — showing up counts whenever you're ready.</span></li>`}
    </ul>

    <div class="sec-head"><h2>Edit focus area</h2></div>
    <form class="card-box" id="detailEditAreaForm">
      <div class="form-row" style="margin-bottom: 10px;">
        <input class="field" id="editAreaIcon" value="${esc(area.icon)}" maxlength="14" style="width: 60px; text-align: center; font-size: 18px;" aria-label="Icon">
        <button class="btn sm" id="detailIconPickerToggle" type="button" aria-expanded="false" aria-controls="detailIconPicker">Icons ▾</button>
        <input class="field" id="editAreaName" value="${esc(area.name)}" maxlength="40" required style="flex: 1;" aria-label="Name">
        <input class="field" id="editAreaColor" type="color" value="${safeColor(area.color)}" style="width: 50px; padding: 3px;" aria-label="Colour">
      </div>
      <div class="emoji-picker-scroll detail-icon-picker" id="detailIconPicker" hidden role="group" aria-label="Choose focus area icon">
        ${renderIconPickerMarkup(area.icon, 'data-detail-pick-emoji')}
      </div>
      <div class="form-row" style="margin-bottom: 10px;">
        <input class="field" id="editAreaDesc" value="${esc(area.description || '')}" maxlength="160" placeholder="Keywords for sorting (optional)" style="flex: 1;">
        <input class="field" id="editAreaGoal" type="number" min="0" max="7" value="${area.goalDays || 0}" style="width: 72px;" aria-label="Weekly goal days" title="Goal days per week">
      </div>
      <div class="metric-config-box" style="margin-bottom: 12px;">
        <label class="check-row" style="font-weight: 600;">
          <input id="editAreaMetricToggle" type="checkbox"${area.metric?.enabled ? ' checked' : ''}>
          <span>Track a number</span>
        </label>
        <div class="metric-fields" id="editAreaMetricFields"${area.metric?.enabled ? '' : ' hidden'}>
          <div class="form-row" style="gap: 8px;">
            <input class="field" id="editAreaMetricUnit" value="${esc(area.metric?.unit || '')}" maxlength="18" placeholder="Unit (kg, min, km, pages…)" style="flex: 1 1 110px;">
            <select class="field" id="editAreaMetricMode" style="flex: 1 1 130px;">
              <option value="sum"${area.metric?.mode !== 'latest' ? ' selected' : ''}>Daily total</option>
              <option value="latest"${area.metric?.mode === 'latest' ? ' selected' : ''}>Latest value</option>
            </select>
            <input class="field" id="editAreaMetricTarget" type="number" step="any" min="0" value="${area.metric?.target ?? ''}" placeholder="Target" style="width: 90px;">
          </div>
        </div>
      </div>
      <div class="form-row" style="justify-content: flex-end;">
        <button class="btn pri sm" type="submit">Save changes</button>
      </div>
    </form>
  `;
}

let weeklyRecapText = null;
let weeklyRecapSource = null;
let weeklyRecapLoading = false;

function renderInsights() {
  renderInsightsView($('#insightsView'), state, {
    todayKey: today(),
    locale: userLocale(),
    recapText: weeklyRecapText,
    recapLoading: weeklyRecapLoading,
    recapSource: weeklyRecapSource
  });
}

async function handleWeeklyRecap() {
  if (weeklyRecapLoading) return;
  const stats = buildWeeklyRecapStats(state, today(), userLocale());
  const activeProvider = getActiveAiProvider();

  weeklyRecapLoading = true;
  playTidySound();
  renderInsights();

  let aiText = null;
  if (activeProvider !== 'local') {
    aiText = await generateWeeklyRecapWithAI({
      summaryContext: stats.summaryContext,
      provider: activeProvider,
      geminiKey: getGeminiKey(),
      anthropicKey: getApiKey(),
      proxyEndpoint: getProxyEndpoint()
    });
    updateModeTag();
  }

  weeklyRecapLoading = false;
  if (aiText) {
    weeklyRecapText = aiText;
    weeklyRecapSource = getProviderDisplayInfo(activeProvider, { trialRemaining: getTrialRemaining() }).badge;
  } else {
    weeklyRecapText = composeLocalWeeklyRecap(stats);
    weeklyRecapSource = '⚡ Smart local recap';
  }
  playSortedChime();
  renderInsights();
}

function render() {
  renderHome();
  if (activeView === 'insights') renderInsights();
  if (openAreaId) renderDetail();
}

function pushUiHistory(stateObj) {
  try {
    history.pushState(stateObj, '');
  } catch (_) {}
}

function openDetail(areaId, { fromPopstate = false } = {}) {
  openAreaId = areaId;
  editingEntryId = null;
  document.body.classList.add('det');
  window.scrollTo(0, 0);
  if (!fromPopstate && !(history.state?.lumiView === 'detail' && history.state?.detail === areaId)) {
    pushUiHistory({ lumiView: 'detail', detail: areaId });
  }
  renderDetail();
}

function closeDetail({ fromPopstate = false } = {}) {
  const wasOpen = Boolean(openAreaId);
  openAreaId = null;
  editingEntryId = null;
  activeView = 'today';
  document.body.classList.remove('det');
  window.scrollTo(0, 0);
  renderHome();
  if (wasOpen && !fromPopstate && history.state?.lumiView === 'detail') {
    try { history.back(); } catch (_) {}
  }
}

/* ---------------- Create / Edit Focus Area Modal & Onboarding ---------------- */

let selectedColor = PALETTE[0];
let editingAreaId = null;

function syncUnitPresetChips() {
  const val = normalizeUnit($('#newAreaMetricUnit').value);
  document.querySelectorAll('#unitPresetRow .unit-chip').forEach((btn) => {
    btn.classList.toggle('sel', btn.dataset.unitPreset === val);
  });
}

function openAreaModal(arg = '') {
  const opts = typeof arg === 'object' && arg !== null ? arg : { prefillName: String(arg || '') };
  const area = opts.areaId ? state.areas.find((a) => a.id === opts.areaId) : null;
  const modal = $('#areaModal');

  if (area) {
    editingAreaId = area.id;
    selectedColor = safeColor(area.color);
    $('#areaModalTitle').textContent = 'Edit focus area';
    $('#areaModalSubmitBtn').textContent = 'Save changes';
    $('#newAreaName').value = area.name;
    $('#newAreaIcon').value = safeIcon(area.icon);
    $('#newAreaDesc').value = area.description || '';
    $('#newAreaGoal').value = String(area.goalDays || 0);

    const hasMetric = Boolean(area.metric?.enabled && area.metric?.unit);
    $('#newAreaMetricToggle').checked = hasMetric;
    $('#newAreaMetricFields').hidden = !hasMetric;
    $('#newAreaMetricUnit').value = hasMetric ? area.metric.unit : '';
    $('#newAreaMetricMode').value = area.metric?.mode === 'latest' ? 'latest' : 'sum';
    $('#newAreaMetricTarget').value = hasMetric && area.metric?.target != null ? String(area.metric.target) : '';
  } else {
    const prefillName = opts.prefillName || '';
    editingAreaId = null;
    selectedColor = PALETTE[state.areas.length % PALETTE.length];
    $('#areaModalTitle').textContent = 'Create focus area';
    $('#areaModalSubmitBtn').textContent = 'Create area';
    $('#newAreaName').value = prefillName;
    $('#newAreaIcon').value = prefillName ? guessEmoji(prefillName) : EMOJI_CHOICES[state.areas.length % EMOJI_CHOICES.length];
    $('#newAreaDesc').value = '';
    $('#newAreaGoal').value = '3';
    $('#newAreaMetricToggle').checked = false;
    $('#newAreaMetricFields').hidden = true;
    $('#newAreaMetricUnit').value = '';
    $('#newAreaMetricMode').value = 'sum';
    $('#newAreaMetricTarget').value = '';
  }

  $('#areaFormMsg').textContent = '';
  renderModalPickers();
  syncUnitPresetChips();
  const wasHidden = modal.hidden;
  modal.hidden = false;
  const selEmojiBtn = $('#emojiGrid .emoji-pick.sel');
  if (selEmojiBtn) {
    selEmojiBtn.scrollIntoView({ block: 'nearest' });
  }
  if (wasHidden && !opts.fromPopstate && !(history.state?.lumiView === 'modal' && history.state?.modal === 'area')) {
    pushUiHistory({ lumiView: 'modal', modal: 'area', detail: openAreaId || null });
  }
  $('#newAreaName').focus();
}

function closeAreaModal({ fromPopstate = false } = {}) {
  const modal = $('#areaModal');
  const wasVisible = !modal.hidden;
  editingAreaId = null;
  modal.hidden = true;
  if (wasVisible && !fromPopstate && history.state?.lumiView === 'modal' && history.state?.modal === 'area') {
    try { history.back(); } catch (_) {}
  }
}

function renderModalPickers() {
  const curIcon = $('#newAreaIcon').value;
  const preview = $('#areaIconPreview');
  if (preview) preview.textContent = safeIcon(curIcon);
  $('#emojiGrid').innerHTML = renderIconPickerMarkup(curIcon, 'data-pick-emoji');
  const swatches = PALETTE.some((c) => c.toLowerCase() === selectedColor.toLowerCase())
    ? PALETTE
    : [selectedColor, ...PALETTE];
  $('#swatchRow').innerHTML = swatches.map(
    (c) => `<button type="button" class="swatch${c.toLowerCase() === selectedColor.toLowerCase() ? ' sel' : ''}" data-pick-color="${c}" style="background: ${c}" aria-label="Choose colour ${c}"></button>`
  ).join('');
}

function createFocusArea({ name, icon, color, description = '', goalDays = 0, metric = null, tracksWeight = false }) {
  const cleanName = String(name || '').trim().slice(0, 40);
  if (!cleanName) return null;

  const existing = state.areas.find((a) => a.name.toLowerCase() === cleanName.toLowerCase());
  if (existing) return existing;

  const normMetric = normalizeMetric(metric, Boolean(tracksWeight));
  const area = {
    id: makeId('area'),
    icon: safeIcon(icon || guessEmoji(cleanName)),
    name: cleanName,
    color: safeColor(color || PALETTE[state.areas.length % PALETTE.length]),
    description: String(description || '').trim().slice(0, 160),
    goalDays: Math.max(0, Math.min(7, parseInt(goalDays, 10) || 0)),
    metric: normMetric,
    tracksWeight: Boolean(normMetric.enabled && normalizeUnit(normMetric.unit) === 'kg')
  };
  state.areas.push(area);
  saveState();
  return area;
}

function applyStarterPack(packId) {
  const pack = STARTER_PACKS.find((p) => p.id === packId);
  if (!pack) return;
  undoSnapshot = takeUndoSnapshot();
  pendingSuggestedAreas = [];

  for (const spec of pack.areas) {
    createFocusArea(spec);
  }
  playSortedChime();
  render();
  setAssistantUI('done', `${pack.title} is ready — everything is editable whenever you like.`);
  showBanner(`Added ${pack.title} (${pack.areas.length} focus areas).`, { allowUndo: true });
}

function acceptSuggestedAreas() {
  const chosen = pendingSuggestedAreas.filter((s) => s.selected);
  if (!chosen.length) {
    pendingSuggestedAreas = [];
    renderHome();
    return;
  }

  undoSnapshot = takeUndoSnapshot();
  const created = [];
  for (const spec of chosen) {
    const area = createFocusArea(spec);
    if (area) created.push(area);
  }

  // Re-route any existing Inbox items that match the newly created Focus Areas
  let moved = 0;
  for (const entry of state.entries) {
    if (entry.areaId !== INBOX_ID) continue;
    const sample = `${entry.text} ${entry.suggestedAreaName || ''}`;
    const ops = parseTranscriptLocal(sample, created, []);
    if (ops.length && ops[0].areaId && ops[0].areaId !== INBOX_ID) {
      entry.areaId = ops[0].areaId;
      entry.suggestedAreaName = null;
      moved++;
    }
  }

  pendingSuggestedAreas = [];
  saveState();
  playSortedChime();
  render();
  setAssistantUI('done', 'Your space is all set up! Tap Lazlu anytime to log more.');
  showBanner(
    `Added ${created.length} focus ${created.length === 1 ? 'area' : 'areas'}${moved ? ` and tucked ${moved} ${moved === 1 ? 'note' : 'notes'} in` : ''}.`,
    { allowUndo: true }
  );
}

function promoteInboxEntry(entryId, suggestedName) {
  const entry = state.entries.find((e) => e.id === entryId);
  if (!entry) return;

  undoSnapshot = takeUndoSnapshot();

  const label = (suggestedName || entry.suggestedAreaName || suggestAreaName(entry.text)).trim();
  const inferredMetric = entry.metricUnit && entry.metricValue != null
    ? { enabled: true, unit: entry.metricUnit, mode: normalizeUnit(entry.metricUnit) === 'kg' ? 'latest' : 'sum', target: null }
    : null;

  const area = createFocusArea({
    name: label,
    icon: guessEmoji(label),
    color: PALETTE[state.areas.length % PALETTE.length],
    goalDays: 3,
    metric: inferredMetric
  });

  if (!area) return;

  let moved = 0;
  for (const e of state.entries) {
    if (e.id === entryId || (e.areaId === INBOX_ID && (e.suggestedAreaName || '').toLowerCase() === label.toLowerCase())) {
      e.areaId = area.id;
      e.suggestedAreaName = null;
      moved++;
    }
  }

  pendingSuggestedAreas = [];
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
  const remCount = (state.reminders || []).filter((r) => r.status !== 'done').length;
  const remPart = remCount ? `, ${remCount} ${remCount === 1 ? 'reminder' : 'reminders'}` : '';
  el.textContent = `${state.areas.length} focus ${state.areas.length === 1 ? 'area' : 'areas'}, ${state.entries.length} ${state.entries.length === 1 ? 'entry' : 'entries'}${remPart} stored locally. ${last ? `Last backup: ${last.slice(0, 10)}.` : 'No backup downloaded yet.'}`;
}

function updateSettingsAiStatus() {
  const active = getActiveAiProvider();
  const trialRemaining = getTrialRemaining();
  const info = getProviderDisplayInfo(active, { trialRemaining });
  const statusEl = $('#settingsAiStatus');
  if (statusEl) statusEl.textContent = `Active engine: ${info.detail}`;
  const trialOpt = $('#aiTrialOption');
  if (trialOpt) trialOpt.hidden = !getProxyEndpoint();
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
  updateSettingsAiStatus();
  updateBackupInfo();
  const modal = $('#settingsModal');
  const wasHidden = modal.hidden;
  modal.hidden = false;
  if (wasHidden && !(history.state?.lumiView === 'modal' && history.state?.modal === 'settings')) {
    pushUiHistory({ lumiView: 'modal', modal: 'settings', detail: openAreaId || null });
  }
}

function closeSettingsModal({ fromPopstate = false } = {}) {
  const modal = $('#settingsModal');
  const wasVisible = !modal.hidden;
  modal.hidden = true;
  if (wasVisible && fromPopstate !== true && history.state?.lumiView === 'modal' && history.state?.modal === 'settings') {
    try { history.back(); } catch (_) {}
  }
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

// Top-right Insights icon button toggles between Today and Insights
$('#insightsBtn').addEventListener('click', () => {
  activeView = activeView === 'insights' ? 'today' : 'insights';
  render();
});

$('#insightsView').addEventListener('click', (e) => {
  if (e.target.closest('#weeklyRecapBtn')) {
    handleWeeklyRecap();
  }
});

// Date navigation (< Yesterday | Today > + native date picker)
$('#prevDayBtn').addEventListener('click', () => {
  selectedDate = shiftDateKey(selectedDate, -1);
  editingEntryId = null;
  renderHome();
});

$('#nextDayBtn').addEventListener('click', () => {
  const next = shiftDateKey(selectedDate, 1);
  selectedDate = next > today() ? today() : next;
  editingEntryId = null;
  renderHome();
});

$('#dateLabelBtn').addEventListener('click', () => {
  const picker = $('#datePickerInput');
  if (picker && typeof picker.showPicker === 'function') {
    try { picker.showPicker(); } catch (_) {}
  }
});

$('#datePickerInput').addEventListener('change', (e) => {
  const val = e.target.value;
  if (!val) return;
  selectedDate = val > today() ? today() : val;
  editingEntryId = null;
  renderHome();
});

$('#jumpTodayBtn').addEventListener('click', () => {
  selectedDate = today();
  editingEntryId = null;
  renderHome();
});

// Quiet daily energy pills
$('#energyStrip').addEventListener('click', (e) => {
  const btn = e.target.closest('.energy-pill');
  if (!btn) return;
  const val = btn.dataset.energy;
  const cur = getEnergyForDate(selectedDate);
  const next = cur === val ? null : val;
  setEnergyForDate(selectedDate, next, { announce: Boolean(next) });
});

// Gentle "Remind me" collapsible bar, manual add & 1-tap anti-guilt actions
$('#remindToggleBtn').addEventListener('click', () => {
  const { allActive } = getActiveRemindersForView(state.reminders, today());
  if (!allActive.length) {
    const form = $('#remindAddForm');
    form.hidden = !form.hidden;
    if (!form.hidden) $('#remindInput').focus();
    return;
  }
  remindersExpanded = !remindersExpanded;
  renderReminders();
});

$('#addReminderBtn').addEventListener('click', () => {
  const form = $('#remindAddForm');
  form.hidden = !form.hidden;
  if (!form.hidden) {
    $('#remindInput').focus();
  }
});

$('#remindDayToggle').addEventListener('click', () => {
  const btn = $('#remindDayToggle');
  const next = btn.dataset.day === 'tomorrow' ? 'today' : 'tomorrow';
  btn.dataset.day = next;
  btn.textContent = next === 'tomorrow' ? 'Tomorrow' : 'Today';
});

$('#remindAddForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('#remindInput');
  const text = input.value.trim().slice(0, 140);
  if (!text) return;
  const dayChoice = $('#remindDayToggle').dataset.day === 'tomorrow' ? 'tomorrow' : 'today';
  const targetDate = dayChoice === 'tomorrow' ? shiftDateKey(today(), 1) : today();

  undoSnapshot = takeUndoSnapshot();
  if (!Array.isArray(state.reminders)) state.reminders = [];
  state.reminders.push({
    id: makeId('rem'),
    text,
    date: targetDate,
    status: 'open',
    createdAt: new Date().toISOString()
  });
  input.value = '';
  $('#remindAddForm').hidden = true;
  $('#remindDayToggle').dataset.day = 'today';
  $('#remindDayToggle').textContent = 'Today';
  saveState();
  playSoftPop();
  renderReminders();
  triggerPostLogReaction();
  showBanner(`Added "${text}" to Remind me for ${dayChoice}.`, { allowUndo: true });
});

$('#remindList').addEventListener('click', (e) => {
  const doneBtn = e.target.closest('[data-rem-done]');
  if (doneBtn) {
    const id = doneBtn.dataset.remDone;
    const item = (state.reminders || []).find((r) => r.id === id);
    if (!item) return;
    undoSnapshot = takeUndoSnapshot();
    item.status = 'done';
    saveState();
    playSortedChime();
    renderReminders();
    showBanner(`Checked off "${item.text}".`, { allowUndo: true });
    return;
  }

  const tomorrowBtn = e.target.closest('[data-rem-tomorrow]');
  if (tomorrowBtn) {
    const id = tomorrowBtn.dataset.remTomorrow;
    const item = (state.reminders || []).find((r) => r.id === id);
    if (!item) return;
    undoSnapshot = takeUndoSnapshot();
    const tomorrowKey = shiftDateKey(today(), 1);
    item.date = item.date >= tomorrowKey ? shiftDateKey(item.date, 1) : tomorrowKey;
    saveState();
    playSoftPop();
    renderReminders();
    showBanner(`Moved "${item.text}" to ${item.date === tomorrowKey ? 'tomorrow' : formatFriendlyDateRef(item.date)}.`, { allowUndo: true });
    return;
  }

  const dropBtn = e.target.closest('[data-rem-drop]');
  if (dropBtn) {
    const id = dropBtn.dataset.remDrop;
    const item = (state.reminders || []).find((r) => r.id === id);
    if (!item) return;
    undoSnapshot = takeUndoSnapshot();
    state.reminders = state.reminders.filter((r) => r.id !== id);
    saveState();
    playSoftPop();
    renderReminders();
    showBanner(`Let go of "${item.text}".`, { allowUndo: true });
  }
});

// Talk-first cold-start suggested focus areas
$('#suggestedChips').addEventListener('click', (e) => {
  const chip = e.target.closest('[data-toggle-suggested]');
  if (!chip) return;
  const idx = Number(chip.dataset.toggleSuggested);
  if (!pendingSuggestedAreas[idx]) return;
  pendingSuggestedAreas[idx].selected = !pendingSuggestedAreas[idx].selected;
  renderSuggestedAreas();
});
$('#acceptSuggestedBtn').addEventListener('click', acceptSuggestedAreas);
$('#customizeSuggestedBtn').addEventListener('click', () => openAreaModal());
$('#dismissSuggestedBtn').addEventListener('click', () => {
  pendingSuggestedAreas = [];
  renderSuggestedAreas();
});

// 1-Click Starter Packs
$('#starterPacksGrid').addEventListener('click', (e) => {
  const card = e.target.closest('[data-starter-pack]');
  if (!card) return;
  applyStarterPack(card.dataset.starterPack);
});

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

// Pressing Enter (without Shift) sends straight to Lazlu
$('#say').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    handleSort();
  }
});

// Focus area modal triggers & generic numeric tracking controls
$('#createFirstAreaBtn').addEventListener('click', () => openAreaModal());
$('#closeAreaModal').addEventListener('click', closeAreaModal);
$('#cancelAreaModal').addEventListener('click', closeAreaModal);
$('#areaModal').addEventListener('click', (e) => {
  if (e.target === $('#areaModal')) closeAreaModal();
});

$('#newAreaMetricToggle').addEventListener('change', (e) => {
  $('#newAreaMetricFields').hidden = !e.target.checked;
  if (e.target.checked && !$('#newAreaMetricUnit').value.trim()) {
    $('#newAreaMetricUnit').value = 'min';
    syncUnitPresetChips();
  }
});

$('#unitPresetRow').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-unit-preset]');
  if (!btn) return;
  const preset = btn.dataset.unitPreset;
  $('#newAreaMetricUnit').value = preset;
  $('#newAreaMetricMode').value = preset === 'kg' ? 'latest' : 'sum';
  syncUnitPresetChips();
});

$('#newAreaMetricUnit').addEventListener('input', syncUnitPresetChips);

$('#newAreaName').addEventListener('input', (e) => {
  if (editingAreaId) return;
  const val = e.target.value.trim();
  if (!val) return;
  const guessed = guessEmoji(val);
  if (guessed !== '✨') {
    $('#newAreaIcon').value = guessed;
    renderModalPickers();
  }
});

function syncEmojiSelectionInContainer(container, value, dataAttr = 'data-pick-emoji') {
  if (!container) return;
  const selNorm = normalizeEmoji(value);
  container.querySelectorAll(`[${dataAttr}]`).forEach((btn) => {
    const isSel = Boolean(selNorm) && normalizeEmoji(btn.getAttribute(dataAttr)) === selNorm;
    btn.classList.toggle('sel', isSel);
    btn.setAttribute('aria-pressed', isSel ? 'true' : 'false');
  });
}

$('#emojiGrid').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-pick-emoji]');
  if (!btn) return;
  const val = btn.dataset.pickEmoji;
  $('#newAreaIcon').value = val;
  const preview = $('#areaIconPreview');
  if (preview) preview.textContent = safeIcon(val);
  syncEmojiSelectionInContainer($('#emojiGrid'), val, 'data-pick-emoji');
});

$('#newAreaIcon').addEventListener('input', (e) => {
  const val = e.target.value;
  const preview = $('#areaIconPreview');
  if (preview) preview.textContent = safeIcon(val);
  syncEmojiSelectionInContainer($('#emojiGrid'), val, 'data-pick-emoji');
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
  if (state.areas.some((a) => a.id !== editingAreaId && a.name.toLowerCase() === name.toLowerCase())) {
    $('#areaFormMsg').textContent = 'You already have a focus area with that name.';
    return;
  }

  const metricEnabled = $('#newAreaMetricToggle').checked;
  const metricUnit = $('#newAreaMetricUnit').value.trim();
  if (metricEnabled && !metricUnit) {
    $('#areaFormMsg').textContent = 'Pick a unit preset or type a custom unit (or turn off number tracking).';
    $('#newAreaMetricUnit').focus();
    return;
  }

  const metric = metricEnabled
    ? {
        enabled: true,
        unit: metricUnit,
        mode: $('#newAreaMetricMode').value === 'latest' ? 'latest' : 'sum',
        target: $('#newAreaMetricTarget').value ? Number($('#newAreaMetricTarget').value) : null
      }
    : { enabled: false, unit: '', mode: 'sum', target: null };

  if (editingAreaId) {
    const area = state.areas.find((a) => a.id === editingAreaId);
    if (area) {
      const normMetric = normalizeMetric(metric, false);
      area.name = name.slice(0, 40);
      area.icon = safeIcon($('#newAreaIcon').value);
      area.color = safeColor(selectedColor);
      area.description = $('#newAreaDesc').value.trim().slice(0, 160);
      area.goalDays = Math.max(0, Math.min(7, parseInt($('#newAreaGoal').value, 10) || 0));
      area.metric = normMetric;
      area.tracksWeight = Boolean(normMetric.enabled && normalizeUnit(normMetric.unit) === 'kg');
      saveState();
      playSoftPop();
    }
    closeAreaModal();
    render();
    return;
  }

  createFocusArea({
    name,
    icon: $('#newAreaIcon').value,
    color: selectedColor,
    description: $('#newAreaDesc').value,
    goalDays: $('#newAreaGoal').value,
    metric
  });
  pendingSuggestedAreas = [];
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
  $('#deleteAreaPrompt').textContent = `Remove ${area.icon} "${area.name}"?`;
  $('#deleteAreaStats').textContent = entryCount
    ? `This area has ${entryCount} saved ${entryCount === 1 ? 'note' : 'notes'}. You can undo right away if you change your mind.`
    : 'This area has no saved notes yet. You can undo right away if you change your mind.';
  $('#deleteKeepInbox').checked = false;
  $('#deleteKeepWrap').hidden = entryCount === 0;
  const modal = $('#deleteAreaModal');
  const wasHidden = modal.hidden;
  modal.hidden = false;
  if (wasHidden && !(history.state?.lumiView === 'modal' && history.state?.modal === 'delete')) {
    pushUiHistory({ lumiView: 'modal', modal: 'delete', detail: openAreaId || null });
  }
}

function closeDeleteAreaModal({ fromPopstate = false } = {}) {
  const modal = $('#deleteAreaModal');
  const wasVisible = !modal.hidden;
  pendingDeleteAreaId = null;
  modal.hidden = true;
  if (wasVisible && fromPopstate !== true && history.state?.lumiView === 'modal' && history.state?.modal === 'delete') {
    try { history.back(); } catch (_) {}
  }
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
  undoSnapshot = takeUndoSnapshot();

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
  const hadModalState = history.state?.lumiView === 'modal' && history.state?.modal === 'delete';
  closeDeleteAreaModal({ fromPopstate: true });
  saveState();
  if (wasOpen) {
    closeDetail({ fromPopstate: true });
    try {
      if (hadModalState) history.go(-2);
      else if (history.state?.lumiView === 'detail') history.back();
    } catch (_) {}
  } else {
    render();
    if (hadModalState) {
      try { history.back(); } catch (_) {}
    }
  }
  if (assistantState === 'idle') setAssistantUI('idle', defaultIdleBubble());
  showBanner(
    keepInInbox
      ? `Removed "${area.name}" and kept its notes in Other / Inbox.`
      : `Removed "${area.name}".`,
    { allowUndo: true }
  );
}

$('#closeDeleteAreaModal').addEventListener('click', closeDeleteAreaModal);
$('#cancelDeleteArea').addEventListener('click', closeDeleteAreaModal);
$('#confirmDeleteAreaBtn').addEventListener('click', confirmDeleteArea);
$('#deleteAreaModal').addEventListener('click', (e) => {
  if (e.target === $('#deleteAreaModal')) closeDeleteAreaModal();
});

// Focus area square tiles click (open detail or add new focus area)
$('#areasGrid').addEventListener('click', (e) => {
  if (e.target.closest('[data-add-area]')) {
    openAreaModal();
    return;
  }
  const openBtn = e.target.closest('[data-open-area]');
  if (openBtn) {
    openDetail(openBtn.dataset.openArea);
  }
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

// Shared inline edit / delete delegation for Selected Day Log and Detail Log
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

  const targetArea = state.areas.find((a) => a.id === entry.areaId);
  if (fd.has('metricValue')) {
    const mvRaw = fd.get('metricValue');
    const mvNum = mvRaw !== '' && mvRaw != null ? Number(mvRaw) : null;
    const mUnit = String(fd.get('metricUnit') || targetArea?.metric?.unit || '').trim() || null;
    entry.metricValue = Number.isFinite(mvNum) && mvNum > 0 ? Math.round(mvNum * 100) / 100 : null;
    entry.metricUnit = entry.metricValue != null ? mUnit : null;
    entry.kg = (entry.metricValue != null && normalizeUnit(entry.metricUnit) === 'kg') ? entry.metricValue : null;
  } else if (targetArea?.metric?.enabled && normalizeUnit(targetArea.metric.unit) === 'min') {
    entry.metricValue = entry.min;
    entry.metricUnit = entry.min ? targetArea.metric.unit : null;
  }

  editingEntryId = null;
  markEntryActivity();
  saveState();
  render();
}

// Area Detail View events
$('#detail').addEventListener('click', (e) => {
  if (e.target.closest('#detailBack')) {
    closeDetail();
    return;
  }
  if (e.target.closest('#detailEditTop')) {
    if (openAreaId) openAreaModal({ areaId: openAreaId });
    return;
  }
  if (e.target.closest('#detailDeleteTop')) {
    openDeleteAreaModal(openAreaId);
    return;
  }
  const iconToggle = e.target.closest('#detailIconPickerToggle');
  if (iconToggle) {
    const picker = $('#detailIconPicker');
    if (picker) {
      const opening = picker.hidden;
      picker.hidden = !opening;
      iconToggle.setAttribute('aria-expanded', opening ? 'true' : 'false');
      iconToggle.textContent = opening ? 'Icons ▴' : 'Icons ▾';
      if (opening) {
        const selBtn = picker.querySelector('.emoji-pick.sel');
        if (selBtn) selBtn.scrollIntoView({ block: 'nearest' });
      }
    }
    return;
  }
  const detailEmojiBtn = e.target.closest('[data-detail-pick-emoji]');
  if (detailEmojiBtn) {
    const val = detailEmojiBtn.getAttribute('data-detail-pick-emoji');
    const inp = $('#editAreaIcon');
    if (inp) inp.value = val;
    syncEmojiSelectionInContainer($('#detailIconPicker'), val, 'data-detail-pick-emoji');
    return;
  }
  handleLogClick(e);
});

$('#detail').addEventListener('input', (e) => {
  if (e.target.id === 'editAreaIcon') {
    syncEmojiSelectionInContainer($('#detailIconPicker'), e.target.value, 'data-detail-pick-emoji');
  }
});

$('#detail').addEventListener('change', (e) => {
  if (e.target.id === 'editAreaMetricToggle') {
    const box = $('#editAreaMetricFields');
    if (box) box.hidden = !e.target.checked;
  }
});

$('#detail').addEventListener('submit', (e) => {
  if (e.target.id === 'detailAddForm') {
    e.preventDefault();
    const area = state.areas.find((a) => a.id === openAreaId);
    const text = $('#detailText').value.trim();
    const minVal = Math.round(Number($('#detailMin').value)) || null;
    const mvEl = $('#detailMetricVal');
    const mvRaw = mvEl && mvEl.value !== '' ? Number(mvEl.value) : null;
    const validMv = Number.isFinite(mvRaw) && mvRaw > 0 ? Math.round(mvRaw * 100) / 100 : null;
    if (!text && !minVal && !validMv) return;

    const unit = area?.metric?.enabled ? area.metric.unit : null;
    const finalMv = validMv ?? (minVal && unit && normalizeUnit(unit) === 'min' ? minVal : null);
    const finalKg = finalMv != null && normalizeUnit(unit) === 'kg' ? finalMv : null;

    state.entries.push({
      id: makeId('ent'),
      date: selectedDate,
      areaId: openAreaId,
      text: text || (finalMv && unit ? `${formatNumberCompact(finalMv)} ${unit}` : 'Session'),
      min: minVal > 0 ? minVal : null,
      kg: finalKg,
      metricValue: finalMv,
      metricUnit: finalMv != null ? unit : null,
      suggestedAreaName: null,
      updatedAt: null
    });
    markEntryActivity();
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

    const mEnabled = $('#editAreaMetricToggle')?.checked;
    const mUnit = ($('#editAreaMetricUnit')?.value || '').trim();
    const mMode = $('#editAreaMetricMode')?.value === 'latest' ? 'latest' : 'sum';
    const mTarget = $('#editAreaMetricTarget')?.value ? Number($('#editAreaMetricTarget').value) : null;
    area.metric = normalizeMetric(mEnabled && mUnit ? { enabled: true, unit: mUnit, mode: mMode, target: mTarget } : null, false);
    area.tracksWeight = Boolean(area.metric.enabled && normalizeUnit(area.metric.unit) === 'kg');

    saveState();
    render();
    return;
  }
  handleLogSubmit(e);
});

window.addEventListener('popstate', (e) => {
  const st = e.state || {};
  if (!$('#areaModal').hidden && !(st.lumiView === 'modal' && st.modal === 'area')) {
    closeAreaModal({ fromPopstate: true });
  }
  if (!$('#deleteAreaModal').hidden && !(st.lumiView === 'modal' && st.modal === 'delete')) {
    closeDeleteAreaModal({ fromPopstate: true });
  }
  if (!$('#settingsModal').hidden && !(st.lumiView === 'modal' && st.modal === 'settings')) {
    closeSettingsModal({ fromPopstate: true });
  }
  const targetDetail = st.detail || null;
  if (openAreaId && !targetDetail) {
    closeDetail({ fromPopstate: true });
  } else if (!openAreaId && targetDetail && state.areas.some((a) => a.id === targetDetail)) {
    openDetail(targetDetail, { fromPopstate: true });
  }
});

// Settings Modal & Header Actions
function syncSoundBtn() {
  const on = isSoundEnabled();
  const btn = $('#soundBtn');
  if (!btn) return;
  btn.textContent = on ? '🔊' : '🔇';
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  btn.title = on ? 'Lazlu sounds: on' : 'Lazlu sounds: muted';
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
    $('#settingsMsg').textContent = 'Gemini API key saved locally in this browser! Lazlu AI is ready.';
    updateModeTag();
    updateSettingsAiStatus();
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
  updateSettingsAiStatus();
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
    updateSettingsAiStatus();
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
  updateSettingsAiStatus();
});

$('#aiProviderSelect').addEventListener('change', (e) => {
  const val = e.target.value;
  try { localStorage.setItem(AI_PROVIDER_STORAGE, val); } catch (_) {}
  updateModeTag();
  updateSettingsAiStatus();
  const active = getActiveAiProvider();
  if (val === 'gemini' && active !== 'gemini') {
    $('#settingsMsg').textContent = 'No Gemini key saved yet — Lazlu will keep working in Smart local mode until you add one.';
  } else if (val === 'anthropic' && active !== 'anthropic') {
    $('#settingsMsg').textContent = 'No Anthropic key saved yet — Lazlu will keep working in Smart local mode until you add one.';
  } else {
    const badge = getProviderDisplayInfo(active, { trialRemaining: getTrialRemaining() }).badge;
    $('#settingsMsg').textContent = `AI mode updated (${badge}).`;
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
  downloadBackup({ fromSettings: true });
});

$('#saveWarningBackupBtn').addEventListener('click', () => {
  downloadBackup({ fromSettings: false });
});

$('#backupReminderBtn').addEventListener('click', () => {
  downloadBackup({ fromSettings: false });
});

$('#dismissBackupReminderBtn').addEventListener('click', () => {
  dismissBackupReminder();
});

$('#importInput').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed || (!Array.isArray(parsed.entries) && !Array.isArray(parsed.areas))) {
      throw new Error('invalid');
    }
    const normalized = normalizeState(parsed, today());
    const ok = confirm(
      `Replace your current data (${state.entries.length} entries) with this backup (${normalized.areas.length} areas, ${normalized.entries.length} entries)?`
    );
    if (!ok) {
      e.target.value = '';
      return;
    }
    state = normalized;
    pendingSuggestedAreas = [];
    saveState();
    render();
    $('#settingsMsg').textContent = 'Backup restored safely.';
  } catch (_) {
    $('#settingsMsg').textContent = 'That file does not look like a valid Lazlu backup.';
  }
  e.target.value = '';
});

$('#resetDataBtn').addEventListener('click', () => {
  const ok = confirm('Clear all focus areas and logged notes from this browser? This cannot be undone unless you downloaded a backup.');
  if (!ok) return;
  playUndoSound();
  state = emptyState();
  selectedDate = today();
  activeView = 'today';
  undoSnapshot = null;
  pendingSuggestedAreas = [];
  recentlyUpdatedIds = new Set();
  try {
    localStorage.removeItem(STORAGE_KEY);
    LEGACY_KEYS.forEach((k) => localStorage.removeItem(k));
    localStorage.removeItem(BACKUP_DISMISS_STORAGE);
    localStorage.removeItem(LAST_ENTRY_TS_STORAGE);
    saveErrorMessage = null;
    renderSaveWarning();
  } catch (_) {}
  const hadSettingsModal = history.state?.lumiView === 'modal' && history.state?.modal === 'settings';
  const wasDetailOpen = Boolean(openAreaId);
  closeSettingsModal({ fromPopstate: true });
  if (wasDetailOpen) closeDetail({ fromPopstate: true });
  try {
    if (hadSettingsModal && wasDetailOpen) history.go(-2);
    else if (hadSettingsModal || wasDetailOpen) history.back();
  } catch (_) {}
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
