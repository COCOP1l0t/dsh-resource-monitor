// Run against the installed DSH runtime, without a browser token or a replacement server.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { apply, Config, SNAPSHOT_PATH } from '../index.js';

if (!process.env.DSH_INSTALL_DIR) throw new Error('Run this check inside a DSH session.');
const require = createRequire(`${process.env.DSH_INSTALL_DIR}/package.json`);
const { Context } = await import(pathToFileURL(require.resolve('@deepseek-ai/cordis')));
const { HostConnectionService } = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-client-connection')));
const ctx = new Context();
try {
  // No HTTP socket is opened and no authentication material is read or persisted.
  await ctx.plugin((owner) => { new HostConnectionService(owner, [], {}); });
  const connection = ctx.get('connection');
  assert.ok(connection);
  const plugin = await ctx.plugin({ name: 'resource-monitor-integration', inject: ['connection'], apply }, Config({}));
  const handler = connection.createSharedFetchHandler('/api');
  const req = () => new Request(`http://localhost${SNAPSHOT_PATH}`);
  const response = await handler.fetch(req(), connection.browserPeer);
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.schemaVersion, 1);
  assert.ok(payload.memory.totalBytes > 0);
  assert.equal(payload.processes, null);
  const detailRequest = () => new Request(`http://localhost${SNAPSHOT_PATH}?detail=1&sort=memory`);
  await handler.fetch(detailRequest(), connection.browserPeer);
  await delay(2100);
  const second = await (await handler.fetch(detailRequest(), connection.browserPeer)).json();
  assert.equal(second.errors.length, 0);
  assert.equal(typeof second.cpu.percent, 'number');
  assert.ok(second.cpu.percent >= 0 && second.cpu.percent <= 100);
  assert.ok(second.disks.devices.every(device => typeof device.readBytesPerSecond === 'number'));
  assert.ok(second.network.interfaces.every(item => typeof item.receiveBytesPerSecond === 'number'));
  assert.ok(second.processes.items.length > 0);
  assert.ok(second.processes.items.some(item => typeof item.cpuPercent === 'number'));
  assert.ok(second.capacities.length > 0);
  assert.ok(second.capacities.every(item => item.status === 'ok'));
  console.log(JSON.stringify({check:'DSH second interval and asynchronous capacity', cpuPercent:second.cpu.percent, processes:second.processes.total, capacityStatuses:second.capacities.map(item=>({fsType:item.fsType,status:item.status})), status:'passed'}));
  // Model health: drive the real Cordis waterfall the way LlmRuntime.stream does.
  async function* provider(reason) { yield { type: 'text-delta', text: 'ok' }; yield { type: 'finish', reason }; }
  const attempt = async (reason, purpose) => {
    const chunks = [];
    for await (const chunk of ctx.waterfall(ctx, 'llm/stream', { provider: 'it', model: 'm', purpose }, () => provider(reason))) chunks.push(chunk);
    assert.equal(chunks.length, 2);
  };
  for (let i = 0; i < 4; i += 1) await attempt({ kind: 'stop' });
  await attempt({ kind: 'error', failure: { message: 'busy', code: 'RATE_LIMIT', status: 429 } });
  await attempt({ kind: 'stop' }, 'session-title');
  const healthView = (await (await handler.fetch(detailRequest(), connection.browserPeer)).json()).llmHealth;
  assert.equal(healthView.overall.scored, 5);
  assert.equal(healthView.overall.healthPercent, 80);
  assert.equal(healthView.models[0].attempts, 6);
  assert.equal(healthView.models[0].rpm, 6);
  assert.equal(healthView.recent.requests, 6);
  // A new model appears on dispatch, before its first finish (no invented health sample).
  const pending = ctx.waterfall(ctx, 'llm/stream', { provider: 'it', model: 'pending', purpose: 'compaction' }, () => provider({ kind: 'stop' }));
  const during = (await (await handler.fetch(detailRequest(), connection.browserPeer)).json()).llmHealth;
  const pendingRow = during.models.find(item => item.model === 'pending');
  assert.equal(pendingRow.rpm, 1);
  assert.equal(pendingRow.attempts, 0);
  assert.equal(pendingRow.healthPercent, null);
  assert.equal(during.models.reduce((sum, item) => sum + item.rpm, 0), during.recent.requests);
  for await (const chunk of pending) assert.ok(chunk.type);
  const after = (await (await handler.fetch(detailRequest(), connection.browserPeer)).json()).llmHealth;
  assert.equal(after.models.find(item => item.model === 'pending').rpm, 1, 'finishing must not count a second send');
  assert.equal(after.overall.healthPercent, 80, 'background traffic stays out of the chat headline');
  console.log(JSON.stringify({ check: 'DSH llm/stream per-model RPM at dispatch and health at finish', healthPercent: healthView.overall.healthPercent, status: 'passed' }));
  const forbidden = await handler.fetch(req(), { principal: { kind: 'guest' } });
  assert.equal(forbidden.status, 403);
  await plugin.dispose();
  assert.equal((await handler.fetch(req(), connection.browserPeer)).status, 404);
  // The listener is gone with the plugin: the stream still flows, nothing is recorded.
  await attempt({ kind: 'stop' });
  const again = await ctx.plugin({ name: 'resource-monitor-integration-2', inject: ['connection'], apply }, Config({}));
  assert.equal((await handler.fetch(req(), connection.browserPeer)).status, 200);
  await again.dispose();
  console.log(JSON.stringify({ check: 'DSH owner-only route, actual sampling, unload and re-enable', status: 'passed', host: payload.host.hostname, cpuCount: payload.host.cpuCount }));
} finally {
  await ctx.fiber.dispose();
}
