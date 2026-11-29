const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const cookieParser = require('cookie-parser');
const { Server } = require('socket.io');

const app = express();
app.use(express.json());
app.use(cookieParser());

// =====================================================================
// DEVICE CREDENTIALS
// Must exactly match `deviceUser` / `devicePass` in the ESP32 firmware.
// The ESP32 sends these via http.setAuthorization(deviceUser, devicePass),
// i.e. an HTTP Basic Auth header, on every /sos and /upload-audio call.
// =====================================================================
// Set these as environment variables (see .env.example). The fallbacks
// are demo-only values — never use them in a real deployment.
const DEVICE_USER = process.env.DEVICE_USER || 'device';
const DEVICE_PASS = process.env.DEVICE_PASS || 'device123';

function deviceAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, encoded] = header.split(' ');

  if (scheme !== 'Basic' || !encoded) {
    res.set('WWW-Authenticate', 'Basic realm="SOS Device"');
    return res.status(401).json({ ok: false, error: 'Device authentication required' });
  }

  const decoded = Buffer.from(encoded, 'base64').toString('utf8');
  const sep = decoded.indexOf(':');
  const user = decoded.slice(0, sep);
  const pass = decoded.slice(sep + 1);

  if (user !== DEVICE_USER || pass !== DEVICE_PASS) {
    res.set('WWW-Authenticate', 'Basic realm="SOS Device"');
    return res.status(401).json({ ok: false, error: 'Invalid device credentials' });
  }
  next();
}

// =====================================================================
// HUMAN USER ACCOUNTS (parent / police dashboards)
// =====================================================================
// Credentials come from environment variables (see .env.example).
// The fallbacks are demo-only values that match the hint on login.html.
const USERS = {
  [process.env.PARENT_USER || 'parent']: {
    password: process.env.PARENT_PASS || 'parent123',
    role: 'parent',
    label: 'Parent'
  },
  [process.env.POLICE_USER || 'police']: {
    password: process.env.POLICE_PASS || 'police123',
    role: 'police',
    label: 'Dispatch (Police)'
  }
};

// in-memory session store: sid -> { role, label, username }
const sessions = new Map();

function getSession(req) {
  const sid = req.cookies && req.cookies.sid;
  return sid ? sessions.get(sid) : undefined;
}

// API guard: JSON 401 if not signed in (used by /api/* routes)
function requireApiSession(req, res, next) {
  const session = getSession(req);
  if (!session) return res.status(401).json({ ok: false, error: 'Not signed in' });
  req.session = session;
  next();
}

// Page guard: redirects to /login.html instead of a bare 401/403,
// since this is a full page navigation, not a fetch() call.
function pageGuard(role) {
  return (req, res, next) => {
    const session = getSession(req);
    if (!session || session.role !== role) {
      return res.redirect('/login.html');
    }
    req.session = session;
    next();
  };
}

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const user = USERS[username];
  if (!user || user.password !== password) {
    return res.status(401).json({ ok: false, error: 'Invalid username or password' });
  }
  const sid = crypto.randomBytes(24).toString('hex');
  sessions.set(sid, { role: user.role, label: user.label, username });
  res.cookie('sid', sid, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 12 * 60 * 60 * 1000 // 12 hours
  });
  res.json({ ok: true, role: user.role });
});

app.get('/api/session', (req, res) => {
  const session = getSession(req);
  if (!session) return res.status(401).json({ ok: false });
  res.json({ ok: true, role: session.role, label: session.label });
});

app.post('/api/logout', (req, res) => {
  const sid = req.cookies && req.cookies.sid;
  if (sid) sessions.delete(sid);
  res.clearCookie('sid');
  res.json({ ok: true });
});

// =====================================================================
// PAGE ROUTES (must come before express.static so the guard actually runs)
// =====================================================================
const PUBLIC_DIR = path.join(__dirname, 'public');

app.get('/', (req, res) => res.redirect('/login.html'));

app.get('/parent.html', pageGuard('parent'), (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'parent.html'));
});

app.get('/police.html', pageGuard('police'), (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'police.html'));
});

app.use(express.static(PUBLIC_DIR));

// ---- audio storage setup ----
const AUDIO_DIR = path.join(PUBLIC_DIR, 'audio');
if (!fs.existsSync(AUDIO_DIR)) fs.mkdirSync(AUDIO_DIR, { recursive: true });
app.use('/audio', express.static(AUDIO_DIR));

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, AUDIO_DIR),
  filename: (req, file, cb) => cb(null, `sos-${Date.now()}.wav`)
});
const upload = multer({ storage });

