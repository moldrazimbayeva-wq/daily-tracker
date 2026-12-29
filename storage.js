/**
 * Storage, persistence, backup, and date/preference helpers for Lazlu Tracker.
 * Preserves all existing localStorage keys for 100% backwards compatibility.
 */

import { parseDateKeyLocal, shiftDateKey } from './parser.js';
import {
  SCHEMA_VERSION,
  STORAGE_KEY,
  LEGACY_KEYS,
  BACKUP_REMINDER_DAYS,
  emptyState,
  normalizeState,
  persistStateToStorage,
  shouldShowBackupReminder
} from './state-schema.js';
import {
  STORAGE_KEYS as AI_KEYS,
  getProxyEndpoint,
  getTrialRemaining,
  resolveActiveProvider
} from './ai-client.js';

// Existing localStorage keys — never rename so stored data and preferences keep working.
export const API_KEY_STORAGE = AI_KEYS.anthropicKey;
export const GEMINI_KEY_STORAGE = AI_KEYS.geminiKey;
export const AI_PROVIDER_STORAGE = AI_KEYS.provider;
export const LANG_STORAGE = 'tracker-lang';
export const THEME_STORAGE = 'tracker-theme';
export const BACKUP_TS_STORAGE = 'tracker-lastbackup';
export const BACKUP_DISMISS_STORAGE = 'tracker-backup-dismissed';
export const LAST_ENTRY_TS_STORAGE = 'tracker-lastentry';

export {
  SCHEMA_VERSION,
  STORAGE_KEY,
  LEGACY_KEYS,
  BACKUP_REMINDER_DAYS,
  persistStateToStorage,
  shouldShowBackupReminder
};

export const dateKey = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const today = () => dateKey(new Date());

export const addDays = (d, n) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

export const mondayOf = (d) => {
  const x = new Date(d);
  x.setHours(12, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
};

export function getBrowserStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : globalThis.localStorage || null;
  } catch (_) {
    return null;
  }
}

export function userLocale(storage = getBrowserStorage()) {
  try {
    return storage?.getItem(LANG_STORAGE) || (typeof navigator !== 'undefined' && navigator.language) || 'en-GB';
  } catch (_) {
    return 'en-GB';
  }
}

export const formatMin = (m) => {
  const n = Number(m);
  if (!n || n <= 0) return '';
  return n >= 60 ? `${Math.floor(n / 60)}h${n % 60 ? ' ' + (n % 60) + 'm' : ''}` : `${n}m`;
};

