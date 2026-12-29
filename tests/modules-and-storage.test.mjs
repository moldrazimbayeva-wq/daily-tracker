import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  STORAGE_KEY,
  API_KEY_STORAGE,
  GEMINI_KEY_STORAGE,
  AI_PROVIDER_STORAGE,
  LANG_STORAGE,
  THEME_STORAGE,
  BACKUP_TS_STORAGE,
  loadState,
  saveStateToBrowser,
  clearStoredState,
  getBackupTimestamps,
  markEntryActivity,
  markBackupDownloaded,
  dismissBackupReminderInStorage,
  buildBackupPayload,
  parseBackupText,
  shouldShowBackupReminder
} from '../storage.js';
import { createVoiceController, isVoiceSupported } from '../voice.js';
import { createRenderer, guessEmoji, areaStats, computeWeeklyActiveDays } from '../rendering.js';
import { createSettingsController } from '../settings.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    _map: map
  };
}

test('storage.js preserves all existing localStorage keys and handles save, backup, restore, and reminder metadata', () => {
  assert.equal(STORAGE_KEY, 'daily-tracker-v3');
  assert.equal(API_KEY_STORAGE, 'tracker-key');
  assert.equal(GEMINI_KEY_STORAGE, 'lumi-gemini-key');
  assert.equal(AI_PROVIDER_STORAGE, 'lumi-ai-provider');
  assert.equal(LANG_STORAGE, 'tracker-lang');
  assert.equal(THEME_STORAGE, 'tracker-theme');
  assert.equal(BACKUP_TS_STORAGE, 'tracker-lastbackup');

  const store = makeMemoryStorage();
  const initial = loadState(store);
  assert.deepEqual(initial.entries, []);

  initial.areas.push({ id: 'a_walk', icon: '🚶', name: 'Walk', color: '#0f766e', description: '', goalDays: 3 });
  initial.entries.push({ id: 'e_1', date: '2026-12-28', areaId: 'a_walk', text: 'Morning walk', min: 20 });

  const saveOk = saveStateToBrowser(initial, store);
  assert.equal(saveOk.ok, true);

  const reloaded = loadState(store);
  assert.equal(reloaded.areas.length, 1);
  assert.equal(reloaded.entries.length, 1);
  assert.equal(reloaded.entries[0].text, 'Morning walk');

  // Backup payload round-trip
  const backupJson = JSON.stringify(buildBackupPayload(reloaded, '2026-12-28T10:00:00Z'));
  const restored = parseBackupText(backupJson, '2026-12-28');
  assert.equal(restored.entries[0].text, 'Morning walk');

  // Backup reminder timestamps cycle: entry -> remind -> dismiss -> backup
  const t0 = '2026-12-10T10:00:00Z';
  const tEntry = '2026-12-26T10:00:00Z';
  const nowMs = Date.parse('2026-12-28T10:00:00Z');
  markBackupDownloaded(store, t0);
  markEntryActivity(store, tEntry);
  assert.equal(
    shouldShowBackupReminder({ entries: reloaded.entries, ...getBackupTimestamps(store), nowMs }),
    true
  );

  dismissBackupReminderInStorage(store, '2026-12-28T09:00:00Z');
  assert.equal(
    shouldShowBackupReminder({ entries: reloaded.entries, ...getBackupTimestamps(store), nowMs }),
    false
  );

  markBackupDownloaded(store, '2026-12-28T10:00:00Z');
  assert.equal(getBackupTimestamps(store).dismissedAt, null);
  assert.equal(
    shouldShowBackupReminder({ entries: reloaded.entries, ...getBackupTimestamps(store), nowMs }),
    false
  );

  assert.equal(clearStoredState(store), true);
  assert.equal(loadState(store).entries.length, 0);
});

test('voice.js, rendering.js, and settings.js export expected module APIs cleanly', () => {
  assert.equal(typeof createVoiceController, 'function');
  assert.equal(typeof isVoiceSupported, 'function');
  assert.equal(typeof createRenderer, 'function');
  assert.equal(typeof createSettingsController, 'function');
  assert.equal(guessEmoji('Morning yoga'), '🧘');

  const st = {
    areas: [{ id: 'a1', name: 'Move' }],
    entries: [{ id: 'e1', date: '2026-12-28', areaId: 'a1', text: 'Run', min: 30 }],
    ticks: {}
  };
  assert.deepEqual(areaStats(st, 'a1', '2026-12-28', '2026-12-28'), { min: 30, count: 1, days: 1 });
  assert.equal(typeof computeWeeklyActiveDays(st), 'number');
});

test('sw.js precaches all modules and assets on disk, and only one manifest file exists', () => {
  const swText = fs.readFileSync(path.join(ROOT_DIR, 'sw.js'), 'utf8');
  const cacheMatch = swText.match(/const CACHE_NAME = '([^']+)'/);
  assert.ok(cacheMatch && cacheMatch[1] !== 'lazlu-v18', 'CACHE_NAME should be bumped past lazlu-v18');

  const arrayMatch = swText.match(/const PRECACHE_ASSETS = \[([\s\S]*?)\];/);
  assert.ok(arrayMatch, 'PRECACHE_ASSETS array should exist in sw.js');
  const assets = [...arrayMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

  for (const required of ['app.js', 'storage.js', 'voice.js', 'rendering.js', 'settings.js', 'manifest.json']) {
    assert.ok(assets.includes(required), `PRECACHE_ASSETS should include ${required}`);
  }
  assert.ok(!assets.includes('manifest.webmanifest'), 'Duplicate manifest.webmanifest should not be precached');

  for (const asset of assets) {
    if (asset === './') continue;
    assert.ok(fs.existsSync(path.join(ROOT_DIR, asset)), `Precached asset should exist on disk: ${asset}`);
  }

  assert.ok(fs.existsSync(path.join(ROOT_DIR, 'manifest.json')));
  assert.ok(!fs.existsSync(path.join(ROOT_DIR, 'manifest.webmanifest')));
});
