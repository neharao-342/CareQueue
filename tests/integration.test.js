import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createEndpoints } from 'json-api-builder-create-endpoints';
import { createApp } from '../src/app.js';
import { serve } from '@hono/node-server';
import { attachDisplaySocket } from '../src/realtime.js';
import { once } from 'node:events';

// Actual integration test: generates isolated KeshavSoft code and exercises
// the real JSON file. Never writes to the live output/data directory.
test('generated CRUD, doctor/display assets, status workflow and persistence', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const outputRoot = await mkdtemp(join(root, '.integration-'));
  try {
    createEndpoints({ clientRoot: root, outputRoot, style: 'individual' });
    const generatedUrl = pathToFileURL(join(outputRoot, 'api/v1/appointments/end-points.js'));
    const { default: router } = await import(generatedUrl.href);
    let notifications = 0;
    const app = createApp(router, () => notifications++);
    async function display(target = app) {
      const response = await target.request('/api/display');
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const state = await response.json();
      assert.ok(!JSON.stringify(state).includes('mobileNumber'));
      return state;
    }
    assert.deepEqual(await display(), {current:null, latest:null, waitingCount:0, latestStatus:null, doctorStatus:'Available'});
    const path = '/api/appointments';
    const post = (data) => app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const empty = await app.request(path);
    assert.equal(empty.status, 200);
    assert.deepEqual(await empty.json(), []);
    assert.equal((await post({ patientName: '', mobileNumber: '123' })).status, 400);
    const results = await Promise.all([post({ patientName: 'Demo One', mobileNumber: '0000000001' }), post({ patientName: 'Demo Two', mobileNumber: '0000000002' })]);
    for (const response of results) assert.equal(response.status, 201, await response.clone().text());
    const rows = await Promise.all(results.map((response) => response.json()));
    assert.deepEqual(rows.map((row) => row.appointmentNumber).sort(), ['A001', 'A002']);
    assert.ok(rows.every((row) => row.status === 'Waiting'));
    assert.equal(notifications, 2);
    assert.equal((await display()).waitingCount, 2);
    const saved = JSON.parse(await readFile(join(outputRoot, 'data/appointments.json'), 'utf8'));
    assert.equal(saved.length, 2);
    const one = await app.request(`${path}/1`);
    assert.equal(one.status, 200);
    assert.equal((await one.json()).appointmentNumber, 'A001');
    assert.equal((await app.request(`${path}/99`)).status, 404);
    const doctor = await app.request('/doctor');
    assert.equal(doctor.status, 200);
    assert.match(doctor.headers.get('content-type'), /text\/html/);
    assert.match(await doctor.text(), /register-form/);
    for (const asset of ['/styles.css', '/doctor.js', '/display.css', '/display.js', '/display-tracker.js']) {
      assert.equal((await app.request(asset)).status, 200);
    }
    const screen = await app.request('/display');
    assert.equal(screen.status, 200);
    assert.match(await screen.text(), /id="token"/);
    const patch = (id, status) => app.request(`${path}/${id}/status`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, patientName: 'Should not overwrite' })
    });
    assert.equal((await patch(1, 'Waiting')).status, 400);
    assert.equal((await patch(99, 'Called')).status, 404);
    assert.equal((await patch(1, 'Completed')).status, 409);
    const calledResponse = await patch(1, 'Called');
    assert.equal(calledResponse.status, 200, await calledResponse.clone().text());
    const called = await calledResponse.json();
    assert.equal(called.status, 'Called');
    assert.ok(called.calledAt);
    assert.notEqual(called.patientName, 'Should not overwrite');
    assert.equal((await patch(2, 'Called')).status, 409);
    const active = await display();
    assert.equal(active.current.id,1);
    assert.equal(active.latestStatus,'Called');
    assert.equal(active.waitingCount,1);
    assert.equal(notifications,3);
    assert.equal((await patch(1, 'Completed')).status, 200);
    const idle = await display();
    assert.equal(idle.current,null);
    assert.equal(idle.latest.id,1);
    assert.equal(idle.latestStatus,'Completed');
    assert.equal((await patch(1, 'Called')).status, 409);
    assert.equal((await patch(2, 'Called')).status, 200);
    const afterUpdates = JSON.parse(await readFile(join(outputRoot, 'data/appointments.json'), 'utf8'));
    const completed = afterUpdates.find((r) => r.id === 1);
    assert.equal(completed.status, 'Completed');
    assert.ok(completed.completedAt);
    assert.equal(completed.calledAt, called.calledAt);
    assert.equal(completed.mobileNumber, called.mobileNumber);
    assert.equal(afterUpdates.find((r) => r.id === 2).status, 'Called');
    // Recreating the app proves that the records are not held in app memory.
    const { default: reloadedRouter } = await import(`${generatedUrl.href}?reload=1`);
    const reopened = createApp(reloadedRouter);
    const all = await reopened.request(path);
    const reopenedRows = await all.json();
    assert.equal(reopenedRows.length, 2);
    assert.equal(reopenedRows.find((r) => r.id === 1).status, 'Completed');
    assert.equal(reopenedRows.find((r) => r.id === 2).status, 'Called');
    assert.equal((await display(reopened)).current.appointmentNumber,'A002');
    assert.equal(notifications,5);
  } finally {
    await rm(outputRoot, { recursive: true, force: true });
  }
});

