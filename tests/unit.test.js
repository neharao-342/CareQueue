import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAppointmentService, validatePatient, nextAppointmentId, formatAppointmentNumber, ValidationError, NotFoundError, ConflictError } from '../src/appointment-service.js';
import { createCrudAdapter } from '../src/keshavsoft-adapter.js';

const sample = { patientName: '  Demo Patient  ', mobileNumber: '0000000001' };
function fakeCrud(initial = []) {
  const rows = structuredClone(initial);
  return {
    list: async () => structuredClone(rows),
    read: async (id) => structuredClone(rows.find((r) => r.id === id) ?? null),
    create: async (row) => { rows.push(structuredClone(row)); return row; },
    update: async (id, changes) => {
      const index = rows.findIndex((row) => row.id === id);
      if (index < 0) throw new Error('Missing record');
      rows[index] = { ...rows[index], ...structuredClone(changes), id };
      return structuredClone(rows[index]);
    }
  };
}

test('validates and trims patient details', () => {
  assert.deepEqual(validatePatient(sample), { patientName: 'Demo Patient', mobileNumber: '0000000001' });
});
test('rejects missing names, invalid mobile and non-object input', () => {
  for (const input of [null, [], {}, { ...sample, patientName: ' ' }, { ...sample, mobileNumber: 'abc' }, { ...sample, mobileNumber: 1234567890 }]) {
    assert.throws(() => validatePatient(input), ValidationError);
  }
});
test('numbers start at 1, use maximum ID, and support more than 999', () => {
  assert.equal(nextAppointmentId([]), 1);
  assert.equal(nextAppointmentId([{ id: 1 }, { id: 7 }]), 8);
  assert.equal(formatAppointmentNumber(1), 'A001');
  assert.equal(formatAppointmentNumber(1000), 'A1000');
  assert.throws(() => nextAppointmentId([{ id: 2 }, { id: 2 }]));
});
test('registers with server-generated ID, Waiting status and timestamps', async () => {
  const service = createAppointmentService(fakeCrud(), () => new Date('2026-01-01T00:00:00Z'));
  const row = await service.register({ ...sample, id: 999, status: 'Called' });
  assert.deepEqual(row, { id: 1, appointmentNumber: 'A001', patientName: 'Demo Patient', mobileNumber: '0000000001', status: 'Waiting', createdAt: '2026-01-01T00:00:00.000Z', calledAt: null, completedAt: null });
  assert.deepEqual(await service.read(1), row);
  assert.equal((await service.list()).length, 1);
});
test('serializes simultaneous registration requests', async () => {
  const service = createAppointmentService(fakeCrud());
  const rows = await Promise.all(Array.from({ length: 10 }, () => service.register(sample)));
  assert.deepEqual(rows.map((r) => r.id), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});
test('invalid registration does not save and does not block later requests', async () => {
  const service = createAppointmentService(fakeCrud());
  await assert.rejects(service.register({}), ValidationError);
  assert.equal((await service.list()).length, 0);
  assert.equal((await service.register(sample)).appointmentNumber, 'A001');
});
test('CRUD adapter sends HTTP operations and JSON to its router', async () => {
  const calls = [];
  const router = { request: async (path, options) => {
    calls.push([path, options]);
    if (path === '/99') return new Response('{}', { status: 404 });
    return Response.json(options.body ? JSON.parse(options.body) : []);
  } };
  const adapter = createCrudAdapter(router);
  assert.deepEqual(await adapter.list(), []);
  assert.deepEqual(await adapter.create({ id: 1 }), { id: 1 });
  assert.equal(await adapter.read(99), null);
  assert.equal(calls[1][1].method, 'POST');
  assert.equal(calls[1][1].headers['Content-Type'], 'application/json');
});


test('calls and completes an appointment with timestamps and retained patient details', async () => {
  const service = createAppointmentService(fakeCrud(), () => new Date('2026-01-01T00:00:00Z'));
  const row = await service.register(sample);
  const called = await service.changeStatus(row.id, 'Called');
  assert.equal(called.status, 'Called');
  assert.equal(called.calledAt, '2026-01-01T00:00:00.000Z');
  assert.equal(called.completedAt, null);
  const completed = await service.changeStatus(row.id, 'Completed');
  assert.equal(completed.status, 'Completed');
  assert.equal(completed.completedAt, '2026-01-01T00:00:00.000Z');
  assert.equal(completed.calledAt, called.calledAt);
  assert.equal(completed.patientName, row.patientName);
  assert.equal(completed.mobileNumber, row.mobileNumber);
  assert.equal(completed.appointmentNumber, row.appointmentNumber);
});

test('rejects unsupported statuses, absent IDs and skipped or repeated transitions', async () => {
  const service = createAppointmentService(fakeCrud());
  await service.register(sample);
  await assert.rejects(service.changeStatus(1, 'Waiting'), ValidationError);
  await assert.rejects(service.changeStatus(99, 'Called'), NotFoundError);
  await assert.rejects(service.changeStatus(1, 'Completed'), ConflictError);
  await service.changeStatus(1, 'Called');
  await assert.rejects(service.changeStatus(1, 'Called'), ConflictError);
  await service.changeStatus(1, 'Completed');
  await assert.rejects(service.changeStatus(1, 'Called'), ConflictError);
  await assert.rejects(service.changeStatus(1, 'Completed'), ConflictError);
});

test('serializes concurrent calls, allows only one active appointment and permits the next after completion', async () => {
  const service = createAppointmentService(fakeCrud());
  await service.register(sample);
  await service.register(sample);
  const results = await Promise.allSettled([service.changeStatus(1, 'Called'), service.changeStatus(2, 'Called')]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[1].status, 'rejected');
  assert.ok(results[1].reason instanceof ConflictError);
  assert.equal((await service.list()).filter((r) => r.status === 'Called').length, 1);
  await service.changeStatus(1, 'Completed');
  assert.equal((await service.changeStatus(2, 'Called')).status, 'Called');
});

test('adapter forwards partial status changes through generated PUT route', async () => {
  let received;
  const router = { request: async (path, options) => {
    received = { path, options };
    return Response.json({ id: 5, ...JSON.parse(options.body) });
  } };
  const adapter = createCrudAdapter(router);
  assert.deepEqual(await adapter.update(5, { status: 'Called' }), { id: 5, status: 'Called' });
  assert.equal(received.path, '/5');
  assert.equal(received.options.method, 'PUT');
  assert.equal(received.options.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(received.options.body), { status: 'Called' });
});


test('FIFO calls the oldest waiting patient only on explicit request', async () => {
  const service = createAppointmentService(fakeCrud());
  await assert.rejects(service.callNext(), ConflictError);
  await service.register(sample);
  await service.register(sample);
  assert.equal((await service.callNext()).appointmentNumber,'A001');
  await assert.rejects(service.callNext(), ConflictError);
  await service.changeStatus(1,'Completed');
  assert.equal((await service.read(2)).status,'Waiting');
  assert.equal((await service.callNext()).appointmentNumber,'A002');
});
test('break blocks calls but permits registration; resume does not call automatically', async () => {
  const service = createAppointmentService(fakeCrud());
  await service.register(sample);
  await assert.rejects(service.setDoctorStatus('Invalid'), ValidationError);
  await service.setDoctorStatus('On Break');
  await assert.rejects(service.callNext(), ConflictError);
  await assert.rejects(service.changeStatus(1,'Called'), ConflictError);
  await service.register(sample);
  assert.equal((await service.getQueueState()).doctorStatus,'On Break');
  await service.setDoctorStatus('Available');
  assert.ok((await service.list()).every(row => row.status === 'Waiting'));
  await service.callNext();
  await assert.rejects(service.setDoctorStatus('On Break'), ConflictError);
});
test('concurrent break and call cannot both succeed', async () => {
  for (const pauseFirst of [true,false]) {
    const service = createAppointmentService(fakeCrud());
    await service.register(sample);
    const pause = () => service.setDoctorStatus('On Break');
    const call = () => service.callNext();
    const results = await Promise.allSettled(pauseFirst ? [pause(),call()] : [call(),pause()]);
    assert.equal(results[0].status,'fulfilled');
    assert.equal(results[1].status,'rejected');
    assert.ok(results[1].reason instanceof ConflictError);
    const state = await service.getQueueState();
    assert.ok(!(state.doctorStatus==='On Break' && state.appointments.some(row=>row.status==='Called')));
  }
});
test('concurrent FIFO requests allow only one active appointment', async () => {
  const service = createAppointmentService(fakeCrud());
  await service.register(sample);
  await service.register(sample);
  const results = await Promise.allSettled([service.callNext(),service.callNext()]);
  assert.equal(results[0].status,'fulfilled');
  assert.ok(results[1].reason instanceof ConflictError);
  assert.equal((await service.list()).filter(row=>row.status==='Called').length,1);
});
