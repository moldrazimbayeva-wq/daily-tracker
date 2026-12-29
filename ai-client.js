/**
 * Clean AI client abstraction for Lazlu Tracker.
 * Supports:
 *  1. Optional public Trial Proxy endpoint (e.g., Cloudflare Worker giving new visitors ~15 free AI logs)
 *  2. BYOK Gemini (free tier)
 *  3. BYOK Anthropic Claude
 *  4. Seamless fallback to Smart Local mode with zero errors when no proxy/key is configured.
 */

import {
  DEFAULT_AI_MODEL,
  DEFAULT_GEMINI_MODELS,
  buildCompanionAiPrompt,
  parseAiCompanionResponse,
  stripTriggerWord
} from './parser.js';

/**
 * Optional public Cloudflare Worker proxy URL.
 * Leave empty ('') until a worker is deployed; Lazlu will fall back smoothly to BYOK or Local mode.
 * Can also be overridden at runtime via `window.LUMI_PROXY_ENDPOINT` or localStorage `lumi-proxy-endpoint`.
 */
export const DEFAULT_PROXY_ENDPOINT = '';
export const TRIAL_QUOTA_LIMIT = 15;

export const STORAGE_KEYS = {
  geminiKey: 'lumi-gemini-key',
  anthropicKey: 'tracker-key',
  provider: 'lumi-ai-provider',
  proxyEndpoint: 'lumi-proxy-endpoint',
  trialUsed: 'lumi-trial-used'
};

export function getProxyEndpoint() {
  try {
    if (typeof globalThis !== 'undefined' && typeof globalThis.LUMI_PROXY_ENDPOINT === 'string' && globalThis.LUMI_PROXY_ENDPOINT.trim()) {
      return globalThis.LUMI_PROXY_ENDPOINT.trim();
    }
    if (typeof localStorage !== 'undefined') {
      const saved = (localStorage.getItem(STORAGE_KEYS.proxyEndpoint) || '').trim();
      if (saved) return saved;
    }
  } catch (_) {}
  return DEFAULT_PROXY_ENDPOINT;
}

export function getTrialUsed() {
  try {
    if (typeof localStorage === 'undefined') return 0;
    const n = parseInt(localStorage.getItem(STORAGE_KEYS.trialUsed) || '0', 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch (_) {
    return 0;
  }
}

export function getTrialRemaining(limit = TRIAL_QUOTA_LIMIT) {
  return Math.max(0, limit - getTrialUsed());
}

export function incrementTrialUsed() {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEYS.trialUsed, String(getTrialUsed() + 1));
  } catch (_) {}
}

export function markTrialExhausted(limit = TRIAL_QUOTA_LIMIT) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEYS.trialUsed, String(limit));
  } catch (_) {}
}

/**
 * Pure provider resolution helper (easy to unit test).
 * @returns {'gemini' | 'anthropic' | 'trial' | 'local'}
 */
export function resolveActiveProvider({
  pref = 'auto',
  geminiKey = '',
  anthropicKey = '',
  proxyEndpoint = '',
  trialRemaining = 0
} = {}) {
  const hasGemini = Boolean(String(geminiKey || '').trim());
  const hasAnthropic = Boolean(String(anthropicKey || '').trim());
  const hasTrial = Boolean(String(proxyEndpoint || '').trim()) && trialRemaining > 0;

  if (pref === 'local') return 'local';
  if (pref === 'gemini') return hasGemini ? 'gemini' : 'local';
  if (pref === 'anthropic') return hasAnthropic ? 'anthropic' : 'local';
  if (pref === 'trial') return hasTrial ? 'trial' : 'local';

  // Auto order: BYOK Gemini -> BYOK Claude -> Public Trial Proxy (if configured & has quota) -> Smart Local
  if (hasGemini) return 'gemini';
  if (hasAnthropic) return 'anthropic';
  if (hasTrial) return 'trial';
  return 'local';
}

export function getProviderDisplayInfo(activeProvider, { trialRemaining = 0 } = {}) {
  switch (activeProvider) {
    case 'gemini':
      return { id: 'gemini', label: 'Gemini', badge: '✨ Gemini', detail: 'Gemini AI (your browser key)' };
    case 'anthropic':
      return { id: 'anthropic', label: 'Claude', badge: '✨ Claude', detail: 'Claude AI (your browser key)' };
    case 'trial':
      return {
        id: 'trial',
        label: 'Trial AI',
        badge: `✨ Trial AI${trialRemaining > 0 ? ` · ${trialRemaining}` : ''}`,
        detail: `Free Trial AI (${trialRemaining} of ${TRIAL_QUOTA_LIMIT} logs left)`
      };
    default:
      return { id: 'local', label: 'Local', badge: '⚡ Local', detail: 'Smart local mode (private & offline)' };
  }
}

/**
 * Sends a prompt to the optional Trial Proxy Cloudflare Worker.
 */
export async function callTrialProxy(prompt, {
  endpoint = getProxyEndpoint(),
  mode = 'companion',
  fetchImpl = fetch
} = {}) {
  if (!endpoint) return null;

  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt, mode, app: 'lumi-tracker' })
  });

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error?.message) detail = body.error.message;
      else if (typeof body?.error === 'string') detail = body.error;
    } catch (_) {}
    const err = new Error(detail);
    err.status = res.status;
    if (res.status === 402 || res.status === 429) {
      err.quotaExceeded = true;
    }
    throw err;
  }

  const data = await res.json();
  if (typeof data?.text === 'string') return data.text;
  if (typeof data?.reply === 'string' || Array.isArray(data?.operations) || Array.isArray(data?.reminders)) {
    return JSON.stringify(data);
  }
  if (data?.candidates?.[0]?.content?.parts) {
    return data.candidates[0].content.parts.map((p) => p.text || '').join('');
  }
  if (Array.isArray(data?.content)) {
    return data.content.map((c) => c.text || '').join('');
  }
  return typeof data === 'string' ? data : JSON.stringify(data);
}

