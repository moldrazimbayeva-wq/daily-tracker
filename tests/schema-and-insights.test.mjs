import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION,
  STORAGE_KEY,
  STARTER_PACKS,
  emptyState,
  persistStateToStorage,
  BACKUP_REMINDER_DAYS,
  shouldShowBackupReminder,
  normalizeState,
  getActiveRemindersForView,
  areaMetricOnDate,
  formatMetricShort
} from '../state-schema.js';
import {
  computeArea30DayHeatmap,
  computeAreaNumericSeries,
  buildWeeklyRecapStats,
  composeLocalWeeklyRecap
} from '../insights.js';

test('v3 localStorage data with tracksWeight and kg entries migrates safely to v4 generic numeric schema', () => {
  const legacyV3 = {
    schemaVersion: 3,
    areas: [
      { id: 'area_fit', icon: '🏃', name: 'Fitness', color: '#0f766e', description: 'gym, run', goalDays: 4, tracksWeight: true },
      { id: 'area_read', icon: '📖', name: 'Reading', color: '#d97706', description: 'book', goalDays: 5, tracksWeight: false }
    ],
    entries: [
      { id: 'ent_1', date: '2026-12-26', areaId: 'area_fit', text: 'Morning weigh-in', min: null, kg: 68.4, suggestedAreaName: null, updatedAt: null },
      { id: 'ent_2', date: '2026-12-27', areaId: 'area_fit', text: 'Gym workout', min: 45, kg: null, suggestedAreaName: null, updatedAt: null },
      { id: 'ent_3', date: '2026-12-28', areaId: 'area_read', text: 'Novel', min: 30, kg: null, suggestedAreaName: null, updatedAt: null }
    ],
    ticks: { '2026-12-25|area_read': true }
  };

  const migrated = normalizeState(legacyV3, '2026-12-28');
  assert.equal(migrated.schemaVersion, SCHEMA_VERSION);
  assert.equal(migrated.areas.length, 2);
  assert.equal(migrated.entries.length, 3);
  assert.deepEqual(migrated.ticks, { '2026-12-25|area_read': true });
  assert.deepEqual(migrated.dailyMeta, {});

  const fit = migrated.areas.find((a) => a.id === 'area_fit');
  assert.deepEqual(fit.metric, { enabled: true, unit: 'kg', mode: 'latest', target: null });
  assert.equal(fit.tracksWeight, true);

  const read = migrated.areas.find((a) => a.id === 'area_read');
  assert.equal(read.metric.enabled, false);

  const weighIn = migrated.entries.find((e) => e.id === 'ent_1');
  assert.equal(weighIn.kg, 68.4);
  assert.equal(weighIn.metricValue, 68.4);
  assert.equal(weighIn.metricUnit, 'kg');

  // Round-trip JSON backup/restore preserves everything cleanly
  const restored = normalizeState(JSON.parse(JSON.stringify(migrated)), '2026-12-28');
  assert.deepEqual(restored, migrated);
});

test('generic numeric aggregation respects Daily total (sum) vs Latest value (latest)', () => {
  const waterArea = { id: 'a_water', name: 'Water', metric: { enabled: true, unit: 'glasses', mode: 'sum', target: 8 } };
  const weightArea = { id: 'a_weight', name: 'Weight', metric: { enabled: true, unit: 'kg', mode: 'latest', target: null } };

  const entries = [
    { id: 'e1', date: '2026-12-28', areaId: 'a_water', text: 'Morning water', metricValue: 3, metricUnit: 'glasses' },
    { id: 'e2', date: '2026-12-28', areaId: 'a_water', text: 'Afternoon water', metricValue: 4, metricUnit: 'glasses' },
    { id: 'e3', date: '2026-12-28', areaId: 'a_weight', text: 'Morning scale', metricValue: 68.6, metricUnit: 'kg', kg: 68.6 },
    { id: 'e4', date: '2026-12-28', areaId: 'a_weight', text: 'Evening scale', metricValue: 68.4, metricUnit: 'kg', kg: 68.4 }
  ];

  assert.equal(areaMetricOnDate(waterArea, entries, '2026-12-28'), 7);
  assert.equal(areaMetricOnDate(weightArea, entries, '2026-12-28'), 68.4);
  assert.equal(formatMetricShort(90, 'min'), '1h 30m');
  assert.equal(formatMetricShort(68.4, 'kg'), '68.4 kg');
});

