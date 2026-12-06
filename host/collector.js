import * as nodeFs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import * as nodeOs from 'node:os';
import { createCapacityManager } from './capacity-manager.js';
import {
  cpuUsage, discoverCapacityTargets, diskUsage, exactNames, isVisibleInterface, networkUsage, parseAuxv,
  parseCpuStat, parseDiskstats, parseMeminfo, parseNetDev, parsePasswd,
  parseProcessStat, parseProcessStatus, processCpuPercent, safeNumber, selectLeafInterfaces,
  parseBootTime, parseCmdline, parseProcessStatusDetail,
} from './linux.js';

export * from './linux.js';

function setting(value, fallback, minimum, maximum) {
  return Number.isFinite(value) ? Math.max(minimum, Math.min(maximum, Math.floor(value))) : fallback;
}

function totalRate(items, key) {
  if (!items.length || items.some(item => item[key] === null)) return null;
  const total = items.reduce((sum, item) => sum + item[key], 0);
  return Number.isFinite(total) ? total : null;
}

function emptyMemory() {
  return { totalBytes: null, usedBytes: null, availableBytes: null, cachedBytes: null,
    swapTotalBytes: null, swapUsedBytes: null };
}

function safeError(section, error) {
  const code = typeof error?.code === 'string' && /^[A-Z0-9_]+$/.test(error.code) ? error.code : 'INVALID_DATA';
  return { section, message: `${code}: unavailable; previous values may be stale` };
}

async function mapLimited(items, concurrency, callback) {
  let index = 0;
  const result = [];
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const item = await callback(items[index++]);
      if (item) result.push(item);
    }
  }));
  return result;
}

/**
 * One profile-owned Linux collector. Call snapshot every ~2 s; no autonomous
 * polling or retained history. capacityTargets: [] means automatic discovery.
 * fs/os/fork/clocks/timers can be injected for deterministic no-dependency tests.
 */
