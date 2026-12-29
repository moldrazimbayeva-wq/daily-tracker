/**
 * Insights & History module for Lazlu Tracker:
 * - Calm 30-day rolling consistency heatmaps (consistency %, zero guilt/broken streaks)
 * - Clean inline SVG numeric trend charts for metric-enabled focus areas
 * - Weekly Lazlu Recap (local offline synthesis + optional AI-crafted reflection)
 */

import { parseDateKeyLocal, shiftDateKey } from './parser.js';
import {
  safeColor,
  areaMetricOnDate,
  formatMetricShort,
  formatNumberCompact
} from './state-schema.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

function isAreaActiveOn(state, dateKey, areaId) {
  return Boolean(
    state.ticks?.[`${dateKey}|${areaId}`] ||
    state.entries.some((e) => e.date === dateKey && e.areaId === areaId)
  );
}

/**
 * Computes a calm 30-day rolling consistency heatmap for a single focus area.
 */
export function computeArea30DayHeatmap(area, state, todayKey) {
  const cells = [];
  let activeDays = 0;

  for (let offset = 29; offset >= 0; offset--) {
    const dk = shiftDateKey(todayKey, -offset);
    const dayEntries = state.entries.filter((e) => e.areaId === area.id && e.date === dk);
    const ticked = Boolean(state.ticks?.[`${dk}|${area.id}`]);
    const active = ticked || dayEntries.length > 0;
    const minutes = dayEntries.reduce((s, e) => s + (Number(e.min) || 0), 0);
    const metricVal = area.metric?.enabled ? areaMetricOnDate(area, state.entries, dk) : null;
    const energy = state.dailyMeta?.[dk]?.energy || null;

    let intensity = 0;
    if (active) {
      activeDays++;
      if (area.metric?.enabled && area.metric.target && metricVal != null) {
        const ratio = metricVal / area.metric.target;
        intensity = ratio >= 1 ? 3 : (ratio >= 0.5 ? 2 : 1);
      } else if (minutes >= 45 || dayEntries.length >= 2) {
        intensity = 3;
      } else if (minutes >= 15 || dayEntries.length === 1) {
        intensity = 2;
      } else {
        intensity = 1;
      }
    }

    cells.push({ date: dk, active, intensity, minutes, metricVal, energy, isToday: dk === todayKey });
  }

  const consistencyPct = Math.round((activeDays / 30) * 100);
  return { area, cells, activeDays, consistencyPct };
}

/**
 * Computes a 30-day numeric data series for a metric-enabled focus area.
 */
export function computeAreaNumericSeries(area, state, todayKey, windowDays = 30) {
  if (!area?.metric?.enabled) return null;
  const points = [];
  for (let offset = windowDays - 1; offset >= 0; offset--) {
    const dk = shiftDateKey(todayKey, -offset);
    const val = areaMetricOnDate(area, state.entries, dk);
    if (val != null) {
      points.push({ date: dk, dayIndex: windowDays - 1 - offset, value: val });
    }
  }
  if (!points.length) {
    return { area, points: [], latest: null, avg: null, min: null, max: null, delta: null };
  }
  const vals = points.map((p) => p.value);
  const sum = vals.reduce((a, b) => a + b, 0);
  const latest = vals[vals.length - 1];
  const first = vals[0];
  return {
    area,
    points,
    latest,
    avg: Math.round((sum / vals.length) * 100) / 100,
    min: Math.min(...vals),
    max: Math.max(...vals),
    delta: points.length > 1 ? Math.round((latest - first) * 100) / 100 : null
  };
}

/**
 * Computes grounded, anti-guilt 7-day summary metrics for Weekly Lazlu Recap.
 */
