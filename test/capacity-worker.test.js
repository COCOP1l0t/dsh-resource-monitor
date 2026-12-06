import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { mkdtemp, mkdir, readFile, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CAPACITY_MOUNT, discoverCapacityTargets, parseMountinfo, resolveMount } from '../host/linux.js';
import { sampleCapacity } from '../host/capacity-worker.js';

const mountinfo = '1 0 8:1 / / rw - xfs /dev/root rw\n2 1 0:31 / /run rw - tmpfs tmpfs rw';
const stat = { bsize: 1n, blocks: 100n, bfree: 40n, bavail: 30n };
const expected = discoverCapacityTargets(mountinfo, [{ path: '/var/run' }])[0][CAPACITY_MOUNT];

test('worker rejects a cross-mount symlink before statfs, instead of returning wrongly labeled capacity', async () => {
  let statCalls = 0;
  await assert.rejects(sampleCapacity('/var/run', expected, {
    realpath: async () => '/run', readFile: async () => mountinfo,
    statfs: async () => { statCalls++; return stat; },
  }), { code: 'CROSS_MOUNT_SYMLINK' });
  assert.equal(statCalls, 0);
});

test('worker permits same-mount symlinks and checks resolved path and mount before and after statfs', async () => {
  const calls = [];
  const value = await sampleCapacity('/link', expected, {
    realpath: async path => { calls.push(['realpath', path]); return '/safe'; },
    readFile: async path => { calls.push(['readFile', path]); return mountinfo; },
    statfs: async (path, options) => { calls.push(['statfs', path]); assert.deepEqual(options, { bigint: true }); return stat; },
  });
  assert.deepEqual(value, { totalBytes: 100, usedBytes: 60, availableBytes: 30 });
  assert.deepEqual(calls, [['realpath', '/link'], ['readFile', '/proc/self/mountinfo'], ['statfs', '/safe'],
    ['realpath', '/link'], ['readFile', '/proc/self/mountinfo']]);
});

test('worker rejects symlink retargeting and a mount changed while statfs was in flight', async () => {
  let paths = 0;
  await assert.rejects(sampleCapacity('/link', expected, {
    realpath: async () => ++paths === 1 ? '/safe' : '/run', readFile: async () => mountinfo, statfs: async () => stat,
  }), { code: 'TARGET_PATH_CHANGED' });
  let reads = 0;
  await assert.rejects(sampleCapacity('/link', expected, {
    realpath: async () => '/safe', statfs: async () => stat,
    readFile: async () => ++reads === 1 ? mountinfo : mountinfo.replace('1 0 8:1', '99 0 8:1').replace('2 1 0:31', '2 99 0:31'),
  }), { code: 'MOUNT_CHANGED' });
  await assert.rejects(sampleCapacity('/link/../safe', expected, {
    realpath: async () => assert.fail('parent components must fail before target I/O'),
  }), { code: 'INVALID_TARGET' });
});

test('generic remote/FUSE mount removal rejects parent capacity and denied verification stays local', async () => {
  for (const fsType of ['nfs', 'cifs', 'zfs', 'fuse.sshfs', 'fuse.dop-fuse']) {
    const text = `1 0 0:1 / / rw - overlay overlay rw\n2 1 0:2 / /remote rw - ${fsType} storage rw`;
    const identity = discoverCapacityTargets(text).find(item => item.path === '/remote')[CAPACITY_MOUNT];
    let calls = 0;
    await assert.rejects(sampleCapacity('/remote', identity, {
      realpath: async path => path, readFile: async () => text.split('\n')[0],
      statfs: async () => { calls++; return stat; },
    }), { code: 'UNMOUNTED' });
    assert.equal(calls, 0);
    await assert.rejects(sampleCapacity('/remote', identity, {
      realpath: async path => path,
      readFile: async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); },
      statfs: async () => { calls++; return stat; },
    }), { code: 'EACCES' });
    assert.equal(calls, 0);
  }
  await assert.rejects(sampleCapacity(`/${'a'.repeat(4096)}`, null, {
    realpath: async () => assert.fail('invalid paths must fail before target I/O'),
  }), { code: 'INVALID_TARGET' });
});

function runWorker(path, expectedMount) {
  return new Promise((resolveResult, reject) => {
    const child = fork(new URL('../host/capacity-worker.js', import.meta.url), [path, JSON.stringify(expectedMount)], {
      execPath: process.execPath, execArgv: [], env: {}, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    let result;
    let failure;
    const watchdog = setTimeout(() => { failure = new Error('capacity worker timed out'); child.kill('SIGKILL'); }, 5000);
    child.on('message', message => { result = message; });
    child.on('error', error => { failure = error; });
    child.once('close', () => {
      clearTimeout(watchdog);
      if (failure) reject(failure);
      else if (!result) reject(new Error('capacity worker closed without IPC'));
      else resolveResult(result);
    });
  });
}

test('real isolated worker handles temporary symlinks and cross-mount errors without system-path writes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'capacity-worker-test-'));
  t.after(async () => {
    // Verify the resolved absolute deletion target is our exact temporary tree.
    assert.equal(resolve(directory), directory);
    assert.ok(directory.startsWith(join(tmpdir(), 'capacity-worker-test-')));
    await rm(directory, { recursive: true, force: true });
  });
  const actualDirectory = await realpath(directory);
  const mounts = parseMountinfo(await readFile('/proc/self/mountinfo', 'utf8'));
  const localMount = resolveMount(mounts, actualDirectory);
  assert.ok(localMount);
  const local = join(actualDirectory, 'local');
  await mkdir(local);
  const sameLink = join(actualDirectory, 'same-link');
  await symlink(local, sameLink);
  assert.equal((await runWorker(sameLink, localMount)).ok, true);
  assert.deepEqual(await runWorker(`${sameLink}/..`, localMount), { ok: false, error: 'INVALID_TARGET' });

  // /proc is only read here; all fixture files/symlinks are in our temp tree.
  const otherPath = await realpath('/proc');
  const otherMount = resolveMount(mounts, otherPath);
  assert.ok(otherMount && otherMount.id !== localMount.id);
  const crossLink = join(actualDirectory, 'cross-link');
  await symlink(otherPath, crossLink);
  assert.deepEqual(await runWorker(crossLink, localMount), { ok: false, error: 'CROSS_MOUNT_SYMLINK' });
});
