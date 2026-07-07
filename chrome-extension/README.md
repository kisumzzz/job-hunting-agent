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

- discovers manually opened Chrome windows/tabs and syncs them to the local app
- lets the app remember a preferred window (Settings → "Chrome Extension")
- runs LinkedIn search-results scraping and individual job-page scraping in that window, on commands polled from the local app (`background.js`'s `open_linkedin_url` handling)
- resolves LinkedIn "external apply" wrapper links to their actual ATS destination

It does not drive the actual form-filling agent loop — that runs through a separate Playwright-controlled Chrome instance (see the main project README), since it needs step-by-step DOM control the extension's command model doesn't support.
