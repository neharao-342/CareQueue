import { createAnnouncementTracker } from '/display-tracker.js';

const $ = id => document.getElementById(id);
const observeCall = createAnnouncementTracker();
let socket;
let socketConnected = false;
let hasSnapshot = false;
let healthy = false;
let loading = false;
let refreshAgain = false;
let audioContext;
let soundEnabled = false;
let voiceEnabled = false;

function connectionLabel() {
  $('connection').dataset.state = healthy ? 'live' : 'offline';
  $('connection-text').textContent = healthy
    ? (socketConnected ? 'Live · WebSocket' : 'Live · 2s polling')
    : (hasSnapshot ? 'Reconnecting…' : 'Connecting…');
}

function playChime() {
  if (!soundEnabled || !audioContext || audioContext.state !== 'running') return;
  // A short, generated chime avoids external files and licensing dependencies.
  try {
    const start = audioContext.currentTime;
    [660, 880].forEach((frequency, index) => {
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      const time = start + index * 0.18;
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.001, time);
      gain.gain.exponentialRampToValueAtTime(0.18, time + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.25);
      oscillator.connect(gain).connect(audioContext.destination);
      oscillator.start(time);
      oscillator.stop(time + 0.26);
    });
  } catch { $('audio-note').textContent = 'Chime unavailable. Try enabling sound again.'; }
}

function speakAppointment(current) {
  if (!voiceEnabled) return;
  try {
    if ('speechSynthesis' in window && 'SpeechSynthesisUtterance' in window) {
      const speech = new SpeechSynthesisUtterance(
        `Appointment ${current.appointmentNumber.split('').join(' ')}, ${current.patientName}. Please proceed to the doctor.`
      );
      speech.lang = 'en-IN';
      speech.rate = 0.9;
      speech.onerror = () => { $('audio-note').textContent = 'Voice announcement unavailable on this device.'; };
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(speech);
    }
  } catch { /* A missing speech service must never interrupt the display. */ }
}

function announce(current) {
  playChime();
  speakAppointment(current);
}

function render(state) {
  const { current, latest, waitingCount, latestStatus, doctorStatus } = state;
  if (current) {
    $('appointment').dataset.state = 'called';
    $('headline').textContent = 'NOW SERVING';
    $('token').textContent = current.appointmentNumber;
    $('patient-name').textContent = current.patientName;
    $('status').textContent = 'Called';
    $('instruction').textContent = 'Please proceed to the doctor.';
  } else if (doctorStatus === 'On Break') {
    $('appointment').dataset.state = 'break';
    $('headline').textContent = 'TEMPORARY PAUSE';
    $('token').textContent = '\u2014';
    $('patient-name').textContent = 'Consultations temporarily paused';
    $('status').textContent = 'Doctor on break';
    $('instruction').textContent = 'Registration remains open. Thank you for your patience.';
  } else {
    $('appointment').dataset.state = 'idle';
    $('headline').textContent = 'WAITING ROOM';
    $('token').textContent = '—';
    $('patient-name').textContent = 'No active appointment';
    $('status').textContent = waitingCount ? 'Waiting' : 'Queue idle';
    $('instruction').textContent = 'The next appointment will appear here.';
  }
  $('waiting-count').textContent = waitingCount;
  $('latest').textContent = latest?.appointmentNumber ?? '—';
  $('latest-status').textContent = latestStatus ?? 'No appointments yet';
  $('last-sync').textContent = new Date().toLocaleTimeString([], {hour:'2-digit', minute:'2-digit', second:'2-digit'});
  if (observeCall(current)) announce(current);
}

// At most one request at a time. A push event arriving during a fetch schedules
// one more read, so a call cannot be lost to an overlapping stale response.
async function refresh() {
  if (loading) { refreshAgain = true; return; }
  loading = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch('/api/display', { cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const state = await response.json();
    render(state);
    healthy = true;
    hasSnapshot = true;
    $('warning').hidden = true;
  } catch {
    healthy = false;
    $('warning').hidden = false;
    if (!hasSnapshot) {
      $('patient-name').textContent = 'Display unavailable';
      $('status').textContent = 'Reconnecting';
      $('instruction').textContent = 'Check that the server is running.';
    }
  } finally {
    clearTimeout(timeout);
    connectionLabel();
    loading = false;
    if (refreshAgain) { refreshAgain = false; refresh(); }
  }
}

function connectSocket() {
  if (!('WebSocket' in window)) return;
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  try {
    socket = new WebSocket(`${protocol}//${location.host}/ws`);
  } catch { setTimeout(connectSocket, 8000); return; }
  socket.addEventListener('open', () => {
    socketConnected = true;
    connectionLabel();
    refresh();
  });
  socket.addEventListener('message', event => {
    try { if (JSON.parse(event.data).type === 'queue-changed') refresh(); }
    catch { /* Ignore malformed notifications. */ }
  });
  socket.addEventListener('close', () => {
    socketConnected = false;
    connectionLabel();
    setTimeout(connectSocket, 8000);
  });
  // A failed connection also emits close, which handles reconnection.
  socket.addEventListener('error', () => { socketConnected = false; connectionLabel(); });
}

function updateAudioControls() {
  $('sound').textContent = soundEnabled ? 'Mute chime' : 'Enable chime';
  $('voice').textContent = voiceEnabled ? 'Mute voice' : 'Enable voice';
  $('sound').setAttribute('aria-pressed', String(soundEnabled));
  $('voice').setAttribute('aria-pressed', String(voiceEnabled));
  $('audio-note').textContent = `Chime: ${soundEnabled ? 'On' : 'Off'} | Voice: ${voiceEnabled ? 'On' : 'Off'}`;
}
$('sound').addEventListener('click', async () => {
  if (soundEnabled) { soundEnabled = false; updateAudioControls(); return; }
  try {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) throw new Error('Audio not supported');
    audioContext ??= new Audio();
    await audioContext.resume();
    soundEnabled = true;
    updateAudioControls();
  } catch { $('audio-note').textContent = 'Audio is unavailable on this browser.'; }
});
$('voice').disabled = !('speechSynthesis' in window && 'SpeechSynthesisUtterance' in window);
$('voice').addEventListener('click', () => {
  voiceEnabled = !voiceEnabled;
  if (!voiceEnabled) window.speechSynthesis.cancel();
  updateAudioControls();
});
$('test-sound').addEventListener('click', async () => {
  if (!soundEnabled && !voiceEnabled) {
    $('audio-note').textContent = 'Enable chime or voice first.';
    return;
  }
  if (soundEnabled && audioContext) {
    try { await audioContext.resume(); }
    catch { $('audio-note').textContent = 'Could not activate chime.'; }
  }
  announce({appointmentNumber: 'A000', patientName: 'Demo Patient'});
});

$('fullscreen').addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { $('audio-note').textContent = 'Full-screen mode is unavailable; use the browser full-screen control.'; }
});
if (!document.fullscreenEnabled) $('fullscreen').disabled = true;
document.addEventListener('fullscreenchange', () => {
  $('fullscreen').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
});

// Polling is the core transport and also repairs missed WebSocket events.
// Opening a new tab or refreshing always fetches the persisted state first.
refresh();
connectSocket();
setInterval(() => { if (!loading) refresh(); }, 2000);
