# Job Apply Bridge Extension

This Chrome extension syncs manually opened Chrome windows/tabs to the local Job Apply app.

## Load it in Chrome

1. Open `chrome://extensions`
2. Enable `Developer mode`
3. Click `Load unpacked`
4. Select this folder: `chrome-extension/`

## Use it

1. Make sure the local app is running on `http://127.0.0.1:3000`
2. Click the extension icon
3. Press `Sync Chrome Windows`
4. Open `http://127.0.0.1:3000/settings.html`
5. In the `Chrome Extension` panel, choose the window you want to remember

## Scope

Current MVP only:

- discovers manually opened Chrome windows/tabs
- syncs them to the local app
- lets the app remember a preferred extension window

It does not yet drive ATS form filling directly.
