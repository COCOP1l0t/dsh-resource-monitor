import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyFinish, createLlmHealth, observeStream } from '../host/llm-health.js';

const fail = (code, status) => ({ kind: 'error', failure: { message: 'x', code, ...(status === undefined ? {} : { status }) } });
async function* stream(chunks, { throwAfter } = {}) {
  for (const chunk of chunks) yield chunk;
  if (throwAfter) throw throwAfter;
}
const drain = async (iterable) => { const out = []; for await (const chunk of iterable) out.push(chunk); return out; };
const finish = (reason) => ({ type: 'finish', reason });
const text = { type: 'text-delta', text: 'hi' };
const emptyRecent = { windowMs: 60_000, finished: 0, success: 0, failure: 0, config: 0, refused: 0, aborted: 0, scored: 0, healthPercent: null };

test('finish reasons preserve separate success, failure, config, refusal and cancellation categories', () => {
  for (const kind of ['stop', 'tool-calls', 'max-tokens']) assert.equal(classifyFinish({ kind }), 'success');
  assert.equal(classifyFinish({ kind: 'aborted', failure: { code: 'ABORTED' } }), 'aborted');
  for (const code of ['RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'STREAM_CLOSED', 'EMPTY_RESPONSE', 'MALFORMED_RESPONSE', 'INVALID_RESPONSE', 'PI_AI_ERROR', 'UNKNOWN', 'SOMETHING_NEW']) {
    assert.equal(classifyFinish(fail(code)), 'failure', code);
  }
  assert.equal(classifyFinish(fail('HTTP_503')), 'failure');
  assert.equal(classifyFinish(fail('HTTP_429')), 'failure');
  assert.equal(classifyFinish(fail('PI_AI_ERROR', 502)), 'failure');
  assert.equal(classifyFinish(fail('HTTP_408')), 'failure');
  assert.equal(classifyFinish(fail('UNKNOWN', 425)), 'failure');
  // A known code is more specific than its status: a 429 balance error is a refusal, not overload.
  assert.equal(classifyFinish(fail('QUOTA', 429)), 'refused');
  assert.equal(classifyFinish(fail('CONTENT_REFUSED', 500)), 'refused');
  assert.equal(classifyFinish(fail('INVALID_REQUEST', 500)), 'config');
  assert.equal(classifyFinish(fail('ABORTED')), 'aborted', 'an abort reported as an error is still a cancellation');
  for (const code of ['AUTH', 'MISSING_CREDENTIAL', 'INVALID_REQUEST', 'CONTEXT_WINDOW_EXCEEDED', 'UNSUPPORTED_OPTION', 'UNKNOWN_MODEL', 'NO_ADAPTER', 'HTTP_404']) {
    assert.equal(classifyFinish(fail(code)), 'config', code);
  }
  for (const code of ['CONTENT_REFUSED', 'QUOTA', 'ACCOUNT_QUOTA']) assert.equal(classifyFinish(fail(code)), 'refused', code);
  assert.equal(classifyFinish(undefined), 'failure');
});

test('observer passes every chunk through unchanged and reports the first finish once', async () => {
  const reasons = [];
  const chunks = [text, finish({ kind: 'stop' }), finish(fail('SERVER'))];
  const out = await drain(observeStream(stream(chunks), reason => reasons.push(reason)));
  assert.deepEqual(out, chunks);
  assert.deepEqual(reasons, [{ kind: 'stop' }]);
});

test('observer treats early consumer exit as cancelled and closes the source', async () => {
  const reasons = [];
  let closed = false;
  async function* source() { try { yield text; yield text; yield finish({ kind: 'stop' }); } finally { closed = true; } }
  for await (const chunk of observeStream(source(), reason => reasons.push(reason))) { if (chunk) break; }
  assert.deepEqual(reasons, [{ kind: 'aborted' }]);
  assert.equal(closed, true, 'return() reaches the provider generator');
});

test('observer forwards throw() to the source and reports a cancellation', async () => {
  const reasons = [];
  const seen = [];
  async function* source() { try { yield text; } catch (error) { seen.push(error.message); yield finish({ kind: 'stop' }); } }
  const iterator = observeStream(source(), reason => reasons.push(reason))[Symbol.asyncIterator]();
  assert.equal(iterator[Symbol.asyncIterator](), iterator, 'the iterator is itself iterable');
  await iterator.next();
  assert.deepEqual(await iterator.throw(new Error('stop')), { done: false, value: finish({ kind: 'stop' }) });
  assert.deepEqual(seen, ['stop']);
  assert.deepEqual(reasons, [{ kind: 'aborted' }]);
});

test('streams cut short by middleware are not blamed on the provider, and errors are rethrown', async () => {
  let reasons = [];
  await drain(observeStream(stream([text]), reason => reasons.push(reason)));
  assert.deepEqual(reasons, [null], 'dsh-llm always ends an adapter stream with finish, so a missing one is not the model');
  reasons = [];
  const error = Object.assign(new Error('socket'), { code: 'TRANSPORT' });
  await assert.rejects(drain(observeStream(stream([text], { throwAfter: error }), reason => reasons.push(reason))), error);
  assert.deepEqual(reasons, [null]);
  const health = createLlmHealth();
  health.record({ provider: 'p', model: 'm', purpose: 'chat', startedAt: 0 }, null);
  assert.equal(health.snapshot().overall.attempts, 0);
});

test('one dispatch is reported once even if its stream is iterated twice', async () => {
  const reasons = [];
  const observed = observeStream({ [Symbol.asyncIterator]: () => stream([finish({ kind: 'stop' })]) }, reason => reasons.push(reason));
  await drain(observed);
  await drain(observed);
  assert.deepEqual(reasons, [{ kind: 'stop' }]);
});

test('a throwing recorder never breaks the model stream', async () => {
  const chunks = [text, finish({ kind: 'stop' })];
  assert.deepEqual(await drain(observeStream(stream(chunks), () => { throw new Error('boom'); })), chunks);
});

test('waterfall listener calls next exactly once and keeps no request data', async () => {
  let clock = 1_000_000;
  const health = createLlmHealth({ now: () => clock });
  let calls = 0;
  const request = { provider: 'p', model: 'm', messages: [{ role: 'user', content: 'secret' }] };
  const out = health.listener(request, () => { calls += 1; clock += 250; return stream([text, finish({ kind: 'stop' })]); });
  clock += 750;
  await drain(out);
  assert.equal(calls, 1);
  const view = health.snapshot({ detail: true });
  assert.doesNotMatch(JSON.stringify(view), /secret|messages/);
  assert.equal(view.overall.success, 1);
  assert.equal(view.overall.p50Ms, 1000, 'latency runs from dispatch to the finish chunk');
  assert.deepEqual(view.models.map(item => [item.provider, item.model, item.purposes]), [['p', 'm', ['chat']]]);
});

test('count-window health is success / (success + all errors), from the first finished attempt', async () => {
  let clock = 10 * 60_000;
  const health = createLlmHealth({ now: () => clock, windowSize: 30 });
  const run = (reason, purpose) => drain(health.listener({ provider: 'aihub', model: 'flash', purpose }, () => stream([finish(reason)])));
  assert.equal(health.snapshot().overall.healthPercent, null, 'nothing to rate before the first request');
  await run({ kind: 'stop' });
  assert.equal(health.snapshot().overall.healthPercent, 100, 'a single finished attempt is already rated');
  for (let i = 0; i < 2; i += 1) await run({ kind: 'stop' });
  await run(fail('RATE_LIMIT', 429));
  await run({ kind: 'tool-calls' });
  await run(fail('AUTH', 401));
  await run(fail('QUOTA'));
  await run({ kind: 'aborted', failure: { code: 'ABORTED' } });
  await run({ kind: 'stop' }, 'session-title');
  let view = health.snapshot({ detail: true });
  assert.deepEqual(
    { success: view.overall.success, failure: view.overall.failure, config: view.overall.config, refused: view.overall.refused, aborted: view.overall.aborted, scored: view.overall.scored, attempts: view.overall.attempts },
    { success: 4, failure: 1, config: 1, refused: 1, aborted: 1, scored: 7, attempts: 8 },
  );
  // Background purposes stay out of the headline but appear per purpose and per model.
  assert.deepEqual([view.models[0].attempts, view.models[0].scored, view.models[0].healthPercent], [9, 8, 5 / 8 * 100]);
  assert.deepEqual(view.models[0].purposes, ['chat', 'session-title']);
  assert.equal(view.overall.healthPercent, 4 / 7 * 100);
  assert.deepEqual(view.purposes.map(row => [row.purpose, row.scored, row.healthPercent]).sort(), [['chat', 7, 4 / 7 * 100], ['session-title', 1, 100]]);
  assert.deepEqual(view.overall.lastFailure, { at: clock, kind: 'refused', code: 'QUOTA' });
  assert.equal(view.overall.since, 10 * 60_000);
  assert.deepEqual(view.purposes.map(item => [item.purpose, item.attempts]).sort(), [['chat', 8], ['session-title', 1]]);
  assert.equal(view.timeline.length, 60);
  assert.equal(view.timeline.at(-1).success, 5);
  // A quiet hour does not blank the count-window rating; recent health expires separately.
  clock += 2 * 60 * 60_000;
  view = health.snapshot({ detail: true });
  assert.equal(view.overall.healthPercent, 4 / 7 * 100);
  assert.deepEqual(view.models, [], 'idle model rows disappear without clearing count history');
  assert.equal(view.timeline.reduce((sum, bucket) => sum + bucket.success, 0), 0, 'the chart is still the last hour');
  // Thirty newer attempts push every older outcome out of the window.
  for (let i = 0; i < 27; i += 1) await run({ kind: 'stop' });
  await run(fail('SERVER', 503));
  await run(fail('TIMEOUT'));
  await run(fail('TRANSPORT'));
  view = health.snapshot({ detail: true });
  assert.equal(view.overall.attempts, 30);
  assert.equal(view.overall.healthPercent, 90);
  assert.equal(view.overall.config, 0);
  assert.equal(view.overall.since, clock);
  assert.equal(view.models[0].attempts, 30);
  assert.deepEqual(view.models[0].lastFailure, { at: clock, kind: 'failure', code: 'TRANSPORT' });
  health.dispose();
  assert.equal(health.snapshot().overall.attempts, 0);
});

test('only cancellations and in-flight requests leave count and recent health empty', async () => {
  const health = createLlmHealth({ now: () => 1000 });
  for (const reason of [{ kind: 'aborted' }, fail('ABORTED')]) {
    await drain(health.listener({ provider: 'p', model: 'm' }, () => stream([finish(reason)])));
  }
  const pending = health.listener({ provider: 'p', model: 'm' }, () => stream([text, finish({ kind: 'stop' })]))[Symbol.asyncIterator]();
  await pending.next();
  const view = health.snapshot({ detail: true });
  const cancelled = { ...emptyRecent, finished: 2, aborted: 2 };
  for (const row of [view.overall, ...view.models, ...view.purposes]) {
    assert.deepEqual([row.attempts, row.scored, row.healthPercent], [2, 0, null]);
    assert.deepEqual([row.meanMs, row.p50Ms, row.p95Ms], [null, null, null]);
  }
  for (const row of [view.overall, ...view.models]) assert.deepEqual(row.recent, cancelled);
  assert.deepEqual(view.recent, { ...cancelled, requests: 3 });
  await pending.return();
});

test('configuration or refusal errors alone produce zero health, not an empty rating', () => {
  for (const codes of [['AUTH'], ['QUOTA'], ['CONTENT_REFUSED'], ['AUTH', 'QUOTA']]) {
    const health = createLlmHealth({ now: () => 1000 });
    for (const code of codes) health.record({ provider: 'p', model: 'm', purpose: 'chat', startedAt: 0 }, fail(code));
    const view = health.snapshot({ detail: true });
    const config = codes.filter(code => code === 'AUTH').length;
    const expected = { ...emptyRecent, finished: codes.length, config, refused: codes.length - config, scored: codes.length, healthPercent: 0 };
    for (const row of [view.overall, ...view.models, ...view.purposes]) {
      assert.deepEqual([row.attempts, row.failure, row.scored, row.healthPercent], [codes.length, 0, codes.length, 0]);
      assert.deepEqual([row.meanMs, row.p50Ms, row.p95Ms], [null, null, null]);
    }
    for (const row of [view.overall, ...view.models]) assert.deepEqual(row.recent, expected);
    assert.deepEqual(view.recent, { ...expected, requests: 0 });
  }
});

test('one success plus SERVER, AUTH and QUOTA scores 25 percent, excludes aborts and expires each category once', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  for (const [ms, reason] of [[100, { kind: 'stop' }], [1000, fail('SERVER')], [2000, fail('AUTH')], [3000, fail('QUOTA')], [4000, { kind: 'aborted' }]]) {
    const source = health.listener({ provider: 'p', model: 'm' }, () => stream([finish(reason)]));
    clock += ms;
    await drain(source);
  }
  let view = health.snapshot({ detail: true });
  const expected = { ...emptyRecent, finished: 5, success: 1, failure: 1, config: 1, refused: 1, aborted: 1, scored: 4, healthPercent: 25 };
  for (const row of [view.overall, ...view.models, ...view.purposes]) {
    assert.deepEqual([row.attempts, row.scored, row.healthPercent], [5, 4, 25]);
    assert.deepEqual([row.meanMs, row.p50Ms, row.p95Ms], [100, 100, null], 'only the successful attempt contributes latency');
  }
  for (const row of [view.overall, ...view.models]) {
    assert.deepEqual(row.recent, expected);
    assert.deepEqual(row.lastFailure, { at: 6100, kind: 'refused', code: 'QUOTA' });
  }
  assert.deepEqual(view.recent, { ...expected, requests: 5 });
  assert.deepEqual(view.timeline.at(-1), { at: 0, success: 1, failure: 1, config: 1, refused: 1, aborted: 1 }, 'historical categories remain disjoint, not pre-aggregated');
  clock = 60_099;
  assert.deepEqual(health.snapshot().overall.recent, expected);
  for (const [at, requests, remaining] of [
    [60_100, 3, { finished: 4, failure: 1, config: 1, refused: 1, aborted: 1, scored: 3, healthPercent: 0 }],
    [61_100, 2, { finished: 3, config: 1, refused: 1, aborted: 1, scored: 2, healthPercent: 0 }],
    [63_100, 1, { finished: 2, refused: 1, aborted: 1, scored: 1, healthPercent: 0 }],
    [66_100, 0, { finished: 1, aborted: 1 }],
    [70_100, 0, {}],
  ]) {
    clock = at;
    view = health.snapshot({ detail: true });
    for (const recent of [view.overall.recent, ...view.models.map(row => row.recent)]) assert.deepEqual(recent, { ...emptyRecent, ...remaining });
    assert.deepEqual(view.recent, { ...emptyRecent, ...remaining, requests });
    for (const row of [view.overall, ...view.models, ...view.purposes]) {
      assert.deepEqual([row.attempts, row.scored, row.healthPercent], [5, 4, 25], 'minute expiry leaves count-window health intact');
      assert.deepEqual([row.meanMs, row.p50Ms, row.p95Ms], [100, 100, null], 'minute expiry leaves the success-only latency window intact');
    }
  }
});

