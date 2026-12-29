/**
 * DOM rendering, icon picker, and calm weekly rhythm stats for Lazlu Tracker.
 */

import { INBOX_ID, normalizeUnit, parseDateKeyLocal, suggestAreaName } from './parser.js';
import {
  PALETTE,
  STARTER_PACKS,
  safeColor,
  safeIcon,
  getActiveRemindersForView,
  areaMetricOnDate,
  entryMetricValueForArea,
  formatMetricShort,
  formatNumberCompact
} from './state-schema.js';
import {
  BACKUP_REMINDER_DAYS,
  shouldShowBackupReminder,
  getBackupTimestamps,
  dateKey,
  today,
  addDays,
  mondayOf,
  userLocale,
  formatMin,
  formatDateHeading,
  formatFriendlyDateRef
} from './storage.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

export const ICON_CATEGORIES = [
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

export const EMOJI_CHOICES = ICON_CATEGORIES.flatMap((c) => c.icons);

export const normalizeEmoji = (e) => String(e || '').trim().replace(/\uFE0F/g, '');

export function renderIconPickerMarkup(selectedIcon, dataAttr = 'data-pick-emoji') {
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

export function syncEmojiSelectionInContainer(container, value, dataAttr = 'data-pick-emoji') {
  if (!container) return;
  const selNorm = normalizeEmoji(value);
  container.querySelectorAll(`[${dataAttr}]`).forEach((btn) => {
    const isSel = Boolean(selNorm) && normalizeEmoji(btn.getAttribute(dataAttr)) === selNorm;
    btn.classList.toggle('sel', isSel);
    btn.setAttribute('aria-pressed', isSel ? 'true' : 'false');
  });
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

export function guessEmoji(name) {
  const s = String(name || '');
  for (const [re, emoji] of EMOJI_HINTS) {
    if (re.test(s)) return emoji;
  }
  return '✨';
}

/* ---------------- Stats Helpers (Calm Weekly Rhythm — No Guilt Streaks) ---------------- */

export function hasEntriesOn(state, d, areaId) {
  return state.entries.some((e) => e.date === d && e.areaId === areaId);
}

export function isDoneOn(state, d, areaId) {
  return Boolean(state.ticks[`${d}|${areaId}`] || hasEntriesOn(state, d, areaId));
}

export function areaStats(state, areaId, fromDate, toDate) {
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

export function last7Short(state, areaId) {
  const s = areaStats(state, areaId, dateKey(addDays(new Date(), -6)), today());
  return s.min ? formatMin(s.min) : `${s.days}d`;
}

export function computeWeeklyActiveDays(state) {
  if (!state.areas.length) return 0;
  const mon = mondayOf(new Date());
  let count = 0;
  for (let i = 0; i < 7; i++) {
    const dk = dateKey(addDays(mon, i));
    if (dk > today()) break;
    if (state.areas.some((a) => isDoneOn(state, dk, a.id))) count++;
  }
  return count;
}

/* ---------------- DOM Renderer Factory ---------------- */

export function createRenderer({
  $,
  getState,
  getSelectedDate,
  setSelectedDate,
  getActiveView,
  getOpenAreaId,
  getEditingEntryId,
  getPendingSuggestedAreas,
  getRecentlyUpdatedIds,
  getRecentlyLandedAreaIds,
  getRemindersExpanded,
  setRemindersExpanded,
  getSaveErrorMessage,
  closeDetail
}) {
  function areaOptionsHtml(selectedId) {
    const state = getState();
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

  function renderEntryRow(entry, { showDate = false } = {}) {
    const state = getState();
    const area = state.areas.find((a) => a.id === entry.areaId);
    const icon = area ? area.icon : '📥';
    const areaName = area ? area.name : 'Other / Inbox';
    const isUpdated = getRecentlyUpdatedIds().has(entry.id);

    if (getEditingEntryId() === entry.id) {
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

  function renderSaveWarning() {
    const banner = $('#saveWarningBanner');
    if (!banner) return;
    const msg = getSaveErrorMessage();
    if (msg) {
      const textEl = $('#saveWarningText');
      if (textEl) textEl.textContent = msg;
      banner.hidden = false;
    } else {
      banner.hidden = true;
    }
  }

  function renderBackupReminder() {
    const section = $('#backupReminder');
    if (!section) return;
    if (getSaveErrorMessage()) {
      section.hidden = true;
      return;
    }
    const { lastBackupAt, lastEntryAt, dismissedAt } = getBackupTimestamps();
    const show = shouldShowBackupReminder({
      entries: getState().entries,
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

  function renderInbox() {
    const state = getState();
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
    let activeDay = getSelectedDate();
    if (activeDay > t) {
      activeDay = t;
      setSelectedDate(t);
    }
    const label = $('#dateLabel');
    if (label) label.textContent = formatDateHeading(activeDay);
    const picker = $('#datePickerInput');
    if (picker) {
      picker.max = t;
      picker.value = activeDay;
    }
    const nextBtn = $('#nextDayBtn');
    if (nextBtn) nextBtn.disabled = activeDay >= t;
    const jumpBtn = $('#jumpTodayBtn');
    if (jumpBtn) jumpBtn.hidden = activeDay === t;
  }

  function renderEnergyStrip() {
    const state = getState();
    const cur = state.dailyMeta?.[getSelectedDate()]?.energy || null;
    document.querySelectorAll('#energyStrip .energy-pill').forEach((btn) => {
      btn.setAttribute('aria-pressed', btn.dataset.energy === cur ? 'true' : 'false');
    });
  }

  function renderSuggestedAreas() {
    const card = $('#suggestedAreasCard');
    if (!card) return;
    const pending = getPendingSuggestedAreas();
    if (!pending.length || getState().areas.length > 0) {
      card.hidden = true;
      return;
    }
    card.hidden = false;
    $('#suggestedChips').innerHTML = pending.map((s, idx) => {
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
    const isInsights = getActiveView() === 'insights';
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

  function renderReminders() {
    const section = $('#remindSection');
    if (!section) return;
    const t = today();
    const { todayItems, tomorrowItems, allActive } = getActiveRemindersForView(getState().reminders, t);
    const hasAny = allActive.length > 0;

    section.classList.toggle('is-empty', !hasAny);

    const summary = $('#remindSummary');
    const count = $('#remindCount');
    const chevron = $('#remindChevron');
    const toggleBtn = $('#remindToggleBtn');
    const body = $('#remindBody');
    const list = $('#remindList');

    if (!hasAny) {
      setRemindersExpanded(false);
      summary.textContent = 'Remind me';
      count.hidden = true;
      chevron.hidden = true;
      toggleBtn.setAttribute('aria-expanded', 'false');
      body.hidden = true;
      list.innerHTML = '';
      return;
    }

    const expanded = getRemindersExpanded();
    const topItem = todayItems[0] || tomorrowItems[0];
    summary.textContent = todayItems.length ? topItem.text : `Tomorrow · ${topItem.text}`;
    count.textContent = String(allActive.length);
    count.hidden = false;
    chevron.hidden = false;
    toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    body.hidden = !expanded;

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
    const state = getState();
    const loc = userLocale();
    const activeDay = getSelectedDate();

    renderDateSwitcher();
    renderEnergyStrip();
    renderViewVisibility();
    renderBackupReminder();
    renderReminders();

    // Calm weekly rhythm indicator (no punishing daily streaks)
    const weeklyDays = computeWeeklyActiveDays(state);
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
      const doneCount = state.areas.filter((a) => isDoneOn(state, activeDay, a.id)).length;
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

      const landedIds = getRecentlyLandedAreaIds();
      const tilesHtml = state.areas.map((a) => {
        const done = isDoneOn(state, activeDay, a.id);
        const dayMetricVal = a.metric?.enabled ? areaMetricOnDate(a, state.entries, activeDay) : null;
        const tileVal = dayMetricVal != null ? formatTileNumeric(dayMetricVal, a.metric.unit) : '';
        const landed = landedIds.has(a.id);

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
          ${days.map((d) => `<td><span class="dot${isDoneOn(state, dateKey(d), a.id) ? ' y' : ''}"></span></td>`).join('')}
          <td>${esc(last7Short(state, a.id))}</td>
        </tr>`).join('')}
      </table>`;
    }
  }

  function renderDetail() {
    const state = getState();
    const openAreaId = getOpenAreaId();
    const area = state.areas.find((a) => a.id === openAreaId);
    if (!area) {
      closeDetail();
      return;
    }

    const loc = userLocale();
    const t = today();
    const activeDay = getSelectedDate();
    const m0 = mondayOf(new Date());
    const tw = areaStats(state, area.id, dateKey(m0), t);
    const lw = areaStats(state, area.id, dateKey(addDays(m0, -7)), dateKey(addDays(m0, -1)));
    const days = Array.from({ length: 7 }, (_, i) => addDays(new Date(), i - 6));

    const useMetric = Boolean(area.metric?.enabled && area.metric.unit);
    const perDay = days.map((d) => {
      const dk = dateKey(d);
      const st = areaStats(state, area.id, dk, dk);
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
      const r = areaStats(state, area.id, dateKey(start), dateKey(addDays(start, 6)));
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

      <div class="sec-head"><h2>Add note for ${esc(formatFriendlyDateRef(activeDay))}</h2></div>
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

  function renderModalPickers(selectedColor) {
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

  return {
    renderSaveWarning,
    renderBackupReminder,
    renderDateSwitcher,
    renderEnergyStrip,
    renderSuggestedAreas,
    renderStarterPacks,
    renderViewVisibility,
    renderReminders,
    renderInbox,
    renderHome,
    renderDetail,
    renderModalPickers
  };
}
