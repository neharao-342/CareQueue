// Only the server accesses the JSON data; the browser uses the public API.
const api = '/api/appointments';
const $ = id => document.getElementById(id);
const form = $('register-form');
const queueBody = $('queue-body');
const filterButtons = [...document.querySelectorAll('[data-filter]')];
let appointments = [];
let doctorStatus = null;
let filter = 'Waiting';
let loaded = false;
let healthy = false;
let writing = false;
let reading = false;
let refreshAgain = false;
let socketConnected = false;
let revision = 0;

async function request(path, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(path, { cache: 'no-store', ...options, signal: controller.signal });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || `Request failed (${response.status}).`);
    }
    return await response.json();
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('Request timed out.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function message(text, type = 'success') {
  $('feedback').textContent = text;
  $('feedback').className = `feedback ${type}`;
}
function activeAppointment() {
  return appointments.find(row => row.status === 'Called');
}
function updateControls() {
  const active = activeAppointment();
  const canManage = loaded && healthy && !writing;
  const paused = doctorStatus === 'On Break';
  $('register-button').disabled = writing;
  $('refresh').disabled = writing;
  $('call-next').hidden = Boolean(active);
  $('call-next').disabled = !canManage || doctorStatus !== 'Available' || Boolean(active) || !appointments.some(row => row.status === 'Waiting');
  $('complete-current').hidden = !active;
  $('complete-current').disabled = !canManage || !active;
  $('break-button').disabled = !canManage || Boolean(active);
  $('break-button').textContent = paused ? 'Resume' : 'Take a break';
  for (const button of queueBody.querySelectorAll('button')) {
    button.disabled = !canManage || button.dataset.blocked === 'true';
  }
}
function updateConnection() {
  $('sync-status').dataset.state = healthy ? 'live' : 'offline';
  $('sync-status').textContent = healthy
    ? (socketConnected ? 'Live sync' : 'Live sync (polling)')
    : (loaded ? 'Reconnecting...' : 'Connecting...');
}
function cell(row, value) {
  const td = row.insertCell();
  td.textContent = value;
  return td;
}
function renderQueue() {
  if (!loaded) return;
  const active = activeAppointment();
  const paused = doctorStatus === 'On Break';
  for (const status of ['Waiting', 'Called', 'Completed']) {
    $(`${status.toLowerCase()}-count`).textContent = appointments.filter(row => row.status === status).length;
  }
  document.querySelector('.availability-panel').dataset.state = paused ? 'break' : 'available';
  $('doctor-status').textContent = paused ? 'On break' : active ? 'In consultation' : 'Available';
  $('availability-message').textContent = paused ? 'Registration remains open.' : active ? 'Complete the current appointment first.' : 'Ready when you are.';
  $('current-number').textContent = active?.appointmentNumber ?? '\u2014';
  $('current-name').textContent = active?.patientName ?? (paused ? 'Consultations paused' : 'No active appointment');
  $('current-message').textContent = active ? 'Complete the appointment when the consultation ends.' : paused ? 'Resume whenever you are ready.' : appointments.some(row => row.status === 'Waiting') ? 'Call a patient whenever you are ready.' : 'Register a patient to start the queue.';

  const visible = appointments.filter(row => filter === 'All' || row.status === filter).sort((a,b) => a.id-b.id);
  $('result-count').textContent = `${visible.length} ${visible.length === 1 ? 'appointment' : 'appointments'}`;
  queueBody.replaceChildren();
  if (!visible.length) {
    const td = cell(queueBody.insertRow(), appointments.length ? `No ${filter === 'All' ? '' : filter.toLowerCase() + ' '}appointments.` : 'No appointments yet. Register a patient to get started.');
    td.colSpan = 5;
    td.className = 'empty';
  }
  for (const appointment of visible) {
    const row = queueBody.insertRow();
    cell(row, appointment.appointmentNumber);
    cell(row, appointment.patientName);
    cell(row, appointment.mobileNumber);
    const badge = document.createElement('span');
    badge.className = `status ${appointment.status.toLowerCase()}`;
    badge.textContent = appointment.status;
    row.insertCell().append(badge);
    const actions = row.insertCell();
    if (appointment.status === 'Completed') {
      actions.textContent = '\u2014';
      continue;
    }
    const waiting = appointment.status === 'Waiting';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.textContent = waiting ? 'Call' : 'Complete';
    button.dataset.blocked = String(waiting && (Boolean(active) || paused));
    button.setAttribute('aria-label', `${button.textContent} ${appointment.appointmentNumber}`);
    button.addEventListener('click', () => changeStatus(appointment.id, waiting ? 'Called' : 'Completed'));
    actions.append(button);
  }
  updateControls();
}

