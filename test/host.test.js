import test from 'node:test';
import assert from 'node:assert/strict';
import { Config, createSnapshotRoute, SNAPSHOT_PATH, apply, inject } from '../index.js';

const request = (query = '', options) => new Request(`http://localhost${SNAPSHOT_PATH}${query}`, options);

test('configuration supplies bounded defaults and optional mount overrides', () => {
  const config = Config({});
  assert.equal(config.sampleIntervalMs, 2000);
  assert.equal(config.capacityIntervalMs, 60000);
  assert.equal(config.capacityTimeoutMs, 2000);
  assert.deepEqual(config.capacityTargets, []);
  assert.equal(config.modelHealthWindowSize, 100);
  assert.throws(() => Config({ modelHealthWindowSize: 5 }));
  assert.throws(() => Config({ modelHealthWindowSize: 1000 }));
  assert.throws(() => Config({ sampleIntervalMs: 50 }));
  assert.throws(() => Config({ capacityTimeoutMs: 100000 }));
  assert.throws(() => Config({ processLimit: 100 }));
  assert.throws(() => Config({ capacityTargets: [{ path: 'relative' }] }));
  assert.equal(Config({ capacityTargets: [{ path: '/example', label: 'Disk' }] }).capacityTargets[0].label, 'Disk');
});

test('snapshot route only accepts fixed read-only query options', async () => {
  const calls = [];
  const route = createSnapshotRoute({ snapshot: async options => { calls.push(options); return { schemaVersion: 1 }; } }, { sampleIntervalMs: 2000, capacityIntervalMs: 60000 });
  const response = await route.fetch(request('?detail=1&sort=memory'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(calls, [{ detail: true, sort: 'memory' }]);
  assert.equal((await response.json()).settings.capacityIntervalMs, 60000);
  for (const query of ['?path=/etc/passwd', '?detail=true', '?sort=pid', '?sort=cpu&sort=memory', '?pid=1', '?detail=1&pid=0', '?detail=1&pid=-3', '?detail=1&pid=1e3', '?detail=1&pid=12345678901', '?detail=1&pid=1&pid=2']) {
    assert.equal((await route.fetch(request(query))).status, 400);
  }
  assert.equal((await route.fetch(request('', { method: 'POST', body: '{}' }))).status, 405);
  assert.equal(calls.length, 1);
  route.dispose();
  assert.equal((await route.fetch(request())).status, 503);
});

test('route hides internal errors, rejects aborted and disposed reads', async () => {
  const route = createSnapshotRoute({ snapshot: async () => { throw new Error('private internals'); } }, {});
  const result = await route.fetch(request());
  assert.equal(result.status, 503);
  assert.doesNotMatch(await result.text(), /private/);
  const controller = new AbortController();
  controller.abort();
  assert.equal((await route.fetch(request('', { signal: controller.signal }))).status, 499);
});

test('Host uses owner-authenticated Connection route and disposes collector', async () => {
  assert.deepEqual(inject, ['connection']);
  const disposers = [];
  const routes = [];
  const listeners = [];
  const ctx = {
    effect(factory) { disposers.push(factory()); },
    connection: { fetch: { register(route) { routes.push(route); return async () => {}; } } },
    inject(names) { assert.deepEqual(names, ['cordisInspect']); },
    on(name, listener, options) { listeners.push({ name, listener, options }); },
  };
  apply(ctx, {});
  // One passive, global model-health observer that passes the stream through.
  assert.deepEqual(listeners.map(({ name, options }) => ({ name, options })), [{ name: 'llm/stream', options: { global: true } }]);
  assert.equal(routes.length, 1);
  assert.equal(routes[0].path, SNAPSHOT_PATH);
  assert.deepEqual(routes[0].methods, ['GET']);
  assert.equal(routes[0].requestBody, 'buffered');
  const response = await routes[0].fetch(request());
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.schemaVersion, 1);
  assert.ok(data.host.cpuCount > 0);
  assert.equal(data.llmHealth.overall.attempts, 0);
  assert.equal(data.llmHealth.overall.healthPercent, null);
  for (const dispose of disposers.reverse()) await dispose();
  assert.equal((await routes[0].fetch(request())).status, 503);
});

test('pid is forwarded only for detail requests', async () => {
  const calls = [];
  const route = createSnapshotRoute({ snapshot: async options => { calls.push(options); return { schemaVersion: 1 }; } }, {});
  assert.equal((await route.fetch(request('?detail=1&sort=cpu&pid=4242'))).status, 200);
  assert.deepEqual(calls, [{ detail: true, sort: 'cpu', pid: 4242 }]);
});

test('model health failure never hides host data, and old hosts report null', async () => {
  const collector = { snapshot: async () => ({ schemaVersion: 1 }) };
  const broken = createSnapshotRoute(collector, {}, { snapshot() { throw new Error('boom'); } });
  const response = await broken.fetch(request());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).llmHealth, null);
  const detail = [];
  const route = createSnapshotRoute(collector, {}, { snapshot(options) { detail.push(options.detail); return { overall: {} }; } });
  await route.fetch(request('?detail=1'));
  await route.fetch(request());
  assert.deepEqual(detail, [true, false]);
});
