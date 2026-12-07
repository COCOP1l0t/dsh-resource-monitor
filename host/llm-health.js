// Model request health, observed passively on the `llm/stream` waterfall.
//
// One `llm/stream` dispatch is one provider attempt: DSH's retry policy re-runs a
// failed step through the waterfall again, so a request that hits 429 five times and
// then succeeds counts as 1 success out of 6 attempts. Health is success divided by
// success plus all errors (provider faults, configuration problems and refusals).
// Cancellations and in-flight requests are excluded from the denominator.
//
// Recent health rates attempts finished in the last minute, and is null when that
// window has no scored outcomes. The last-N count/latency statistics (default 100)
// remain available independently and do not expire during a pause.
//
// Cost model: the wrapper delegates to the provider iterator (no extra async
// generator, ~0.07 µs per chunk), inspects only `chunk.type === 'finish'`, and keeps
// nothing from the request or the stream. Each scope (chat, every model, every
// purpose) keeps a fixed-size ring of small outcome records. Shared bounded send
// and finish queues feed the recent windows; one shared ring of one-minute buckets
// feeds the hourly chart. Percentages are computed only when a snapshot is read.

import { createHash } from 'node:crypto';

const MODEL_ROW_IDLE_MS = 5 * 60_000;
const SUCCESS = new Set(['stop', 'tool-calls', 'max-tokens']);
// Provider-side faults: transient, overload or broken responses. These lower health.
const PROVIDER_CODES = new Set([
  'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'STREAM_CLOSED',
  'EMPTY_RESPONSE', 'MALFORMED_RESPONSE', 'INVALID_RESPONSE',
]);
// Policy and balance refusals are errors, kept separate for raw metadata and history.
const REFUSED_CODES = new Set(['CONTENT_REFUSED', 'QUOTA', 'ACCOUNT_QUOTA']);
// Configuration and request errors also lower health while retaining their category.
const CONFIG_CODES = new Set([
  'AUTH', 'MISSING_CREDENTIAL', 'ACCOUNT_SIGN_IN_REQUIRED', 'ACCOUNT_TOKEN_INVALID',
  'CLIENT_UPGRADE_REQUIRED', 'CONTEXT_WINDOW_EXCEEDED', 'IMAGE_OFFLOAD_REQUIRED',
  'MODEL_UNSUPPORTED', 'UNKNOWN_MODEL', 'NO_ADAPTER', 'NO_CREDENTIAL_STORE', 'NO_DISCOVERY',
  'FILES_API', 'REGISTRATION_DISPOSED', 'MODEL_SWITCH_COMPACTION_FAILED', 'UNSTORABLE_PROVIDER_ID',
]);
const RETRYABLE_STATUS = new Set([408, 425, 429]);
const CONFIG_PREFIXES = ['INVALID_', 'UNSUPPORTED_', 'DUPLICATE_', 'REQUEST_', 'DISCOVERY_'];

const CODE_PATTERN = /^[A-Z0-9_]{1,64}$/;
const safeCode = (code) => typeof code === 'string' && CODE_PATTERN.test(code) ? code : 'UNKNOWN';
const safeLabel = (value, fallback) => typeof value === 'string' && value.length > 0 ? value.slice(0, 120) : fallback;
// Identity is independent of the bounded display labels. Length-frame both complete IDs;
// UTF-16 preserves even unpaired surrogates, unlike UTF-8 replacement. Chunk hashing avoids
// retaining/copying arbitrarily long names in every send record or in-flight observer.
const modelKey = ({ provider, model }) => {
  const hash = createHash('sha256');
  for (const raw of [provider, model]) {
    const value = typeof raw === 'string' && raw.length ? raw : 'unknown';
    hash.update(`${value.length}:`);
    for (let i = 0; i < value.length; i += 4096) hash.update(value.slice(i, i + 4096), 'utf16le');
  }
  return hash.digest('hex');
};
const httpStatus = (failure) => {
  if (Number.isInteger(failure?.status)) return failure.status;
  const match = /^HTTP_(\d{3})$/.exec(failure?.code ?? '');
  return match ? Number(match[1]) : undefined;
};