// Reads never disable buttons every two seconds. During a write, defer reads;
// a read that began before the write cannot overwrite the post-write snapshot.
async function refreshQueue(manual = false) {
  if (writing || reading) { refreshAgain = true; return; }
  reading = true;
  const startedAt = revision;
  try {
    const state = await request('/api/doctor/queue');
    if (writing || startedAt !== revision) { refreshAgain = true; return; }
    if (!Array.isArray(state.appointments) || !['Available', 'On Break'].includes(state.doctorStatus)) throw new Error('Unexpected queue response.');
    const changed = !loaded || doctorStatus !== state.doctorStatus || JSON.stringify(appointments) !== JSON.stringify(state.appointments);
    appointments = state.appointments;
    doctorStatus = state.doctorStatus;
    loaded = true;
    healthy = true;
    if (changed) renderQueue();
    if (manual) message('Queue is up to date.', 'info');
  } catch (error) {
    if (!writing && startedAt === revision) {
      healthy = false;
      if (manual || !loaded) message(`Could not load queue: ${error.message}`, 'error');
      if (!loaded) {
        $('doctor-status').textContent = 'Unavailable';
        $('availability-message').textContent = 'Check that the server is running.';
        queueBody.replaceChildren();
        const td = cell(queueBody.insertRow(), 'Queue unavailable. Retrying automatically.');
        td.colSpan = 5;
        td.className = 'empty';
      }
    }
  } finally {
    reading = false;
    updateConnection();
    updateControls();
    if (refreshAgain && !writing) { refreshAgain = false; refreshQueue(); }
  }
}

async function mutate(path, method, body, progress, success, onSuccess = () => {}) {
  if (writing) return;
  writing = true;
  revision++;
  updateControls();
  message(progress, 'info');
  try {
    const options = { method };
    if (body !== undefined) {
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(body);
    }
    const saved = await request(path, options);
    onSuccess();
    message(success(saved));
  } catch (error) {
    message(`${error.message} Check the refreshed queue before retrying.`, 'error');
  } finally {
    // Disable management until a fresh snapshot confirms the latest state.
    healthy = false;
    revision++;
    writing = false;
    updateControls();
    updateConnection();
    refreshQueue();
  }
}
function changeStatus(id, status) {
  return mutate(`${api}/${id}/status`, 'PATCH', {status}, status === 'Called' ? 'Calling patient...' : 'Completing appointment...', row => `${row.appointmentNumber} marked ${row.status}.`);
}
form.addEventListener('submit', event => {
  event.preventDefault();
  const values = new FormData(form);
  mutate(api, 'POST', {patientName: values.get('patientName').trim(), mobileNumber: values.get('mobileNumber').trim()}, 'Registering patient...', row => `Patient registered. Appointment number: ${row.appointmentNumber}.`, () => form.reset());
});
$('call-next').addEventListener('click', () => mutate(`${api}/call-next`, 'POST', undefined, 'Calling next patient...', row => `Now calling ${row.appointmentNumber}.`));
$('complete-current').addEventListener('click', () => {
  const active = activeAppointment();
  if (active) changeStatus(active.id, 'Completed');
});
$('break-button').addEventListener('click', () => {
  if (!healthy || writing) return;
  const next = doctorStatus === 'On Break' ? 'Available' : 'On Break';
  mutate('/api/doctor/status', 'PATCH', {doctorStatus: next}, 'Updating availability...', state => state.doctorStatus === 'On Break' ? 'Consultations paused. Registration remains open.' : 'Appointments resumed. Call a patient when ready.');
});
for (const button of filterButtons) {
  button.addEventListener('click', () => {
    filter = button.dataset.filter;
    for (const item of filterButtons) item.setAttribute('aria-pressed', String(item === button));
    renderQueue();
  });
}
function connectSocket() {
  if (!('WebSocket' in window)) return;
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  let socket;
  try { socket = new WebSocket(`${protocol}//${location.host}/ws`); }
  catch { setTimeout(connectSocket, 8000); return; }
  socket.addEventListener('open', () => { socketConnected = true; updateConnection(); refreshQueue(); });
  socket.addEventListener('message', event => {
    try { if (JSON.parse(event.data).type === 'queue-changed') refreshQueue(); } catch { /* Ignore malformed events. */ }
  });
  socket.addEventListener('close', () => { socketConnected = false; updateConnection(); setTimeout(connectSocket, 8000); });
  socket.addEventListener('error', () => { socketConnected = false; updateConnection(); });
}
$('refresh').addEventListener('click', () => refreshQueue(true));
updateControls();
refreshQueue();
connectSocket();
setInterval(() => { if (!writing && !reading) refreshQueue(); }, 2000);
