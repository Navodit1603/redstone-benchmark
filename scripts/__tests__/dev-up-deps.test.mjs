import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkContainerHealth } from '../dev-up-deps.mjs';

test('healthy running container passes', () => {
  checkContainerHealth('docker', 'minecraft', () => JSON.stringify({ Running: true, Health: { Status: 'healthy' } }));
});
test('stopped container with stale healthy status fails', () => {
  assert.throws(() => checkContainerHealth('docker', 'minecraft', () => JSON.stringify({ Running: false, Status: 'exited', Health: { Status: 'healthy' } })), /not running/);
});
test('starting, unhealthy and missing health checks fail', () => {
  for (const Health of [undefined, { Status: 'starting' }, { Status: 'unhealthy' }]) {
    assert.throws(() => checkContainerHealth('docker', 'minecraft', () => JSON.stringify({ Running: true, Health })), /health is/);
  }
});
test('missing containers and malformed Docker output fail', () => {
  assert.throws(() => checkContainerHealth('docker', 'minecraft', () => { throw new Error('No such container'); }), /No such container/);
  assert.throws(() => checkContainerHealth('docker', 'minecraft', () => 'not JSON'));
});