export function buildWeeklyRecapStats(state, todayKey, locale = 'en-GB') {
  const days = [];
  for (let offset = 6; offset >= 0; offset--) {
    const dk = shiftDateKey(todayKey, -offset);
    const activeAreas = state.areas.filter((a) => isAreaActiveOn(state, dk, a.id));
    const entries = state.entries.filter((e) => e.date === dk);
    const minutes = entries.reduce((s, e) => s + (Number(e.min) || 0), 0);
    const energy = state.dailyMeta?.[dk]?.energy || null;
    const weekday = parseDateKeyLocal(dk).toLocaleDateString(locale, { weekday: 'long' });
    days.push({ date: dk, weekday, activeAreas, entryCount: entries.length, minutes, energy });
  }

  const activeDayCount = days.filter((d) => d.activeAreas.length > 0 || d.entryCount > 0).length;
  const totalMinutes = days.reduce((s, d) => s + d.minutes, 0);
  const totalEntries = days.reduce((s, d) => s + d.entryCount, 0);

  const areaSummaries = state.areas.map((a) => {
    const activeDays = days.filter((d) => d.activeAreas.some((x) => x.id === a.id)).length;
    const areaMin = state.entries
      .filter((e) => e.areaId === a.id && e.date >= days[0].date && e.date <= todayKey)
      .reduce((s, e) => s + (Number(e.min) || 0), 0);
    const metGoal = a.goalDays > 0 && activeDays >= a.goalDays;
    return { area: a, activeDays, minutes: areaMin, metGoal };
  });

  const sortedAreas = [...areaSummaries].sort((a, b) => b.activeDays - a.activeDays);
  const strongestArea = sortedAreas[0]?.activeDays > 0 ? sortedAreas[0] : null;
  const quietestArea = sortedAreas.length > 1 ? sortedAreas[sortedAreas.length - 1] : null;
  const goalsReached = areaSummaries.filter((a) => a.metGoal);

  const strongestDay = [...days].sort((a, b) => (b.activeAreas.length + b.entryCount) - (a.activeAreas.length + a.entryCount))[0];
  const lowEnergyDays = days.filter((d) => d.energy === 'low');
  const lowEnergyWithActivity = lowEnergyDays.filter((d) => d.activeAreas.length > 0 || d.entryCount > 0);

  // Build plain-text context for optional AI-enhanced recap
  const contextLines = [
    `Active days in past 7 days: ${activeDayCount} of 7 (${totalEntries} notes, ${totalMinutes} minutes total).`,
    strongestDay && (strongestDay.activeAreas.length > 0 || strongestDay.entryCount > 0)
      ? `Strongest day: ${strongestDay.weekday} (${strongestDay.activeAreas.length} active areas, ${strongestDay.entryCount} notes).`
      : 'Quiet resting week so far.',
    `Focus areas: ${areaSummaries.map((a) => `${a.area.name} (${a.activeDays}d${a.area.goalDays ? ` / goal ${a.area.goalDays}d` : ''})`).join(', ') || 'None yet'}.`,
    lowEnergyDays.length
      ? `Low-energy days: ${lowEnergyDays.length} (${lowEnergyWithActivity.length} with gentle activity, ${lowEnergyDays.length - lowEnergyWithActivity.length} resting).`
      : 'No low-energy days tagged this week.'
  ];

  return {
    days,
    activeDayCount,
    totalMinutes,
    totalEntries,
    areaSummaries,
    strongestArea,
    quietestArea,
    goalsReached,
    strongestDay: strongestDay && (strongestDay.activeAreas.length > 0 || strongestDay.entryCount > 0) ? strongestDay : null,
    lowEnergyDays,
    lowEnergyWithActivity,
    summaryContext: contextLines.join('\n')
  };
}

/**
 * Generates a warm, grounded, strictly anti-guilt Weekly Lazlu Recap offline.
 */
export function composeLocalWeeklyRecap(stats) {
  if (!stats || (stats.activeDayCount === 0 && stats.totalEntries === 0)) {
    return "It's been a quiet, resting week — and restarting gently is always enough. Whenever you're ready, try logging just one tiny 5-minute moment next week so we can celebrate showing up together.";
  }

  const sentences = [];

  // 1. What went well
  if (stats.goalsReached.length) {
    const names = stats.goalsReached.slice(0, 2).map((g) => g.area.name).join(' and ');
    sentences.push(
      `What a steady week — you showed up on ${stats.activeDayCount} of the last 7 days and reached your gentle weekly rhythm in ${names}.`
    );
  } else if (stats.strongestArea) {
    sentences.push(
      `You showed up on ${stats.activeDayCount} of the last 7 days, with ${stats.strongestArea.area.name} leading the way (${stats.strongestArea.activeDays} active ${stats.strongestArea.activeDays === 1 ? 'day' : 'days'}).`
    );
  } else {
    sentences.push(`You checked in on ${stats.activeDayCount} of the last 7 days — showing up counts.`);
  }

  // 2. Strongest day / rhythm
  if (stats.strongestDay) {
    sentences.push(
      `${stats.strongestDay.weekday} had your brightest momentum, with ${stats.strongestDay.entryCount || stats.strongestDay.activeAreas.length} moments tucked in.`
    );
  }

  // 3. Low-energy empathy & resilience
  if (stats.lowEnergyDays.length) {
    if (stats.lowEnergyWithActivity.length) {
      sentences.push(
        `Even across ${stats.lowEnergyDays.length} low-energy ${stats.lowEnergyDays.length === 1 ? 'day' : 'days'}, you still gently showed up on ${stats.lowEnergyWithActivity.length} — taking small steps while honoring your energy.`
      );
    } else {
      sentences.push(
        `You gave yourself space to rest on ${stats.lowEnergyDays.length} low-energy ${stats.lowEnergyDays.length === 1 ? 'day' : 'days'}, which keeps your pace sustainable.`
      );
    }
  }

  // 4. One soft suggestion for next week
  if (stats.quietestArea && stats.quietestArea.activeDays === 0) {
    sentences.push(
      `For next week, maybe invite one easy, low-pressure 5-minute moment for ${stats.quietestArea.area.name} — or keep letting it rest if your energy is needed elsewhere.`
    );
  } else if (stats.strongestArea) {
    sentences.push(
      `For next week, keep leaning on ${stats.strongestArea.area.name} as your cozy anchor and let everything else stay light.`
    );
  }

  return sentences.join(' ');
}