test('unknown error codes remain generic failures in count, recent, history and raw metadata', () => {
  const health = createLlmHealth({ now: () => 1000 });
  const meta = { provider: 'p', model: 'm', purpose: 'chat', startedAt: 0 };
  health.record(meta, { kind: 'stop' });
  health.record(meta, fail('SOMETHING_NEW'));
  const view = health.snapshot({ detail: true });
  const expected = { ...emptyRecent, finished: 2, success: 1, failure: 1, scored: 2, healthPercent: 50 };
  for (const row of [view.overall, ...view.models, ...view.purposes]) {
    assert.deepEqual([row.failure, row.config, row.refused, row.scored, row.healthPercent], [1, 0, 0, 2, 50]);
  }
  for (const row of [view.overall, ...view.models]) {
    assert.deepEqual(row.recent, expected);
    assert.deepEqual(row.lastFailure, { at: 1000, kind: 'failure', code: 'SOMETHING_NEW' });
  }
  assert.deepEqual(view.recent, { ...expected, requests: 0 });
  assert.deepEqual(view.timeline.at(-1), { at: 0, success: 1, failure: 1, config: 0, refused: 0, aborted: 0 });
});

test('scope memory stays bounded', () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => ++clock, maxModels: 3, windowSize: 10 });
  for (let i = 0; i < 10; i += 1) health.record({ provider: 'p', model: `m${i}`, purpose: 'chat', startedAt: clock }, { kind: 'stop' });
  for (let i = 0; i < 50; i += 1) health.record({ provider: 'p', model: 'm9', purpose: 'chat', startedAt: clock }, { kind: 'stop' });
  const view = health.snapshot({ detail: true });
  assert.deepEqual(view.models.map(item => item.model).sort(), ['m7', 'm8', 'm9']);
  assert.equal(view.overall.attempts, 10);
  assert.equal(view.models.find(item => item.model === 'm9').attempts, 10);
});

test('the compact snapshot omits per-model detail', () => {
  const health = createLlmHealth();
  const view = health.snapshot();
  assert.equal(view.models, undefined);
  assert.equal(view.timeline, undefined);
  assert.equal(view.windowSize, 100);
});

test('a stream still running at dispose records nothing and keeps flowing', async () => {
  const health = createLlmHealth();
  const iterator = health.listener({ provider: 'p', model: 'm' }, () => stream([text, finish({ kind: 'stop' })]))[Symbol.asyncIterator]();
  await iterator.next();
  health.dispose();
  assert.deepEqual(await iterator.next(), { done: false, value: finish({ kind: 'stop' }) });
  assert.equal(health.snapshot({ detail: true }).overall.attempts, 0);
});