// If ws was not installed, the core integration test above still runs.
test('optional WebSocket broadcasts to two display clients after persisted write', {timeout: 15000}, async (t) => {
  let ws;
  try { ws = await import('ws'); } catch { t.skip('Optional ws package unavailable. Polling remains available.'); return; }
  const root = fileURLToPath(new URL('../', import.meta.url));
  const outputRoot = await mkdtemp(join(root, '.integration-'));
  let server, realtime;
  const clients = [];
  try {
    createEndpoints({clientRoot:root, outputRoot, style:'individual'});
    const {default:router} = await import(pathToFileURL(join(outputRoot,'api/v1/appointments/end-points.js')).href);
    const app = createApp(router, () => realtime.broadcast());
    server = serve({fetch:app.fetch, hostname:'127.0.0.1', port:0});
    realtime = attachDisplaySocket(server, ws.WebSocketServer);
    if (!server.listening) await once(server,'listening');
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = await fetch(`${base}/api/appointments`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({patientName:'Demo',mobileNumber:'0000000001'})});
    assert.equal(post.status,201,await post.clone().text());
    for (let i=0;i<2;i++) {
      const client = new ws.WebSocket(base.replace('http:', 'ws:')+'/ws');
      clients.push(client);
      await once(client,'open');
    }
    const messages = Promise.all(clients.map(async client => {
      const [data] = await once(client,'message');
      return JSON.parse(data.toString());
    }));
    const called = await fetch(`${base}/api/appointments/1/status`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:'Called'})});
    assert.equal(called.status,200,await called.clone().text());
    // Fail quickly and clean up if the push is not received.
    let timer;
    try {
      assert.deepEqual(await Promise.race([messages,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('WebSocket broadcast timed out')),4000);})]),[{type:'queue-changed'},{type:'queue-changed'}]);
    } finally { clearTimeout(timer); }
    const state = await (await fetch(`${base}/api/display`)).json();
    assert.equal(state.current.appointmentNumber,'A001');
    const saved = JSON.parse(await readFile(join(outputRoot,'data/appointments.json'),'utf8'));
    assert.equal(saved[0].status,'Called');
  } finally {
    for (const client of clients) client.terminate();
    if (realtime) await realtime.close();
    if (server) await new Promise(resolve=>server.close(resolve));
    await rm(outputRoot,{recursive:true,force:true});
  }
});


test('availability and FIFO are enforced through the actual generated CRUD API', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const outputRoot = await mkdtemp(join(root, '.integration-'));
  try {
    createEndpoints({clientRoot:root, outputRoot, style:'individual'});
    const {default:router} = await import(pathToFileURL(join(outputRoot,'api/v1/appointments/end-points.js')).href);
    let notifications = 0;
    const app = createApp(router, () => notifications++);
    const json = (path,method,body) => app.request(path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const register = () => json('/api/appointments','POST',{patientName:'Demo',mobileNumber:'0000000001'});
    const availability = doctorStatus => json('/api/doctor/status','PATCH',{doctorStatus});
    const next = () => app.request('/api/appointments/call-next',{method:'POST'});
    const status = (id,status) => json(`/api/appointments/${id}/status`,'PATCH',{status});
    const queue = async () => (await app.request('/api/doctor/queue')).json();
    assert.equal((await next()).status,409);
    assert.equal((await availability('Invalid')).status,400);
    assert.equal((await register()).status,201);
    assert.equal((await availability('On Break')).status,200);
    assert.equal((await next()).status,409);
    assert.equal((await status(1,'Called')).status,409);
    assert.equal((await register()).status,201);
    assert.equal((await queue()).doctorStatus,'On Break');
    const display = await (await app.request('/api/display')).json();
    assert.equal(display.doctorStatus,'On Break');
    assert.equal(display.current,null);
    assert.equal(display.waitingCount,2);
    assert.equal((await availability('Available')).status,200);
    assert.ok((await queue()).appointments.every(row => row.status === 'Waiting'));
    const called = await next();
    assert.equal(called.status,200);
    assert.equal((await called.json()).appointmentNumber,'A001');
    assert.equal((await availability('On Break')).status,409);
    assert.equal((await next()).status,409);
    assert.equal((await status(1,'Completed')).status,200);
    assert.equal((await queue()).appointments.find(row=>row.id===2).status,'Waiting');
    assert.equal((await (await next()).json()).appointmentNumber,'A002');
    assert.equal(notifications,7);
    const saved = JSON.parse(await readFile(join(outputRoot,'data/appointments.json'),'utf8'));
    assert.equal(saved[0].status,'Completed');
    assert.equal(saved[1].status,'Called');
  } finally { await rm(outputRoot,{recursive:true,force:true}); }
});
