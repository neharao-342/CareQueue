import { readFile } from 'node:fs/promises';
import { Hono } from 'hono';
import { createAppointmentService, ValidationError, NotFoundError, ConflictError } from './appointment-service.js';
import { createCrudAdapter } from './keshavsoft-adapter.js';
import { buildDisplayState } from './display-state.js';

function parseId(rawId) {
  const id = Number(rawId);
  if (!/^\d+$/.test(rawId) || !Number.isSafeInteger(id) || id < 1) {
    throw new ValidationError('Invalid appointment ID.');
  }
  return id;
}

async function readJson(c) {
  try {
    return await c.req.json();
  } catch {
    throw new ValidationError('Invalid JSON request body.');
  }
}

// Explicit paths serve only our public assets, never the live JSON file.
function publicFile(filename, contentType) {
  const url = new URL(`../public/${filename}`, import.meta.url);
  return async (c) => c.body(await readFile(url, 'utf8'), 200, {
    'Content-Type': `${contentType}; charset=utf-8`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
}

export function createApp(generatedRouter, onChange = () => {}) {
  const app = new Hono();
  const service = createAppointmentService(createCrudAdapter(generatedRouter));

  // Notification failure must not make a successful database write appear to fail.
  function notify() {
    try { onChange(); } catch (error) { console.warn('Display notification failed:', error.message); }
  }

  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });

  const doctorPage = publicFile('doctor.html', 'text/html');
  app.get('/', doctorPage);
  app.get('/doctor', doctorPage);
  app.get('/styles.css', publicFile('styles.css', 'text/css'));
  app.get('/doctor.js', publicFile('doctor.js', 'text/javascript'));
  app.get('/display', publicFile('display.html', 'text/html'));
  app.get('/display.js', publicFile('display.js', 'text/javascript'));
  app.get('/display.css', publicFile('display.css', 'text/css'));
  app.get('/display-tracker.js', publicFile('display-tracker.js', 'text/javascript'));
  app.get('/api/display', async (c) => {
    const { appointments, doctorStatus } = await service.getQueueState();
    return c.json({ ...buildDisplayState(appointments), doctorStatus });
  });
  app.get('/api/doctor/queue', async (c) => c.json(await service.getQueueState()));
  app.patch('/api/doctor/status', async (c) => {
    const input = await readJson(c);
    const result = await service.setDoctorStatus(input?.doctorStatus);
    notify();
    return c.json(result);
  });
  app.post('/api/appointments/call-next', async (c) => {
    const appointment = await service.callNext();
    notify();
    return c.json(appointment);
  });

  app.get('/api/appointments', async (c) => c.json(await service.list()));
  app.post('/api/appointments', async (c) => {
    const appointment = await service.register(await readJson(c));
    notify();
    return c.json(appointment, 201);
  });
  app.get('/api/appointments/:id', async (c) => {
    const appointment = await service.read(parseId(c.req.param('id')));
    return appointment ? c.json(appointment) : c.json({ error: 'Appointment not found.' }, 404);
  });
  app.patch('/api/appointments/:id/status', async (c) => {
    const id = parseId(c.req.param('id'));
    const input = await readJson(c);
    const appointment = await service.changeStatus(id, input?.status);
    notify();
    return c.json(appointment);
  });

  app.onError((error, c) => {
    if (error instanceof ValidationError) return c.json({ error: error.message }, 400);
    if (error instanceof NotFoundError) return c.json({ error: error.message }, 404);
    if (error instanceof ConflictError) return c.json({ error: error.message }, 409);
    console.error(error.message);
    return c.json({ error: 'Could not process appointment. Check the server log.' }, 500);
  });
  return app;
}
