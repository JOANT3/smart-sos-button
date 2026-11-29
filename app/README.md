# Sentinel 360 — Mobile App (Capacitor wrapper)

This wraps your existing web dashboard (`login.html`, `parent.html`,
`police.html`) into installable Android and iOS apps. It does **not**
duplicate your server code — the app just opens your live server URL
inside a native app shell, so any change you make to `server.js` /
`public/*.html` shows up in the app automatically, no rebuild needed
for content changes.

## Prerequisites (on your own machine, not this chat)

- Node.js + npm installed
- For Android: Android Studio installed
- For iOS: a Mac with Xcode installed (iOS builds are Mac-only, even
  with Capacitor)

## One-time setup

```bash
cd sentinel360-app
npm install
npx cap init "Sentinel 360" "com.sentinel360.app" --web-dir=www
npx cap add android
npx cap add ios      # only if you're on a Mac and want iOS too
```

## Every time you want to build/run

```bash
npx cap sync
npx cap open android   # opens Android Studio — click Run
npx cap open ios       # opens Xcode — click Run (Mac only)
```

## IMPORTANT — about your ngrok URL

`capacitor.config.json` currently points at:
```
https://YOUR-SERVER-DOMAIN.example.com
```

Free ngrok URLs change every time you restart ngrok. **Whenever your
ngrok URL changes, update `capacitor.config.json`** (both the `url`
and `allowNavigation` fields) and run `npx cap sync` again before
rebuilding. Otherwise the app will show a blank screen or connection
error.

For anything beyond a demo, you'll eventually want either:
- A paid ngrok plan with a fixed/reserved domain, or
- To deploy `server.js` somewhere permanent (Render, Railway, a VPS,
  etc.) so the URL never changes.

## How login/session will behave

Your server uses `express-session` with a cookie-based session. The
Capacitor WebView behaves like a real mobile browser, so login works
the same way it does on desktop: log in via `login.html`, the session
cookie is stored, and `parent.html`/`police.html` stay accessible
until the cookie expires (8 hours, per your current `maxAge`).

## Where this could grow later (not needed for a demo)

- **Push notifications for SOS alerts**: right now `parent.html`
  only gets live alerts via Socket.IO while the app is open in the
  foreground. If you want alerts to arrive even when the app is
  closed/backgrounded, that needs a proper push notification setup
  (e.g. Firebase Cloud Messaging) — this is a real feature addition,
  not part of this wrapper, and would need server-side changes to
  `server.js` to trigger a push alongside `io.emit('sos-alert', ...)`.
- **App icon / splash screen**: Capacitor uses default placeholders
  until you add your own via `@capacitor/assets` — cosmetic, not
  functional, can be done anytime.