export function formatDateHeading(dKey) {
  const t = today();
  if (dKey === t) return 'Today';
  if (dKey === shiftDateKey(t, -1)) return 'Yesterday';
  const d = parseDateKeyLocal(dKey);
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

export function formatFriendlyDateRef(dKey) {
  const t = today();
  if (dKey === t) return 'today';
  if (dKey === shiftDateKey(t, -1)) return 'yesterday';
  const d = parseDateKeyLocal(dKey);
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

export function loadState(storage = getBrowserStorage()) {
  try {
    const saved = storage?.getItem(STORAGE_KEY);
    if (saved) return normalizeState(JSON.parse(saved), today());
  } catch (_) {}
  return emptyState();
}

export function saveStateToBrowser(state, storage = getBrowserStorage()) {
  return persistStateToStorage(storage, state, STORAGE_KEY);
}

export function clearStoredState(storage = getBrowserStorage()) {
  try {
    if (!storage) return false;
    storage.removeItem(STORAGE_KEY);
    LEGACY_KEYS.forEach((k) => storage.removeItem(k));
    storage.removeItem(BACKUP_DISMISS_STORAGE);
    storage.removeItem(LAST_ENTRY_TS_STORAGE);
    return true;
  } catch (_) {
    return false;
  }
}

export function cloneEntries(entries) {
  return entries.map((e) => ({ ...e }));
}

export function cloneAreas(areas) {
  return areas.map((a) => ({ ...a, metric: a.metric ? { ...a.metric } : undefined }));
}

export function cloneDailyMeta(meta) {
  const out = {};
  for (const [k, v] of Object.entries(meta || {})) {
    out[k] = { ...v };
  }
  return out;
}

export function cloneReminders(reminders) {
  return (reminders || []).map((r) => ({ ...r }));
}

export function createUndoSnapshot(state, remindersExpanded = false) {
  return {
    entries: cloneEntries(state.entries),
    areas: cloneAreas(state.areas),
    ticks: { ...state.ticks },
    dailyMeta: cloneDailyMeta(state.dailyMeta),
    reminders: cloneReminders(state.reminders),
    remindersExpanded
  };
}

export function getApiKey(storage = getBrowserStorage()) {
  try { return storage?.getItem(API_KEY_STORAGE) || ''; } catch (_) { return ''; }
}

export function setApiKey(val, storage = getBrowserStorage()) {
  storage.setItem(API_KEY_STORAGE, val);
}

export function clearApiKey(storage = getBrowserStorage()) {
  try { storage?.removeItem(API_KEY_STORAGE); } catch (_) {}
}

export function getGeminiKey(storage = getBrowserStorage()) {
  try { return storage?.getItem(GEMINI_KEY_STORAGE) || ''; } catch (_) { return ''; }
}

export function setGeminiKey(val, storage = getBrowserStorage()) {
  storage.setItem(GEMINI_KEY_STORAGE, val);
}

export function clearGeminiKey(storage = getBrowserStorage()) {
  try { storage?.removeItem(GEMINI_KEY_STORAGE); } catch (_) {}
}

export function getAiProvider(storage = getBrowserStorage()) {
  try {
    const val = storage?.getItem(AI_PROVIDER_STORAGE) || 'auto';
    return ['auto', 'trial', 'gemini', 'anthropic', 'local'].includes(val) ? val : 'auto';
  } catch (_) {
    return 'auto';
  }
}

export function setAiProvider(val, storage = getBrowserStorage()) {
  try { storage?.setItem(AI_PROVIDER_STORAGE, val); } catch (_) {}
}

export function getActiveAiProvider(storage = getBrowserStorage()) {
  return resolveActiveProvider({
    pref: getAiProvider(storage),
    geminiKey: getGeminiKey(storage),
    anthropicKey: getApiKey(storage),
    proxyEndpoint: getProxyEndpoint(),
    trialRemaining: getTrialRemaining()
  });
}

export function getVoiceLang(storage = getBrowserStorage()) {
  try {
    return storage?.getItem(LANG_STORAGE) || (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
  } catch (_) {
    return 'en-US';
  }
}

export function getSavedVoiceLang(storage = getBrowserStorage()) {
  try { return storage?.getItem(LANG_STORAGE) || ''; } catch (_) { return ''; }
}

export function setVoiceLang(val, storage = getBrowserStorage()) {
  try {
    if (val) storage?.setItem(LANG_STORAGE, val);
    else storage?.removeItem(LANG_STORAGE);
  } catch (_) {}
}

export function getSavedTheme(storage = getBrowserStorage()) {
  try { return storage?.getItem(THEME_STORAGE) || ''; } catch (_) { return ''; }
}

export function setSavedTheme(theme, storage = getBrowserStorage()) {
  try { storage?.setItem(THEME_STORAGE, theme); } catch (_) {}
}

export function getBackupTimestamps(storage = getBrowserStorage()) {
  let lastBackupAt = null;
  let lastEntryAt = null;
  let dismissedAt = null;
  try {
    lastBackupAt = storage?.getItem(BACKUP_TS_STORAGE) || null;
    lastEntryAt = storage?.getItem(LAST_ENTRY_TS_STORAGE) || null;
    dismissedAt = storage?.getItem(BACKUP_DISMISS_STORAGE) || null;
  } catch (_) {}
  return { lastBackupAt, lastEntryAt, dismissedAt };
}

export function markEntryActivity(storage = getBrowserStorage(), nowIso = new Date().toISOString()) {
  try { storage?.setItem(LAST_ENTRY_TS_STORAGE, nowIso); } catch (_) {}
}

export function markBackupDownloaded(storage = getBrowserStorage(), nowIso = new Date().toISOString()) {
  try {
    storage?.setItem(BACKUP_TS_STORAGE, nowIso);
    storage?.removeItem(BACKUP_DISMISS_STORAGE);
  } catch (_) {}
}

export function dismissBackupReminderInStorage(storage = getBrowserStorage(), nowIso = new Date().toISOString()) {
  try { storage?.setItem(BACKUP_DISMISS_STORAGE, nowIso); } catch (_) {}
}

export function buildBackupPayload(state, nowIso = new Date().toISOString()) {
  return {
    ...state,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: nowIso
  };
}

export function parseBackupText(rawText, fallbackDate = today()) {
  const parsed = JSON.parse(rawText);
  if (!parsed || (!Array.isArray(parsed.entries) && !Array.isArray(parsed.areas))) {
    throw new Error('invalid');
  }
  return normalizeState(parsed, fallbackDate);
}