export function createCollector(options = {}) {
  const fs = options.fs ?? nodeFs;
  // Only the tiny local /proc/PID files use synchronous reads, in batches of
  // at most 16 PIDs separated by setImmediate. This avoids thousands of
  // thread-pool/promise handoffs without blocking an entire process scan.
  // Injected async fs fixtures retain the portable asynchronous path.
  const readProcessFile = options.readProcessFile ?? (options.fs ? null : readFileSync);
  const os = options.os ?? nodeOs;
  const now = options.now ?? Date.now;
  const monotonic = options.monotonic ?? (() => performance.now());
  const schedule = options.setTimeout ?? setTimeout;
  const cancel = options.clearTimeout ?? clearTimeout;
  const interval = setting(options.sampleIntervalMs, 2_000, 200, 60_000);
  const ttl = interval - 100;
  const limit = setting(options.processLimit, 20, 1, 20);
  // 0 disables the cold-start double scan (deterministic tests).
  const warmupMs = setting(options.processWarmupMs, 500, 0, 2_000);
  const capacityIntervalMs = setting(options.capacityIntervalMs, 60_000, 1_000, 3_600_000);
  const capacityTimeoutMs = setting(options.capacityTimeoutMs, 2_000, 10, 10_000);
  const cleanupTimeoutMs = setting(options.cleanupTimeoutMs, 250, 10, 2_000);
  const diskInclude = exactNames(options.diskDevices, 'diskDevices');
  const diskExclude = exactNames(options.diskExcludeDevices, 'diskExcludeDevices');
  const networkInclude = exactNames(options.networkInterfaces, 'networkInterfaces');
  const networkExclude = exactNames(options.networkExcludeInterfaces, 'networkExcludeInterfaces');
  const capacitySelection = {
    capacityFsTypes: [...exactNames(options.capacityFsTypes, 'capacityFsTypes')],
    capacityExcludeFsTypes: [...exactNames(options.capacityExcludeFsTypes, 'capacityExcludeFsTypes')],
  };
  // Validate overrides without touching the target paths. Only an actual empty
  // array means auto; array-like strings/objects are never silently accepted.
  const configuredTargets = options.capacityTargets;
  if (configuredTargets !== undefined) discoverCapacityTargets('', configuredTargets);
  const targets = configuredTargets?.length === 0 ? undefined : configuredTargets;
  const abort = new AbortController();
  const capacity = createCapacityManager({ ...options, now, monotonic, capacityIntervalMs, capacityTimeoutMs, cleanupTimeoutMs });
  let disposed = false;
  let disposePromise;
  let aggregate;
  let aggregateAt = -Infinity;
  let aggregateFlight;
  let processCache;
  let processAt = -Infinity;
  let processFlight;
  let processErrors = [];
  let processDurationMs;
  let previousCpu;
  let previousDisks;
  let previousNetwork;
  const interfaceTopology = new Map();
  let previousProcesses = new Map();
  let metadataAt = -Infinity;
  let users = new Map();
  let clockTicks = options.clockTicks;
  let pageSize = options.pageSize;
  let metadataErrors = [];
  let capacityFlight;
  let capacityAttemptAt = -Infinity;
  let capacityErrors = [];

  function read(path, binary = false) {
    return fs.readFile(path, { ...(binary ? {} : { encoding: 'utf8' }), signal: abort.signal });
  }

  async function sampleAggregate() {
    const started = monotonic();
    const errors = [];
    const old = aggregate;
    const fallback = {
      cpu: old?.cpu ?? { percent: null, iowaitPercent: null, stealPercent: null, load: [], cores: [] },
      memory: old?.memory ?? emptyMemory(),
      disks: old?.disks ?? { readBytesPerSecond: null, writeBytesPerSecond: null,
        devices: [...diskInclude].filter(name => !diskExclude.has(name)).map(name => diskUsage(name)) },
      network: old?.network ?? { receiveBytesPerSecond: null, transmitBytesPerSecond: null,
        interfaces: [...networkInclude].filter(name => !networkExclude.has(name)).map(name => networkUsage(name)) },
      host: old?.host ?? { hostname: '', platform: 'linux', scope: 'system-visible', cpuCount: null, uptimeSeconds: null },
    };
    async function section(name, work) {
      try { return await work(); }
      catch (error) { errors.push(safeError(name, error)); return fallback[name]; }
    }
    const [cpu, memory, disks, network, host] = await Promise.all([
      section('cpu', async () => {
        const counters = parseCpuStat(await read('/proc/stat'));
        const result = {
          ...cpuUsage(counters.get('cpu'), previousCpu?.get('cpu')),
          load: os.loadavg().filter(value => Number.isFinite(value) && value >= 0).slice(0, 3),
          cores: [...counters].filter(([name]) => name !== 'cpu').map(([name, ticks]) => ({
            id: Number(name.slice(3)), percent: cpuUsage(ticks, previousCpu?.get(name)).percent,
          })).filter(core => Number.isSafeInteger(core.id)).sort((a, b) => a.id - b.id),
        };
        previousCpu = counters;
        return result;
      }),
      section('memory', async () => parseMeminfo(await read('/proc/meminfo'))),
      section('disks', async () => {
        // An explicit include is authoritative, even for partitions, loop and
        // stacked devices. Never enumerate or implicitly add their lower names.
        const explicit = diskInclude.size > 0;
        const [text, names] = await Promise.all([read('/proc/diskstats'),
          explicit ? [...diskInclude] : fs.readdir('/sys/block')]);
        const at = monotonic();
        const selected = names.filter(name => !diskExclude.has(name));
        const counters = parseDiskstats(text, new Set(selected), explicit ? () => true : undefined);
        const devices = [...counters].map(([name, values]) => diskUsage(name, values,
          previousDisks?.counters.get(name), at - (previousDisks?.at ?? at)));
        if (explicit) {
          const missing = selected.filter(name => !counters.has(name));
          for (const name of missing) devices.push(diskUsage(name));
          if (missing.length) errors.push({ section: 'disks', message: `${missing.length} requested disk devices unavailable; rates are unknown` });
        }
        devices.sort((a, b) => a.name.localeCompare(b.name));
        previousDisks = { counters, at };
        return { readBytesPerSecond: totalRate(devices, 'readBytesPerSecond'),
          writeBytesPerSecond: totalRate(devices, 'writeBytesPerSecond'), devices };
      }),
      section('network', async () => {
        const text = await read('/proc/net/dev');
        const at = monotonic();
        const explicit = networkInclude.size > 0;
        const counters = parseNetDev(text, name => !networkExclude.has(name) &&
          (explicit ? networkInclude.has(name) : isVisibleInterface(name)));
        // Cache only local sysfs topology, not traffic. Retain visible physical
        // or VM leaves and omit a selected bond/VLAN upper layer's duplicate I/O.
        // Explicit includes bypass topology suppression, not just name filters.
        const names = [...counters.keys()];
        for (const name of interfaceTopology.keys()) if (!counters.has(name)) interfaceTopology.delete(name);
        await Promise.all((explicit ? [] : names).map(async name => {
          const cached = interfaceTopology.get(name);
          if (cached && at - cached.at < 60_000) return;
          try {
            const base = `/sys/class/net/${name}`;
            const [index, link, entries] = await Promise.all([read(`${base}/ifindex`), read(`${base}/iflink`), fs.readdir(base)]);
            if (!/^\d+\s*$/.test(index) || !/^\d+\s*$/.test(link)) throw new Error('Invalid interface topology');
            interfaceTopology.set(name, { at, index: Number(index), link: Number(link),
              lower: entries.filter(entry => entry.startsWith('lower_')).map(entry => entry.slice(6)) });
          } catch (error) { interfaceTopology.set(name, { at, error: safeError('network', error) }); }
        }));
        if (!explicit && names.some(name => interfaceTopology.get(name)?.error)) {
          errors.push({ section: 'network', message: 'Interface topology unavailable; name filtering may include stacked links' });
        }
        const selected = explicit ? names : selectLeafInterfaces(names, interfaceTopology);
        const interfaces = selected.map(name => networkUsage(name, counters.get(name),
          previousNetwork?.counters.get(name), at - (previousNetwork?.at ?? at)));
        if (explicit) {
          const missing = [...networkInclude].filter(name => !networkExclude.has(name) && !counters.has(name));
          for (const name of missing) interfaces.push(networkUsage(name));
          if (missing.length) errors.push({ section: 'network', message: `${missing.length} requested network interfaces unavailable; rates are unknown` });
        }
        interfaces.sort((a, b) => a.name.localeCompare(b.name));
        previousNetwork = { counters, at };
        return { receiveBytesPerSecond: totalRate(interfaces, 'receiveBytesPerSecond'),
          transmitBytesPerSecond: totalRate(interfaces, 'transmitBytesPerSecond'), interfaces };
      }),
      section('host', async () => {
        const platform = os.platform();
        if (platform !== 'linux') throw new Error('Only Linux is supported');
        return { hostname: os.hostname(), platform, scope: 'system-visible', cpuCount: fallback.host.cpuCount,
          uptimeSeconds: os.uptime() };
      }),
    ]);
    // /proc/stat describes host CPUs; os.availableParallelism may instead reflect
    // the process affinity/cgroup, which would mislabel this host-level view.
    const hostValue = { ...host, cpuCount: cpu.cores.length || host.cpuCount };
    const value = { schemaVersion: 1, sampledAt: now(), host: hostValue, cpu, memory, disks, network,
      processes: null, capacities: [], errors,
      diagnostics: { sampleDurationMs: Math.max(0, monotonic() - started) } };
    if (!disposed) {
      aggregate = value;
      aggregateAt = monotonic();
    }
    return value;
  }

  async function ensureMetadata() {
    if (monotonic() - metadataAt < 60_000) return;
    const errors = [];
    await Promise.all([
      (async () => {
        try { users = parsePasswd(await read('/etc/passwd')); }
        catch (error) { errors.push(safeError('processes', error)); }
      })(),
      (async () => {
        if (clockTicks && pageSize) return;
        try {
          const wordSize = ['ia32', 'arm', 'mips', 'mipsel', 'ppc'].includes(process.arch) ? 4 : 8;
          const scales = parseAuxv(await read('/proc/self/auxv', true), wordSize, os.endianness() === 'LE');
          clockTicks ??= scales.clockTicks;
          pageSize ??= scales.pageSize;
          if (!clockTicks || !pageSize) throw new Error('Missing auxv clock/page scale');
        } catch (error) { errors.push(safeError('processes', error)); }
      })(),
    ]);
    metadataAt = monotonic();
    metadataErrors = errors;
  }

  async function sampleProcesses() {
    const started = monotonic();
    // Reopening detail after a pause should warm up, not display an average of
    // the entire period when nobody was watching. Concurrent callers still
    // share this sampling flight and its one previous-counter set.
    if (started - processAt > Math.max(interval * 3, 6_000)) previousProcesses.clear();
    let errors = [];
    try {
      await ensureMetadata();
      errors = [...metadataErrors];
      const names = (await fs.readdir('/proc')).filter(name => /^[1-9]\d*$/.test(name));
      let denied = 0;
      let invalid = 0;
      function parseRow(name, firstStatText, statusText, lastStatText) {
        const at = monotonic();
        const first = parseProcessStat(firstStatText);
        const stat = parseProcessStat(lastStatText);
        if (stat.pid !== Number(name) || first.pid !== stat.pid || first.starttime !== stat.starttime) {
          throw Object.assign(new Error('Process disappeared or PID was reused during sampling'), { code: 'ESRCH' });
        }
        const status = parseProcessStatus(statusText);
        const current = { ...stat, at };
        const rssBytes = status.rssBytes ?? (stat.rssPages === 0n ? 0 :
          pageSize ? safeNumber(stat.rssPages * BigInt(pageSize)) : null);
        return { raw: current, item: {
          pid: stat.pid, user: users.get(status.uid) ?? String(status.uid), name: stat.name,
          cpuPercent: processCpuPercent(current, previousProcesses.get(stat.pid), clockTicks), rssBytes,
        } };
      }
      function recordFailure(error) {
        if (error?.code === 'EACCES' || error?.code === 'EPERM') denied++;
        else if (!['ENOENT', 'ESRCH', 'ABORT_ERR'].includes(error?.code)) invalid++;
      }
      let rows;
      if (readProcessFile) {
        rows = [];
        let batchStarted = monotonic();
        for (let i = 0; i < names.length && !disposed; i++) {
          if (i > 0 && (i % 16 === 0 || monotonic() - batchStarted >= 4)) {
            await yieldToEventLoop(undefined, { signal: abort.signal });
            batchStarted = monotonic();
          }
          const name = names[i];
          try {
            rows.push(parseRow(name, readProcessFile(`/proc/${name}/stat`, 'utf8'),
              readProcessFile(`/proc/${name}/status`, 'utf8'), readProcessFile(`/proc/${name}/stat`, 'utf8')));
          } catch (error) { recordFailure(error); }
        }
      } else {
        rows = await mapLimited(names, 16, async name => {
          if (disposed) return null;
          try {
            const statText = await read(`/proc/${name}/stat`);
            const statusText = await read(`/proc/${name}/status`);
            const verifiedStat = await read(`/proc/${name}/stat`);
            return parseRow(name, statText, statusText, verifiedStat);
          } catch (error) { recordFailure(error); return null; }
        });
      }
      if (denied) errors.push({ section: 'processes', message: `${denied} processes unavailable (permission denied)` });
      if (invalid) errors.push({ section: 'processes', message: `${invalid} processes unavailable (invalid data)` });
      if (!disposed) {
        previousProcesses = new Map(rows.map(row => [row.raw.pid, row.raw]));
        processCache = { sampledAt: now(), total: names.length, items: rows.map(row => row.item) };
      }
    } catch (error) {
      errors.push(safeError('processes', error));
      if (!processCache && !disposed) processCache = { sampledAt: now(), total: 0, items: [] };
    }
    if (!disposed) {
      processErrors = errors;
      processDurationMs = Math.max(0, monotonic() - started);
      processAt = monotonic();
    }
  }

  function ensureAggregate() {
    if (aggregateFlight) return aggregateFlight;
    if (aggregate && monotonic() - aggregateAt < ttl) return Promise.resolve(aggregate);
    if (monotonic() - aggregateAt > Math.max(interval * 3, 6_000)) {
      previousCpu = previousDisks = previousNetwork = undefined;
    }
    aggregateFlight = sampleAggregate().finally(() => { aggregateFlight = undefined; });
    return aggregateFlight;
  }

  // A cold process view (first open, or reopened after a pause) has no CPU baseline,
  // so one scan alone would show every process CPU as unknown until the next poll.
  // Take the baseline, wait briefly, then scan again so the first response is usable.
  function warmupDelay() {
    return new Promise(resolve => {
      if (abort.signal.aborted) { resolve(); return; }
      const done = () => { cancel(timer); abort.signal.removeEventListener('abort', done); resolve(); };
      const timer = schedule(done, warmupMs);
      abort.signal.addEventListener('abort', done, { once: true });
    });
  }

  function ensureProcesses() {
    if (processFlight) return processFlight;
    if (processCache && monotonic() - processAt < ttl) return Promise.resolve();
    const cold = warmupMs > 0 && monotonic() - processAt > Math.max(interval * 3, 6_000);
    processFlight = (async () => {
      await sampleProcesses();
      if (cold && !disposed) {
        await warmupDelay();
        if (!disposed) await sampleProcesses();
      }
    })().finally(() => { processFlight = undefined; });
    return processFlight;
  }

  function refreshCapacity() {
    if (disposed || capacityFlight) return;
    if (monotonic() - capacityAttemptAt < capacityIntervalMs) { capacity.refresh(); return; }
    capacityAttemptAt = monotonic();
    // Re-read/reconcile on the capacity TTL, only on detail demand. Never await
    // this chain from snapshot, or run target-path I/O in the host process.
    capacityFlight = (async () => {
      let mountinfo;
      try { mountinfo = await read('/proc/self/mountinfo'); }
      catch (error) {
        if (disposed) return;
        capacityErrors = [safeError('capacities', error)];
        // Only an unanchored cold override may run with unknown metadata.
        // Later read failures must not erase a known mount identity or cache.
        if (targets !== undefined && capacity.snapshot().length === 0) {
          const code = capacity.configure(discoverCapacityTargets('', targets));
          if (code) capacityErrors.push(safeError('capacities', { code }));
        }
        capacity.refresh();
        return;
      }
      if (disposed) return;
      const code = capacity.configure(discoverCapacityTargets(mountinfo, targets, capacitySelection));
      capacityErrors = code ? [safeError('capacities', { code })] : [];
      capacity.refresh();
    })().catch(error => { if (!disposed) capacityErrors = [safeError('capacities', error)]; })
      .finally(() => { capacityFlight = undefined; });
  }

  // One process, read on demand when the user expands its row. stat is read before and
  // after the other files: a changed starttime means the PID was reused mid-read.
  async function processDetail(pid) {
    if (!Number.isSafeInteger(pid) || pid <= 0) return { pid, error: 'invalid' };
    const base = `/proc/${pid}`;
    try {
      await ensureMetadata();
      const first = parseProcessStat(await read(`${base}/stat`));
      const [statusText, cmdline, procStat] = await Promise.all([
        read(`${base}/status`), read(`${base}/cmdline`, true), read('/proc/stat'),
      ]);
      let cwd = null;
      let cwdError = null;
      try {
        if (typeof fs.readlink !== 'function') throw Object.assign(new Error('unsupported'), { code: 'ENOSYS' });
        cwd = String(await fs.readlink(`${base}/cwd`)).slice(0, 4096);
      } catch (error) {
        cwdError = error?.code === 'EACCES' || error?.code === 'EPERM' ? 'denied' : 'unavailable';
      }
      let parentName = null;
      if (first.ppid > 0) {
        try { parentName = parseProcessStat(await read(`/proc/${first.ppid}/stat`)).name; } catch { /* Parent exited. */ }
      }
      const last = parseProcessStat(await read(`${base}/stat`));
      if (last.pid !== pid || last.starttime !== first.starttime) return { pid, error: 'exited' };
      const status = parseProcessStatus(statusText);
      const extra = parseProcessStatusDetail(statusText);
      const command = parseCmdline(cmdline);
      const ticks = clockTicks;
      const bootTime = parseBootTime(procStat);
      return {
        pid, name: last.name, state: last.state, user: users.get(status.uid) ?? String(status.uid),
        ppid: last.ppid, parentName, threads: last.threads,
        command: command.args, commandTruncated: command.truncated, cwd, cwdError,
        startedAt: ticks ? Math.round((bootTime + Number(last.starttime) / ticks) * 1000) : null,
        cpuTimeSeconds: ticks ? Number(last.ticks) / ticks : null,
        rssBytes: status.rssBytes ?? (pageSize ? safeNumber(last.rssPages * BigInt(pageSize)) : null),
        vmSizeBytes: last.vsizeBytes <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(last.vsizeBytes) : null,
        swapBytes: extra.swapBytes, sampledAt: now(),
      };
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ESRCH') return { pid, error: 'exited' };
      if (error?.code === 'EACCES' || error?.code === 'EPERM') return { pid, error: 'denied' };
      return { pid, error: 'unavailable' };
    }
  }

  async function snapshot({ detail = false, sort = 'cpu', pid } = {}) {
    if (disposed) throw new Error('Collector has been disposed');
    sort = sort === 'memory' ? 'memory' : 'cpu';
    if (detail) refreshCapacity();
    const detailPid = detail && Number.isSafeInteger(pid) && pid > 0 ? pid : null;
    const [, , expanded] = await Promise.all([ensureAggregate(), detail ? ensureProcesses() : null,
      detailPid !== null ? processDetail(detailPid) : null]);
    if (disposed) throw new Error('Collector has been disposed');
    let processes = null;
    if (detail && processCache) {
      const key = sort === 'memory' ? 'rssBytes' : 'cpuPercent';
      const secondary = sort === 'memory' ? 'cpuPercent' : 'rssBytes';
      const items = [...processCache.items].sort((a, b) =>
        (b[key] ?? -1) - (a[key] ?? -1) || (b[secondary] ?? -1) - (a[secondary] ?? -1) || a.pid - b.pid)
        .slice(0, limit);
      processes = { sampledAt: processCache.sampledAt, sort, total: processCache.total, items };
    }
    // Callers cannot mutate a shared cache and affect another session's response.
    return structuredClone({ ...aggregate, processes, capacities: detail ? capacity.snapshot() : [],
      ...(expanded ? { processDetail: expanded } : {}),
      errors: [...aggregate.errors, ...(detail ? [...processErrors, ...capacityErrors] : [])],
      diagnostics: { ...aggregate.diagnostics, ...(detail && processDurationMs !== undefined ? { processDurationMs } : {}) },
    });
  }

  async function cleanup() {
    disposed = true;
    abort.abort();
    const capacityCleanup = capacity.dispose();
    const pending = [aggregateFlight, processFlight, capacityFlight].filter(Boolean);
    if (pending.length) {
      let timer;
      await Promise.race([
        Promise.allSettled(pending),
        new Promise(resolve => { timer = schedule(resolve, cleanupTimeoutMs); }),
      ]);
      if (timer !== undefined) cancel(timer);
    }
    await capacityCleanup;
    previousProcesses.clear();
    processCache = undefined;
    aggregate = undefined;
    previousCpu = previousDisks = previousNetwork = undefined;
  }

  return { snapshot, dispose() { return disposePromise ??= cleanup(); } };
}
