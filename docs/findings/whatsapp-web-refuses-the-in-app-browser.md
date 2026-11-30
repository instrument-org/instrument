# WhatsApp Web refuses the in-app browser

**Status:** open, seen 2026-11-30. Not investigated.

`https://web.whatsapp.com/` opened in the in-app browser shows WhatsApp's unsupported-browser page ("WhatsApp works with Google Chrome 100+") and no QR code, so WhatsApp cannot be worked as a web app. It was the only one of 360 popular sites opened that day that refused the browser by name; one other (Wayfair) asked for a human check.

The guest session sends the app's own user agent (`applyStandardUserAgent` in `apps/studio/src/electron-main/browser-view/guest-session.ts`), and WhatsApp's check reads the user agent or the client hints. Which of the two it reads, and whether a plain Chrome user agent for that one origin gets past it, is the next thing to try.

Until then WhatsApp has no row in the app directory.
