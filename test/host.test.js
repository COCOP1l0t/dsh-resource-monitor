import test from 'node:test';
import assert from 'node:assert/strict';
import { createResourceSource } from '../host/resource-source.js';
import { createLlmHealth } from '../host/llm-health.js';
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
  for (const path of ['/a/../b', '/../b', '/..', '/a/..', '/line\nbreak/../escape', '/a\u0000b', '/' + 'a'.repeat(4096)]) {
    assert.throws(() => Config({ capacityTargets: [{ path }] }));
  }
  assert.throws(() => Config({ capacityTargets: Array(65).fill({ path: '/' }) }));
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
  apply(ctx, { alertThresholds: { extra: { ignored: 'must-not-be-exported' } } });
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
  assert.deepEqual(Object.keys(data.settings.alertThresholds).sort(), ['cpu', 'health', 'memory', 'rpm']);
  assert.doesNotMatch(JSON.stringify(data.settings), /must-not-be-exported/);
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


test('portable device selection and alert settings validate bounded exact values', () => {
  const config = Config({});
  for (const key of ['diskDevices', 'diskExcludeDevices', 'networkInterfaces', 'networkExcludeInterfaces', 'capacityFsTypes', 'capacityExcludeFsTypes']) {
    assert.deepEqual(config[key], []);
    assert.throws(() => Config({ [key]: Array(65).fill('name') }));
    for (const bad of ['', 'with space', '../path', 'a'.repeat(129)]) assert.throws(() => Config({ [key]: [bad] }));
  }
  assert.deepEqual(config.alertThresholds, { cpu: [50, 70, 85], memory: [50, 70, 85], rpm: [30, 60, 90], health: [90, 80, 75] });
  assert.equal(config.alertPulse, true);
  const custom = Config({ diskDevices: ['dm-0'], networkInterfaces: ['wg0'], capacityFsTypes: ['zfs', 'fuse.sshfs'],
    alertThresholds: { rpm: [100, 200, 1000] }, alertPulse: false });
  assert.deepEqual(custom.alertThresholds.rpm, [100, 200, 1000]);
  assert.deepEqual(custom.alertThresholds.cpu, config.alertThresholds.cpu);
  assert.equal(custom.alertPulse, false);
  for (const bad of [[1, , 3], Array(3), [1, 2], [1, 2, 3, 4], [50, 40, 85], [1, 1, 2], [0, 1, Infinity], [-1, 2, 3], [1, 2, NaN]]) {
    assert.throws(() => Config({ alertThresholds: { cpu: bad } }));
  }
  assert.throws(() => Config({ alertThresholds: { memory: [50, 90, 101] } }));
  assert.throws(() => Config({ alertThresholds: { rpm: [50, 90, 1_000_001] } }));
  assert.throws(() => Config({ alertThresholds: { health: [75, 80, 90] } }));
  assert.throws(() => Config({ alertPulse: 'false' }));
});

test('non-Linux resources degrade to unknown while model health and owner route remain usable', async () => {
  for (const platform of ['win32', 'darwin']) {
    const resource = createResourceSource({}, { platform, now: () => 1000, hostname: () => 'fixture',
      createLinuxCollector: () => assert.fail('unsupported Hosts must not access Linux procfs or spawn workers') });
    const health = createLlmHealth({ now: () => 1000 });
    const route = createSnapshotRoute(resource, {}, health);
    const stream = health.listener({ provider: 'p', model: 'm' }, () => (async function* () { yield { type: 'finish', reason: { kind: 'stop' } }; })());
    for await (const chunk of stream) assert.equal(chunk.type, 'finish');
    const response = await route.fetch(request('?detail=1'));
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.host.platform, platform);
    assert.equal(data.capabilities.resources, 'unsupported');
    assert.equal(data.cpu.percent, null); assert.equal(data.memory.totalBytes, null);
    assert.deepEqual(data.capacities, []);
    assert.equal(data.llmHealth.models[0].rpm, 1);
    assert.equal(data.llmHealth.overall.healthPercent, 100);
    await resource.dispose();
    assert.equal((await route.fetch(request())).status, 503);
  }
});

test('Linux resource source preserves section errors and recovers after whole-source failure', async () => {
  let fail = true, disposed = false;
  const resource = createResourceSource({}, { platform: 'linux', now: () => 1000, hostname: () => 'fixture',
    createLinuxCollector: () => ({
      snapshot: async () => { if (fail) throw new Error('private path'); return { schemaVersion: 1, sampledAt: 1000, errors: [{ section: 'cpu', message: 'EACCES' }] }; },
      dispose: async () => { disposed = true; },
    }),
  });
  const data = await resource.snapshot({ detail: true });
  assert.equal(data.capabilities.resources, 'unavailable');
  assert.doesNotMatch(JSON.stringify(data), /private path/);
  const health = createLlmHealth({ now: () => 1000 });
  health.record({ provider: 'p', model: 'm', purpose: 'chat' }, { kind: 'stop' });
  const route = createSnapshotRoute(resource, {}, health);
  assert.equal((await (await route.fetch(request())).json()).llmHealth.overall.success, 1);
  fail = false;
  const recovered = await resource.snapshot();
  assert.equal(recovered.capabilities.resources, 'supported');
  assert.equal(recovered.errors[0].section, 'cpu');
  await resource.dispose(); assert.equal(disposed, true);
  await assert.rejects(resource.snapshot(), /stopped/);
});
