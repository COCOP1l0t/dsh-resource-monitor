import Schema from '@deepseek-ai/schemastery';
import { createCollector } from './host/collector.js';
import { createLlmHealth } from './host/llm-health.js';

export const name = 'caminowang-resource-monitor';
export const inject = ['connection'];
export const SNAPSHOT_PATH = '/api/resource-monitor/snapshot';

export const Config = Schema.object({
  sampleIntervalMs: Schema.number().min(1000).max(60000).step(1).default(2000),
  capacityIntervalMs: Schema.number().min(10000).max(3600000).step(1).default(60000),
  capacityTimeoutMs: Schema.number().min(500).max(10000).step(1).default(2000),
  processLimit: Schema.number().min(5).max(20).step(1).default(20),
  capacityTargets: Schema.array(Schema.object({
    path: Schema.string().pattern(/^\//).required(),
    label: Schema.string(),
  })).default([]),
  modelHealthWindowSize: Schema.number().min(10).max(500).step(1).default(100),
});

const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const reply = (body, status = 200) => Response.json(body, { status, headers });

/** The UI and read-only diagnostics use exactly the same snapshot operation. */
export function createSnapshotRoute(collector, settings, health = null) {
  let disposed = false;
  return {
    dispose() { disposed = true; },
    async fetch(request) {
      if (disposed) return reply({ error: 'Monitor is stopped' }, 503);
      if (request.method !== 'GET') return reply({ error: 'Read-only endpoint' }, 405);
      if (request.signal.aborted) return reply({ error: 'Request cancelled' }, 499);
      const url = new URL(request.url);
      const allowed = new Set(['detail', 'sort', 'pid']);
      if ([...url.searchParams.keys()].some(key => !allowed.has(key)) ||
          [...allowed].some(key => url.searchParams.getAll(key).length > 1)) {
        return reply({ error: 'Unknown or repeated query parameter' }, 400);
      }
      const detail = url.searchParams.get('detail') ?? '0';
      const sort = url.searchParams.get('sort') ?? 'cpu';
      const pidText = url.searchParams.get('pid');
      if (!['0', '1'].includes(detail) || !['cpu', 'memory'].includes(sort)
        || (pidText !== null && (detail !== '1' || !/^[1-9]\d{0,9}$/.test(pidText)))) {
        return reply({ error: 'Invalid detail, sort or pid parameter' }, 400);
      }
      try {
        const snapshot = await collector.snapshot({ detail: detail === '1', sort, ...(pidText !== null ? { pid: Number(pidText) } : {}) });
        if (disposed) return reply({ error: 'Monitor is stopped' }, 503);
        if (request.signal.aborted) return reply({ error: 'Request cancelled' }, 499);
        // Model health is computed from in-memory counters; a failure there never hides host data.
        let llmHealth = null;
        try { llmHealth = health?.snapshot({ detail: detail === '1' }) ?? null; } catch { llmHealth = null; }
        return reply({ ...snapshot, llmHealth, settings });
      } catch {
        return reply({ error: 'Resource sampling unavailable' }, 503);
      }
    },
  };
}

export function apply(ctx, config = {}) {
  const options = Config(config);
  if (process.platform !== 'linux') throw new Error('Resource monitor currently supports Linux hosts only.');
  const collector = createCollector(options);
  const settings = { sampleIntervalMs: options.sampleIntervalMs, capacityIntervalMs: options.capacityIntervalMs };
  const health = createLlmHealth({ windowSize: options.modelHealthWindowSize });
  const route = createSnapshotRoute(collector, settings, health);
  ctx.effect(() => () => { route.dispose(); health.dispose(); return collector.dispose(); });
  // Passive observer of every provider attempt; it always returns next() and keeps no request data.
  // `global` counts attempts from isolated agent contexts too. No `prepend`: sitting after the
  // built-in listeners keeps the measurement close to the adapter (e.g. latency excludes the
  // checkpoint flush that dsh-session-checkpoint-policy performs before each request).
  ctx.on('llm/stream', health.listener, { global: true });
  // Connection authenticates HTTP requests and denies non-owner Peers for exact routes.
  ctx.connection.fetch.register({ path: SNAPSHOT_PATH, methods: ['GET'], requestBody: 'buffered', fetch: request => route.fetch(request) });

  ctx.inject(['cordisInspect'], (inspectCtx) => {
    inspectCtx.effect(() => inspectCtx.cordisInspect.register({
      manifest: {
        id: 'ResourceMonitor',
        description: 'Read-only snapshots from the installed Linux resource monitor and its registered owner-only data route.',
        methods: [{
          name: 'snapshot',
          description: 'Read current resources through the live data route; detail adds process and asynchronously cached capacity data.',
          inputSchema: { type: 'object', properties: { detail: { type: 'boolean' }, sort: { type: 'string', enum: ['cpu', 'memory'] } }, additionalProperties: false },
          outputSchema: { type: 'object', additionalProperties: true },
        }],
      },
      async query(method, input = {}, { signal }) {
        if (method !== 'snapshot') throw new Error('Unknown monitor query');
        const url = new URL(SNAPSHOT_PATH, 'http://localhost');
        url.searchParams.set('detail', input.detail ? '1' : '0');
        url.searchParams.set('sort', input.sort ?? 'cpu');
        const handler = ctx.connection.createSharedFetchHandler('/api');
        const response = await handler.fetch(new Request(url, { signal }), ctx.connection.browserPeer);
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? 'Monitor request failed');
        return result;
      },
    }));
  });
}