const server = http.createServer(app);
const io = new Server(server);

// =====================================================================
// INCIDENT STATE
// The ESP32 sends one of three statuses per POST /sos:
//   "SOS ACTIVE"   -> first button press: open a brand-new incident
//   "SOS TRACKING" -> periodic (every 15s) live location ping for the
//                      currently open incident, NOT a new incident
//   "SOS ENDED"    -> second button press: close the open incident
// =====================================================================
let alerts = [];          // full incident history, newest first
let activeIncident = null; // the incident currently open (or null)
let nextIncidentId = 1;

app.post('/sos', deviceAuth, (req, res) => {
  const { lat, lng, maps_link, status } = req.body || {};

  if (lat === undefined || lng === undefined) {
    return res.status(400).json({ ok: false, error: 'lat and lng are required' });
  }

  const mapsLink = maps_link || `https://maps.google.com/?q=${lat},${lng}`;
  const now = new Date().toISOString();
  const st = String(status || 'SOS ACTIVE').toUpperCase();

  if (st === 'SOS TRACKING' && activeIncident) {
    // ---- live update on the already-open incident ----
    activeIncident.lat = lat;
    activeIncident.lng = lng;
    activeIncident.mapsLink = mapsLink;
    activeIncident.time = now;
    activeIncident.status = 'tracking';
    activeIncident.history.push({ lat, lng, time: now });

    console.log(`[SOS] live update #${activeIncident.id} lat=${lat} lng=${lng}`);
    io.emit('sos-update', activeIncident);
    return res.json({ ok: true, mapsLink, id: activeIncident.id });
  }

  if (st === 'SOS ENDED' && activeIncident) {
    // ---- device pressed again to stop tracking ----
    activeIncident.lat = lat;
    activeIncident.lng = lng;
    activeIncident.mapsLink = mapsLink;
    activeIncident.time = now;
    activeIncident.status = 'ended';
    activeIncident.endedAt = now;
    activeIncident.history.push({ lat, lng, time: now });

    console.log(`[SOS] incident #${activeIncident.id} ended`);
    io.emit('sos-ended', activeIncident);
    const closedId = activeIncident.id;
    activeIncident = null;
    return res.json({ ok: true, mapsLink, id: closedId });
  }

  // ---- default: "SOS ACTIVE" (or any unrecognized status) opens a new incident ----
  activeIncident = {
    id: nextIncidentId++,
    lat,
    lng,
    mapsLink,
    status: 'active',
    time: now,
    startedAt: now,
    endedAt: null,
    audioUrl: null,
    history: [{ lat, lng, time: now }]
  };
  alerts.unshift(activeIncident);

  console.log(`[SOS] new incident #${activeIncident.id} lat=${lat} lng=${lng} -> ${mapsLink}`);
  io.emit('sos-alert', activeIncident);
  res.json({ ok: true, mapsLink, id: activeIncident.id });
});

app.get('/sos', (req, res) => {
  res.json(activeIncident || {});
});

// Signed-in parent pulling the SOS device's current/last-known location
// on demand (e.g. a "Get Location" button on parent.html), rather than
// waiting for the next socket push. Same data as GET /sos, just gated
// behind the parent's session so it's consistent with the other /api/* routes.
app.get('/api/current-location', requireApiSession, (req, res) => {
  if (!activeIncident) {
    return res.json({ ok: true, hasLocation: false });
  }
  res.json({ ok: true, hasLocation: true, incident: activeIncident });
});

// list of past + current incidents, for the police dashboard on page load
app.get('/api/alerts', requireApiSession, (req, res) => {
  res.json(alerts);
});

// ---- Audio upload: device posts the recorded WAV for the open (or most recent) incident ----
// Field name in the multipart form must be "audio" (matches the ESP32 firmware).
app.post('/upload-audio', deviceAuth, upload.single('audio'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ ok: false, error: 'No audio file received' });
  }

  const audioUrl = `/audio/${req.file.filename}`;
  console.log(`[AUDIO] saved ${req.file.filename}`);

  const target = activeIncident || alerts[0];
  if (target) target.audioUrl = audioUrl;

  io.emit('audio-ready', { audioUrl, id: target ? target.id : null, time: new Date().toISOString() });
  res.json({ ok: true, audioUrl });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Server running on port ' + PORT));
