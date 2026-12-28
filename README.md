# Lumi Tracker

A private, shareable daily tracker powered by **Lumi**, a friendly floating voice companion with smart categorization, automatic self-correction, and gentle character sounds.

## Features

- **Create Your Daily Space (Empty Fresh Start)**: Everyone who opens Lumi gets a completely empty, private dashboard stored locally in their browser (`localStorage`). Add only the sections you care about and delete any section anytime (with Undo).
- **Casper-Style Floating Ghost Companion**: A glowing translucent white/pale-blue friendly ghost with big expressive eyes, rosy cheeks, and expressive animated states (floating & blinking idle, leaning listening glow, blushing sparkle/flash when flattered, and playful swirling while sorting) plus gentle offline Web Audio chimes (`🔊`/`🔇`).
- **Cute Conversational Personality**: Say *"Lumi, my pie"*, *"Hi Lumi"*, *"You're so cute"*, or *"Thank you Lumi"* and Lumi blushes and replies warmly without logging chat into your Focus Areas or Inbox. Mix affection with tasks (*"Lumi, my pie, I did fitness for 1 hour"*) and Lumi glows while logging only the workout.
- **Pause-Safe Voice + Tap-to-Edit Transcript**: Continuous Web Speech recognition keeps listening across natural pauses without dropping words, lets you tap the live transcript to fix any misheard word before sending, and supports the optional **"sorted"** voice trigger.
- **Smart Fuzzy Local Sorting + Free-Tier Gemini AI**: Fuzzy matching and self-corrections (*"oh sorry"*, *"actually"*, *"not 1 hour, 2 hours"*) work completely offline with zero API key — or paste a free-tier **Gemini API key** (or optional Anthropic key) in Settings (`⚙️`) for full AI transcript cleanup, categorization, and multilingual replies.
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
