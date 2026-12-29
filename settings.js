/**
 * Settings modal, theme/sound preferences, AI key management, and backup/restore wiring for Lazlu Tracker.
 */

import { emptyState } from './state-schema.js';
import { getProxyEndpoint, getTrialRemaining, getProviderDisplayInfo } from './ai-client.js';
import { isSoundEnabled, setSoundEnabled, playWakeSound, playUndoSound } from './sounds.js';
import {
  today,
  getApiKey,
  setApiKey,
  clearApiKey,
  getGeminiKey,
  setGeminiKey,
  clearGeminiKey,
  getAiProvider,
  setAiProvider,
  getActiveAiProvider,
  getSavedVoiceLang,
  setVoiceLang,
  getSavedTheme,
  setSavedTheme,
  getBackupTimestamps,
  markBackupDownloaded,
  dismissBackupReminderInStorage,
  buildBackupPayload,
  parseBackupText,
  clearStoredState
} from './storage.js';

export function createSettingsController({
  $,
  getState,
  setState,
  getOpenAreaId,
  saveState,
  render,
  renderHome,
  renderSaveWarning,
  renderBackupReminder,
  clearSaveError,
  showBanner,
  hideBanner,
  setAssistantUI,
  defaultIdleBubble,
  silenceCompanion,
  pushUiHistory,
  closeDetail,
  onAfterReset,
  onAfterRestore
}) {
  function updateBackupInfo() {
    const el = $('#backupInfo');
    if (!el) return;
    const state = getState();
    const { lastBackupAt } = getBackupTimestamps();
    const remCount = (state.reminders || []).filter((r) => r.status !== 'done').length;
    const remPart = remCount ? `, ${remCount} ${remCount === 1 ? 'reminder' : 'reminders'}` : '';
    el.textContent = `${state.areas.length} focus ${state.areas.length === 1 ? 'area' : 'areas'}, ${state.entries.length} ${state.entries.length === 1 ? 'entry' : 'entries'}${remPart} stored locally. ${lastBackupAt ? `Last backup: ${lastBackupAt.slice(0, 10)}.` : 'No backup downloaded yet.'}`;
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
    $('#voiceLangSelect').value = getSavedVoiceLang();
    updateSettingsAiStatus();
    updateBackupInfo();
    const modal = $('#settingsModal');
    const wasHidden = modal.hidden;
    modal.hidden = false;
    if (wasHidden && !(history.state?.lumiView === 'modal' && history.state?.modal === 'settings')) {
      pushUiHistory({ lumiView: 'modal', modal: 'settings', detail: getOpenAreaId() || null });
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

  function initSavedTheme() {
    const saved = getSavedTheme();
    if (saved) applyTheme(saved);
  }

  function toggleTheme() {
    const cur = document.documentElement.dataset.theme;
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const next = cur ? (cur === 'dark' ? 'light' : 'dark') : (prefersDark ? 'light' : 'dark');
    applyTheme(next);
    setSavedTheme(next);
  }

  function syncSoundBtn() {
    const on = isSoundEnabled();
    const btn = $('#soundBtn');
    if (!btn) return;
    btn.textContent = on ? '🔊' : '🔇';
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.title = on ? 'Lazlu sounds: on' : 'Lazlu sounds: muted';
  }

  function downloadBackup({ fromSettings = false } = {}) {
    const payload = buildBackupPayload(getState());
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `lazlu-backup-${today()}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    markBackupDownloaded();
    updateBackupInfo();
    renderBackupReminder();
    if (fromSettings) {
      const msg = $('#settingsMsg');
      if (msg) msg.textContent = 'Backup downloaded.';
    } else {
      showBanner('Backup file downloaded.');
    }
  }

  function dismissBackupReminder() {
    dismissBackupReminderInStorage();
    renderBackupReminder();
  }

  function bindSettingsEvents() {
    $('#soundBtn').addEventListener('click', () => {
      const next = !isSoundEnabled();
      setSoundEnabled(next);
      syncSoundBtn();
      if (next) playWakeSound();
      else silenceCompanion();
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
        setGeminiKey(val);
        $('#geminiKeyInput').value = '';
        $('#geminiKeyInput').placeholder = 'Gemini key saved — paste a new one to replace';
        $('#clearGeminiKeyBtn').hidden = false;
        if (getAiProvider() === 'local') {
          setAiProvider('auto');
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
      clearGeminiKey();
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
        setApiKey(val);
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
      clearApiKey();
      $('#apiKeyInput').placeholder = 'sk-ant-…';
      $('#clearKeyBtn').hidden = true;
      $('#settingsMsg').textContent = 'Anthropic API key removed.';
      updateModeTag();
      updateSettingsAiStatus();
    });

    $('#aiProviderSelect').addEventListener('change', (e) => {
      const val = e.target.value;
      setAiProvider(val);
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
      setVoiceLang(e.target.value);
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
        const normalized = parseBackupText(await file.text(), today());
        const current = getState();
        const ok = confirm(
          `Replace your current data (${current.entries.length} entries) with this backup (${normalized.areas.length} areas, ${normalized.entries.length} entries)?`
        );
        if (!ok) {
          e.target.value = '';
          return;
        }
        setState(normalized);
        onAfterRestore();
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
      setState(emptyState());
      onAfterReset();
      if (clearStoredState()) {
        clearSaveError();
        renderSaveWarning();
      }
      const hadSettingsModal = history.state?.lumiView === 'modal' && history.state?.modal === 'settings';
      const wasDetailOpen = Boolean(getOpenAreaId());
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
  }

  return {
    updateBackupInfo,
    updateModeTag,
    updateSettingsAiStatus,
    openSettingsModal,
    closeSettingsModal,
    applyTheme,
    initSavedTheme,
    toggleTheme,
    syncSoundBtn,
    downloadBackup,
    dismissBackupReminder,
    bindSettingsEvents
  };
}
