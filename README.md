# Smart SOS Button — Sentinel 360

An IoT personal-safety system. An **ESP32 SOS button** sends the wearer's live GPS location and a recorded audio clip to a Node.js server. Parents and police see the alert instantly on real-time web dashboards and in the **Sentinel 360** mobile app.

## How it works

```
 [ESP32 SOS button] --HTTP (Basic Auth)--> [Node.js server] --Socket.IO--> [Parent dashboard]
   GPS + mic + button      /sos, /upload-audio      Express + Multer        [Police dashboard]
                                                                            [Sentinel 360 app]
```

1. **First press:** the device sends `SOS ACTIVE` and the server opens a new incident.
2. **Every 15 s:** the device sends `SOS TRACKING` with its live location, and the dashboards update the map.
3. **Audio:** the device uploads a WAV recording, which appears as a playable clip on the incident.
4. **Second press:** the device sends `SOS ENDED` and the server closes the incident.

## Features

- Real-time alerts over Socket.IO (no page refresh needed)
- Live location tracking with a Google Maps link and a location history per incident
- Audio evidence upload from the device
- Role-based login: **Parent** and **Police** dashboards
- Device authentication using HTTP Basic Auth
- Android/iOS app built with Capacitor

## Project structure

| Folder | What it contains |
|---|---|
| `server/` | Express + Socket.IO backend (`server.js`) and the dashboards in `public/` (`login.html`, `parent.html`, `police.html`) |
| `app/` | Sentinel 360 mobile app (Capacitor wrapper around the dashboards). See [app/README.md](app/README.md) |
| `hardware/` | ESP32 display assets (animated GIF frame data header) |

## Tech stack

ESP32 (Arduino) · Node.js · Express · Socket.IO · Multer · Capacitor · HTML/CSS/JavaScript

## Running the server

```bash
cd server
npm install
cp .env.example .env      # then edit .env and set your own passwords
node --env-file=.env server.js
```

Then open http://localhost:3000. Without a `.env` file the server falls back to demo logins (`parent / parent123`, `police / police123`).

To reach the server from a real device or from the mobile app, expose it with a tunnel (for example ngrok) or deploy it. Then put that URL in `app/capacitor.config.json`.

## API

| Method | Route | Auth | Purpose |
|---|---|---|---|
| POST | `/sos` | Device | Send `{ lat, lng, status }` |
| POST | `/upload-audio` | Device | Multipart upload, field name `audio` |
| POST | `/api/login` | — | Dashboard sign-in |
| GET | `/api/alerts` | Session | Incident history |
| GET | `/api/current-location` | Session | Current open incident |

## Notes

This is a prototype. Incidents and sessions are kept in memory, so they reset when the server restarts.
