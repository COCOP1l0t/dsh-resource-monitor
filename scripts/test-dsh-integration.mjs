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
  assert.ok(['supported', 'unsupported', 'unavailable'].includes(payload.capabilities.resources));
  assert.equal(payload.host.scope, 'system-visible');
  assert.deepEqual(payload.settings.alertThresholds.cpu, [50, 70, 85]);
  const numberOrUnknown = value => value === null || (Number.isFinite(value) && value >= 0);
  assert.ok(numberOrUnknown(payload.memory.totalBytes));
  assert.equal(payload.processes, null);
  const detailRequest = () => new Request(`http://localhost${SNAPSHOT_PATH}?detail=1&sort=memory`);
  await handler.fetch(detailRequest(), connection.browserPeer);
  await delay(2100);
  const second = await (await handler.fetch(detailRequest(), connection.browserPeer)).json();
  // This is a portability smoke check, not an assumption of a privileged Host.
  // Environment failures must remain visible, while deterministic fixtures test
  // individual success paths and permission/unsupported behavior independently.
  assert.ok(Array.isArray(second.errors));
  assert.ok(second.errors.every(error => typeof error.section === 'string' && typeof error.message === 'string'));
  assert.ok(numberOrUnknown(second.cpu.percent));
  if (second.cpu.percent !== null) assert.ok(second.cpu.percent <= 100);
  assert.ok(second.disks.devices.every(device => numberOrUnknown(device.readBytesPerSecond)));
  assert.ok(second.network.interfaces.every(item => numberOrUnknown(item.receiveBytesPerSecond)));
  if (second.processes) assert.ok(second.processes.items.every(item => numberOrUnknown(item.cpuPercent)));
  assert.ok(second.capacities.every(item => ['loading', 'ok', 'error', 'timeout'].includes(item.status)));
  for (const item of second.capacities.filter(item => item.status === 'ok')) assert.ok(Number.isSafeInteger(item.totalBytes) && item.totalBytes >= 0);
  console.log(JSON.stringify({check:'DSH capability-aware resource sampling', resources:second.capabilities.resources, errors:second.errors,
    cpuPercent:second.cpu.percent, processes:second.processes?.total ?? null, capacityStatuses:second.capacities.map(item=>({fsType:item.fsType,status:item.status})), status:'passed'}));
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
  await attempt({ kind: 'error', failure: { message: 'auth', code: 'AUTH' } });
  await attempt({ kind: 'error', failure: { message: 'quota', code: 'QUOTA' } });
  await attempt({ kind: 'aborted' });
  const healthView = (await (await handler.fetch(detailRequest(), connection.browserPeer)).json()).llmHealth;
  const chatHealth = 4 / 7 * 100; // success4 / (success4 + provider/config/quota3), abort excluded.
  assert.equal(healthView.overall.scored, 7);
  assert.equal(healthView.overall.healthPercent, chatHealth);
  assert.equal(healthView.overall.recent.healthPercent, chatHealth);
  assert.equal(healthView.overall.recent.scored, 7);
  assert.equal(healthView.overall.recent.windowMs, 60000);
  assert.equal(healthView.models[0].recent.scored, 8);
  assert.equal(healthView.models[0].recent.healthPercent, 62.5);
  assert.equal(healthView.models[0].attempts, 9);
  assert.equal(healthView.models[0].rpm, 9);
  assert.ok(Number.isFinite(healthView.models[0].meanMs) && healthView.models[0].meanMs >= 0);
  assert.ok(Number.isFinite(healthView.models[0].p50Ms) && healthView.models[0].p50Ms >= 0);
  assert.equal(healthView.recent.requests, 9);
  // A new model appears on dispatch, before its first finish (no invented health sample).
  const pending = ctx.waterfall(ctx, 'llm/stream', { provider: 'it', model: 'pending', purpose: 'compaction' }, () => provider({ kind: 'stop' }));
  const during = (await (await handler.fetch(detailRequest(), connection.browserPeer)).json()).llmHealth;
  const pendingRow = during.models.find(item => item.model === 'pending');
  assert.equal(pendingRow.rpm, 1);
  assert.equal(pendingRow.attempts, 0);
  assert.equal(pendingRow.healthPercent, null);
  assert.equal(pendingRow.recent.healthPercent, null);
  assert.equal(pendingRow.recent.scored, 0);
  assert.equal(pendingRow.meanMs, null);
  assert.equal(pendingRow.p50Ms, null);
  assert.equal(during.models.reduce((sum, item) => sum + item.rpm, 0), during.recent.requests);
  for await (const chunk of pending) assert.ok(chunk.type);
  const after = (await (await handler.fetch(detailRequest(), connection.browserPeer)).json()).llmHealth;
  assert.equal(after.models.find(item => item.model === 'pending').rpm, 1, 'finishing must not count a second send');
  assert.equal(after.overall.healthPercent, chatHealth, 'background traffic stays out of the chat headline');
  assert.equal(after.overall.recent.healthPercent, chatHealth);
  assert.equal(after.models.find(item => item.model === 'pending').recent.healthPercent, 100);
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
