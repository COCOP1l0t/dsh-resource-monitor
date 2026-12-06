import { fork as nodeFork } from 'node:child_process';
import { CAPACITY_MOUNT } from './linux.js';

const workerUrl = new URL('./capacity-worker.js', import.meta.url);
// Retain safety anchors rather than evicting them during mount-path churn.
const MAX_TARGETS = 256;
// ChildProcess may deliver a queued error even after bounded disposal. This
// shared no-op retains neither manager state nor the disposed plugin.
const ignoreLateError = () => {};

function errorCode(error) {
  return typeof error?.code === 'string' && /^[A-Z0-9_]+$/.test(error.code) ? error.code : 'WORKER_FAILED';
}

function validResult(message) {
  return message?.ok === true && ['totalBytes', 'usedBytes', 'availableBytes'].every(key =>
    Number.isSafeInteger(message[key]) && message[key] >= 0) &&
    message.usedBytes <= message.totalBytes && message.availableBytes <= message.totalBytes;
}

// No polling timer: detail snapshots trigger due work. Every live child, even a
// timed-out but unexited child, retains its target and one of the two slots.
export function createCapacityManager(options = {}) {
  const fork = options.fork ?? nodeFork;
  const now = options.now ?? Date.now;
  const monotonic = options.monotonic ?? (() => performance.now());
  const schedule = options.setTimeout ?? setTimeout;
  const cancel = options.clearTimeout ?? clearTimeout;
  const ttl = options.capacityIntervalMs ?? 60_000;
  const timeout = options.capacityTimeoutMs ?? 2_000;
  const cleanupTimeout = options.cleanupTimeoutMs ?? 250;
  const concurrency = 2;
  const entries = new Map();
  const active = new Map();
  const queue = [];
  const queued = new Set();
  const waiters = new Set();
  let disposed = false;
  let disposePromise;

  function configure(targets) {
    if (disposed) return;
    const incoming = new Map(targets.map(target => [target.path, target]));
    for (const [path, entry] of entries) {
      const target = incoming.get(path);
      const mount = target?.[CAPACITY_MOUNT];
      const anchor = entry.anchorMount;
      // Keep the first known semantic identity forever. A lost target mount
      // cannot be re-anchored to the filesystem underneath it.
      const blocked = !target || (anchor && (!mount || mount.path !== anchor.path)) ? 'UNMOUNTED' :
        anchor && ['path', 'fsType', 'source', 'root'].some(key => mount[key] !== anchor[key]) ? 'MOUNT_CHANGED' : null;
      const changed = ['id', 'device', 'root', 'fsType', 'path', 'source'].some(key => mount?.[key] !== entry.expectedMount?.[key]);
      if (blocked !== entry.blocked || (!blocked && changed)) {
        entry.generation++;
        entry.lastAttempt = -Infinity;
        entry.value = { ...(blocked ? entry.metadata : target), sampledAt: null,
          status: blocked ? 'error' : 'loading', ...(blocked ? { error: blocked } : {}) };
        // Invalidated IPC can arrive even after SIGKILL. Retain the slot until
        // exit; generation checks independently prevent any old result write.
        const job = active.get(path);
        if (job) { job.settled = true; signalKill(job); }
      }
      entry.blocked = blocked;
      if (!blocked) {
        entry.anchorMount ??= mount;
        entry.expectedMount = mount;
        entry.metadata = { ...target };
        entry.value = { ...entry.value, ...target };
      }
    }
    let limited = false;
    for (const [path, target] of incoming) {
      if (entries.has(path)) continue;
      if (entries.size >= MAX_TARGETS) { limited = true; continue; }
      entries.set(path, {
        metadata: { ...target }, value: { ...target, sampledAt: null, status: 'loading' }, lastAttempt: -Infinity,
        anchorMount: target[CAPACITY_MOUNT], expectedMount: target[CAPACITY_MOUNT], generation: 0, blocked: null,
      });
    }
    // Filter after reconciliation, preserving FIFO among still-eligible paths. Rebuilding
    // from entry order each TTL starves late targets when a rotation takes longer than TTL.
    // Jobs resolve the current entry at start, so retained paths cannot carry stale identities.
    const pending = queue.filter(path => entries.has(path) && !entries.get(path).blocked && !active.has(path));
    queue.length = 0;
    queue.push(...pending);
    queued.clear();
    for (const path of pending) queued.add(path);
    return limited ? 'CAPACITY_TARGET_LIMIT' : null;
  }

  function clearJobTimer(job) {
    if (job.timer !== undefined) cancel(job.timer);
    job.timer = undefined;
  }

  function notifyIdle() {
    if (!active.size) for (const resolve of waiters) resolve();
  }

  function detach(job) {
    clearJobTimer(job);
    job.child.removeListener('message', job.onMessage);
    job.child.removeListener('error', job.onError);
    job.child.removeListener('exit', job.onExit);
    job.child.removeListener('close', job.onExit);
  }

  function signalKill(job) {
    try { job.child.kill('SIGKILL'); } catch { /* Exit/error listeners own cleanup. */ }
  }

  function start(path) {
    const entry = entries.get(path);
    entry.lastAttempt = monotonic();
    entry.value = { ...entry.value, status: 'loading' };
    delete entry.value.error;
    let child;
    try {
      child = fork(workerUrl, [path, JSON.stringify(entry.expectedMount ?? null)], {
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        // Do not inherit --test/--inspect/--input-type, or NODE_OPTIONS preloads.
        // Electron uses the same executable for its Node child mode. Keep the
        // environment otherwise empty so no user preloads reach the worker.
        execPath: process.execPath, execArgv: [],
        env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {},
        serialization: 'json', windowsHide: true,
      });
    } catch (error) {
      entry.value = { ...entry.value, status: 'error', error: errorCode(error) };
      return;
    }
    const job = { child, timer: undefined, settled: false, generation: entry.generation };
    const fail = (status, error) => {
      if (job.settled || disposed || job.generation !== entry.generation) return;
      job.settled = true;
      entry.value = { ...entry.value, status, error };
    };
    job.onMessage = message => {
      if (disposed || job.settled || job.generation !== entry.generation) return;
      job.settled = true;
      if (validResult(message)) {
        entry.value = {
          ...entry.value, status: 'ok', sampledAt: now(),
          totalBytes: message.totalBytes, usedBytes: message.usedBytes, availableBytes: message.availableBytes,
        };
        delete entry.value.error;
      } else {
        entry.value = { ...entry.value, status: 'error', error:
          typeof message?.error === 'string' && /^[A-Z0-9_]{1,80}$/.test(message.error) ? message.error : 'INVALID_WORKER_RESULT' };
      }
      // Keep the watchdog until exit. A worker that sends then hangs still gets
      // killed at its original deadline; no new child can replace it meanwhile.
    };
    job.onError = error => {
      fail('error', errorCode(error));
      signalKill(job);
    };
    job.onExit = () => {
      if (active.get(path) !== job) return;
      fail('error', 'WORKER_EXITED');
      detach(job);
      active.delete(path);
      if (!disposed && job.generation !== entry.generation && !entry.blocked && !queued.has(path)) {
        queue.push(path);
        queued.add(path);
      }
      notifyIdle();
      pump();
    };
    active.set(path, job);
    child.on('message', job.onMessage);
    child.on('error', job.onError);
    child.once('exit', job.onExit);
    // Spawn failures may emit error+close without exit.
    child.once('close', job.onExit);
    job.timer = schedule(() => {
      job.timer = undefined;
      fail('timeout', 'STATFS_TIMEOUT');
      signalKill(job);
    }, timeout);
    job.timer?.unref?.();
  }

  function pump() {
    while (!disposed && active.size < concurrency && queue.length) {
      const path = queue.shift();
      queued.delete(path);
      if (!active.has(path) && entries.has(path) && !entries.get(path).blocked) start(path);
    }
  }

  function refresh() {
    if (disposed) return;
    const at = monotonic();
    for (const [path, entry] of entries) {
      if (!entry.blocked && at - entry.lastAttempt >= ttl && !active.has(path) && !queued.has(path)) {
        queue.push(path);
        queued.add(path);
      }
    }
    pump();
  }

  function snapshot() {
    return [...entries.values()].map(entry => ({ ...entry.value }));
  }

  async function cleanup() {
    disposed = true;
    queue.length = 0;
    queued.clear();
    for (const job of active.values()) {
      clearJobTimer(job);
      signalKill(job);
      try { if (job.child.connected) job.child.disconnect(); } catch { /* Already disconnected. */ }
    }
    if (active.size) {
      let timer;
      let resolveWait;
      const finished = new Promise(resolve => {
        resolveWait = resolve;
        waiters.add(resolve);
        timer = schedule(resolve, cleanupTimeout);
      });
      await finished;
      cancel(timer);
      waiters.delete(resolveWait);
    }
    // Linux uninterruptible sleep can delay even SIGKILL. Cleanup is bounded;
    // disconnect and unref any such child, and never respawn it in this manager.
    for (const job of active.values()) {
      signalKill(job);
      detach(job);
      job.child.on('error', ignoreLateError);
      job.child.channel?.unref?.();
      job.child.unref?.();
    }
    active.clear();
    waiters.clear();
  }

  return {
    configure, refresh, snapshot,
    dispose() { return disposePromise ??= cleanup(); },
  };
}