function renderTrendChartSvg(series) {
  const { area, points } = series;
  const color = safeColor(area.color);
  const w = 320;
  const h = 104;
  const padL = 8;
  const padR = 8;
  const padT = 14;
  const padB = 18;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const target = area.metric?.target || null;
  const allVals = target ? [...points.map((p) => p.value), target] : points.map((p) => p.value);
  const minV = Math.min(...allVals);
  const maxV = Math.max(...allVals);
  const span = maxV - minV || (maxV || 1);
  const yMin = minV === maxV ? Math.max(0, minV * 0.7) : Math.max(0, minV - span * 0.14);
  const yMax = maxV + span * 0.14;
  const ySpan = yMax - yMin || 1;

  const toX = (dayIndex) => padL + (dayIndex / 29) * plotW;
  const toY = (v) => padT + plotH - ((v - yMin) / ySpan) * plotH;

  const coords = points.map((p) => ({ x: toX(p.dayIndex), y: toY(p.value), ...p }));
  const linePts = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaPath = coords.length > 1
    ? `M ${coords[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${coords.map((c) => `${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' L ')} L ${coords[coords.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
    : '';

  const targetLine = target != null
    ? `<line x1="${padL}" y1="${toY(target).toFixed(1)}" x2="${w - padR}" y2="${toY(target).toFixed(1)}" stroke="${color}" stroke-width="1" stroke-dasharray="4 4" opacity="0.5"/>
       <text x="${w - padR}" y="${Math.max(10, toY(target) - 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="currentColor" opacity="0.55">target ${esc(formatNumberCompact(target))}</text>`
    : '';

  const dots = coords.map((c) =>
    `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.1" fill="${color}" stroke="var(--surface)" stroke-width="1.4"><title>${esc(c.date)}: ${esc(formatMetricShort(c.value, area.metric.unit))}</title></circle>`
  ).join('');

  return `<svg class="trend-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="30-day trend for ${esc(area.name)}">
    ${targetLine}
    ${areaPath ? `<path d="${areaPath}" fill="${color}" opacity="0.13"/>` : ''}
    ${coords.length > 1 ? `<polyline fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="${linePts}"/>` : ''}
    ${dots}
    <text x="${padL}" y="${h - 2}" font-size="9.5" fill="currentColor" opacity="0.5">30d ago</text>
    <text x="${w - padR}" y="${h - 2}" text-anchor="end" font-size="9.5" fill="currentColor" opacity="0.5">Today</text>
  </svg>`;
}

/**
 * Renders the complete Insights / History view into `container`.
 */
export function renderInsightsView(container, state, {
  todayKey,
  locale = 'en-GB',
  recapText = null,
  recapLoading = false,
  recapSource = null
} = {}) {
  if (!container) return;

  const stats = buildWeeklyRecapStats(state, todayKey, locale);

  if (!state.areas.length) {
    container.innerHTML = `<div class="insights-stack">
      <div class="recap-card">
        <h2>Insights &amp; 30-day rhythm</h2>
        <p class="sub" style="margin: 8px 0 0;">Once you add a focus area (or speak a moment to Lazlu on the Today tab), your calm 30-day consistency maps, numeric trends, and Weekly Lazlu Recap will bloom right here.</p>
      </div>
    </div>`;
    return;
  }

  const recapContent = recapLoading
    ? `<div class="recap-body"><span class="sub">Lazlu is gently reading over your last 7 days…</span></div>`
    : (recapText
      ? `<div class="recap-body">${esc(recapText)}<div class="recap-meta">
          <span class="recap-tag">🌿 ${stats.activeDayCount}/7 active days</span>
          ${stats.lowEnergyDays.length ? `<span class="recap-tag">🌙 ${stats.lowEnergyDays.length} low-energy ${stats.lowEnergyDays.length === 1 ? 'day' : 'days'} honored</span>` : ''}
          ${recapSource ? `<span class="recap-tag">${esc(recapSource)}</span>` : ''}
        </div></div>`
      : `<div class="sub" style="margin-top: 8px;">Get a warm, anti-guilt summary of your past 7 days — what went well, your strongest rhythm, how habits held up on low-energy days, and one soft suggestion for next week.</div>`);

  const heatmapsHtml = state.areas.map((area) => {
    const map = computeArea30DayHeatmap(area, state, todayKey);
    const goalRef = area.goalDays ? ` · goal ${area.goalDays}d/wk` : '';
    const cellsHtml = map.cells.map((c) => {
      const details = [c.date];
      if (c.metricVal != null && area.metric?.enabled) details.push(formatMetricShort(c.metricVal, area.metric.unit));
      else if (c.minutes) details.push(`${c.minutes}m`);
      else if (c.active) details.push('Active');
      else details.push('Resting');
      if (c.energy) details.push(`energy: ${c.energy}`);
      return `<span class="heatmap-cell lv-${c.intensity}${c.isToday ? ' is-today' : ''}" title="${esc(details.join(' · '))}"></span>`;
    }).join('');

    return `<div class="heatmap-card" style="--c: ${safeColor(area.color)}">
      <div class="heatmap-head">
        <span class="heatmap-title">${area.icon} ${esc(area.name)}</span>
        <span class="heatmap-pct">${map.consistencyPct}% consistency · ${map.activeDays}/30 days</span>
      </div>
      <div class="heatmap-grid">${cellsHtml}</div>
      <div class="heatmap-foot">
        <span>30 days ago</span>
        <span>${esc(area.goalDays ? `Gentle target${goalRef}` : 'Open pace · showing up counts')}</span>
        <span>Today</span>
      </div>
    </div>`;
  }).join('');

  const metricAreas = state.areas.filter((a) => a.metric?.enabled && a.metric.unit);
  const trendsHtml = metricAreas.map((area) => {
    const series = computeAreaNumericSeries(area, state, todayKey, 30);
    if (!series || !series.points.length) {
      return `<div class="trend-card">
        <div class="trend-head">
          <span class="heatmap-title">${area.icon} ${esc(area.name)}</span>
          <span class="sub">${esc(area.metric.unit)} (${area.metric.mode === 'latest' ? 'latest value' : 'daily total'})</span>
        </div>
        <div class="sub">No ${esc(area.metric.unit)} readings logged in the last 30 days yet.</div>
      </div>`;
    }

    const deltaTxt = series.delta != null
      ? `<span>Change: <strong>${series.delta > 0 ? '+' : ''}${esc(formatNumberCompact(series.delta))} ${esc(area.metric.unit)}</strong></span>`
      : '';

    return `<div class="trend-card" style="--c: ${safeColor(area.color)}">
      <div class="trend-head">
        <span class="heatmap-title">${area.icon} ${esc(area.name)}</span>
        <span class="heatmap-pct">${esc(formatMetricShort(series.latest, area.metric.unit))} latest</span>
      </div>
      ${renderTrendChartSvg(series)}
      <div class="trend-stats">
        <span>30d avg: <strong>${esc(formatMetricShort(series.avg, area.metric.unit))}</strong></span>
        <span>Range: ${esc(formatNumberCompact(series.min))}–${esc(formatNumberCompact(series.max))} ${esc(area.metric.unit)}</span>
        ${deltaTxt}
      </div>
    </div>`;
  }).join('');

  container.innerHTML = `<div class="insights-stack">
    <div class="recap-card">
      <div class="recap-head">
        <h2>Weekly Lazlu Recap</h2>
        <button class="btn pri sm" id="weeklyRecapBtn" type="button"${recapLoading ? ' disabled' : ''}>
          ${recapLoading ? 'Reflecting…' : (recapText ? 'Refresh recap ✨' : 'Weekly Lazlu Recap ✨')}
        </button>
      </div>
      ${recapContent}
    </div>

    <div>
      <div class="sec-head" style="margin-top: 4px;">
        <h2>30-day rolling consistency</h2>
        <span class="sub">No broken streaks</span>
      </div>
      <div class="insights-stack" style="gap: 10px;">
        ${heatmapsHtml}
      </div>
    </div>

    ${metricAreas.length ? `<div>
      <div class="sec-head" style="margin-top: 4px;">
        <h2>Numeric trends (30 days)</h2>
      </div>
      <div class="insights-stack" style="gap: 10px;">
        ${trendsHtml}
      </div>
    </div>` : ''}
  </div>`;
}
