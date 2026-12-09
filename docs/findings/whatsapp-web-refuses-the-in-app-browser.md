# WhatsApp Web refuses the in-app browser

**Status:** fixed 2026-12-09. The page refused the app's product token in the User-Agent, and the default identity no longer carries it ([Browser identity](../architecture/in-app-browser.md#browser-identity)); the page now serves its QR login. Seen 2026-11-30.

`https://web.whatsapp.com/` opened in the in-app browser shows WhatsApp's unsupported-browser page ("WhatsApp works with Google Chrome 100+") and no QR code, so WhatsApp cannot be worked as a web app. It was the only one of 360 popular sites opened that day that refused the browser by name; one other (Wayfair) asked for a human check.
