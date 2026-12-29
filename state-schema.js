/**
 * Lazlu Tracker state schema (v5), safe migration from v1/v2/v3/v4,
 * generic numeric metric helpers, and 1-click Starter Packs.
 */

import { INBOX_ID, formatDateKeyLocal, normalizeUnit, shiftDateKey } from './parser.js';

export const SCHEMA_VERSION = 5;
export const STORAGE_KEY = 'daily-tracker-v3';
export const LEGACY_KEYS = ['tracker-v1', 'daily-tracker-v2'];

export const PALETTE = [
  '#0f766e', '#2563eb', '#16a34a', '#d97706',
  '#e11d48', '#0891b2', '#ea580c', '#db2777', '#4f46e5'
];

export const safeColor = (c) => (/^#[0-9a-f]{6}$/i.test(String(c || '')) ? c : PALETTE[0]);
export const safeIcon = (i) => String(i || '✨').replace(/[<>&"']/g, '').trim().slice(0, 14) || '✨';

export const makeId = (prefix = 'id') =>
  (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? `${prefix}_${crypto.randomUUID().slice(0, 12)}`
    : `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export function defaultMetric() {
  return { enabled: false, unit: '', mode: 'sum', target: null };
}

export function normalizeMetric(rawMetric, legacyTracksWeight = false) {
  if (rawMetric && typeof rawMetric === 'object') {
    const enabled = Boolean(rawMetric.enabled);
    const unit = String(rawMetric.unit || '').trim().slice(0, 18);
    const mode = rawMetric.mode === 'latest' ? 'latest' : 'sum';
    const rawTarget = rawMetric.target != null && rawMetric.target !== '' ? Number(rawMetric.target) : null;
    const target = Number.isFinite(rawTarget) && rawTarget > 0 ? Math.round(rawTarget * 100) / 100 : null;
    if (enabled && unit) {
      return { enabled: true, unit, mode, target };
    }
    return { enabled: false, unit: unit || '', mode, target: null };
  }

  if (legacyTracksWeight) {
    return { enabled: true, unit: 'kg', mode: 'latest', target: null };
  }

  return defaultMetric();
}

export function guessTracksWeight(name, desc = '') {
  return /\b(?:weight|weigh|body\s+weight)\b/i.test(`${name} ${desc}`);
}

export function emptyState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    areas: [],
    entries: [],
    ticks: {},
    dailyMeta: {},
    reminders: []
  };
}

/**
 * Persists state to a Web Storage backend without silently swallowing errors.
 * Returns { ok: true, error: null, reason: null } on success, or { ok: false, error, reason } on failure.
 */
export function persistStateToStorage(storage, state, key = STORAGE_KEY) {
  try {
    if (!storage || typeof storage.setItem !== 'function') {
      throw new Error('Browser storage is unavailable');
    }
    const payload = { ...state, schemaVersion: SCHEMA_VERSION };
    storage.setItem(key, JSON.stringify(payload));
    state.schemaVersion = SCHEMA_VERSION;
    return { ok: true, error: null, reason: null };
  } catch (err) {
    const isQuota =
      err?.name === 'QuotaExceededError' ||
      err?.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      err?.code === 22 ||
      err?.code === 1014;
    const reason = isQuota
      ? 'Browser storage appears to be full. Your latest changes are still on screen for now — download a backup so nothing is lost.'
      : 'Browser storage could not save your changes (for example, private browsing or restricted storage). Your changes are still on screen — download a backup so nothing is lost.';
    return { ok: false, error: err || new Error('Failed to save'), reason };
  }
}

export const BACKUP_REMINDER_DAYS = 14;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function parseIsoMs(iso) {
  if (!iso) return null;
  const ms = Date.parse(String(iso));
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Returns true when there are new entries and no backup has been downloaded in the last 14 days,
 * unless the user recently dismissed the reminder.
 */
export function shouldShowBackupReminder({
  entries = [],
  lastBackupAt = null,
  lastEntryAt = null,
  dismissedAt = null,
  nowMs = Date.now(),
  intervalDays = BACKUP_REMINDER_DAYS
} = {}) {
  if (!Array.isArray(entries) || entries.length === 0) return false;

  const intervalMs = intervalDays * MS_PER_DAY;
  const dismissedMs = parseIsoMs(dismissedAt);
  if (dismissedMs != null && nowMs - dismissedMs < intervalMs) {
    return false;
  }

  const lastBackupMs = parseIsoMs(lastBackupAt);
  if (lastBackupMs == null) {
    return true;
  }

  if (nowMs - lastBackupMs < intervalMs) {
    return false;
  }

  const lastEntryMs = parseIsoMs(lastEntryAt);
  if (lastEntryMs != null) {
    return lastEntryMs > lastBackupMs;
  }

  // Fallback for entries created before lastEntryAt tracking existed
  const backupDateKey = String(lastBackupAt).slice(0, 10);
  return entries.some((e) => {
    if (!e) return false;
    const updMs = parseIsoMs(e.updatedAt);
    if (updMs != null && updMs > lastBackupMs) return true;
    return typeof e.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && e.date > backupDateKey;
  });
}

/**
 * Safely migrates v1, v2, v3, or v4 state payloads into normalized v4 state
 * without losing any historical entries, weights, or ticks.
 */
export function normalizeState(raw, fallbackDate = formatDateKeyLocal(new Date())) {
  if (!raw || typeof raw !== 'object') return emptyState();

  let areas = [];
  if (Array.isArray(raw.areas)) {
    areas = raw.areas.map((a, idx) => {
      if (Array.isArray(a)) {
        const id = String(a[0] || makeId('area'));
        const name = String(a[2] || 'Area').slice(0, 40);
        const desc = String(a[4] || '').slice(0, 160);
        const legacyWeight = id === 'fit' || guessTracksWeight(name, desc);
        const metric = normalizeMetric(null, legacyWeight);
        return {
          id,
          icon: safeIcon(a[1]),
          name,
          color: safeColor(a[3] || PALETTE[idx % PALETTE.length]),
          description: desc,
          goalDays: Math.max(0, Math.min(7, parseInt(a[6], 10) || 0)),
          metric,
          tracksWeight: Boolean(metric.enabled && normalizeUnit(metric.unit) === 'kg')
        };
      }
      if (a && typeof a === 'object' && a.name) {
        const metric = normalizeMetric(a.metric, Boolean(a.tracksWeight));
        return {
          id: String(a.id || makeId('area')),
          icon: safeIcon(a.icon),
          name: String(a.name).slice(0, 40),
          color: safeColor(a.color || PALETTE[idx % PALETTE.length]),
          description: String(a.description || '').slice(0, 160),
          goalDays: Math.max(0, Math.min(7, parseInt(a.goalDays, 10) || 0)),
          metric,
          tracksWeight: Boolean(metric.enabled && normalizeUnit(metric.unit) === 'kg')
        };
      }
      return null;
    }).filter(Boolean);
  }

  const areaById = new Map(areas.map((a) => [a.id, a]));

  let entries = [];
  if (Array.isArray(raw.entries)) {
    entries = raw.entries.map((e) => {
      if (!e || typeof e !== 'object') return null;
      const areaId = String(e.areaId || e.area || INBOX_ID);
      const minVal = e.min != null && e.min !== '' ? Math.round(Number(e.min)) : null;
      const validMin = Number.isFinite(minVal) && minVal > 0 ? minVal : null;
      const kgVal = e.kg != null && e.kg !== '' ? Number(e.kg) : null;
      const validKg = Number.isFinite(kgVal) && kgVal > 0 ? kgVal : null;

      // Migrate legacy kg into generic metricValue/metricUnit cleanly
      let rawMv = e.metricValue != null && e.metricValue !== '' ? Number(e.metricValue) : null;
      let metricValue = Number.isFinite(rawMv) && rawMv > 0 ? Math.round(rawMv * 100) / 100 : null;
      let metricUnit = e.metricUnit ? String(e.metricUnit).trim().slice(0, 18) : null;

      if (metricValue == null && validKg != null) {
        metricValue = validKg;
        metricUnit = 'kg';
      }

      const areaObj = areaById.get(areaId);
      if (metricValue == null && validMin != null && areaObj?.metric?.enabled && normalizeUnit(areaObj.metric.unit) === 'min') {
        metricValue = validMin;
        metricUnit = areaObj.metric.unit || 'min';
      }

      const syncedKg = validKg != null
        ? validKg
        : (metricValue != null && normalizeUnit(metricUnit) === 'kg' ? metricValue : null);

      return {
        id: String(e.id || makeId('ent')),
        date: String(e.date || fallbackDate),
        areaId,
        text: String(e.text || '').trim() || 'Activity',
        min: validMin,
        kg: syncedKg,
        metricValue,
        metricUnit: metricValue != null ? (metricUnit || areaObj?.metric?.unit || null) : null,
        suggestedAreaName: e.suggestedAreaName ? String(e.suggestedAreaName).slice(0, 32) : null,
        updatedAt: e.updatedAt || null
      };
    }).filter(Boolean);
  }

  const ticks = (raw.ticks && typeof raw.ticks === 'object' && !Array.isArray(raw.ticks))
    ? { ...raw.ticks }
    : {};

  const dailyMeta = {};
  if (raw.dailyMeta && typeof raw.dailyMeta === 'object' && !Array.isArray(raw.dailyMeta)) {
    for (const [k, v] of Object.entries(raw.dailyMeta)) {
      if (v && typeof v === 'object') {
        const energy = ['low', 'steady', 'high'].includes(v.energy) ? v.energy : null;
        if (energy) dailyMeta[k] = { energy };
      }
    }
  }

  let reminders = [];
  if (Array.isArray(raw.reminders)) {
    reminders = raw.reminders
      .map((r) => {
        if (!r || typeof r !== 'object') return null;
        const text = String(r.text || '').trim().slice(0, 140);
        if (!text) return null;
        const date = /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || '')) ? String(r.date) : fallbackDate;
        const status = r.status === 'done' ? 'done' : 'open';
        return {
          id: String(r.id || makeId('rem')),
          text,
          date,
          status,
          createdAt: r.createdAt || new Date().toISOString()
        };
      })
      .filter(Boolean);
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    areas,
    entries,
    ticks,
    dailyMeta,
    reminders
  };
}

/**
 * Returns active (open) reminders organized gently for Today (including quiet
 * rollover from yesterday/earlier with neutral labels) and Tomorrow.
 */
export function getActiveRemindersForView(reminders = [], todayKey = formatDateKeyLocal(new Date())) {
  const yesterdayKey = shiftDateKey(todayKey, -1);
  const tomorrowKey = shiftDateKey(todayKey, 1);

  const open = (reminders || []).filter((r) => r && r.status !== 'done' && String(r.text || '').trim());
  const todayItems = [];
  const tomorrowItems = [];

  for (const r of open) {
    if (r.date <= todayKey) {
      const rolloverLabel = r.date < todayKey
        ? (r.date === yesterdayKey ? 'From yesterday' : 'From earlier')
        : null;
      todayItems.push({ ...r, bucket: 'today', rolloverLabel });
    } else {
      const futureLabel = r.date === tomorrowKey ? 'Tomorrow' : r.date;
      tomorrowItems.push({ ...r, bucket: 'tomorrow', rolloverLabel: futureLabel });
    }
  }

  return {
    todayItems,
    tomorrowItems,
    allActive: [...todayItems, ...tomorrowItems]
  };
}

/**
 * Extracts the numeric value of an entry for a given metric-enabled focus area.
 */
export function entryMetricValueForArea(entry, area) {
  if (!entry || !area?.metric?.enabled) return null;
  const targetNorm = normalizeUnit(area.metric.unit);
  if (entry.metricValue != null && (!entry.metricUnit || normalizeUnit(entry.metricUnit) === targetNorm)) {
    return Number(entry.metricValue);
  }
  if (targetNorm === 'kg' && entry.kg != null) return Number(entry.kg);
  if (targetNorm === 'min' && entry.min != null) return Number(entry.min);
  return null;
}

/**
 * Aggregates an area's numeric metric for a single day according to its mode ('sum' | 'latest').
 */
export function areaMetricOnDate(area, entries, dateKey) {
  if (!area?.metric?.enabled) return null;
  const dayVals = entries
    .filter((e) => e.areaId === area.id && e.date === dateKey)
    .map((e) => entryMetricValueForArea(e, area))
    .filter((v) => v != null && Number.isFinite(v) && v > 0);
  if (!dayVals.length) return null;
  if (area.metric.mode === 'latest') return dayVals[dayVals.length - 1];
  const total = dayVals.reduce((s, v) => s + v, 0);
  return Math.round(total * 100) / 100;
}

export function formatNumberCompact(n) {
  if (n == null || !Number.isFinite(Number(n))) return '';
  const v = Math.round(Number(n) * 100) / 100;
  return Number.isInteger(v) ? String(v) : String(v);
}

export function formatMetricShort(value, unit) {
  if (value == null || !Number.isFinite(Number(value))) return '';
  const u = String(unit || '').trim();
  if (normalizeUnit(u) === 'min') {
    const m = Math.round(Number(value));
    return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ' ' + (m % 60) + 'm' : ''}` : `${m} min`;
  }
  return u ? `${formatNumberCompact(value)} ${u}` : formatNumberCompact(value);
}

/**
 * 1-Click Starter Packs for zero-friction onboarding.
 */
export const STARTER_PACKS = [
  {
    id: 'balanced',
    title: 'Balanced Daily',
    icon: '🌿',
    tagline: 'Movement, focus, reading & gentle rest',
    areas: [
      {
        name: 'Movement',
        icon: '🏃',
        color: '#0f766e',
        description: 'walk, workout, yoga, gym, stretching',
        goalDays: 3,
        metric: { enabled: true, unit: 'min', mode: 'sum', target: 30 }
      },
      {
        name: 'Deep Work',
        icon: '💼',
        color: '#2563eb',
        description: 'work, focus, project, writing, coding',
        goalDays: 5,
        metric: { enabled: true, unit: 'min', mode: 'sum', target: 90 }
      },
      {
        name: 'Reading',
        icon: '📖',
        color: '#d97706',
        description: 'book, pages, novel, articles',
        goalDays: 4,
        metric: { enabled: true, unit: 'pages', mode: 'sum', target: 15 }
      },
      {
        name: 'Mindful Rest',
        icon: '🌿',
        color: '#16a34a',
        description: 'meditation, breathing, journal, nap, unwind',
        goalDays: 4,
        metric: { enabled: false, unit: '', mode: 'sum', target: null }
      }
    ]
  },
  {
    id: 'fitness',
    title: 'Fitness & Health',
    icon: '🏃',
    tagline: 'Workouts, distance, hydration & body weight',
    areas: [
      {
        name: 'Workouts',
        icon: '🏃',
        color: '#0f766e',
        description: 'gym, strength, workout, yoga, pilates, training',
        goalDays: 4,
        metric: { enabled: true, unit: 'min', mode: 'sum', target: 45 }
      },
      {
        name: 'Walks & Runs',
        icon: '👟',
        color: '#16a34a',
        description: 'run, walk, jog, cardio, steps',
        goalDays: 4,
        metric: { enabled: true, unit: 'km', mode: 'sum', target: 5 }
      },
      {
        name: 'Hydration',
        icon: '💧',
        color: '#0891b2',
        description: 'water, glasses, hydration, drink',
        goalDays: 6,
        metric: { enabled: true, unit: 'glasses', mode: 'sum', target: 8 }
      },
      {
        name: 'Body Weight',
        icon: '⚖️',
        color: '#2563eb',
        description: 'weight, weigh-in, scale, kg',
        goalDays: 3,
        metric: { enabled: true, unit: 'kg', mode: 'latest', target: null }
      }
    ]
  },
  {
    id: 'study',
    title: 'Study & Focus',
    icon: '📚',
    tagline: 'Study blocks, reading, practice & recharge',
    areas: [
      {
        name: 'Study Sessions',
        icon: '📚',
        color: '#4f46e5',
        description: 'study, course, lecture, flashcards, exam, language',
        goalDays: 5,
        metric: { enabled: true, unit: 'min', mode: 'sum', target: 60 }
      },
      {
        name: 'Reading',
        icon: '📖',
        color: '#d97706',
        description: 'textbook, book, papers, pages, articles',
        goalDays: 4,
        metric: { enabled: true, unit: 'pages', mode: 'sum', target: 20 }
      },
      {
        name: 'Practice & Notes',
        icon: '✍️',
        color: '#0f766e',
        description: 'notes, homework, exercises, coding, writing',
        goalDays: 4,
        metric: { enabled: false, unit: '', mode: 'sum', target: null }
      },
      {
        name: 'Rest & Recharge',
        icon: '🌿',
        color: '#16a34a',
        description: 'break, walk, rest, sleep, unwind',
        goalDays: 4,
        metric: { enabled: false, unit: '', mode: 'sum', target: null }
      }
    ]
  }
];