test('the snapshot reports idle time, reliability and sample-gated p95', () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  const view = () => health.snapshot().overall;
  assert.equal(view().idleMs, null);
  for (let i = 0; i < 19; i += 1) { clock += 1000; health.record({ provider: 'p', model: 'm', purpose: 'chat', startedAt: clock - 100 - i }, { kind: 'stop' }); }
  assert.equal(view().p95Ms, null, 'p95 of fewer than 20 samples is withheld');
  assert.equal(view().p50Ms, 109);
  clock += 1000;
  health.record({ provider: 'p', model: 'm', purpose: 'chat', startedAt: clock - 500 }, { kind: 'stop' });
  assert.equal(view().p95Ms, 118);
  clock += 2 * 60_000;
  assert.equal(health.snapshot({ detail: true }).models[0].idleMs, 2 * 60_000, 'visible model rows carry their own finish idle time');
  clock += 43 * 60_000;
  assert.equal(view().idleMs, 45 * 60_000);
  const detail = health.snapshot({ detail: true });
  assert.deepEqual(detail.models, [], 'rows expire while overall and purpose history remain');
  assert.equal(detail.purposes[0].idleMs, 45 * 60_000);
  const { reliableAfter, staleAfterMs } = health.snapshot();
  assert.deepEqual({ reliableAfter, staleAfterMs }, { reliableAfter: 10, staleAfterMs: 30 * 60_000 });
});

test('mean latency differs from nearest-rank p50 and follows finished-attempt eviction, not RPM', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock, windowSize: 3 });
  const run = async (ms, reason = { kind: 'stop' }) => {
    const source = health.listener({ provider: 'p', model: 'm' }, () => stream([finish(reason)]));
    clock += ms;
    await drain(source);
  };
  const check = (meanMs, p50Ms) => {
    const view = health.snapshot({ detail: true });
    for (const row of [view.overall, ...view.models, ...view.purposes]) {
      assert.equal(row.meanMs, meanMs);
      assert.equal(row.p50Ms, p50Ms);
      assert.equal(row.p95Ms, null);
    }
    return view;
  };
  await run(100);
  await run(200, { kind: 'tool-calls' });
  await run(900, { kind: 'max-tokens' });
  let view = check(400, 200);
  assert.equal(view.models[0].rpm, 3);
  clock += 2 * 60_000;
  view = check(400, 200);
  assert.equal(view.models[0].rpm, 0, 'expiry of the send window cannot erase latency samples');
  assert.equal(view.recent.finished, 0);
  await run(400);
  check(500, 400); // [200, 900, 400], not the four successful requests ever seen.
  await run(10_000, fail('SERVER'));
  check(650, 400); // [900, 400, failure]: failures occupy the same finished-attempt ring.
  await run(10_000, { kind: 'aborted' });
  check(400, 400);
  await run(10_000, fail('AUTH'));
  view = check(null, null);
  assert.equal(view.models[0].attempts, 3);
  assert.equal(view.models[0].success, 0, 'evicted successes cannot survive in a separate latency window');
});

test('mean and p50 isolate provider/model pairs while including each model’s background purposes', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  const run = async (provider, model, purpose, ms) => {
    const source = health.listener({ provider, model, purpose }, () => stream([finish({ kind: 'stop' })]));
    clock += ms;
    await drain(source);
  };
  await run('one', 'shared', 'chat', 100);
  await run('one', 'shared', 'session-title', 200);
  await run('one', 'shared', 'compaction', 900);
  await run('two', 'shared', 'auto-review', 50);
  await run('two', 'shared', 'chat', 200);
  await run('one', 'other', 'chat', 600);
  const view = health.snapshot({ detail: true });
  assert.deepEqual(view.models.map(row => [row.provider, row.model, row.meanMs, row.p50Ms]).sort(), [
    ['one', 'other', 600, 600], ['one', 'shared', 400, 200], ['two', 'shared', 125, 50],
  ]);
  assert.deepEqual([view.overall.meanMs, view.overall.p50Ms], [300, 200], 'the headline remains chat-only');
  assert.deepEqual(view.purposes.map(row => [row.purpose, row.meanMs, row.p50Ms]).sort(), [
    ['auto-review', 50, 50], ['chat', 300, 200], ['compaction', 900, 900], ['session-title', 200, 200],
  ]);
});

test('empty and in-flight latency samples stay null until the successful finish chunk', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  let view = health.snapshot({ detail: true });
  assert.equal(view.overall.meanMs, null);
  assert.equal(view.overall.p50Ms, null);
  const pending = health.listener({ provider: 'p', model: 'm' }, () => stream([text, finish({ kind: 'stop' })]))[Symbol.asyncIterator]();
  await pending.next();
  clock = 60_001;
  view = health.snapshot({ detail: true });
  for (const row of [view.overall, ...view.models]) {
    assert.equal(row.meanMs, null);
    assert.equal(row.p50Ms, null);
    assert.equal(row.attempts, 0);
  }
  assert.deepEqual(view.purposes, []);
  assert.equal(view.models[0].rpm, 0, 'a long in-flight request is neither a sample nor recent RPM');
  await pending.next();
  await pending.return();
  view = health.snapshot({ detail: true });
  for (const row of [view.overall, ...view.models, ...view.purposes]) {
    assert.equal(row.meanMs, 60_001);
    assert.equal(row.p50Ms, 60_001);
    assert.equal(row.attempts, 1);
  }
  const second = health.listener({ provider: 'p', model: 'm' }, () => stream([finish({ kind: 'stop' })]));
  clock += 500_000;
  assert.equal(health.snapshot().overall.meanMs, 60_001, 'a new unfinished request never inflates the mean');
  await second[Symbol.asyncIterator]().return();
  assert.equal(health.snapshot().overall.meanMs, 60_001, 'cancelling it adds no latency sample');
});

test('failures, cancellations, configuration errors and refusals never contribute latency', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  for (const reason of [fail('SERVER'), { kind: 'aborted' }, fail('ABORTED'), fail('AUTH'), fail('QUOTA')]) {
    const source = health.listener({ provider: 'p', model: 'm' }, () => stream([finish(reason)]));
    clock += 10_000;
    await drain(source);
  }
  let view = health.snapshot({ detail: true });
  for (const row of [view.overall, ...view.models, ...view.purposes]) {
    assert.deepEqual([row.meanMs, row.p50Ms, row.p95Ms], [null, null, null]);
    assert.deepEqual([row.failure, row.aborted, row.config, row.refused], [1, 2, 1, 1]);
  }
  const source = health.listener({ provider: 'p', model: 'm' }, () => stream([finish({ kind: 'stop' })]));
  clock += 100;
  await drain(source);
  view = health.snapshot({ detail: true });
  for (const row of [view.overall, ...view.models, ...view.purposes]) {
    assert.deepEqual([row.meanMs, row.p50Ms, row.p95Ms], [100, 100, null]);
  }
});

test('latency retains zero but excludes missing, non-finite, negative and overflowing durations', () => {
  const health = createLlmHealth({ now: () => 1000 });
  const meta = { provider: 'p', model: 'm', purpose: 'chat' };
  const invalid = [
    [undefined, 1000], [null, 1000], ['900', 1000], [NaN, 1000],
    [Infinity, 1000], [-Infinity, 1000], [1001, 1000],
    [0, NaN], [0, Infinity], [0, -Infinity], [0, '1000'],
    [-Number.MAX_VALUE, Number.MAX_VALUE],
  ];
  for (const [startedAt, finishedAt] of invalid) health.record({ ...meta, startedAt }, { kind: 'stop' }, finishedAt);
  let view = health.snapshot({ detail: true });
  for (const row of [view.overall, ...view.models, ...view.purposes]) {
    assert.deepEqual([row.meanMs, row.p50Ms, row.p95Ms], [null, null, null]);
    assert.equal(row.success, invalid.length, 'an unusable clock does not change a successful outcome');
  }
  health.record({ ...meta, startedAt: 1000 }, { kind: 'stop' }, 1000);
  view = health.snapshot({ detail: true });
  for (const row of [view.overall, ...view.models, ...view.purposes]) {
    assert.deepEqual([row.meanMs, row.p50Ms, row.p95Ms], [0, 0, null], 'zero is a real latency sample');
  }
  health.record({ ...meta, startedAt: 900 }, { kind: 'stop' }, 1000);
  view = health.snapshot({ detail: true });
  for (const row of [view.overall, ...view.models, ...view.purposes]) {
    assert.deepEqual([row.meanMs, row.p50Ms, row.p95Ms], [50, 0, null], 'invalid durations cannot dilute valid samples');
  }
});

test('mean stays finite when the sum of valid latencies overflows', () => {
  for (const samples of [[Number.MAX_VALUE, Number.MAX_VALUE], [Number.MAX_VALUE, 0, Number.MAX_VALUE / 2]]) {
    const health = createLlmHealth({ now: () => 0 });
    for (const ms of samples) health.record({ provider: 'p', model: 'm', purpose: 'chat', startedAt: -ms }, { kind: 'stop' }, 0);
    const expected = samples.length === 2 ? Number.MAX_VALUE : Number.MAX_VALUE / 2;
    const view = health.snapshot({ detail: true });
    assert.equal(samples.reduce((sum, ms) => sum + ms, 0), Infinity, 'a naive sum would overflow');
    for (const row of [view.overall, ...view.models, ...view.purposes]) {
      assert.ok(Number.isFinite(row.meanMs));
      assert.equal(row.meanMs, expected);
      assert.equal(row.p50Ms, expected);
    }
  }
});