test('starter packs contain clean, valid focus area presets', () => {
  assert.ok(STARTER_PACKS.length >= 3);
  for (const pack of STARTER_PACKS) {
    assert.ok(pack.id && pack.title && pack.areas.length >= 3);
    for (const a of pack.areas) {
      assert.ok(a.name && a.icon && /^#[0-9a-f]{6}$/i.test(a.color));
    }
  }
});

test('30-day rolling consistency heatmap, numeric trends, and anti-guilt Weekly Lazlu Recap work accurately', () => {
  const state = normalizeState({
    areas: [
      { id: 'a_move', icon: '🏃', name: 'Movement', color: '#0f766e', goalDays: 3, metric: { enabled: true, unit: 'min', mode: 'sum', target: 30 } },
      { id: 'a_read', icon: '📖', name: 'Reading', color: '#d97706', goalDays: 4, metric: { enabled: true, unit: 'pages', mode: 'sum', target: 20 } }
    ],
    entries: [
      { id: 'e1', date: '2026-12-22', areaId: 'a_move', text: 'Walk', min: 30, metricValue: 30, metricUnit: 'min' },
      { id: 'e2', date: '2026-12-24', areaId: 'a_move', text: 'Yoga', min: 45, metricValue: 45, metricUnit: 'min' },
      { id: 'e3', date: '2026-12-27', areaId: 'a_move', text: 'Stretch', min: 15, metricValue: 15, metricUnit: 'min' },
      { id: 'e4', date: '2026-12-28', areaId: 'a_read', text: 'Novel', min: 25, metricValue: 20, metricUnit: 'pages' }
    ],
    ticks: { '2026-12-26|a_read': true },
    dailyMeta: {
      '2026-12-27': { energy: 'low' },
      '2026-12-28': { energy: 'steady' }
    }
  }, '2026-12-28');

  const heatmap = computeArea30DayHeatmap(state.areas[0], state, '2026-12-28');
  assert.equal(heatmap.cells.length, 30);
  assert.equal(heatmap.activeDays, 3);
  assert.equal(heatmap.consistencyPct, 10);

  const series = computeAreaNumericSeries(state.areas[0], state, '2026-12-28');
  assert.equal(series.points.length, 3);
  assert.equal(series.latest, 15);
  assert.equal(series.avg, 30);
  assert.equal(series.delta, -15);

  const stats = buildWeeklyRecapStats(state, '2026-12-28');
  assert.equal(stats.activeDayCount, 5);
  assert.equal(stats.goalsReached.length, 1);
  assert.equal(stats.lowEnergyDays.length, 1);
  assert.equal(stats.lowEnergyWithActivity.length, 1);

  const recap = composeLocalWeeklyRecap(stats);
  assert.ok(recap.length > 40);
  assert.match(recap, /Movement/);
  assert.match(recap, /low-energy/i);
  // Anti-guilt audit: zero shame words
  assert.doesNotMatch(recap, /\b(?:failed|missed|broken streak|overdue|lazy)\b/i);
});

test('v5 reminders persist through backup/restore and roll yesterday items quietly into today without guilt', () => {
  const payload = {
    schemaVersion: 5,
    areas: [],
    entries: [],
    ticks: {},
    dailyMeta: {},
    reminders: [
      { id: 'rem_y', text: 'Call dentist', date: '2026-12-27', status: 'open', createdAt: '2026-12-27T09:00:00Z' },
      { id: 'rem_t', text: 'Buy oat milk', date: '2026-12-28', status: 'open', createdAt: '2026-12-28T08:00:00Z' },
      { id: 'rem_tm', text: 'Pack gym bag', date: '2026-12-29', status: 'open', createdAt: '2026-12-28T09:00:00Z' },
      { id: 'rem_done', text: 'Already finished', date: '2026-12-28', status: 'done', createdAt: '2026-12-28T07:00:00Z' }
    ]
  };

  const normalized = normalizeState(payload, '2026-12-28');
  assert.equal(normalized.reminders.length, 4);

  // Backup/restore JSON round-trip preserves reminders
  const restored = normalizeState(JSON.parse(JSON.stringify(normalized)), '2026-12-28');
  assert.deepEqual(restored.reminders, normalized.reminders);

  const view = getActiveRemindersForView(restored.reminders, '2026-12-28');
  assert.equal(view.allActive.length, 3);
  assert.equal(view.todayItems.length, 2);
  assert.equal(view.tomorrowItems.length, 1);
  assert.equal(view.todayItems[0].text, 'Call dentist');
  assert.equal(view.todayItems[0].rolloverLabel, 'From yesterday');
  assert.equal(view.todayItems[1].rolloverLabel, null);
  assert.equal(view.tomorrowItems[0].rolloverLabel, 'Tomorrow');
});

test('persistStateToStorage reports quota/storage errors and clears cleanly once saving succeeds again', () => {
  const sample = emptyState();
  sample.entries.push({ id: 'ent_1', date: '2026-12-28', areaId: 'inbox', text: 'Walk' });

  const quotaStorage = {
    setItem() {
      const err = new Error('Storage quota exceeded');
      err.name = 'QuotaExceededError';
      throw err;
    }
  };
  const quotaRes = persistStateToStorage(quotaStorage, sample, STORAGE_KEY);
  assert.equal(quotaRes.ok, false);
  assert.match(quotaRes.reason, /full/i);
  assert.match(quotaRes.reason, /backup/i);

  const missingRes = persistStateToStorage(null, sample, STORAGE_KEY);
  assert.equal(missingRes.ok, false);
  assert.match(missingRes.reason, /backup/i);

  const saved = new Map();
  const workingStorage = {
    setItem(k, v) { saved.set(k, v); }
  };
  const okRes = persistStateToStorage(workingStorage, sample, STORAGE_KEY);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.reason, null);
  assert.ok(saved.has(STORAGE_KEY));
  assert.equal(JSON.parse(saved.get(STORAGE_KEY)).schemaVersion, SCHEMA_VERSION);
});