/**
 * Classify one terminal finish reason. All error categories lower health; only
 * cancellations are counted without being scored. Keep categories disjoint.
 * @returns 'success' | 'failure' | 'config' | 'refused' | 'aborted'
 */
export function classifyFinish(reason) {
  if (!reason || typeof reason !== 'object') return 'failure';
  if (SUCCESS.has(reason.kind)) return 'success';
  const failure = reason.failure;
  const code = safeCode(failure?.code);
  if (reason.kind === 'aborted' || code === 'ABORTED') return 'aborted';
  // A known DSH code is more specific than its HTTP status: the DeepSeek adapter maps a
  // 429 balance error to QUOTA, and a policy refusal can arrive with a 5xx status.
  if (REFUSED_CODES.has(code)) return 'refused';
  if (PROVIDER_CODES.has(code)) return 'failure';
  if (CONFIG_CODES.has(code) || CONFIG_PREFIXES.some(prefix => code.startsWith(prefix))) return 'config';
  // HTTP_<status>, UNKNOWN and codes this table does not know yet fall back to the status.
  const status = httpStatus(failure);
  if (status !== undefined && (RETRYABLE_STATUS.has(status) || status >= 500)) return 'failure';
  if (status !== undefined && status >= 400) return 'config';
  // UNKNOWN, PI_AI_ERROR and codes added by newer releases remain in the generic
  // failure category; an unrecognized error must still lower health.
  return 'failure';
}

const KINDS = ['success', 'failure', 'config', 'refused', 'aborted'];
const emptyCounts = () => ({ success: 0, failure: 0, config: 0, refused: 0, aborted: 0 });
const addCounts = (target, source) => { for (const kind of KINDS) target[kind] += source[kind]; return target; };

function percentile(sorted, p) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
}

/**
 * Wrap a provider stream so its first `finish` chunk (or early consumer exit) is reported
 * at most once per dispatch, however often the stream is iterated.
 *
 * `dsh-llm` converts every adapter failure into a terminal `finish` chunk, so a stream
 * that throws or ends without one was cut short by middleware or the host rather than by
 * the provider. Those outcomes are reported as `null` and the recorder drops them instead
 * of blaming the model.
 */
export function observeStream(source, onSettle) {
  if (!source || typeof source[Symbol.asyncIterator] !== 'function') return source;
  let settled = false;
  const settle = (reason) => {
    if (settled) return;
    settled = true;
    try { onSettle(reason); } catch { /* monitoring never affects the model call */ }
  };
  return {
    [Symbol.asyncIterator]() {
      const iterator = source[Symbol.asyncIterator]();
      return {
        [Symbol.asyncIterator]() { return this; },
        next(...args) {
          let nextResult;
          try { nextResult = iterator.next(...args); }
          catch (error) { settle(null); throw error; }
          return Promise.resolve(nextResult).then((result) => {
            if (result.done) settle(null);
            else if (!settled && result.value?.type === 'finish') settle(result.value.reason);
            return result;
          }, (error) => {
            settle(null);
            throw error;
          });
        },
        return(value) {
          // The consumer stopped reading before the provider finished (cancel, abort, step end).
          settle({ kind: 'aborted' });
          return typeof iterator.return === 'function' ? iterator.return(value) : Promise.resolve({ done: true, value });
        },
        throw(error) {
          settle({ kind: 'aborted' });
          return typeof iterator.throw === 'function' ? iterator.throw(error) : Promise.reject(error);
        },
      };
    },
  };
}

/** Fixed-capacity ring of outcome records, oldest overwritten first. */
function createRing(size) {
  const items = new Array(size);
  let next = 0;
  let length = 0;
  return {
    push(item) { items[next] = item; next = (next + 1) % size; length = Math.min(length + 1, size); },
    /** Records oldest → newest. */
    values() {
      const out = new Array(length);
      for (let i = 0; i < length; i += 1) out[i] = items[(next - length + i + size) % size];
      return out;
    },
  };
}