test('invalid durations do not count toward the twenty-sample p95 threshold', () => {
  const health = createLlmHealth({ now: () => 1000 });
  const meta = { provider: 'p', model: 'm', purpose: 'chat' };
  for (let i = 0; i < 19; i += 1) health.record({ ...meta, startedAt: 900 - i }, { kind: 'stop' }, 1000);
  health.record({ ...meta, startedAt: 1001 }, { kind: 'stop' }, 1000);
  health.record({ ...meta, startedAt: -Number.MAX_VALUE }, { kind: 'stop' }, Number.MAX_VALUE);
  let view = health.snapshot({ detail: true });
  for (const row of [view.overall, ...view.models, ...view.purposes]) {
    assert.deepEqual([row.meanMs, row.p50Ms, row.p95Ms], [109, 109, null]);
  }
  health.record({ ...meta, startedAt: 500 }, { kind: 'stop' }, 1000);
  view = health.snapshot({ detail: true });
  for (const row of [view.overall, ...view.models, ...view.purposes]) {
    assert.deepEqual([row.meanMs, row.p50Ms, row.p95Ms], [128.55, 109, 118]);
  }
});

test('the hourly chart reuses slots after an hour instead of double-counting', () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  const total = () => health.snapshot({ detail: true }).timeline.reduce((sum, bucket) => sum + bucket.success, 0);
  health.record({ provider: 'p', model: 'm', purpose: 'chat', startedAt: 0 }, { kind: 'stop' });
  clock += 59 * 60_000;
  assert.equal(total(), 1);
  clock += 2 * 60_000;
  assert.equal(total(), 0);
  health.record({ provider: 'p', model: 'm', purpose: 'chat', startedAt: clock }, { kind: 'stop' });
  assert.equal(total(), 1);
});

test('purpose scopes are bounded too', () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => ++clock, maxPurposes: 2 });
  for (const purpose of ['chat', 'compaction', 'session-title']) health.record({ provider: 'p', model: 'm', purpose, startedAt: clock }, { kind: 'stop' });
  assert.deepEqual(health.snapshot({ detail: true }).purposes.map(item => item.purpose), ['session-title', 'compaction']);
});

test('the one-minute window counts requests sent and the success rate of every purpose', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  const run = (reason, purpose = 'chat') => drain(health.listener({ provider: 'p', model: 'm', purpose }, () => stream([finish(reason)])));
  assert.deepEqual(health.snapshot().recent, { windowMs: 60_000, requests: 0, finished: 0, success: 0, failure: 0, config: 0, refused: 0, aborted: 0, scored: 0, healthPercent: null });
  await run({ kind: 'stop' });
  clock += 10_000;
  await run(fail('RATE_LIMIT'));
  await run({ kind: 'stop' }, 'session-title');
  await run(fail('AUTH'), 'compaction');
  let recent = health.snapshot().recent;
  assert.equal(recent.requests, 4, 'every purpose and every outcome is a request sent');
  assert.equal(recent.scored, 4);
  assert.equal(recent.healthPercent, 50, 'the compaction AUTH error counts alongside the chat provider failure');
  // A request still streaming is already sent but not yet finished.
  const iterator = health.listener({ provider: 'p', model: 'm' }, () => stream([text, finish({ kind: 'stop' })]))[Symbol.asyncIterator]();
  recent = health.snapshot().recent;
  assert.deepEqual([recent.requests, recent.finished], [5, 4]);
  await iterator.next(); await iterator.next();
  // The first request ages out of the minute; the rest remain.
  clock = 60_000;
  recent = health.snapshot().recent;
  assert.deepEqual([recent.requests, recent.finished, recent.success, recent.failure], [4, 4, 2, 1]);
  clock = 200_000;
  recent = health.snapshot().recent;
  assert.deepEqual([recent.requests, recent.scored, recent.healthPercent], [0, 0, null], 'an idle minute has no rating');
});

test('the one-minute window stays bounded under a request flood', () => {
  const health = createLlmHealth({ now: () => 0, recentCap: 5 });
  for (let i = 0; i < 20; i += 1) health.record({ provider: 'p', model: 'm', purpose: 'chat', startedAt: 0 }, { kind: 'stop' });
  assert.equal(health.snapshot().recent.finished, 5);
});

test('nested recent separates primary-purpose health from per-model and global all-purpose health', async () => {
  let clock = 1000;
  const health = createLlmHealth({ now: () => clock, minAttempts: 10 });
  const run = (provider, purpose, reason) => drain(health.listener({ provider, model: 'shared', purpose }, () => stream([finish(reason)])));
  await run('one', 'chat', { kind: 'stop' });
  clock += 1000;
  await run('one', 'session-title', fail('SERVER'));
  clock += 1000;
  await run('one', 'compaction', fail('AUTH'));
  clock += 1000;
  await run('two', 'compaction', fail('QUOTA'));
  clock += 1000;
  await run('two', 'compaction', { kind: 'stop' });
  clock += 1000;
  await run('two', 'chat', fail('AUTH'));
  const view = health.snapshot({ detail: true });
  assert.deepEqual(view.overall.recent, { ...emptyRecent, finished: 2, success: 1, config: 1, scored: 2, healthPercent: 50 });
  const one = view.models.find(row => row.provider === 'one');
  const two = view.models.find(row => row.provider === 'two');
  assert.deepEqual(one.recent, { ...emptyRecent, finished: 3, success: 1, failure: 1, config: 1, scored: 3, healthPercent: 1 / 3 * 100 });
  assert.deepEqual(two.recent, { ...emptyRecent, finished: 3, success: 1, config: 1, refused: 1, scored: 3, healthPercent: 1 / 3 * 100 });
  assert.deepEqual(view.recent, { ...emptyRecent, requests: 6, finished: 6, success: 2, failure: 1, config: 2, refused: 1, scored: 6, healthPercent: 2 / 6 * 100 });
  assert.equal(view.overall.healthPercent, null, 'the legacy minAttempts gate still applies only to the count API');
  assert.ok(view.models.every(row => row.healthPercent === null));
  assert.deepEqual(health.snapshot().overall.recent, view.overall.recent, 'compact and detailed primary summaries agree');
  assert.deepEqual(health.snapshot().recent, view.recent);
  assert.ok(view.purposes.every(row => row.recent === undefined), 'purpose summaries remain count based');

  const custom = createLlmHealth({ now: () => clock, primaryPurpose: 'compaction' });
  custom.record({ provider: 'p', model: 'm', purpose: 'chat' }, fail('AUTH'));
  custom.record({ provider: 'p', model: 'm', purpose: 'compaction' }, fail('QUOTA'));
  custom.record({ provider: 'p', model: 'm', purpose: 'compaction' }, { kind: 'stop' });
  assert.deepEqual(custom.snapshot().overall.recent, { ...emptyRecent, finished: 2, success: 1, refused: 1, scored: 2, healthPercent: 50 });
  assert.equal(custom.snapshot({ detail: true }).models[0].recent.healthPercent, 1 / 3 * 100);
});

test('recent health changes as failure then success expire while count and latency samples persist', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  const source = reason => health.listener({ provider: 'p', model: 'm' }, () => stream([finish(reason)]));
  await drain(source(fail('SERVER')));
  let view = health.snapshot({ detail: true });
  for (const row of [view.overall, ...view.models]) {
    assert.equal(row.recent.healthPercent, 0, 'one provider failure is a real zero, never an empty rating');
  }
  clock = 10_000;
  const success = source({ kind: 'stop' });
  clock = 20_000;
  await drain(success);
  view = health.snapshot({ detail: true });
  for (const row of [view.overall, ...view.models]) assert.equal(row.recent.healthPercent, 50);
  clock = 59_999;
  assert.equal(health.snapshot().overall.recent.healthPercent, 50);
  clock = 60_000;
  view = health.snapshot({ detail: true });
  for (const row of [view.overall, ...view.models]) {
    assert.deepEqual(row.recent, { ...emptyRecent, finished: 1, success: 1, scored: 1, healthPercent: 100 });
  }
  clock = 79_999;
  assert.equal(health.snapshot().overall.recent.healthPercent, 100);
  clock = 80_000;
  view = health.snapshot({ detail: true });
  for (const row of [view.overall, ...view.models]) {
    assert.deepEqual(row.recent, emptyRecent, 'the exact left endpoint expires without a new request');
    assert.deepEqual([row.attempts, row.success, row.failure, row.scored, row.healthPercent], [2, 1, 1, 2, 50]);
    assert.deepEqual([row.meanMs, row.p50Ms, row.p95Ms], [10_000, 10_000, null]);
  }
  assert.equal(view.recent.healthPercent, null);
  assert.equal(view.models[0].rpm, 0);
});

test('config and refusal finishes lower recent health, while aborts remain unscored', async () => {
  let clock = 1000;
  const health = createLlmHealth({ now: () => clock });
  const run = reason => drain(health.listener({ provider: 'p', model: 'm' }, () => stream([finish(reason)])));
  for (const reason of [fail('AUTH'), fail('QUOTA'), { kind: 'aborted' }]) await run(reason);
  let view = health.snapshot({ detail: true });
  const errors = { ...emptyRecent, finished: 3, config: 1, refused: 1, aborted: 1, scored: 2, healthPercent: 0 };
  for (const row of [view.overall, ...view.models]) assert.deepEqual(row.recent, errors);
  assert.deepEqual(view.recent, { ...errors, requests: 3 });
  await run(fail('TIMEOUT'));
  view = health.snapshot({ detail: true });
  for (const row of [view.overall, ...view.models]) {
    assert.deepEqual(row.recent, { ...errors, finished: 4, failure: 1, scored: 3 });
  }
  clock += 60_000;
  for (const row of [health.snapshot().overall, ...health.snapshot({ detail: true }).models]) assert.deepEqual(row.recent, emptyRecent);
});

