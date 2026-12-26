# Daily Tracker

A private, shareable daily tracker with a friendly voice assistant, custom focus areas, smart categorization, and automatic self-correction.

## Features

- **Fresh, private empty start**: Every person who opens the app gets a clean, empty dashboard stored privately in their own browser's `localStorage`—no pre-filled categories, no accounts, no servers.
- **Cute animated voice assistant**: Tap the companion orb to speak, watch live words appear in real time, and end with the trigger word **"sorted"** (or click **Sorted ✓**) to automatically organize your day.
- **Smart categorization & Other / Inbox**: Activities are sorted into your custom focus areas with durations and details. Anything that doesn't fit an existing area lands in **Other / Inbox**, where you can move it or turn it into a new focus area in one click.
- **Automatic self-correction**: Correct yourself mid-sentence (*"I did fitness for one hour... oh sorry, I didn't do one hour, it was two hours"*) or in a follow-up voice note, and the app updates the existing entry instead of creating duplicates.
- **Offline PWA & backups**: Installable on iOS and Android home screens, with JSON backup download/restore and light/dark themes.

## Run locally

Serve the folder with any static HTTP server (ES modules require HTTP rather than `file://`):

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000`.

## Run tests

```bash
node --test tests/parser.test.mjs
```

## Optional AI sorting

Smart local categorization and self-correction work out of the box with no API key. For Claude-powered sorting in any language, open **Settings (⚙️)** and paste an Anthropic API key (stored only in your browser and sent directly to `api.anthropic.com`).

## License

MIT
