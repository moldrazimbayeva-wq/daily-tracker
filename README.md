# Lumi

A private, shareable daily tracker powered by **Lumi**, a friendly floating voice companion with smart categorization, automatic self-correction, and gentle character sounds.

## Features

- **Create Your Daily Space (Empty Fresh Start)**: Everyone who opens Lumi gets a completely empty, private dashboard stored locally in their browser (`localStorage`). Add only the sections you care about and delete any section anytime (with Undo).
- **Lumi Floating Ghost Companion**: A glowing, *Casper*-inspired little spirit with big sparkling eyes, smooth floating & waving animations, gentle offline Web Audio companion chimes (toggleable with `🔊`/`🔇`), live spoken words, and a joyful upward flight when everything is sorted.
- **Hands-free `"sorted"` Trigger**: Speak naturally and end with **"sorted"** (or tap **Sorted ✓**) to organize your day automatically.
- **Smart Categorization, Self-Correction & Other / Inbox**: Mid-sentence and follow-up corrections automatically update existing entries instead of creating duplicates. Anything outside your sections lands in **Other / Inbox**, where you can turn it into a new section in one click.
- **Offline PWA & Backups**: Installable on iOS and Android home screens, with JSON backup/restore and light/dark themes.

## Run locally

```bash
python3 -m http.server 8000
```

## Run tests

```bash
node --test tests/parser.test.mjs
```

## License

MIT