test('minute health includes more than 100 finishes independently of configured count window size', async () => {
  for (const windowSize of [3, 100]) {
    let clock = 0;
    const health = createLlmHealth({ now: () => clock, windowSize });
    for (let i = 0; i < 150; i += 1) {
      const source = health.listener({ provider: 'p', model: 'busy' }, () => stream([finish(i < 50 ? fail('SERVER') : { kind: 'stop' })]));
      clock += 10;
      await drain(source);
    }
    let view = health.snapshot({ detail: true });
    for (const row of [view.overall, ...view.models]) {
      assert.deepEqual(row.recent, { ...emptyRecent, finished: 150, success: 100, failure: 50, scored: 150, healthPercent: 100 / 150 * 100 });
      assert.deepEqual([row.attempts, row.failure, row.healthPercent, row.meanMs, row.p50Ms], [windowSize, 0, 100, 10, 10]);
      assert.equal(row.p95Ms, windowSize >= 20 ? 10 : null);
    }
    assert.equal(view.models[0].rpm, 150);
    clock += 60_000;
    view = health.snapshot({ detail: true });
    for (const row of [view.overall, ...view.models]) {
      assert.deepEqual(row.recent, emptyRecent);
      assert.deepEqual([row.attempts, row.meanMs, row.p50Ms, row.p95Ms], [windowSize, 10, 10, windowSize >= 20 ? 10 : null]);
    }
  }
});

test('recent finish windows strictly filter future and invalid timestamps and handle out-of-order records', () => {
  for (const recentMs of [60_000, 250]) {
    let clock = 2 * recentMs;
    const health = createLlmHealth({ now: () => clock, ...(recentMs === 60_000 ? {} : { recentMs }) });
    const meta = { provider: 'p', model: 'm', purpose: 'chat', startedAt: 0 };
    const record = (at, reason = { kind: 'stop' }) => health.record(meta, reason, at);
    record(clock - 10);
    record(clock - recentMs); // Expired but appended after a valid finish.
    record(clock - recentMs + 1, fail('SERVER'));
    record(clock + 1, fail('SERVER')); // Must not prune valid past records relative to this future time.
    record(clock);
    record(clock - recentMs - 1, fail('SERVER'));
    for (const at of [NaN, Infinity, -Infinity, '120000', null]) record(at);
    let view = health.snapshot({ detail: true });
    const expected = { ...emptyRecent, windowMs: recentMs, finished: 3, success: 2, failure: 1, scored: 3, healthPercent: 2 / 3 * 100 };
    for (const row of [view.overall, ...view.models]) assert.deepEqual(row.recent, expected);
    assert.deepEqual(view.recent, { ...expected, requests: 0 });
    assert.equal(view.overall.attempts, 11, 'legacy count samples are not filtered by the minute clock');
    clock += 1; // One old failure expires exactly when the future one enters.
    assert.deepEqual(health.snapshot().overall.recent, expected);
    clock += recentMs - 1;
    view = health.snapshot({ detail: true });
    for (const row of [view.overall, ...view.models]) {
      assert.deepEqual(row.recent, { ...emptyRecent, windowMs: recentMs, finished: 1, failure: 1, scored: 1, healthPercent: 0 });
    }
    clock += 1;
    assert.deepEqual(health.snapshot().overall.recent, { ...emptyRecent, windowMs: recentMs });
  }
});

test('shared send pruning excludes future sends and expires out-of-order sends at exact endpoints', () => {
  let clock = 120_000;
  const health = createLlmHealth({ now: () => clock, recentCap: 4 });
  const send = at => {
    clock = at;
    health.listener({ provider: 'p', model: 'm' }, () => stream([]));
  };
  send(120_000);
  send(60_000);
  send(119_999);
  clock = 119_999;
  let view = health.snapshot({ detail: true });
  assert.deepEqual([view.recent.requests, view.models[0].rpm], [2, 2], 'rollback excludes the future send without counting a finish');
  clock = 120_000;
  view = health.snapshot({ detail: true });
  assert.deepEqual([view.recent.requests, view.models[0].rpm], [2, 2], 'the out-of-order left endpoint expires');
  send(120_001);
  send(119_998);
  send(119_997); // Cap retains the four newest timestamps, not the last four insertions.
  clock = 120_001;
  view = health.snapshot({ detail: true });
  assert.deepEqual([view.recent.requests, view.models[0].rpm], [4, 4]);
  clock = 179_998;
  assert.equal(health.snapshot().recent.requests, 3);
  clock = 180_001;
  view = health.snapshot({ detail: true });
  assert.deepEqual([view.recent.requests, view.models[0].rpm], [0, 0]);
  assert.deepEqual(view.overall.recent, emptyRecent);
});

test('a shared finish cap bounds floods across models and purposes rather than per model', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock, recentCap: 5, windowSize: 2 });
  const run = async (model, purpose, reason) => {
    clock += 1;
    await drain(health.listener({ provider: 'p', model, purpose }, () => stream([finish(reason)])));
  };
  for (let i = 0; i < 20; i += 1) await run('first', 'chat', fail('SERVER'));
  for (let i = 0; i < 3; i += 1) await run('second', 'compaction', { kind: 'stop' });
  let view = health.snapshot({ detail: true });
  assert.deepEqual(view.overall.recent, { ...emptyRecent, finished: 2, failure: 2, scored: 2, healthPercent: 0 });
  assert.deepEqual(view.models.map(row => [row.model, row.recent.finished, row.recent.healthPercent]), [['second', 3, 100], ['first', 2, 0]]);
  assert.deepEqual(view.recent, { ...emptyRecent, requests: 5, finished: 5, success: 3, failure: 2, scored: 5, healthPercent: 60 });
  await run('third', 'session-title', { kind: 'stop' });
  await run('third', 'session-title', { kind: 'stop' });
  view = health.snapshot({ detail: true });
  assert.deepEqual(view.overall.recent, emptyRecent, 'background flood may evict chat finishes from the shared cap');
  assert.deepEqual(view.models.map(row => [row.model, row.recent.finished, row.recent.healthPercent]), [['third', 2, 100], ['second', 3, 100], ['first', 0, null]]);
  assert.equal(view.recent.finished, 5);
  assert.equal(view.models.reduce((total, row) => total + row.recent.finished, 0), 5);
  assert.equal(view.models.find(row => row.model === 'first').healthPercent, 0, 'the count ring is independent of the global cap');
  clock += 60_000;
  view = health.snapshot({ detail: true });
  assert.deepEqual(view.recent, { ...emptyRecent, requests: 0 });
  assert.ok(view.models.every(row => row.recent.finished === 0));
});

// RPM is a dispatch window shared by all models, independent of their finished-attempt rings.
test('model RPM counts retries and all purposes, separating providers and slash-containing IDs', async () => {
  const health = createLlmHealth({ now: () => 1000 });
  const run = (provider, model, purpose, reason) => drain(health.listener({ provider, model, purpose }, () => stream([finish(reason)])));
  for (let retry = 0; retry < 5; retry += 1) await run('one', 'shared', 'chat', fail('RATE_LIMIT', 429));
  await run('one', 'shared', 'chat', { kind: 'stop' });
  await run('one', 'shared', 'session-title', { kind: 'stop' });
  await run('one', 'shared', 'compaction', fail('AUTH'));
  await run('two', 'shared', 'auto-review', { kind: 'aborted' });
  await run('one/two', 'three', 'chat', { kind: 'stop' });
  await run('one', 'two/three', 'chat', fail('SERVER'));
  await run('one', 'two/three', 'chat', { kind: 'stop' });
  const view = health.snapshot({ detail: true });
  const rows = new Map(view.models.map(row => [JSON.stringify([row.provider, row.model]), row]));
  assert.equal(rows.size, 4, 'slash-containing IDs must not merge otherwise distinct pairs');
  for (const [provider, model, count] of [['one', 'shared', 8], ['two', 'shared', 1], ['one/two', 'three', 1], ['one', 'two/three', 2]]) {
    const row = rows.get(JSON.stringify([provider, model]));
    assert.equal(row.rpm, count);
    assert.equal(row.attempts, count);
  }
  assert.deepEqual(rows.get('["one","shared"]').purposes, ['chat', 'compaction', 'session-title']);
  assert.equal(rows.get('["one","shared"]').scored, 8);
  assert.equal(rows.get('["one","shared"]').healthPercent, 25);
  assert.equal(rows.get('["one/two","three"]').lastFailure, null);
  assert.equal(rows.get('["one","two/three"]').lastFailure.code, 'SERVER');
  assert.equal(view.recent.requests, view.models.reduce((sum, row) => sum + row.rpm, 0));
  assert.deepEqual(rows.get('["one","shared"]').recent, { ...emptyRecent, finished: 8, success: 2, failure: 5, config: 1, scored: 8, healthPercent: 25 });
  assert.deepEqual(rows.get('["two","shared"]').recent, { ...emptyRecent, finished: 1, aborted: 1 });
  assert.deepEqual(rows.get('["one/two","three"]').recent, { ...emptyRecent, finished: 1, success: 1, scored: 1, healthPercent: 100 });
  assert.deepEqual(rows.get('["one","two/three"]').recent, { ...emptyRecent, finished: 2, success: 1, failure: 1, scored: 2, healthPercent: 50 });
  assert.deepEqual(view.overall.recent, { ...emptyRecent, finished: 9, success: 3, failure: 6, scored: 9, healthPercent: 3 / 9 * 100 });
});

