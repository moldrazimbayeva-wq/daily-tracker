/**
 * Main coordinator for Lazlu Tracker.
 * Connects storage, voice recognition, DOM rendering, settings, insights, and modals.
 */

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
  shiftDateKey
} from './parser.js';
import {
  PALETTE,
  STARTER_PACKS,
  safeColor,
  safeIcon,
  makeId,
  normalizeMetric,
  getActiveRemindersForView,
  formatNumberCompact
} from './state-schema.js';
import {
  getProxyEndpoint,
  getTrialRemaining,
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
import {
  today,
  userLocale,
  formatMin,
  formatFriendlyDateRef,
  loadState,
  saveStateToBrowser,
  cloneEntries,
  cloneAreas,
  cloneDailyMeta,
  cloneReminders,
  createUndoSnapshot,
  getApiKey,
  getGeminiKey,
  getActiveAiProvider,
  getVoiceLang,
  markEntryActivity
} from './storage.js';
import { SpeechRec, createVoiceController } from './voice.js';
import {
  EMOJI_CHOICES,
  guessEmoji,
  syncEmojiSelectionInContainer,
  createRenderer
} from './rendering.js';
import { createSettingsController } from './settings.js';

const $ = (sel) => document.querySelector(sel);

/* ---------------- App State ---------------- */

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
let postLogCaptionTimer = null;
let remindersExpanded = false;
let saveErrorMessage = null;
let greetingIndex = Math.floor(Math.random() * 4);
let weeklyRecapText = null;
let weeklyRecapSource = null;
let weeklyRecapLoading = false;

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

function defaultIdleBubble() {
  return nextIdleGreeting();
}

function takeUndoSnapshot() {
  return createUndoSnapshot(state, remindersExpanded);
}

/* ---------------- Module Controllers ---------------- */

const renderer = createRenderer({
  $,
  getState: () => state,
  getSelectedDate: () => selectedDate,
  setSelectedDate: (d) => { selectedDate = d; },
  getActiveView: () => activeView,
  getOpenAreaId: () => openAreaId,
  getEditingEntryId: () => editingEntryId,
  getPendingSuggestedAreas: () => pendingSuggestedAreas,
  getRecentlyUpdatedIds: () => recentlyUpdatedIds,
  getRecentlyLandedAreaIds: () => recentlyLandedAreaIds,
  getRemindersExpanded: () => remindersExpanded,
  setRemindersExpanded: (v) => { remindersExpanded = v; },
  getSaveErrorMessage: () => saveErrorMessage,
  closeDetail: (opts) => closeDetail(opts)
});

const settings = createSettingsController({
  $,
  getState: () => state,
  setState: (next) => { state = next; },
  getOpenAreaId: () => openAreaId,
  saveState: () => saveState(),
  render: () => render(),
  renderHome: () => renderer.renderHome(),
  renderSaveWarning: () => renderer.renderSaveWarning(),
  renderBackupReminder: () => renderer.renderBackupReminder(),
  clearSaveError: () => { saveErrorMessage = null; },
  showBanner: (text, opts) => showBanner(text, opts),
  hideBanner: () => hideBanner(),
  setAssistantUI: (st, text, hint) => setAssistantUI(st, text, hint),
  defaultIdleBubble,
  silenceCompanion: () => silenceLumi(),
  pushUiHistory: (st) => pushUiHistory(st),
  closeDetail: (opts) => closeDetail(opts),
  onAfterRestore: () => {
    pendingSuggestedAreas = [];
  },
  onAfterReset: () => {
    selectedDate = today();
    activeView = 'today';
    undoSnapshot = null;
    pendingSuggestedAreas = [];
    recentlyUpdatedIds = new Set();
  }
});

const voice = createVoiceController({
  $,
  getVoiceLang,
  getAssistantState: () => assistantState,
  setAssistantUI: (st, text, hint) => setAssistantUI(st, text, hint),
  nextListenGreeting,
  hideBanner: () => hideBanner(),
  silenceCompanion: () => silenceLumi(),
  onTranscriptReady: () => handleSort()
});

function saveState() {
  const result = saveStateToBrowser(state);
  saveErrorMessage = result.ok ? null : result.reason;
  renderer.renderSaveWarning();
  settings.updateBackupInfo();
  renderer.renderBackupReminder();
  return result.ok;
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
  renderer.renderEnergyStrip();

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

  if (voice.isActive()) {
    voice.finishListeningAndApply();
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
    settings.updateModeTag();
  }

  await minBeat;
  settings.updateModeTag();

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

/* ---------------- Insights & View Navigation ---------------- */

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
    settings.updateModeTag();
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
  renderer.renderHome();
  if (activeView === 'insights') renderInsights();
  if (openAreaId) renderer.renderDetail();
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
  renderer.renderDetail();
}

function closeDetail({ fromPopstate = false } = {}) {
  const wasOpen = Boolean(openAreaId);
  openAreaId = null;
  editingEntryId = null;
  activeView = 'today';
  document.body.classList.remove('det');
  window.scrollTo(0, 0);
  renderer.renderHome();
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
  renderer.renderModalPickers(selectedColor);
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
    renderer.renderHome();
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

/* ---------------- Delete Focus Area Modal ---------------- */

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
  renderer.renderHome();
});