/**
 * Low-level text generation helper shared by companion chat and Weekly Lazlu Recap.
 */
async function generateTextWithGemini(prompt, apiKey, { jsonMode = false, maxTokens = 1024, fetchImpl = fetch } = {}) {
  let lastErr = null;
  for (const model of DEFAULT_GEMINI_MODELS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const generationConfig = { temperature: 0.45, maxOutputTokens: maxTokens };
    if (jsonMode) generationConfig.responseMimeType = 'application/json';

    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig
      })
    });

    if (res.ok) {
      const data = await res.json();
      return (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
    }

    let detail = `HTTP ${res.status}`;
    try {
      const errBody = await res.json();
      if (errBody?.error?.message) detail = errBody.error.message;
    } catch (_) {}
    lastErr = new Error(detail);
    lastErr.status = res.status;
    if (res.status !== 404) break;
  }
  throw lastErr || new Error('Gemini request failed');
}

async function generateTextWithAnthropic(prompt, apiKey, { maxTokens = 1024, fetchImpl = fetch } = {}) {
  const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    },
    body: JSON.stringify({
      model: DEFAULT_AI_MODEL,
      max_tokens: maxTokens,
      messages: [{ role: 'user', content: prompt }]
    })
  });

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errBody = await res.json();
      if (errBody?.error?.message) detail = errBody.error.message;
    } catch (_) {}
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }

  const data = await res.json();
  return (data.content || []).map((c) => c.text || '').join('').trim();
}

/**
 * Unified voice/text companion parser across Gemini, Claude, and optional Trial Proxy.
 */
export async function askLumiUnified({
  transcript,
  areas = [],
  existingEntries = [],
  activeDate = null,
  todayDate = null,
  provider = 'local',
  geminiKey = '',
  anthropicKey = '',
  proxyEndpoint = getProxyEndpoint(),
  fetchImpl = fetch
}) {
  if (provider === 'local') return null;

  const { text: stripped } = stripTriggerWord(transcript);
  if (!stripped) {
    return { reply: null, mood: 'chat', lang: 'en', energy: null, suggestedAreas: [], reminders: [], operations: [] };
  }

  const prompt = buildCompanionAiPrompt(stripped, areas, existingEntries, { activeDate, todayDate });
  let rawText = null;

  if (provider === 'gemini') {
    if (!geminiKey) return null;
    rawText = await generateTextWithGemini(prompt, geminiKey, { jsonMode: true, fetchImpl });
  } else if (provider === 'anthropic') {
    if (!anthropicKey) return null;
    rawText = await generateTextWithAnthropic(prompt, anthropicKey, { fetchImpl });
  } else if (provider === 'trial') {
    if (!proxyEndpoint) return null;
    try {
      rawText = await callTrialProxy(prompt, { endpoint: proxyEndpoint, mode: 'companion', fetchImpl });
      incrementTrialUsed();
    } catch (err) {
      if (err.quotaExceeded) markTrialExhausted();
      throw err;
    }
  } else {
    return null;
  }

  return parseAiCompanionResponse(rawText, areas, existingEntries, { activeDate, todayDate, transcript: stripped });
}

/**
 * Optional AI-enhanced Weekly Lazlu Reflection.
 * Returns a gentle 3–5 sentence reflection string, or null in Local mode / on failure.
 */
export async function generateWeeklyRecapWithAI({
  summaryContext,
  provider = 'local',
  geminiKey = '',
  anthropicKey = '',
  proxyEndpoint = getProxyEndpoint(),
  fetchImpl = fetch
}) {
  if (provider === 'local' || !summaryContext) return null;

  const prompt = `You are Lazlu, a calm, loyal, anti-guilt daily companion.
Write a gentle, grounded 3-to-4 sentence Weekly Recap based on the user's past 7 days below.
Cover warmly:
1. What went well (active areas, meaningful moments, or weekly goals reached).
2. Their natural rhythm (strongest day or steady pattern).
3. How their habits held up on low-energy or resting days (celebrate rest and small wins).
4. One soft, low-pressure suggestion for next week.

STRICT ANTI-GUILT RULES:
- NEVER use shame-based words like "failed", "missed", "broken streak", "overdue", "behind", or "lazy".
- Use warm, grounded language ("resting", "restarting", "steady week", "showing up counts").
- Keep it concise, calm, and human — plain text only (no markdown headings or bullet points).

PAST 7 DAYS SUMMARY:
${summaryContext}`;

  try {
    if (provider === 'gemini' && geminiKey) {
      return await generateTextWithGemini(prompt, geminiKey, { jsonMode: false, maxTokens: 320, fetchImpl });
    }
    if (provider === 'anthropic' && anthropicKey) {
      return await generateTextWithAnthropic(prompt, anthropicKey, { maxTokens: 320, fetchImpl });
    }
    if (provider === 'trial' && proxyEndpoint) {
      const text = await callTrialProxy(prompt, { endpoint: proxyEndpoint, mode: 'recap', fetchImpl });
      incrementTrialUsed();
      return text;
    }
  } catch (err) {
    if (err?.quotaExceeded) markTrialExhausted();
    return null;
  }
  return null;
}