test('the first in-flight model is visible at listener entry without fabricated outcomes', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  const request = {
    provider: 'p', model: 'm', purpose: 'compaction',
    messages: [{ role: 'user', content: 'private-prompt' }],
    credentials: { apiKey: 'private-key' },
  };
  let calls = 0;
  const source = health.listener(request, () => {
    calls += 1;
    const view = health.snapshot({ detail: true });
    assert.equal(view.recent.requests, 1, 'count before calling downstream middleware');
    assert.match(view.models[0].id, /^[a-f0-9]{64}$/);
    assert.deepEqual(view.models, [{
      id: view.models[0].id, provider: 'p', model: 'm', purposes: ['compaction'], rpm: 1,
      success: 0, failure: 0, config: 0, refused: 0, aborted: 0,
      attempts: 0, scored: 0, healthPercent: null, meanMs: null, p50Ms: null, p95Ms: null,
      lastFailure: null, since: null, lastAt: null, idleMs: null, recent: emptyRecent,
    }]);
    assert.deepEqual(view.overall.recent, emptyRecent, 'an in-flight request is not a scored finish');
    assert.deepEqual(view.purposes, [], 'purpose outcome scopes still begin at finish');
    assert.equal(view.overall.attempts, 0);
    assert.equal(view.timeline.reduce((sum, bucket) => sum + bucket.success + bucket.failure, 0), 0);
    assert.doesNotMatch(JSON.stringify(view), /private-prompt|private-key|credentials|messages/);
    return stream([finish({ kind: 'stop' })]);
  });
  assert.equal(calls, 1);
  clock = 1000;
  await drain(source);
  const row = health.snapshot({ detail: true }).models[0];
  assert.equal(row.rpm, 1, 'finish does not count as another dispatch');
  assert.equal(row.attempts, 1);
  assert.equal(row.p50Ms, 1000);
  assert.equal(row.idleMs, 0);
});

test('model rows expire exactly five minutes after dispatch and return with retained history', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  const send = reason => health.listener({ provider: 'p', model: 'm' }, () => stream([finish(reason)]));
  const first = send({ kind: 'stop' });
  clock = 100;
  await drain(first);
  clock = 200;
  await drain(send(fail('SERVER')));
  const original = health.snapshot({ detail: true }).models[0];
  clock = 300_199;
  const before = health.snapshot({ detail: true });
  assert.equal(before.models.length, 1, 'failed dispatch also resets the five-minute window');
  assert.equal(before.models[0].rpm, 0, 'zero RPM does not expire a row before five minutes');
  assert.equal(before.models[0].recent.healthPercent, null);
  assert.equal(before.models[0].meanMs, 100);
  clock = 300_200;
  const expired = health.snapshot({ detail: true });
  assert.deepEqual(expired.models, []);
  assert.deepEqual(expired.overall, { ...before.overall, idleMs: before.overall.idleMs + 1 });
  assert.deepEqual(expired.timeline, before.timeline, 'row expiry does not clear the hourly chart');
  clock = 600_000;
  const retry = send(fail('AUTH'));
  let row = health.snapshot({ detail: true }).models[0];
  assert.equal(row.id, original.id);
  assert.equal(row.rpm, 1, 'a new dispatch restores the row before its result');
  assert.equal(row.attempts, 2);
  assert.equal(row.meanMs, 100);
  assert.deepEqual(row.lastFailure, original.lastFailure, 'hidden rows retain their last-N history');
  await drain(retry);
  row = health.snapshot({ detail: true }).models[0];
  assert.equal(row.attempts, 3);
  assert.equal(row.recent.healthPercent, 0);
  clock = 899_999;
  assert.equal(health.snapshot({ detail: true }).models.length, 1);
  clock = 900_000;
  assert.deepEqual(health.snapshot({ detail: true }).models, []);
});

test('row expiry counts all outcomes, retries and background purposes independently by provider', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  const reasons = [{ kind: 'stop' }, fail('SERVER'), fail('AUTH'), fail('QUOTA'), { kind: 'aborted' }];
  for (const [index, reason] of reasons.entries()) {
    clock = index * 1000;
    await drain(health.listener({ provider: `p${index}`, model: 'shared', purpose: 'session-title' }, () => stream([finish(reason)])));
  }
  assert.equal(health.snapshot().overall.attempts, 0, 'background calls are still excluded from headline counts');
  for (let i = 0; i < reasons.length; i += 1) {
    clock = 300_000 + i * 1000;
    assert.deepEqual(health.snapshot({ detail: true }).models.map(row => row.provider).sort(),
      reasons.slice(i + 1).map((_, j) => `p${i + j + 1}`));
  }
  clock += 1000;
  const error = new Error('downstream failure');
  assert.throws(() => health.listener({ provider: 'p0', model: 'shared' }, () => { throw error; }), error);
  assert.equal(health.snapshot({ detail: true }).models[0].provider, 'p0', 'dispatch counts even if downstream throws before yielding a finish');
});

test('long requests expire from dispatch and neither late success nor failure resurrects the row', async () => {
  for (const reason of [{ kind: 'stop' }, fail('SERVER')]) {
    let clock = 0;
    const health = createLlmHealth({ now: () => clock });
    const pending = health.listener({ provider: 'p', model: 'slow' }, () => stream([finish(reason)]));
    clock = 299_999;
    assert.equal(health.snapshot({ detail: true }).models.length, 1, 'timestamp zero is a valid dispatch');
    clock = 300_000;
    assert.deepEqual(health.snapshot({ detail: true }).models, [], 'in-flight requests do not extend visibility');
    clock += 1000;
    await drain(pending);
    const view = health.snapshot({ detail: true });
    assert.deepEqual(view.models, [], 'finishing is not a new call');
    assert.equal(view.overall.attempts, 1, 'late outcomes still contribute to history and health');
    assert.equal(view.overall.recent.finished, 1);
  }
});

test('out-of-order finishes preserve the newest dispatch without extending its visibility', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  const send = () => health.listener({ provider: 'p', model: 'm' }, () => stream([finish({ kind: 'stop' })]));
  const older = send();
  clock = 240_000;
  const newer = send();
  clock = 250_000;
  await drain(newer);
  clock = 310_000;
  await drain(older);
  let view = health.snapshot({ detail: true });
  assert.equal(view.models.length, 1, 'an old finish cannot overwrite a newer dispatch');
  assert.equal(view.models[0].attempts, 2);
  clock = 539_999;
  assert.equal(health.snapshot({ detail: true }).models.length, 1);
  clock = 540_000;
  assert.deepEqual(health.snapshot({ detail: true }).models, [], 'late finishes never extend the newer dispatch deadline');
});

test('late finishes of evicted models keep their original dispatch deadline', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock, maxModels: 2 });
  const send = model => health.listener({ provider: 'p', model }, () => stream([finish({ kind: 'stop' })]));
  const old = send('old');
  clock = 300_000;
  send('new-a');
  clock += 1;
  send('new-b');
  assert.deepEqual(health.snapshot({ detail: true }).models.map(row => row.model), ['new-b', 'new-a']);
  await drain(old);
  assert.deepEqual(health.snapshot({ detail: true }).models.map(row => row.model), ['new-b'], 'recreating an evicted scope on finish must not make its expired row visible');
});

test('expired rows are filtered before the twelve-model display cap', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  const old = health.listener({ provider: 'p', model: 'old' }, () => stream([finish({ kind: 'stop' })]));
  clock = 300_000;
  for (let i = 0; i < 12; i += 1) {
    clock += 1;
    health.listener({ provider: 'p', model: `new-${i}` }, () => stream([]));
  }
  clock += 1;
  await drain(old);
  const rows = health.snapshot({ detail: true }).models;
  assert.deepEqual(rows.map(row => row.model), Array.from({ length: 12 }, (_, i) => `new-${11 - i}`));
});

test('new sends touch model ordering but never reset finished health idle time', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  await drain(health.listener({ provider: 'p', model: 'old' }, () => stream([finish(fail('SERVER'))])));
  clock = 1000;
  await drain(health.listener({ provider: 'p', model: 'new' }, () => stream([finish({ kind: 'stop' })])));
  clock = 2 * 60_000;
  const before = health.snapshot({ detail: true }).models.find(row => row.model === 'old');
  assert.equal(before.rpm, 0, 'idle model keeps its health outcome but has zero RPM');
  const inFlight = health.listener({ provider: 'p', model: 'old' }, () => stream([finish({ kind: 'stop' })]));
  const [row] = health.snapshot({ detail: true }).models;
  assert.equal(row.model, 'old', 'dispatch activity moves a model to the top');
  assert.equal(row.rpm, 1);
  assert.deepEqual({ ...row, rpm: 0 }, before, 'sending changes no finished-attempt statistics');
  assert.equal(row.idleMs, clock);
  clock += 1000;
  await drain(inFlight);
  const settled = health.snapshot({ detail: true }).models[0];
  assert.equal(settled.attempts, 2);
  assert.equal(settled.healthPercent, 50);
  assert.equal(settled.idleMs, 0);
});