$('#nextDayBtn').addEventListener('click', () => {
  const next = shiftDateKey(selectedDate, 1);
  selectedDate = next > today() ? today() : next;
  editingEntryId = null;
  renderer.renderHome();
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
  renderer.renderHome();
});

$('#jumpTodayBtn').addEventListener('click', () => {
  selectedDate = today();
  editingEntryId = null;
  renderer.renderHome();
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
  renderer.renderReminders();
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
  renderer.renderReminders();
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
    renderer.renderReminders();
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
    renderer.renderReminders();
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
    renderer.renderReminders();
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
  renderer.renderSuggestedAreas();
});
$('#acceptSuggestedBtn').addEventListener('click', acceptSuggestedAreas);
$('#customizeSuggestedBtn').addEventListener('click', () => openAreaModal());
$('#dismissSuggestedBtn').addEventListener('click', () => {
  pendingSuggestedAreas = [];
  renderer.renderSuggestedAreas();
});

// 1-Click Starter Packs
$('#starterPacksGrid').addEventListener('click', (e) => {
  const card = e.target.closest('[data-starter-pack]');
  if (!card) return;
  applyStarterPack(card.dataset.starterPack);
});

// Typing drawer & send controls
$('#typeToggleBtn').addEventListener('click', () => {
  const drawer = $('#typeDrawer');
  const nextHidden = !drawer.hidden;
  drawer.hidden = nextHidden;
  $('#typeToggleBtn').textContent = nextHidden ? '⌨️ Type instead' : '⌨️ Hide typing';
  if (!nextHidden) $('#say').focus();
});
$('#sortedBtn').addEventListener('click', handleSort);
$('#clearBtn').addEventListener('click', () => {
  voice.cancelListening({ quiet: true });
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
    renderer.renderModalPickers(selectedColor);
  }
});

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
  renderer.renderModalPickers(selectedColor);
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

// Shared inline edit / delete delegation for Detail Log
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
    settings.closeSettingsModal({ fromPopstate: true });
  }
  const targetDetail = st.detail || null;
  if (openAreaId && !targetDetail) {
    closeDetail({ fromPopstate: true });
  } else if (!openAreaId && targetDetail && state.areas.some((a) => a.id === targetDetail)) {
    openDetail(targetDetail, { fromPopstate: true });
  }
});

// Escape closes modals or cancels listening
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (voice.isActive()) { voice.cancelListening(); return; }
  if (!$('#areaModal').hidden) closeAreaModal();
  if (!$('#deleteAreaModal').hidden) closeDeleteAreaModal();
  if (!$('#settingsModal').hidden) settings.closeSettingsModal();
});

voice.bindVoiceEvents();
settings.bindSettingsEvents();

/* ---------------- Init ---------------- */

settings.initSavedTheme();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

if (!SpeechRec) {
  $('#typeDrawer').hidden = false;
  $('#typeToggleBtn').hidden = true;
}

settings.syncSoundBtn();
initLumiMascot($('#assistantCard'));
setAssistantUI('idle', defaultIdleBubble());
render();