test('shouldShowBackupReminder triggers gently after 14 days with new entries and respects dismissal', () => {
  const now = Date.parse('2026-12-28T12:00:00Z');
  const daysAgo = (d) => new Date(now - d * 24 * 60 * 60 * 1000).toISOString();
  const sampleEntries = [{ id: 'e1', date: '2026-12-28', areaId: 'inbox', text: 'Walk' }];

  // No entries -> never remind
  assert.equal(shouldShowBackupReminder({ entries: [], nowMs: now }), false);

  // New entries and never backed up -> remind
  assert.equal(shouldShowBackupReminder({ entries: sampleEntries, lastBackupAt: null, nowMs: now }), true);

  // Dismissed 3 days ago -> stay dismissed
  assert.equal(
    shouldShowBackupReminder({ entries: sampleEntries, lastBackupAt: null, dismissedAt: daysAgo(3), nowMs: now }),
    false
  );

  // Dismissed 15 days ago -> gentle reminder can return
  assert.equal(
    shouldShowBackupReminder({ entries: sampleEntries, lastBackupAt: null, dismissedAt: daysAgo(15), nowMs: now }),
    true
  );

  // Backed up 5 days ago -> no reminder even with newer entries
  assert.equal(
    shouldShowBackupReminder({
      entries: sampleEntries,
      lastBackupAt: daysAgo(5),
      lastEntryAt: daysAgo(1),
      nowMs: now
    }),
    false
  );

  // Backed up 20 days ago, but NO new entries since backup -> no reminder
  assert.equal(
    shouldShowBackupReminder({
      entries: [{ id: 'e0', date: '2026-12-01', areaId: 'inbox', text: 'Old walk' }],
      lastBackupAt: daysAgo(20),
      lastEntryAt: daysAgo(22),
      nowMs: now
    }),
    false
  );

  // Backed up 20 days ago AND new entry added 2 days ago -> remind
  assert.equal(
    shouldShowBackupReminder({
      entries: sampleEntries,
      lastBackupAt: daysAgo(20),
      lastEntryAt: daysAgo(2),
      nowMs: now
    }),
    true
  );

  // Legacy user (no lastEntryAt stored yet) with entry dated after lastBackupAt -> remind
  assert.equal(
    shouldShowBackupReminder({
      entries: sampleEntries,
      lastBackupAt: daysAgo(16),
      lastEntryAt: null,
      nowMs: now
    }),
    true
  );

  assert.equal(BACKUP_REMINDER_DAYS, 14);
});