test('finishing after more than a minute records health without refreshing model RPM', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  const inFlight = health.listener({ provider: 'p', model: 'slow' }, () => stream([finish({ kind: 'stop' })]));
  clock = 61_000;
  let view = health.snapshot({ detail: true });
  assert.equal(view.models[0].rpm, 0);
  assert.equal(view.models[0].attempts, 0);
  assert.equal(view.models[0].idleMs, null);
  await drain(inFlight);
  view = health.snapshot({ detail: true });
  assert.equal(view.models[0].rpm, 0);
  assert.equal(view.models[0].attempts, 1);
  assert.equal(view.models[0].p50Ms, 61_000);
  assert.equal(view.models[0].healthPercent, 100);
  assert.equal(view.recent.requests, 0);
  assert.equal(view.recent.finished, 1, 'the finish window remains independent of sends');
  for (const row of [view.overall, ...view.models]) {
    assert.deepEqual(row.recent, { ...emptyRecent, finished: 1, success: 1, scored: 1, healthPercent: 100 });
    assert.deepEqual([row.meanMs, row.p50Ms], [61_000, 61_000], 'duration remains the entire dispatch-to-finish interval');
  }
  clock += 60_000;
  view = health.snapshot({ detail: true });
  for (const row of [view.overall, ...view.models]) {
    assert.deepEqual(row.recent, emptyRecent);
    assert.deepEqual([row.meanMs, row.p50Ms], [61_000, 61_000]);
  }
});

test('model RPM can exceed 100 without changing the capped health and latency windows', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  for (let i = 0; i < 150; i += 1) {
    const source = health.listener({ provider: 'p', model: 'busy' }, () => stream([finish(i < 50 ? fail('SERVER') : { kind: 'stop' })]));
    clock += 10;
    await drain(source);
  }
  const view = health.snapshot({ detail: true });
  assert.equal(view.models[0].rpm, 150);
  assert.equal(view.models[0].attempts, 100);
  assert.equal(view.models[0].scored, 100);
  assert.equal(view.models[0].healthPercent, 100);
  assert.equal(view.models[0].failure, 0);
  assert.equal(view.models[0].lastFailure, null, 'the first 50 failures aged out by outcome count only');
  assert.equal(view.models[0].p50Ms, 10);
  assert.equal(view.models[0].p95Ms, 10);
  assert.equal(view.overall.attempts, 100);
  assert.equal(view.recent.requests, 150);
  assert.equal(view.recent.failure, 50);
});

test('model RPM expires exactly at recentMs, including the default sixty-second boundary', () => {
  for (const recentMs of [60_000, 250]) {
    let clock = 0;
    const health = createLlmHealth({ now: () => clock, ...(recentMs === 60_000 ? {} : { recentMs }) });
    const send = () => health.listener({ provider: 'p', model: 'm' }, () => stream([]));
    send();
    clock = 1;
    send();
    clock = recentMs - 1;
    assert.equal(health.snapshot({ detail: true }).models[0].rpm, 2);
    clock = recentMs;
    let view = health.snapshot({ detail: true });
    assert.equal(view.models[0].rpm, 1, 'the left endpoint is excluded');
    assert.equal(view.recent.requests, 1);
    send();
    assert.equal(health.snapshot({ detail: true }).models[0].rpm, 2, 'the right endpoint is included');
    clock += 1;
    assert.equal(health.snapshot({ detail: true }).models[0].rpm, 1);
    clock += recentMs;
    view = health.snapshot({ detail: true });
    assert.equal(view.models[0].rpm, 0);
    assert.equal(view.models[0].attempts, 0);
    assert.equal(view.models[0].healthPercent, null);
    assert.equal(view.recent.requests, 0);
  }
});

test('a shared recentCap limits sends across all models rather than per model', () => {
  const health = createLlmHealth({ now: () => 0, recentCap: 5 });
  const send = model => health.listener({ provider: 'p', model }, () => stream([]));
  for (let i = 0; i < 20; i += 1) send('first');
  for (let i = 0; i < 3; i += 1) send('second');
  let view = health.snapshot({ detail: true });
  assert.equal(view.recent.requests, 5);
  assert.deepEqual(view.models.map(row => [row.model, row.rpm]), [['first', 2], ['second', 3]]);
  send('third'); send('third');
  view = health.snapshot({ detail: true });
  assert.deepEqual(view.models.map(row => [row.model, row.rpm]), [['first', 0], ['second', 3], ['third', 2]]);
  assert.equal(view.models.reduce((sum, row) => sum + row.rpm, 0), view.recent.requests);
  assert.ok(view.models.every(row => row.attempts === 0));
});

test('model eviction and recreation reuse retained sends without resurrecting evicted outcomes', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock, maxModels: 2, recentCap: 4 });
  const send = model => health.listener({ provider: 'p', model }, () => stream([finish({ kind: 'stop' })]));
  const old = send('old');
  await drain(old);
  clock += 1;
  const slow = send('slow');
  clock += 1;
  send('new'); // Evicts old; its send still belongs to the shared recent window.
  let view = health.snapshot({ detail: true });
  assert.deepEqual(view.models.map(row => row.model), ['new', 'slow']);
  assert.equal(view.recent.requests, 3);
  clock += 1;
  send('old'); // Evicts slow, recreating old with an empty outcome ring.
  view = health.snapshot({ detail: true });
  assert.deepEqual(view.models.map(row => [row.model, row.rpm, row.attempts]), [['old', 2, 0], ['new', 1, 0]]);
  assert.deepEqual(view.models.map(row => [row.model, row.recent.finished]), [['old', 1], ['new', 0]], 'shared recent finishes survive model count-scope eviction like shared sends');
  clock += 1;
  await drain(slow); // An evicted in-flight scope is recreated on finish, with its original dispatch RPM.
  view = health.snapshot({ detail: true });
  assert.deepEqual(view.models.map(row => [row.model, row.rpm, row.attempts]), [['slow', 1, 1], ['old', 2, 0]]);
  assert.equal(view.recent.requests, 4, 'finishing an evicted scope does not insert another send');
  clock += 1;
  send('old'); // Shared cap drops its oldest send, leaving two, not three.
  view = health.snapshot({ detail: true });
  assert.equal(view.models[0].model, 'old');
  assert.equal(view.models[0].rpm, 2);
  assert.equal(view.models[1].rpm, 1);
  clock = 60_001;
  await drain(old); // Reobserving its finished stream cannot restore the evicted outcome.
  view = health.snapshot({ detail: true });
  assert.deepEqual(view.models.map(row => [row.model, row.rpm, row.attempts]), [['old', 2, 0], ['slow', 0, 1]]);
  assert.deepEqual(view.models.map(row => [row.model, row.recent.finished]), [['old', 0], ['slow', 1]], 'expired shared finishes cannot reappear on replay');
  assert.equal(view.recent.requests, 3);
});

test('dispatch activity protects a model from idle eviction without making its health fresh', async () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock, maxModels: 2 });
  const send = model => health.listener({ provider: 'p', model }, () => stream([finish({ kind: 'stop' })]));
  await drain(send('old'));
  clock = 10;
  send('other');
  clock = 20;
  send('old');
  clock = 30;
  send('new');
  const rows = health.snapshot({ detail: true }).models;
  assert.deepEqual(rows.map(row => row.model), ['new', 'old']);
  assert.equal(rows[1].idleMs, 30);
  assert.equal(rows[1].rpm, 2);
  assert.equal(rows[1].attempts, 1);
});

test('the default model scope limit stays at 64 and detail rows stay at 12 under dispatch flood', () => {
  let clock = 0;
  const health = createLlmHealth({ now: () => clock });
  const send = model => health.listener({ provider: 'p', model }, () => stream([]));
  health.record({ provider: 'p', model: 'm0', purpose: 'chat', startedAt: 0 }, { kind: 'stop' });
  clock = 1;
  health.record({ provider: 'p', model: 'm1', purpose: 'chat', startedAt: 1 }, { kind: 'stop' });
  for (let i = 2; i <= 64; i += 1) { clock += 1; send(`m${i}`); }
  let view = health.snapshot({ detail: true });
  assert.equal(view.models.length, 12);
  assert.deepEqual(view.models.map(row => row.model), Array.from({ length: 12 }, (_, i) => `m${64 - i}`));
  clock += 1;
  send('m1');
  view = health.snapshot({ detail: true });
  assert.equal(view.models[0].attempts, 1, 'the second-oldest scope is still retained at a 64-scope cap');
  assert.equal(view.models[0].idleMs, clock - 1);
  clock += 1;
  send('m0');
  view = health.snapshot({ detail: true });
  assert.equal(view.models[0].model, 'm0');
  assert.equal(view.models[0].attempts, 0, 'the oldest scope was evicted at dispatch, before any finish');
  assert.equal(view.models[0].rpm, 1);
  assert.equal(view.models.length, 12);
});