export function createLlmHealth(options = {}) {
  const now = options.now ?? Date.now;
  const windowSize = Math.max(1, Math.floor(options.windowSize ?? 100));
  const minAttempts = Math.max(1, options.minAttempts ?? 1);
  // Legacy count-window API metadata; recent health has neither a sample gate nor
  // a separate staleness threshold, and is null exactly when no scored finish remains.
  const reliableAfter = Math.max(minAttempts, options.reliableAfter ?? 10);
  const staleAfterMs = options.staleAfterMs ?? 30 * 60_000;
  // p95 of a handful of samples is just the maximum; withhold it until it means something.
  const p95After = options.p95After ?? 20;
  const bucketMs = options.bucketMs ?? 60_000;
  const bucketCount = options.bucketCount ?? 60;
  const maxModels = options.maxModels ?? 64;
  const maxPurposes = options.maxPurposes ?? 16;
  // The headline rating covers conversation turns only; background calls (titles,
  // compaction, auto review) are cheap retries of their own and are reported per purpose.
  const primaryPurpose = options.primaryPurpose ?? 'chat';
  // Shared short time windows: global RPM/finishes include every purpose; recent
  // headline health includes only primaryPurpose, and each model includes all purposes.
  const recentMs = options.recentMs ?? 60_000;
  const recentCap = options.recentCap ?? 10_000;
  const startedAt = now();
  let primary = createRing(windowSize);
  // Tuple key → { provider, model, ring, purposes:Set, activeAt, lastCalledAt }; purpose → { ring, activeAt }.
  // Sends/finishes control ordering/eviction, but only dispatch time keeps a model row visible.
  // Health age comes only from its outcome ring, retained even while the row is hidden.
  const models = new Map();
  const purposes = new Map();
  const buckets = new Array(bucketCount);
  // Timestamp order, oldest → newest; pruned on every push/read and capped globally.
  let sent = [];
  let finished = [];
  let disposed = false;

  function prune(items, at) {
    let drop = 0;
    while (drop < items.length && items[drop].at <= at - recentMs) drop += 1;
    if (items.length - drop > recentCap) drop = items.length - recentCap;
    if (drop) items.splice(0, drop);
  }

  function pushRecent(items, item, at) {
    // Count/latency rings keep their existing semantics even for unusable clocks;
    // a rolling time window can only include finite numeric timestamps.
    if (!Number.isFinite(item.at)) return;
    if (!items.length || items[items.length - 1].at <= item.at) items.push(item);
    else {
      // Normally finishes append. A late record or clock rollback must not hide an
      // expired entry behind a newer one; only the out-of-order path needs insertion.
      let low = 0;
      let high = items.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (items[middle].at <= item.at) low = middle + 1;
        else high = middle;
      }
      items.splice(low, 0, item);
    }
    prune(items, at);
  }

  function scope(map, key, limit, create) {
    let entry = map.get(key);
    if (!entry) {
      if (map.size >= limit) {
        // Evict the scope idle the longest; bounded maps keep memory fixed.
        let oldest;
        for (const [candidate, value] of map) if (oldest === undefined || value.activeAt < map.get(oldest).activeAt) oldest = candidate;
        map.delete(oldest);
      }
      map.set(key, entry = { ...create(), ring: createRing(windowSize), activeAt: 0 });
    }
    return entry;
  }

  function touchModel(meta, at) {
    const key = meta.modelId ?? modelKey(meta);
    const model = scope(models, key, maxModels, () => ({ key, provider: safeLabel(meta.provider, 'unknown'), model: safeLabel(meta.model, 'unknown'), purposes: new Set(), lastCalledAt: null }));
    // Finishes retain their original dispatch time, including after scope eviction.
    // Concurrent requests can finish out of order, so never move the last call back.
    const calledAt = Number.isFinite(meta.startedAt) ? meta.startedAt : at;
    if (Number.isFinite(calledAt)) model.lastCalledAt = Math.max(model.lastCalledAt ?? -Infinity, calledAt);
    // Refresh insertion order on both dispatch and finish; keep only the most recently
    // observed maxPurposes labels, including streams that have not finished yet.
    const purpose = safeLabel(meta.purpose, 'chat');
    model.purposes.delete(purpose);
    model.purposes.add(purpose);
    while (model.purposes.size > maxPurposes) model.purposes.delete(model.purposes.values().next().value);
    model.activeAt = at;
    return model;
  }

  function bucketAt(at) {
    const index = Math.floor(at / bucketMs);
    const slot = ((index % bucketCount) + bucketCount) % bucketCount;
    let bucket = buckets[slot];
    if (!bucket || bucket.index !== index) bucket = buckets[slot] = { index, ...emptyCounts() };
    return bucket;
  }

  function record(meta, reason, finishedAt = now()) {
    if (disposed || reason === null) return;
    const kind = classifyFinish(reason);
    const item = { at: finishedAt, kind };
    if (kind === 'success' && Number.isFinite(meta.startedAt) && Number.isFinite(finishedAt)) {
      const ms = finishedAt - meta.startedAt;
      if (Number.isFinite(ms) && ms >= 0) item.ms = ms;
    } else if (kind !== 'success' && kind !== 'aborted') {
      item.code = safeCode(reason?.failure?.code);
      const status = httpStatus(reason?.failure);
      if (status !== undefined) item.status = status;
    }
    if (meta.purpose === primaryPurpose) primary.push(item);
    const model = touchModel(meta, finishedAt);
    model.ring.push(item);
    const purpose = scope(purposes, meta.purpose, maxPurposes, () => ({ purpose: meta.purpose }));
    purpose.ring.push(item);
    purpose.activeAt = finishedAt;
    bucketAt(finishedAt)[kind] += 1;
    pushRecent(finished, { at: finishedAt, kind, key: model.key, purpose: safeLabel(meta.purpose, 'chat') }, now());
  }

  /** `llm/stream` waterfall listener: observe and pass through, never own the decision. */
  function listener(request, next) {
    let meta = null;
    if (!disposed) {
      try {
        const provider = request?.provider;
        const modelName = request?.model;
        meta = {
          modelId: modelKey({ provider, model: modelName }),
          provider: safeLabel(provider, 'unknown'),
          model: safeLabel(modelName, 'unknown'),
          purpose: safeLabel(request?.purpose, 'chat'),
          startedAt: now(),
        };
        const model = touchModel(meta, meta.startedAt);
        pushRecent(sent, { at: meta.startedAt, key: model.key }, meta.startedAt);
      } catch { meta = null; }
    }
    const source = next();
    return meta ? observeStream(source, reason => record(meta, reason)) : source;
  }

  /** Summarize one window of records (oldest → newest). */
  function summarize(items) {
    const counts = emptyCounts();
    const latencies = [];
    let lastFailure = null;
    for (const item of items) {
      counts[item.kind] += 1;
      if (item.kind === 'success' && Number.isFinite(item.ms) && item.ms >= 0) latencies.push(item.ms);
      if (item.code !== undefined) lastFailure = { at: item.at, kind: item.kind, code: item.code, ...(item.status === undefined ? {} : { status: item.status }) };
    }
    latencies.sort((a, b) => a - b);
    // Sorted non-negative finite samples keep each incremental step bounded by the
    // current sample, even when adding the raw latencies would overflow.
    let meanMs = null;
    for (let i = 0; i < latencies.length; i += 1) {
      meanMs = i === 0 ? latencies[i] : meanMs + (latencies[i] - meanMs) / (i + 1);
    }
    const scored = counts.success + counts.failure + counts.config + counts.refused;
    return {
      ...counts,
      attempts: items.length,
      scored,
      healthPercent: scored >= minAttempts ? counts.success / scored * 100 : null,
      meanMs,
      p50Ms: percentile(latencies, 0.5),
      p95Ms: latencies.length >= p95After ? percentile(latencies, 0.95) : null,
      lastFailure,
      since: items.length ? items[0].at : null,
      lastAt: items.length ? items[items.length - 1].at : null,
    };
  }

  function summarizeRecent(counts) {
    const scored = counts.success + counts.failure + counts.config + counts.refused;
    return {
      windowMs: recentMs,
      finished: KINDS.reduce((total, kind) => total + counts[kind], 0),
      ...counts,
      scored,
      healthPercent: scored > 0 ? counts.success / scored * 100 : null,
    };
  }

  /**
   * Keep last-N counts/latencies and add rolling recent health to overall/model rows.
   * The top-level recent window remains all-purpose, including dispatched requests.
   */
  function snapshot({ detail = false } = {}) {
    const at = now();
    const overall = summarize(primary.values());
    // Ages are computed here so the browser never compares its clock with the host's.
    overall.idleMs = overall.lastAt === null ? null : Math.max(0, at - overall.lastAt);
    prune(sent, at);
    prune(finished, at);
    const counts = emptyCounts();
    const primaryCounts = emptyCounts();
    const countsByModel = detail ? new Map() : null;
    // Scan the shared finish queue once, not once per model. Future timestamps can
    // be retained across clock rollback but are excluded from (at - recentMs, at].
    for (const item of finished) {
      if (item.at > at) break;
      counts[item.kind] += 1;
      if (item.purpose === primaryPurpose) primaryCounts[item.kind] += 1;
      if (detail && models.has(item.key)) {
        let modelCounts = countsByModel.get(item.key);
        if (!modelCounts) countsByModel.set(item.key, modelCounts = emptyCounts());
        modelCounts[item.kind] += 1;
      }
    }
    overall.recent = summarizeRecent(primaryCounts);
    let requests = 0;
    const rpmByModel = detail ? new Map() : null;
    for (const item of sent) {
      if (item.at > at) break;
      requests += 1;
      if (detail && models.has(item.key)) rpmByModel.set(item.key, (rpmByModel.get(item.key) ?? 0) + 1);
    }
    // Every purpose: requests = dispatched attempts, health = success ÷ scored finishes.
    const recent = { windowMs: recentMs, requests, ...summarizeRecent(counts) };
    const result = { windowSize, minAttempts, reliableAfter, staleAfterMs, trackingSince: startedAt, primaryPurpose, overall, recent };
    if (!detail) return result;
    const byRecent = (a, b) => b.activeAt - a.activeAt;
    // Row expiry is independent of recent health and the retained last-N history.
    // Filter before the display cap so late finishes cannot displace recently called models.
    result.models = [...models.values()]
      .filter(model => model.lastCalledAt !== null && at - model.lastCalledAt < MODEL_ROW_IDLE_MS)
      .sort(byRecent).slice(0, 12).map(model => {
        const summary = summarize(model.ring.values());
        return {
          id: model.key, provider: model.provider, model: model.model, purposes: [...model.purposes].sort(), rpm: rpmByModel.get(model.key) ?? 0,
          ...summary, idleMs: summary.lastAt === null ? null : Math.max(0, at - summary.lastAt),
          recent: summarizeRecent(countsByModel.get(model.key) ?? emptyCounts()),
        };
      });
    result.purposes = [...purposes.values()].sort(byRecent).map(purpose => {
      const { lastFailure, ...summary } = summarize(purpose.ring.values());
      return { purpose: purpose.purpose, ...summary, idleMs: Math.max(0, at - purpose.activeAt) };
    });
    const current = Math.floor(at / bucketMs);
    const first = current - bucketCount + 1;
    const timeline = Array.from({ length: bucketCount }, (_, i) => ({ at: (first + i) * bucketMs, ...emptyCounts() }));
    for (const bucket of buckets) if (bucket && bucket.index >= first && bucket.index <= current) addCounts(timeline[bucket.index - first], bucket);
    result.bucketMs = bucketMs;
    result.timeline = timeline;
    return result;
  }

  return {
    listener,
    record,
    snapshot,
    dispose() { disposed = true; primary = createRing(windowSize); models.clear(); purposes.clear(); buckets.fill(undefined); sent = []; finished = []; },
  };
}
