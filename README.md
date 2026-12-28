# Lazlu Tracker

A calm, voice-first, anti-guilt daily habit tracker powered by **Lazlu** — a gentle, Casper-inspired floating companion that keeps your days private on your device.

## Highlights

- **Soft Casper-Inspired Lazlu Mascot**: Organic milky-white floating silhouette with soft specular eye catchlights, natural 3–5s blinking, and 60fps state animations (idle breathing float, attentive listening aura, gentle thinking sway, joyful success bounce, and warm low-energy empathy) that honor `prefers-reduced-motion` and adapt cleanly to light & dark modes.
- **Zero-Friction Talk-First Onboarding**: Speak or type right away on first load — Lazlu logs your entry immediately (with `Undo`) and suggests 2–4 tailored Focus Areas in one tap, or choose from 1-click Starter Packs (*Balanced Daily*, *Fitness & Health*, *Study & Focus*, or *Start from Scratch*).
- **Generic Numeric Tracking**: Track any unit (`kg`, `min`, `km`, `g`, `pages`, `glasses`, or custom text) in `Daily total` or `Latest value` mode with optional targets, automatic natural-speech extraction, and inline card sparklines.
- **Date Navigation & Temporal Speech**: Browse or backfill past days (`< Yesterday | Today >` + date picker) or simply say *"Yesterday I forgot to log my workout"* or *"Last night I read 20 pages"* and Lazlu routes entries to the exact calendar date.
- **Quiet Energy & Anti-Guilt Psychology**: Subtle daily energy tags (`Low` / `Steady` / `High`) that can be tapped or inferred naturally from speech, with zero punishing streaks or shame copy.
- **30-Day Consistency & Weekly Lazlu Recap**: Dedicated **Insights** tab with 30-day rolling consistency heatmaps, 30-day numeric trend charts, and a gentle **Weekly Lazlu Recap** (works offline locally and upgrades automatically when AI is active).
- **Flexible AI Architecture & Privacy**: Tappable AI mode indicator (`Local`, `Gemini`, `Claude`, or optional `Trial AI` Cloudflare Worker proxy), 100% browser-local storage with automatic v1–v4 migration, JSON backup/restore, multi-language voice capture, and installable offline-first PWA.

## Run locally

```bash
python3 -m http.server 8000
```

## Run tests

```bash
node --test tests/*.test.mjs
```

## License

MIT
