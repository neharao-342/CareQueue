import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { buildDisplayState } from '../src/display-state.js';
import { createAnnouncementTracker } from '../public/display-tracker.js';
import { attachDisplaySocket } from '../src/realtime.js';

const row = (id, status, calledAt = null) => ({ id, appointmentNumber: `A00${id}`, patientName: `Demo ${id}`, mobileNumber: '0000000001', status, calledAt });
const first = row(1, 'Called', '2026-01-01T00:00:00Z');
const second = row(2, 'Called', '2026-01-01T00:10:00Z');

test('empty and waiting-only display state', () => {
  assert.deepEqual(buildDisplayState([]), { current:null, latest:null, waitingCount:0, latestStatus:null });
  assert.deepEqual(buildDisplayState([row(1,'Waiting')]), {current:null, latest:null, waitingCount:1, latestStatus:'Waiting'});
});
test('active display includes only public fields; does not leak mobile numbers', () => {
  const state = buildDisplayState([first, row(2,'Waiting')]);
  const { mobileNumber, ...safe } = first;
  assert.deepEqual(state.current, safe);
  assert.deepEqual(state.latest, safe);
  assert.equal(state.waitingCount, 1);
  assert.equal(state.latestStatus, 'Called');
  assert.ok(!JSON.stringify(state).includes(mobileNumber));
});
test('completion clears active call but preserves latest called appointment status', () => {
  const state = buildDisplayState([{...first,status:'Completed'}, row(2,'Waiting')]);
  assert.equal(state.current,null);
  assert.equal(state.latest.id,1);
  assert.equal(state.latestStatus,'Completed');
  assert.equal(state.waitingCount,1);
});
test('latest completed appointment follows call time, not registration order', () => {
  const state = buildDisplayState([{...second,status:'Completed',calledAt:'2026-01-01T00:00:00Z'}, {...first,status:'Completed',calledAt:'2026-01-01T01:00:00Z'}]);
  assert.equal(state.latest.id,1);
});
test('announces new calls once, not repeated polls or completion', () => {
  const observe = createAnnouncementTracker();
  assert.equal(observe(null),false);
  assert.equal(observe(first),true);
  assert.equal(observe(first),false);
  assert.equal(observe(null),false);
  assert.equal(observe(second),true);
  assert.equal(observe(second),false);
});
test('refresh with existing call restores silently', () => {
  const observe = createAnnouncementTracker();
  assert.equal(observe(first),false);
  assert.equal(observe(first),false);
  assert.equal(observe(null),false);
  assert.equal(observe(second),true);
});
test('socket broadcast sends only invalidation, to every open client', async () => {
  let wss;
  class FakeServer extends EventEmitter {
    constructor(options) { super(); this.options=options; this.clients=new Set(); wss=this; }
    close(callback) { callback(); }
  }
  const received=[];
  const server = {};
  const realtime=attachDisplaySocket(server, FakeServer);
  assert.equal(wss.options.path,'/ws');
  for (let i=0;i<3;i++) wss.clients.add({readyState:i===2?3:1,send:data=>received.push(JSON.parse(data)),terminate(){}});
  realtime.broadcast();
  assert.deepEqual(received,[{type:'queue-changed'},{type:'queue-changed'}]);
  await realtime.close();
});