test('compact snapshots keep the same payload shape even when dispatch creates a model', () => {
  const health = createLlmHealth({ now: () => 0 });
  health.listener({ provider: 'p', model: 'm' }, () => stream([]));
  const view = health.snapshot();
  assert.deepEqual(Object.keys(view).sort(), ['minAttempts', 'overall', 'primaryPurpose', 'recent', 'reliableAfter', 'staleAfterMs', 'trackingSince', 'windowSize']);
  assert.equal(view.recent.requests, 1);
  assert.doesNotMatch(JSON.stringify(view), /"rpm"|"models"|"purposes"|"timeline"/);
});

test('repeated stream observation and disposal never duplicate or resurrect model RPM', async () => {
  const health = createLlmHealth({ now: () => 0 });
  const replayable = { [Symbol.asyncIterator]: () => stream([text, finish({ kind: 'stop' }), finish(fail('SERVER'))]) };
  const observed = health.listener({ provider: 'p', model: 'm' }, () => replayable);
  assert.equal(health.snapshot({ detail: true }).models[0].rpm, 1);
  await drain(observed);
  await drain(observed);
  let view = health.snapshot({ detail: true });
  assert.equal(view.models[0].rpm, 1);
  assert.equal(view.models[0].attempts, 1);
  assert.equal(view.models[0].failure, 0);
  const pending = health.listener({ provider: 'p', model: 'pending' }, () => replayable);
  assert.equal(health.snapshot().recent.requests, 2);
  health.dispose();
  health.dispose();
  await drain(pending);
  await drain(observed);
  let calls = 0;
  assert.equal(health.listener({ provider: 'p', model: 'after-dispose' }, () => { calls += 1; return replayable; }), replayable);
  assert.equal(calls, 1);
  health.record({ provider: 'p', model: 'ignored', purpose: 'chat' }, { kind: 'stop' });
  view = health.snapshot({ detail: true });
  assert.deepEqual(view.models, []);
  assert.deepEqual(view.purposes, []);
  assert.equal(view.overall.attempts, 0);
  assert.equal(view.recent.requests, 0);
  assert.equal(view.recent.finished, 0);
  assert.deepEqual(view.overall.recent, emptyRecent, 'dispose clears finished health and late settlements cannot resurrect it');
  assert.deepEqual(view.recent, { ...emptyRecent, requests: 0 });
  assert.equal(view.timeline.reduce((sum, bucket) => sum + bucket.success + bucket.failure, 0), 0);
});


test('per-model purpose labels stay bounded on dispatch and finish with LRU refresh', async () => {
  for (const complete of [false, true]) {
    const health = createLlmHealth({ now: () => 0, maxPurposes: 2 });
    const send = async purpose => {
      const observed = health.listener({ provider: 'p', model: 'm', purpose }, () => stream([finish({ kind: 'stop' })]));
      if (complete) await drain(observed);
    };
    for (let i = 0; i < 10_000; i += 1) await send(`purpose-${i}`);
    let view = health.snapshot({ detail: true });
    assert.deepEqual(view.models[0].purposes, ['purpose-9998', 'purpose-9999']);
    assert.ok(JSON.stringify(view.models[0]).length < 1000);
    assert.equal(view.models[0].attempts, complete ? 100 : 0);
    await send('purpose-9998');
    await send('latest');
    view = health.snapshot({ detail: true });
    assert.deepEqual(view.models[0].purposes, ['latest', 'purpose-9998'], 'touching a purpose refreshes its position');
    assert.equal(view.purposes.length, complete ? 2 : 0);
  }
  const direct = createLlmHealth({ now: () => 0, maxPurposes: 2 });
  for (let i = 0; i < 1000; i += 1) direct.record({ provider: 'p', model: 'm', purpose: `p${i}` }, { kind: 'stop' });
  assert.deepEqual(direct.snapshot({ detail: true }).models[0].purposes, ['p998', 'p999']);
});

test('recent finishes keep purpose labels bounded without changing model isolation', async () => {
  const health = createLlmHealth({ now: () => 0, maxPurposes: 2 });
  const prefix = 'background/'.repeat(1000);
  for (const [purpose, reason] of [[prefix + 'private-suffix-one', fail('SERVER')], [prefix + 'private-suffix-two', { kind: 'stop' }]]) {
    await drain(health.listener({ provider: 'p', model: 'm', purpose }, () => stream([finish(reason)])));
  }
  const view = health.snapshot({ detail: true });
  assert.deepEqual(view.overall.recent, emptyRecent);
  assert.deepEqual(view.models[0].recent, { ...emptyRecent, finished: 2, success: 1, failure: 1, scored: 2, healthPercent: 50 });
  assert.ok(view.models[0].purposes.every(purpose => purpose.length <= 120));
  assert.ok(view.purposes.every(row => row.purpose.length <= 120));
  assert.doesNotMatch(JSON.stringify(view), /private-suffix/);
});

test('observer accepts synchronous async-iterator results and thenables without changing chunks', async () => {
  const chunks = [text, finish({ kind: 'stop' }), finish(fail('SERVER'))];
  for (const wrap of [result => result, result => ({ then(resolve) { resolve(result); } })]) {
    const reasons = [];
    const source = { [Symbol.asyncIterator]() {
      let i = 0;
      return { next() { return wrap(i < chunks.length ? { value: chunks[i++], done: false } : { done: true }); } };
    } };
    assert.deepEqual(await drain(source), chunks, 'the source itself is legal');
    const observed = observeStream(source, reason => reasons.push(reason));
    const out = await drain(observed);
    out.forEach((chunk, i) => assert.equal(chunk, chunks[i]));
    await drain(observed);
    assert.deepEqual(reasons, [{ kind: 'stop' }]);
  }
});

test('observer settles synchronous next throws once and rethrows the identical error', () => {
  const error = new Error('synchronous middleware failure');
  const reasons = [];
  const receiver = { next(arg) { assert.equal(this, receiver); assert.equal(arg, 7); throw error; } };
  const iterator = observeStream({ [Symbol.asyncIterator]: () => receiver }, reason => reasons.push(reason))[Symbol.asyncIterator]();
  assert.throws(() => iterator.next(7), thrown => thrown === error);
  assert.throws(() => iterator.next(7), thrown => thrown === error);
  assert.deepEqual(reasons, [null]);
});

test('observer preserves synchronous return and throw delegation and ignores recorder errors', async () => {
  const reasons = [];
  const error = new Error('stop');
  const returned = { done: true, value: 'returned' };
  const thrown = { done: true, value: 'thrown' };
  const receiver = {
    next() { return { done: false, value: text }; },
    return(value) { assert.equal(this, receiver); assert.equal(value, 7); return returned; },
    throw(value) { assert.equal(this, receiver); assert.equal(value, error); return thrown; },
  };
  const iterator = observeStream({ [Symbol.asyncIterator]: () => receiver }, reason => { reasons.push(reason); throw new Error('recorder'); })[Symbol.asyncIterator]();
  assert.equal((await iterator.next()).value, text);
  assert.equal(iterator.return(7), returned);
  assert.equal(iterator.throw(error), thrown);
  assert.deepEqual(reasons, [{ kind: 'aborted' }]);
});

test('complete long provider/model identities remain isolated with bounded public labels and stable IDs', async () => {
  const prefix = 'same/'.repeat(1000);
  const pairs = [[prefix + 'provider-A', 'm'], [prefix + 'provider-B', 'm'], ['p', prefix + 'model-A'], ['p', prefix + 'model-B']];
  const health = createLlmHealth({ now: () => 0 });
  const sources = pairs.map(([provider, model]) => health.listener({ provider, model }, () => stream([finish({ kind: 'stop' })])));
  let rows = health.snapshot({ detail: true }).models;
  assert.equal(rows.length, 4);
  const ids = rows.map(row => row.id);
  assert.equal(new Set(ids).size, 4);
  assert.ok(rows.every(row => row.rpm === 1 && row.attempts === 0));
  for (const row of rows) {
    assert.match(row.id, /^[a-f0-9]{64}$/);
    assert.ok(row.provider.length <= 120 && row.model.length <= 120);
  }
  assert.doesNotMatch(JSON.stringify(rows), /provider-A|provider-B|model-A|model-B/);
  for (const source of sources) await drain(source);
  await drain(health.listener({ provider: pairs[0][0], model: pairs[0][1] }, () => stream([finish(fail('SERVER'))])));
  rows = health.snapshot({ detail: true }).models;
  assert.equal(rows.length, 4, 'the same full identity reuses its scope');
  const first = rows.find(row => row.id === ids[0]);
  assert.deepEqual([first.rpm, first.attempts, first.healthPercent], [2, 2, 50]);
  assert.ok(rows.filter(row => row !== first).every(row => row.rpm === 1 && row.healthPercent === 100));
  assert.deepEqual(first.recent, { ...emptyRecent, finished: 2, success: 1, failure: 1, scored: 2, healthPercent: 50 });
  assert.ok(rows.filter(row => row !== first).every(row => row.recent.finished === 1 && row.recent.healthPercent === 100));
  assert.doesNotMatch(JSON.stringify(rows), /provider-A|provider-B|model-A|model-B/, 'finish queue identities are not exposed as unbounded labels');
  const secondMonitor = createLlmHealth({ now: () => 0 });
  secondMonitor.record({ provider: pairs[0][0], model: pairs[0][1], purpose: 'chat' }, { kind: 'stop' });
  assert.equal(secondMonitor.snapshot({ detail: true }).models[0].id, ids[0], 'direct record and listener use the same stable identity');
});
