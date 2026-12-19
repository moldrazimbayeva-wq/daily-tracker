# My Daily Tracker

A personal daily tracker for phones. Track job search, language study, AI study, fitness and weight, social life and personal branding. Everyone can add their own areas.

## Features

- Tap an area when it is done, or say what you did and let the app sort it into areas.
- Statistics for each area: time this week, days active, last week, week by week, weight change.
- Add your own areas by typing or speaking.
- Streak and a 7-day overview.
- Works offline and can be installed on the home screen.
- No server and no account. All data stays in your browser.

## Run it

Open `index.html` in a browser, or serve the folder:

    python3 -m http.server 8000

## Put it online with GitHub Pages

1. Create a new public repository on GitHub.
2. Upload all files from this folder to the repository.
3. Open Settings, then Pages. Under "Build and deployment" choose "Deploy from a branch", branch `main`, folder `/ (root)`, and save.
4. After a minute your app is live at `https://YOUR-USERNAME.github.io/REPOSITORY-NAME/`.

## Install on a phone

- iPhone: open the link in Safari, tap Share, then "Add to Home Screen".
- Android: open the link in Chrome, tap the menu, then "Add to Home screen" or "Install app".

Always open the app the same way, because the data is stored per browser. On iPhone the home screen app and Safari keep separate data.

## Voice and AI sorting

- The Speak button uses the browser's speech recognition (best in Chrome on Android and Safari on iPhone). If it is missing, use the microphone on your keyboard.
- Without a key, notes are sorted by keywords (English keywords for the default areas).
- For smarter sorting in any language and for creating areas from a description, paste an Anthropic API key in Settings. The key is stored only in your browser and is sent only to `api.anthropic.com`. Use a key with a low spending limit and do not share your phone with it saved.

## Your data

Data lives in your browser's local storage. Clearing browser data deletes it. Use "Download backup" in Settings from time to time, and "Restore backup" to move to a new phone.

## License

MIT
