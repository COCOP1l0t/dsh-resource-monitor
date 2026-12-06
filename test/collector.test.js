import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { CAPACITY_MOUNT, assertMountIdentity, createCollector, cpuUsage, discoverCapacityTargets, diskUsage, isVisibleInterface,
  networkUsage, parseAuxv, parseCpuStat, parseDiskstats, parseMeminfo, parseMountinfo,
  parseNetDev, parsePasswd, parseProcessStat, parseProcessStatus, processCpuPercent, resolveMount,
} from '../host/collector.js';
import { createCapacityManager } from '../host/capacity-manager.js';
import { capacityFromStatfs } from '../host/capacity-worker.js';

const memoryText = `MemTotal: 1000 kB\nMemFree: 10 kB\nMemAvailable: 400 kB\nCached: 100 kB\nSReclaimable: 20 kB\nShmem: 5 kB\nSwapTotal: 200 kB\nSwapFree: 150 kB\n`;
const diskLine = (name, read = 100, write = 200, sectors = 1000, io = 60) =>
  `8 0 ${name} ${read} 0 ${sectors} 40 ${write} 0 ${sectors * 2} 80 0 ${io} 100`;
const netLine = (name, rx = 1000, tx = 2000) =>
  `${name}: ${rx} 1 0 0 0 0 0 0 ${tx} 1 0 0 0 0 0 0`;
const procLine = (pid, { name = 'worker (test)', ticks = 100, starttime = 1000, rss = 10 } = {}) => {
  const fields = Array(22).fill('0');
  fields[0] = 'S'; fields[11] = String(ticks); fields[12] = '0';
  fields[19] = String(starttime); fields[21] = String(rss);
  return `${pid} (${name}) ${fields.join(' ')}`;
};
const statusText = (uid = 1000, rss = 10) => `Name:\tworker\nUid:\t${uid}\t${uid}\t${uid}\t${uid}\nVmRSS:\t${rss} kB\n`;
const mountText = [
  '1 0 8:1 / / rw - xfs /dev/sda1 rw',
  '2 1 8:2 / /data rw - ext4 /dev/sdb rw',
  '3 1 0:31 /tenant /cluster/team\\040space rw - ceph mon:/tenant rw',
  '4 1 0:32 / /storage/team rw - fuse.dop-fuse dop-fuse rw',
  '5 1 0:33 / /fake rw - fuse.spaceclient spaceclient rw',
  '6 1 0:34 / /scratch rw - tmpfs tmpfs rw',
  '7 1 0:35 / /container rw - overlay overlay rw',
  '8 1 8:2 / /data-bind rw - ext4 /dev/sdb rw',
].join('\n');
const auxv = () => {
  const data = Buffer.alloc(48);
  data.writeBigUInt64LE(6n, 0); data.writeBigUInt64LE(4096n, 8);
  data.writeBigUInt64LE(17n, 16); data.writeBigUInt64LE(100n, 24);
  return data;
};

function fixture() {
  const files = new Map([
    ['/proc/stat', 'cpu 100 0 100 700 100 0 0 0 50 0\ncpu0 100 0 100 700 100 0 0 0 50 0\n'],
    ['/proc/meminfo', memoryText], ['/proc/diskstats', diskLine('sda')],
    ['/proc/net/dev', `Inter-| Receive | Transmit\n${netLine('eth0')}\n${netLine('lo')}`],
    ['/proc/self/mountinfo', mountText], ['/proc/self/auxv', auxv()],
    ['/sys/class/net/eth0/ifindex', '2\n'], ['/sys/class/net/eth0/iflink', '2\n'],
    ['/etc/passwd', 'reader:x:1000:1000:Reader:/home/reader:/bin/sh\n'],
  ]);
  const reads = new Map();
  const dirs = new Map([['/sys/block', ['sda', 'loop0']], ['/proc', ['1', '2', 'self', 'net']],
    ['/sys/class/net/eth0', ['ifindex', 'iflink']]]);
  for (const pid of [1, 2]) {
    files.set(`/proc/${pid}/stat`, procLine(pid, { ticks: pid * 100 }));
    files.set(`/proc/${pid}/status`, statusText(1000, pid * 10));
  }
  let time = 0;
  const fs = {
    async readFile(path, options) {
      reads.set(path, (reads.get(path) ?? 0) + 1);
      if (options.signal?.aborted) throw Object.assign(new Error('aborted'), { code: 'ABORT_ERR' });
      const value = files.get(path);
      if (value instanceof Error) throw value;
      if (value === undefined) throw Object.assign(new Error('not found'), { code: 'ENOENT' });
      return typeof value === 'function' ? value() : value;
    },
    async readdir(path) {
      reads.set(path, (reads.get(path) ?? 0) + 1);
      const value = dirs.get(path);
      if (value instanceof Error) throw value;
      assert.ok(value, `unexpected readdir: ${path}`);
      return value;
    },
  };
  const os = { loadavg: () => [1, 2, 3], platform: () => 'linux', hostname: () => 'fixture',
    uptime: () => 1000, endianness: () => 'LE' };
  return { fs, os, files, reads, dirs, processWarmupMs: 0, now: () => 1_700_000_000_000 + time,
    monotonic: () => time, advance: ms => { time += ms; } };
}

function fakeRuntime() {
  const timers = new Map();
  const children = [];
  let time = 0;
  let timerId = 0;
  const runtime = {
    timers, children, now: () => 1_700_000_000_000 + time, monotonic: () => time,
    setTimeout(callback, delay) { const id = ++timerId; timers.set(id, { callback, at: time + delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    advance(ms) {
      time += ms;
      for (const [id, timer] of [...timers]) if (timer.at <= time && timers.delete(id)) timer.callback();
    },
    fork(url, args, options) {
      assert.equal(url.pathname.endsWith('/capacity-worker.js'), true);
      assert.equal(options.execPath, process.execPath);
      assert.deepEqual(options.execArgv, []);
      assert.deepEqual(options.env, process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {});
      const child = new EventEmitter();
      Object.assign(child, { path: args[0], expectedMount: JSON.parse(args[1]), connected: true, signals: [], unreferenced: false,
        kill(signal) { this.signals.push(signal); return true; },
        disconnect() { this.connected = false; },
        unref() { this.unreferenced = true; },
        channel: { unref() {} },
      });
      children.push(child);
      return child;
    },
  };
  return runtime;
}

const target = path => ({ path, fsType: 'xfs', scope: 'filesystem' });
const success = { ok: true, totalBytes: 1000, usedBytes: 400, availableBytes: 500 };

test('CPU excludes guest double counting; idle/iowait/steal, warmup and resets', () => {
  const old = parseCpuStat('cpu 100 0 100 700 100 0 0 0 90 0').get('cpu');
  const current = parseCpuStat('cpu 150 0 120 800 120 0 0 10 140 0').get('cpu');
  assert.deepEqual(cpuUsage(current, old), { percent: 40, iowaitPercent: 10, stealPercent: 5 });
  assert.equal(cpuUsage(current).percent, null);
  assert.equal(cpuUsage(current, current).percent, null);
  assert.equal(cpuUsage(old, current).percent, null);
  assert.throws(() => parseCpuStat('cpu garbage'));
  assert.throws(() => parseCpuStat('intr 2'));
  assert.throws(() => parseCpuStat('cpu -1 0 0 0'));
  assert.throws(() => parseCpuStat('cpu 18446744073709551616 0 0 0'));
  assert.equal(parseCpuStat('cpu 1 0 0 1\ncpu0 nope').size, 1);
});

test('memory uses MemAvailable and reports cached and used swap accurately', () => {
  assert.deepEqual(parseMeminfo(memoryText), { totalBytes: 1024000, usedBytes: 614400,
    availableBytes: 409600, cachedBytes: 117760, swapTotalBytes: 204800, swapUsedBytes: 51200 });
  assert.throws(() => parseMeminfo('MemTotal: 1 kB\nMemFree: 1 kB'));
  assert.throws(() => parseMeminfo('MemTotal: 1 kB\nMemAvailable: 2 kB'));
  assert.throws(() => parseMeminfo(`${memoryText}\nSwapFree: 500 kB`));
  assert.throws(() => parseMeminfo('MemTotal: 18446744073709551615 kB\nMemAvailable: 1 kB'));
});

test('disk whole-device filtering avoids partitions, loop and stacked duplicates', () => {
  const names = new Set(['sda', 'nvme0n1', 'loop0', 'dm-0', 'md0']);
  const text = ['sda', 'sda1', 'nvme0n1', 'nvme0n1p1', 'loop0', 'dm-0', 'md0'].map(name => diskLine(name)).join('\n');
  assert.deepEqual([...parseDiskstats(text, names).keys()], ['sda', 'nvme0n1']);
  const old = parseDiskstats(diskLine('sda'), names).get('sda');
  const current = parseDiskstats(diskLine('sda', 104, 208, 1200, 160), names).get('sda');
  assert.deepEqual(diskUsage('sda', current, old, 2000), { name: 'sda', readBytesPerSecond: 51200,
    writeBytesPerSecond: 102400, readIops: 2, writeIops: 4, awaitMs: 0, utilPercent: 5 });
  const withTime = { ...current, readMs: 60n, writeMs: 120n };
  assert.equal(diskUsage('sda', withTime, old, 2000).awaitMs, 5);
  assert.equal(diskUsage('sda', old, current, 2000).readBytesPerSecond, null);
  assert.equal(diskUsage('sda', current, undefined, 2000).readIops, null);
  assert.equal(diskUsage('sda', current, old, 0).utilPercent, null);
  assert.throws(() => parseDiskstats('8 0 sda 1', names));
});

test('network filters virtual bridges, retains physical/VM links and honors actual interval', () => {
  const text = ['lo', 'vethabc', 'docker0', 'br-abcd', 'virbr0', 'cni0', 'eth0', 'enp5s0', 'ib0'].map(name => netLine(name)).join('\n');
  assert.deepEqual([...parseNetDev(text).keys()], ['eth0', 'enp5s0', 'ib0']);
  assert.equal(isVisibleInterface('wlan0'), true);
  assert.deepEqual(networkUsage('eth0', { receive: 1600n, transmit: 5000n }, { receive: 1000n, transmit: 2000n }, 3000), {
    name: 'eth0', receiveBytesPerSecond: 200, transmitBytesPerSecond: 1000,
  });
  assert.equal(networkUsage('eth0', { receive: 1n, transmit: 2n }, { receive: 2n, transmit: 1n }, 1000).transmitBytesPerSecond, null);
  assert.throws(() => parseNetDev('eth0: 1 2'));
  assert.throws(() => parseNetDev(netLine('eth0', 'bad')));
});

test('extreme monotonic intervals never leak Infinity or NaN into rate output', () => {
  const oldDisk = parseDiskstats(diskLine('sda'), new Set(['sda'])).get('sda');
  const newDisk = parseDiskstats(diskLine('sda', 101, 201, 1001), new Set(['sda'])).get('sda');
  const disk = diskUsage('sda', newDisk, oldDisk, Number.MIN_VALUE);
  assert.equal(disk.readBytesPerSecond, null);
  const network = networkUsage('eth0', { receive: 1n, transmit: 1n }, { receive: 0n, transmit: 0n }, Number.MIN_VALUE);
  assert.equal(network.receiveBytesPerSecond, null);
  assert.equal(processCpuPercent({ starttime: 1n, ticks: 1n, at: Number.MIN_VALUE },
    { starttime: 1n, ticks: 0n, at: 0 }, 100), null);
  for (const value of [...Object.values(disk), ...Object.values(network)]) {
    if (typeof value === 'number') assert.equal(Number.isFinite(value), true);
  }
});

test('process parsers handle parentheses, UID, PID reuse and single-core CPU semantics', () => {
  const parsed = parseProcessStat(procLine(12, { name: 'odd) name (x)', ticks: 123, starttime: 50 }));
  assert.equal(parsed.name, 'odd) name (x)');
  assert.equal(parsed.ticks, 123n);
  assert.equal(parsed.starttime, 50n);
  assert.deepEqual(parseProcessStatus(statusText()), { uid: 1000, rssBytes: 10240 });
  assert.deepEqual(parseProcessStatus('Uid: 42 42 42 42\n'), { uid: 42, rssBytes: null });
  assert.throws(() => parseProcessStatus('Name: test'));
  assert.throws(() => parseProcessStat('12 (broken'));
  assert.throws(() => parseProcessStat(procLine(12, { ticks: -1 })));
  assert.throws(() => parseProcessStat(procLine(12, { starttime: 'oops' })));
  assert.equal(parsePasswd('reader:x:1000:1::/:/bin/sh\nmalformed\n').get(1000), 'reader');
  const old = { starttime: 10n, ticks: 100n, at: 100 };
  const current = { starttime: 10n, ticks: 550n, at: 1600 };
  assert.equal(processCpuPercent(current, old, 100), 300);
  assert.equal(processCpuPercent({ ...current, starttime: 11n }, old, 100), null);
  assert.equal(processCpuPercent({ ...current, ticks: 1n }, old, 100), null);
  assert.equal(processCpuPercent(current, undefined, 100), null);
  assert.equal(processCpuPercent(current, old, undefined), null);
  assert.deepEqual(parseAuxv(auxv()), { pageSize: 4096, clockTicks: 100 });
  assert.throws(() => parseAuxv(Buffer.alloc(1)));
  const bigEndian32 = Buffer.alloc(24);
  bigEndian32.writeUInt32BE(17, 0); bigEndian32.writeUInt32BE(250, 4);
  assert.deepEqual(parseAuxv(bigEndian32, 4, false), { clockTicks: 250 });
});

test('capacity discovery excludes pseudo mounts, deduplicates local filesystems and does not claim quota', () => {
  const targets = discoverCapacityTargets(mountText);
  assert.equal(targets.length, 5);
  assert.deepEqual(targets.map(item => item.labelKey), ['system', undefined, undefined, undefined, 'ceph']);
  assert.ok(targets.some(item => item.path === '/cluster/team space'));
  assert.equal(targets.filter(item => item.scope === 'mount').length, 3);
  assert.equal(targets.some(item => item.scope === 'mount-quota'), false);
  assert.deepEqual(discoverCapacityTargets(mountText, [{ path: '/data/work', label: 'Project' }, { path: '/data/./work/' }]), [
    { path: '/data/work', label: 'Project', fsType: 'ext4', scope: 'filesystem' },
  ]);
  assert.throws(() => discoverCapacityTargets(mountText, [{ path: '../bad' }]));
  assert.throws(() => discoverCapacityTargets(mountText, [{ path: '/bad\0path' }]));
  assert.throws(() => discoverCapacityTargets(mountText, {}));
  assert.deepEqual(parseMountinfo('broken\n1 2 3 4'), []);
  assert.deepEqual(discoverCapacityTargets(mountText, []), []);
});

test('capacity mount identity rejects unmount/remount and honors topmost overmount', () => {
  const [ceph] = discoverCapacityTargets(mountText).filter(item => item.fsType === 'ceph');
  assert.ok(ceph[CAPACITY_MOUNT]);
  assert.equal(JSON.stringify(ceph).includes('parentId'), false);
  assert.doesNotThrow(() => assertMountIdentity(mountText, ceph.path, ceph[CAPACITY_MOUNT]));
  const unmounted = mountText.split('\n').filter(line => !line.startsWith('3 ')).join('\n');
  assert.throws(() => assertMountIdentity(unmounted, ceph.path, ceph[CAPACITY_MOUNT]), { code: 'UNMOUNTED' });
  const replaced = mountText.replace('3 1 0:31', '99 1 0:31');
  assert.throws(() => assertMountIdentity(replaced, ceph.path, ceph[CAPACITY_MOUNT]), { code: 'MOUNT_CHANGED' });
  const overmount = `${mountText}\n100 2 8:9 / /data rw - btrfs /dev/other rw`;
  assert.equal(discoverCapacityTargets(overmount).find(item => item.path === '/data').fsType, 'btrfs');
  const override = discoverCapacityTargets(overmount, [{ path: '/data/work' }])[0];
  assert.equal(override.fsType, 'btrfs');
  assert.doesNotThrow(() => assertMountIdentity(overmount, override.path, override[CAPACITY_MOUNT]));
});

test('capacity paths reject parent traversal instead of changing symlink semantics', () => {
  for (const path of ['/data/link/../work', '/data/..', '/../data']) {
    assert.throws(() => discoverCapacityTargets(mountText, [{ path }]), /must not contain \.\./);
    assert.throws(() => createCollector({ capacityTargets: [{ path }] }), /must not contain \.\./);
  }
});

test('mount visibility follows parent stacks and hides only the covered branches in any line order', () => {
  const original = '1 0 8:1 / / rw - xfs /dev/sda1 rw\n2 1 8:2 / /data rw - ext4 /dev/sdb rw\n3 2 0:31 /tenant /data/ceph rw - ceph mon:/tenant rw';
  const hidden = `${original}\n4 2 8:3 / /data rw - xfs /dev/sdc rw`;
  const ceph = discoverCapacityTargets(original).find(item => item.fsType === 'ceph');
  const fixtures = [hidden, `${hidden}\n5 4 0:32 /new /data/new rw - ceph mon:/new rw`,
    // IDs have no ordering guarantee: put a numerically smaller mount on top.
    `${hidden.replace('\n4 2 ', '\n40 2 ')}\n4 40 0:32 /new /data rw - btrfs /dev/top rw\n5 4 0:33 /next /data/new rw - ceph mon:/next rw`];
  function* permutations(rows) {
    if (!rows.length) { yield []; return; }
    for (let i = 0; i < rows.length; i++) {
      for (const rest of permutations(rows.filter((_, index) => index !== i))) yield [rows[i], ...rest];
    }
  }
  for (const text of fixtures) {
    const expected = discoverCapacityTargets(text);
    for (const rows of permutations(text.split('\n'))) {
      const shuffled = rows.join('\n');
      assert.deepEqual(discoverCapacityTargets(shuffled), expected);
      assert.equal(expected.some(item => item.path === ceph.path), false);
      assert.notEqual(resolveMount(parseMountinfo(shuffled), ceph.path)?.fsType, 'ceph');
      assert.throws(() => assertMountIdentity(shuffled, ceph.path, ceph[CAPACITY_MOUNT]), { code: 'UNMOUNTED' });
      if (text.includes('/data/new')) assert.ok(expected.some(item => item.path === '/data/new' && item.fsType === 'ceph'));
    }
  }
});

test('large sibling sets preserve segment prefixes and root stacks without ordering assumptions', () => {
  const rows = ['1 1 8:1 / / rw - xfs /dev/root rw',
    '2 1 8:2 / /a rw - ext4 /dev/a rw',
    '3 1 8:3 / /a-b rw - ext4 /dev/a-b rw',
    '4 1 8:4 / /a/hidden rw - ceph mon:/hidden rw'];
  for (let i = 0; i < 5000; i++) rows.push(`${i + 10} 1 9:${i} / /sibling-${i} rw - xfs /dev/sibling-${i} rw`);
  const values = discoverCapacityTargets(rows.reverse().join('\n'));
  assert.equal(values.length, 5003);
  assert.equal(values.some(item => item.path === '/a/hidden'), false);
  assert.ok(values.some(item => item.path === '/a-b'));
  const stackedRoot = `${rows.join('\n')}\n9000 1 8:9 / / rw - btrfs /dev/new-root rw\n9001 9000 8:10 / /new rw - xfs /dev/new rw`;
  assert.deepEqual(discoverCapacityTargets(stackedRoot).map(item => item.path), ['/', '/new']);
});

test('statfs bigint conversion handles reserved blocks, negative available and unsafe JSON values', () => {
  assert.deepEqual(capacityFromStatfs({ bsize: 4096n, blocks: 100n, bfree: 40n, bavail: 30n }), {
    totalBytes: 409600, usedBytes: 245760, availableBytes: 122880,
  });
  assert.equal(capacityFromStatfs({ bsize: 1n, blocks: 100n, bfree: 0n, bavail: -10n }).availableBytes, 0);
  assert.throws(() => capacityFromStatfs({ bsize: 4096n, blocks: 1n << 62n, bfree: 0n, bavail: 0n }));
  assert.throws(() => capacityFromStatfs({ bsize: 1n, blocks: 1n, bfree: 2n, bavail: 0n }));
  assert.throws(() => capacityFromStatfs({ bsize: 1, blocks: 1, bfree: 0, bavail: 0 }));
});

test('collector shares aggregate TTL/inFlight; initial warmup, delayed rate and immutable response', async t => {
  const f = fixture();
  const collector = createCollector(f);
  t.after(() => collector.dispose());
  const first = await Promise.all(Array.from({ length: 8 }, () => collector.snapshot()));
  assert.equal(f.reads.get('/proc/stat'), 1);
  assert.equal(f.reads.get('/proc'), undefined);
  assert.equal(f.reads.get('/proc/self/mountinfo'), undefined);
  assert.equal(first[0].cpu.percent, null);
  assert.equal(first[0].disks.readBytesPerSecond, null);
  assert.equal(first[0].network.receiveBytesPerSecond, null);
  assert.equal(first[0].processes, null);
  assert.deepEqual(first[0].capacities, []);
  first[0].host.hostname = 'modified';
  assert.equal((await collector.snapshot()).host.hostname, 'fixture');
  f.advance(1899);
  await collector.snapshot();
  assert.equal(f.reads.get('/proc/stat'), 1);
  f.advance(1101);
  f.files.set('/proc/stat', 'cpu 150 0 120 800 120 0 0 10 140 0\ncpu0 150 0 120 800 120 0 0 10 140 0\n');
  f.files.set('/proc/diskstats', diskLine('sda', 106, 212, 1600, 360));
  f.files.set('/proc/net/dev', netLine('eth0', 4000, 8000));
  const [second] = await Promise.all([collector.snapshot(), collector.snapshot()]);
  assert.equal(f.reads.get('/proc/stat'), 2);
  assert.equal(second.cpu.percent, 40);
  assert.equal(second.cpu.iowaitPercent, 10);
  assert.equal(second.disks.readBytesPerSecond, 102400);
  assert.equal(second.network.receiveBytesPerSecond, 1000);
  assert.equal(second.host.cpuCount, 1);
  assert.equal(second.errors.length, 0);
  assert.doesNotThrow(() => JSON.stringify(second));
});

test('aggregate reopening after idle warms CPU/disk/network again', async t => {
  const f = fixture();
  const collector = createCollector(f);
  t.after(() => collector.dispose());
  await collector.snapshot();
  f.advance(2000);
  await collector.snapshot();
  f.advance(30_000);
  const snapshot = await collector.snapshot();
  assert.equal(snapshot.cpu.percent, null);
  assert.equal(snapshot.disks.readBytesPerSecond, null);
  assert.equal(snapshot.network.receiveBytesPerSecond, null);
});

test('network topology excludes VLAN and bond uppers, caches sysfs, retains VM leaves and degrades safely', async t => {
  const f = fixture();
  const names = ['eth0', 'eth1', 'eth0.100', 'bond0'];
  f.files.set('/proc/net/dev', names.map(name => netLine(name)).join('\n'));
  for (const [i, name] of names.entries()) {
    f.files.set(`/sys/class/net/${name}/ifindex`, String(i + 2));
    // eth1 is a renamed veth whose remote peer index collides with local eth0.
    f.files.set(`/sys/class/net/${name}/iflink`, String(['eth1', 'eth0.100'].includes(name) ? 2 : i + 2));
    f.dirs.set(`/sys/class/net/${name}`, name === 'bond0' ? ['lower_eth0', 'lower_eth1'] :
      name === 'eth0.100' ? ['lower_eth0'] : []);
  }
  const collector = createCollector(f);
  t.after(() => collector.dispose());
  const first = await collector.snapshot();
  assert.deepEqual(first.network.interfaces.map(item => item.name), ['eth0', 'eth1']);
  f.advance(2000);
  await collector.snapshot();
  assert.equal(f.reads.get('/sys/class/net/bond0'), 1);
  f.advance(60_000);
  f.files.delete('/sys/class/net/bond0/ifindex');
  const degraded = await collector.snapshot();
  assert.deepEqual(degraded.network.interfaces.map(item => item.name), ['bond0', 'eth0', 'eth1']);
  assert.equal(degraded.errors.some(item => item.section === 'network'), true);
  f.advance(60_000);
  for (const name of names) f.files.delete(`/sys/class/net/${name}/ifindex`);
  const noTopology = await collector.snapshot();
  assert.equal(noTopology.network.interfaces.length, names.length, 'all failed topology lookups keep every name-filtered NIC');
});

test('collector isolates section failures, preserves stale values and never substitutes false zeros', async t => {
  const f = fixture();
  f.files.set('/proc/meminfo', Object.assign(new Error('private path'), { code: 'EACCES' }));
  const collector = createCollector(f);
  t.after(() => collector.dispose());
  const first = await collector.snapshot();
  assert.equal(first.memory.totalBytes, null);
  assert.equal(first.errors[0].section, 'memory');
  assert.equal(JSON.stringify(first).includes('private path'), false);
  f.advance(2000);
  f.files.set('/proc/meminfo', memoryText);
  const second = await collector.snapshot();
  f.advance(2000);
  f.files.set('/proc/meminfo', 'malformed');
  f.files.set('/proc/stat', 'bad');
  const third = await collector.snapshot();
  assert.deepEqual(third.memory, second.memory);
  assert.deepEqual(third.cpu, second.cpu);
  assert.deepEqual(third.errors.map(item => item.section).sort(), ['cpu', 'memory']);
});

test('process detail shares TTL and full candidate pool across sort; disappearing/reused PID is safe', async t => {
  const f = fixture();
  const runtime = fakeRuntime();
  const collector = createCollector({ ...f, fork: runtime.fork });
  t.after(() => collector.dispose());
  f.files.set('/proc/self/mountinfo', '');
  f.dirs.set('/proc', Array.from({ length: 25 }, (_, i) => String(i + 1)));
  for (let pid = 1; pid <= 25; pid++) {
    f.files.set(`/proc/${pid}/stat`, procLine(pid));
    f.files.set(`/proc/${pid}/status`, statusText(pid === 25 ? 42 : 1000, pid));
  }
  const [first, firstMemory] = await Promise.all([collector.snapshot({ detail: true }), collector.snapshot({ detail: true, sort: 'memory' })]);
  assert.equal(first.processes.items.length, 20);
  assert.equal(firstMemory.processes.items[0].pid, 25);
  assert.equal(firstMemory.processes.items[0].user, '42');
  assert.equal(f.reads.get('/proc'), 1);
  assert.equal(first.processes.items.every(item => item.cpuPercent === null), true);
  f.advance(3000);
  f.files.set('/proc/1/stat', procLine(1, { ticks: 1000 }));
  f.files.set('/proc/2/stat', procLine(2, { ticks: 10000, starttime: 2000 }));
  f.files.delete('/proc/3/stat');
  f.files.set('/proc/4/status', Object.assign(new Error('denied'), { code: 'EACCES' }));
  const [cpu, memory] = await Promise.all([collector.snapshot({ detail: true }), collector.snapshot({ detail: true, sort: 'memory' })]);
  assert.equal(f.reads.get('/proc'), 2);
  assert.equal(cpu.processes.total, 25);
  assert.equal(cpu.processes.items[0].pid, 1);
  assert.equal(cpu.processes.items[0].cpuPercent, 300);
  assert.equal(memory.processes.items[0].pid, 25);
  assert.equal(cpu.errors.some(item => item.message.includes('permission denied')), true);
  assert.equal(cpu.processes.items.some(item => item.pid === 3 || item.pid === 4), false);
  const allKeys = Object.keys(cpu.processes.items[0]).sort();
  assert.deepEqual(allKeys, ['cpuPercent', 'name', 'pid', 'rssBytes', 'user']);
  assert.equal(f.reads.has('/proc/1/cmdline'), false);
  f.advance(2000);
  await collector.snapshot();
  assert.equal(f.reads.get('/proc'), 2);
});

test('a PID replaced between stat and status cannot mix identities in one row', async t => {
  const f = fixture();
  f.files.set('/proc/self/mountinfo', '');
  let reads = 0;
  f.files.set('/proc/1/stat', () => procLine(1, { starttime: ++reads === 1 ? 1000 : 2000 }));
  const collector = createCollector(f);
  t.after(() => collector.dispose());
  const snapshot = await collector.snapshot({ detail: true });
  assert.equal(snapshot.processes.items.some(item => item.pid === 1), false);
  assert.equal(snapshot.processes.items.some(item => item.pid === 2), true);
});

test('synchronous process path yields after at most 16 PIDs and verifies identity twice', async t => {
  const f = fixture();
  f.files.set('/proc/self/mountinfo', '');
  const names = Array.from({ length: 40 }, (_, i) => String(i + 1));
  f.dirs.set('/proc', names);
  for (const name of names) {
    f.files.set(`/proc/${name}/stat`, procLine(Number(name)));
    f.files.set(`/proc/${name}/status`, statusText());
  }
  let count = 0;
  let seenAtYield;
  const collector = createCollector({ ...f, readProcessFile: path => {
    count++;
    if (count === 1) setImmediate(() => { seenAtYield = count; });
    return f.files.get(path);
  } });
  t.after(() => collector.dispose());
  const snapshot = await collector.snapshot({ detail: true });
  assert.equal(seenAtYield, 48, '16 PIDs x stat/status/stat per event-loop batch');
  assert.equal(count, 120);
  assert.equal(snapshot.processes.items.length, 20);
});

test('detail reopening after a long idle period warms up instead of showing a historical average', async t => {
  const f = fixture();
  f.files.set('/proc/self/mountinfo', '');
  const collector = createCollector(f);
  t.after(() => collector.dispose());
  await collector.snapshot({ detail: true });
  f.advance(2000);
  f.files.set('/proc/1/stat', procLine(1, { ticks: 300 }));
  assert.equal((await collector.snapshot({ detail: true })).processes.items.find(item => item.pid === 1).cpuPercent, 100);
  f.advance(30_000);
  await collector.snapshot();
  assert.equal(f.reads.get('/proc'), 2);
  f.files.set('/proc/1/stat', procLine(1, { ticks: 3000 }));
  const [cpu, memory] = await Promise.all([
    collector.snapshot({ detail: true }), collector.snapshot({ detail: true, sort: 'memory' }),
  ]);
  assert.equal(f.reads.get('/proc'), 3);
  assert.equal(cpu.processes.items.every(item => item.cpuPercent === null), true);
  assert.equal(memory.processes.items.every(item => item.cpuPercent === null), true);
});

test('PID reuse and counter reset produce null through the public collector', async t => {
  const f = fixture();
  f.files.set('/proc/self/mountinfo', '');
  const collector = createCollector(f);
  t.after(() => collector.dispose());
  await collector.snapshot({ detail: true });
  f.advance(2000);
  f.files.set('/proc/1/stat', procLine(1, { ticks: 5000, starttime: 2000 }));
  f.files.set('/proc/2/stat', procLine(2, { ticks: 1 }));
  f.files.set('/proc/diskstats', diskLine('sda', 1, 1, 1, 1));
  f.files.set('/proc/net/dev', netLine('eth0', 1, 1));
  const snapshot = await collector.snapshot({ detail: true });
  assert.equal(snapshot.processes.items.every(item => item.cpuPercent === null), true);
  assert.equal(snapshot.disks.readBytesPerSecond, null);
  assert.equal(snapshot.network.transmitBytesPerSecond, null);
});

test('capacity manager enforces two slots, per-target single-flight, 60 s TTL and result caching', async () => {
  const r = fakeRuntime();
  const manager = createCapacityManager(r);
  manager.configure(['/one', '/two', '/three'].map(target));
  manager.refresh();
  manager.refresh();
  assert.equal(r.children.length, 2);
  assert.equal(manager.snapshot().every(item => item.status === 'loading'), true);
  r.children[0].emit('message', success);
  assert.equal(manager.snapshot()[0].status, 'ok');
  assert.equal(r.children.length, 2, 'message alone cannot free a live child slot');
  r.children[0].emit('exit', 0);
  assert.equal(r.children.length, 3);
  r.children[1].emit('message', success);
  r.children[1].emit('exit', 0);
  r.children[2].emit('message', success);
  r.children[2].emit('exit', 0);
  assert.equal(r.timers.size, 0);
  r.advance(59_999);
  manager.refresh();
  assert.equal(r.children.length, 3);
  r.advance(1);
  manager.refresh();
  assert.equal(r.children.length, 5);
  assert.equal(manager.snapshot()[0].totalBytes, 1000, 'stale values remain while loading');
  for (const child of r.children.slice(3)) child.emit('exit', 0);
  // Exit may pump /three; finish every remaining live fixture child.
  for (const child of r.children) child.emit('exit', 0);
  await manager.dispose();
  assert.equal(r.timers.size, 0);
});

test('capacity timeout SIGKILL does not reopen unexited target; late IPC is ignored', async () => {
  const r = fakeRuntime();
  const manager = createCapacityManager(r);
  manager.configure(['/slow', '/other', '/queued'].map(target));
  manager.refresh();
  r.advance(2000);
  assert.equal(manager.snapshot()[0].status, 'timeout');
  assert.deepEqual(r.children[0].signals, ['SIGKILL']);
  r.children[0].emit('message', success);
  assert.equal(manager.snapshot()[0].status, 'timeout');
  r.advance(100_000);
  manager.refresh();
  assert.equal(r.children.length, 2, 'unexited workers still occupy both slots');
  r.children[0].emit('exit', null, 'SIGKILL');
  assert.equal(r.children.length, 3);
  assert.equal(r.children[2].path, '/queued');
  const disposing = manager.dispose();
  r.advance(250);
  await disposing;
  assert.equal(r.timers.size, 0);
  for (const child of r.children) {
    assert.equal(child.listenerCount('message'), 0);
    assert.equal(child.listenerCount('exit'), 0);
    assert.equal(child.listenerCount('error'), child.unreferenced ? 1 : 0);
    if (child.unreferenced) assert.doesNotThrow(() => child.emit('error', new Error('late kill error')));
  }
  manager.refresh();
  assert.equal(r.children.length, 3);
});

test('capacity manager tolerates fork errors, invalid IPC and error-before-close', async () => {
  const r = fakeRuntime();
  let fail = true;
  const manager = createCapacityManager({ ...r, fork: (...args) => {
    if (fail) { fail = false; throw Object.assign(new Error('spawn'), { code: 'EAGAIN' }); }
    return r.fork(...args);
  } });
  manager.configure(['/spawn-failure', '/invalid', '/error'].map(target));
  manager.refresh();
  assert.equal(manager.snapshot()[0].error, 'EAGAIN');
  r.children[0].emit('message', { ok: true, totalBytes: Infinity });
  assert.equal(manager.snapshot()[1].status, 'error');
  r.children[0].emit('exit', 0);
  r.children[1].emit('error', Object.assign(new Error('spawn'), { code: 'ENOENT' }));
  r.children[1].emit('close', 1);
  assert.equal(manager.snapshot()[2].error, 'ENOENT');
  assert.equal(r.timers.size, 0);
  await manager.dispose();
  await manager.dispose();
});

test('reconcile preserves unchanged cache but remount clears values and rejects both old IPC generations', async () => {
  const r = fakeRuntime();
  const manager = createCapacityManager(r);
  const mount = '1 0 8:1 / / rw - xfs /dev/root rw\n2 1 0:31 /tenant /ceph rw - ceph mon:/tenant rw';
  const targets = text => discoverCapacityTargets(text, [{ path: '/ceph' }]);
  manager.configure(targets(mount));
  manager.refresh();
  const old = r.children[0];
  const late = old.listeners('message')[0];
  old.emit('message', success);
  const cached = manager.snapshot();
  manager.configure(targets(mount));
  manager.refresh();
  assert.deepEqual(manager.snapshot(), cached);
  assert.equal(r.children.length, 1);
  const remount = mount.replace('2 1 0:31', '42 1 0:99');
  manager.configure(targets(remount));
  manager.refresh();
  assert.equal(manager.snapshot()[0].totalBytes, undefined);
  assert.equal(manager.snapshot()[0].sampledAt, null);
  assert.deepEqual(old.signals, ['SIGKILL']);
  assert.equal(r.children.length, 1, 'old child keeps its target slot until exit');
  old.emit('message', success);
  late(success);
  assert.equal(manager.snapshot()[0].status, 'loading');
  old.emit('exit', 0);
  assert.equal(r.children.length, 2);
  assert.equal(r.children[1].expectedMount.id, '42');
  assert.equal(r.children[1].expectedMount.device, '0:99');
  r.children[1].emit('message', { ...success, totalBytes: 2000 });
  late(success);
  old.emit('message', success);
  assert.equal(manager.snapshot()[0].totalBytes, 2000);
  r.children[1].emit('exit', 0);
  await manager.dispose();
  assert.equal(r.timers.size, 0);
});

test('semantic changes and unmount preserve the Ceph anchor and error until the original semantics return', async () => {
  const r = fakeRuntime();
  const manager = createCapacityManager(r);
  const mount = '1 0 8:1 / / rw - xfs /dev/root rw\n2 1 0:31 /tenant /ceph rw - ceph mon:/tenant rw';
  const configure = text => manager.configure(discoverCapacityTargets(text, [{ path: '/ceph' }]));
  configure(mount);
  manager.refresh();
  r.children[0].emit('message', success);
  r.children[0].emit('exit', 0);
  for (const changed of [mount.split('\n')[0], '', mount.replace('mon:/tenant', 'mon:/other'),
    mount.replace('/tenant /ceph', '/other /ceph'), mount.replace('- ceph ', '- xfs ')]) {
    configure(changed);
    manager.refresh();
    const value = manager.snapshot()[0];
    assert.equal(value.fsType, 'ceph');
    assert.equal(value.status, 'error');
    assert.equal(value.totalBytes, undefined);
    assert.equal(value.sampledAt, null);
    assert.equal(r.children.length, 1, 'never probes a replacement filesystem under a Ceph label');
  }
  configure(mount.replace('2 1 0:31', '77 1 0:55'));
  manager.refresh();
  assert.equal(r.children[1].expectedMount.id, '77');
  r.children[1].emit('message', success);
  r.children[1].emit('exit', 0);
  assert.equal(manager.snapshot()[0].status, 'ok');
  await manager.dispose();
});

test('invalidated active generations keep both concurrency slots and cleared queue cannot launch hidden targets', async () => {
  const r = fakeRuntime();
  const manager = createCapacityManager(r);
  const mount = '1 0 8:1 / / rw - xfs /dev/root rw\n2 1 0:31 /t /ceph rw - ceph mon:/t rw';
  const targets = discoverCapacityTargets(mount, [{ path: '/ceph/a' }, { path: '/ceph/b' }, { path: '/ceph/queued' }]);
  manager.configure(targets);
  manager.refresh();
  const stale = r.children.map(child => child.listeners('message')[0]);
  manager.configure([target('/new'), target('/another')]);
  manager.refresh();
  assert.equal(r.children.length, 2);
  for (const callback of stale) callback(success);
  assert.equal(manager.snapshot().slice(0, 3).every(item => item.status === 'error' && item.totalBytes === undefined), true);
  r.children[0].emit('exit', 0);
  assert.equal(r.children[2].path, '/new');
  r.children[1].emit('exit', 0);
  assert.equal(r.children[3].path, '/another');
  assert.equal(r.children.some(child => child.path.endsWith('/queued')), false);
  for (const child of r.children.slice(2)) child.emit('exit', 0);
  await manager.dispose();
  assert.equal(r.timers.size, 0);
});

test('TTL reconciliation preserves FIFO fairness when a full target rotation takes longer than the TTL', async () => {
  const r = fakeRuntime();
  const finishTimers = new Set();
  const manager = createCapacityManager({ ...r, capacityIntervalMs: 1000, capacityTimeoutMs: 2000,
    fork(...args) {
      const child = r.fork(...args);
      const timer = r.setTimeout(() => {
        finishTimers.delete(timer);
        child.emit('message', success);
        child.emit('exit', 0);
      }, 1500);
      finishTimers.add(timer);
      return child;
    },
  });
  const targets = Array.from({ length: 8 }, (_, i) => target(`/p${i}`));
  manager.configure(targets);
  manager.refresh();
  for (let time = 500; time <= 10_000; time += 500) {
    r.advance(500);
    if (time % 1000 === 0) { manager.configure(targets); manager.refresh(); }
  }
  assert.deepEqual(r.children.slice(0, 8).map(child => child.path), targets.map(item => item.path),
    'already queued targets get a turn before expired early targets are retried');
  assert.equal(new Set(r.children.map(child => child.path)).size, 8);
  assert.ok(r.children.every(child => child.signals.length === 0), 'workers finish before timeout');
  const cleanup = manager.dispose();
  for (const child of r.children) child.emit('exit', 0);
  await cleanup;
  for (const timer of finishTimers) r.clearTimeout(timer);
  assert.equal(r.timers.size, 0);
});

test('retained mount anchors have a fixed bound and are never evicted into unsafe re-anchoring', async () => {
  const manager = createCapacityManager(fakeRuntime());
  const mount = '1 0 8:1 / / rw - xfs /dev/root rw\n2 1 0:31 /t /ceph rw - ceph mon:/t rw';
  manager.configure(discoverCapacityTargets(mount, [{ path: '/ceph' }]));
  for (let i = 0; i < 255; i++) assert.equal(manager.configure([target(`/churn-${i}`)]), null);
  assert.equal(manager.configure([target('/overflow')]), 'CAPACITY_TARGET_LIMIT');
  assert.equal(manager.snapshot().length, 256);
  assert.equal(manager.snapshot().some(item => item.path === '/overflow'), false);
  manager.configure(discoverCapacityTargets(mount.replace('- ceph mon:/t', '- xfs /dev/local'), [{ path: '/ceph' }]));
  assert.equal(manager.snapshot()[0].fsType, 'ceph');
  assert.equal(manager.snapshot()[0].error, 'MOUNT_CHANGED');
  await manager.dispose();
});

test('capacity never blocks a snapshot and dispose cancels worker IPC/timers with bounded cleanup', async () => {
  const f = fixture();
  const r = fakeRuntime();
  const collector = createCollector({ ...f, fork: r.fork, setTimeout: r.setTimeout, clearTimeout: r.clearTimeout });
  const snapshot = await collector.snapshot({ detail: true });
  assert.equal(snapshot.capacities.length, 5);
  assert.equal(snapshot.capacities.every(item => item.status === 'loading'), true);
  assert.equal(r.children.length, 2);
  const cleanup = collector.dispose();
  assert.equal(r.children[0].connected, false);
  r.advance(250);
  await cleanup;
  assert.equal(r.timers.size, 0);
  assert.equal(r.children.length, 2, 'queued targets do not start during cleanup');
  assert.equal(r.children.every(child => child.unreferenced), true);
  assert.equal(r.children.every(child => child.eventNames().length === 1 && child.eventNames()[0] === 'error'), true);
  for (const child of r.children) assert.doesNotThrow(() => child.emit('error', new Error('late error')));
  await assert.rejects(collector.snapshot(), /disposed/);
});

test('pending mount discovery never blocks snapshot or spawns after disposal', async () => {
  const f = fixture();
  const r = fakeRuntime();
  let release;
  f.files.set('/proc/self/mountinfo', () => new Promise(resolve => { release = resolve; }));
  const collector = createCollector({ ...f, fork: r.fork, setTimeout: r.setTimeout, clearTimeout: r.clearTimeout });
  const value = await collector.snapshot({ detail: true });
  assert.deepEqual(value.capacities, []);
  assert.equal(r.children.length, 0);
  const cleanup = collector.dispose();
  r.advance(250);
  await cleanup;
  release(mountText);
  await nextTurn();
  assert.equal(r.children.length, 0);
  assert.equal(r.timers.size, 0);
});

test('explicit capacity override survives unavailable mountinfo with honest unknown scope', async () => {
  const f = fixture();
  const r = fakeRuntime();
  f.files.set('/proc/self/mountinfo', Object.assign(new Error('denied'), { code: 'EACCES' }));
  const collector = createCollector({ ...f, fork: r.fork, setTimeout: r.setTimeout, clearTimeout: r.clearTimeout,
    capacityTargets: [{ path: '/chosen', label: 'Chosen' }] });
  const value = await collector.snapshot({ detail: true });
  assert.equal(value.capacities[0].path, '/chosen');
  assert.equal(value.capacities[0].scope, 'mount');
  assert.equal(value.capacities[0].fsType, 'unknown');
  assert.equal(value.errors.some(item => item.section === 'capacities'), true);
  r.children[0].emit('exit', 0);
  await collector.dispose();
  assert.equal(r.timers.size, 0);
});

test('capacity TTL re-reads mountinfo only on detail demand and restores a same-semantic new mount ID', async () => {
  const f = fixture();
  const r = fakeRuntime();
  const collector = createCollector({ ...f, fork: r.fork, setTimeout: r.setTimeout, clearTimeout: r.clearTimeout,
    capacityIntervalMs: 1000, capacityTargets: [{ path: '/cluster/team space' }] });
  await collector.snapshot({ detail: true });
  r.children[0].emit('message', success);
  r.children[0].emit('exit', 0);
  f.advance(999);
  const cached = await collector.snapshot({ detail: true });
  assert.equal(cached.capacities[0].totalBytes, 1000);
  assert.equal(f.reads.get('/proc/self/mountinfo'), 1);
  f.advance(1);
  await collector.snapshot();
  assert.equal(f.reads.get('/proc/self/mountinfo'), 1, 'no detail means no discovery work');
  f.files.set('/proc/self/mountinfo', mountText.replace('3 1 0:31', '77 1 0:31'));
  await Promise.all(Array.from({ length: 4 }, () => collector.snapshot({ detail: true })));
  assert.equal(f.reads.get('/proc/self/mountinfo'), 2, 'one discovery flight serves concurrent detail callers');
  assert.equal(r.children[1].expectedMount.id, '77');
  assert.equal((await collector.snapshot({ detail: true })).capacities[0].totalBytes, undefined);
  r.children[1].emit('message', { ...success, totalBytes: 2000 });
  r.children[1].emit('exit', 0);
  assert.equal((await collector.snapshot({ detail: true })).capacities[0].totalBytes, 2000);
  f.advance(1000);
  f.files.set('/proc/self/mountinfo', Object.assign(new Error('denied'), { code: 'EACCES' }));
  const failed = await collector.snapshot({ detail: true });
  assert.equal(failed.capacities[0].totalBytes, 2000, 'unreadable mountinfo does not discard a verified cache/anchor');
  assert.equal(r.children[2].expectedMount.id, '77');
  assert.ok(failed.errors.some(item => item.section === 'capacities'));
  r.children[2].emit('exit', 0);
  await collector.dispose();
  assert.equal(r.timers.size, 0);
});

test('automatic discovery retries after an empty initial mount table and later retains a missing Ceph error', async () => {
  const f = fixture();
  const r = fakeRuntime();
  f.files.set('/proc/self/mountinfo', '');
  const collector = createCollector({ ...f, fork: r.fork, setTimeout: r.setTimeout, clearTimeout: r.clearTimeout,
    capacityIntervalMs: 1000 });
  assert.deepEqual((await collector.snapshot({ detail: true })).capacities, []);
  assert.equal(r.children.length, 0);
  f.advance(1000);
  const original = '1 0 8:1 / / rw - xfs /dev/root rw\n2 1 0:31 /t /ceph rw - ceph mon:/t rw';
  f.files.set('/proc/self/mountinfo', original);
  await collector.snapshot({ detail: true });
  assert.equal(r.children.length, 2);
  for (const child of r.children) { child.emit('message', success); child.emit('exit', 0); }
  f.advance(1000);
  f.files.set('/proc/self/mountinfo', original.split('\n')[0]);
  const disappeared = await collector.snapshot({ detail: true });
  const ceph = disappeared.capacities.find(item => item.path === '/ceph');
  assert.equal(ceph.error, 'UNMOUNTED');
  assert.equal(ceph.totalBytes, undefined);
  assert.equal(ceph.fsType, 'ceph');
  assert.equal(r.children.length, 3);
  assert.equal(r.children[2].path, '/');
  r.children[2].emit('exit', 0);
  await collector.dispose();
});

test('automatic discovery retries after a failed first mountinfo read without probing unknown targets', async () => {
  const f = fixture();
  const r = fakeRuntime();
  f.files.set('/proc/self/mountinfo', Object.assign(new Error('denied'), { code: 'EACCES' }));
  const collector = createCollector({ ...f, fork: r.fork, setTimeout: r.setTimeout, clearTimeout: r.clearTimeout,
    capacityIntervalMs: 1000 });
  const failed = await collector.snapshot({ detail: true });
  assert.deepEqual(failed.capacities, []);
  assert.ok(failed.errors.some(item => item.section === 'capacities'));
  assert.equal(r.children.length, 0);
  f.advance(1000);
  f.files.set('/proc/self/mountinfo', mountText.split('\n')[0]);
  const recovered = await collector.snapshot({ detail: true });
  assert.equal(recovered.capacities[0].fsType, 'xfs');
  assert.equal(recovered.errors.some(item => item.section === 'capacities'), false);
  assert.equal(r.children[0].expectedMount.id, '1');
  r.children[0].emit('exit', 0);
  await collector.dispose();
});

test('a first mountinfo failure recovers unknown override metadata and invalidates its in-flight IPC', async () => {
  const f = fixture();
  const r = fakeRuntime();
  f.files.set('/proc/self/mountinfo', Object.assign(new Error('denied'), { code: 'EACCES' }));
  const collector = createCollector({ ...f, fork: r.fork, setTimeout: r.setTimeout, clearTimeout: r.clearTimeout,
    capacityIntervalMs: 1000, capacityTargets: [{ path: '/cluster/team space', label: 'Chosen' }] });
  assert.equal((await collector.snapshot({ detail: true })).capacities[0].fsType, 'unknown');
  assert.equal(r.children[0].expectedMount, null);
  f.advance(1000);
  f.files.set('/proc/self/mountinfo', mountText);
  const value = await collector.snapshot({ detail: true });
  assert.equal(value.capacities[0].fsType, 'ceph');
  assert.equal(value.capacities[0].label, 'Chosen');
  assert.equal(value.errors.some(item => item.section === 'capacities'), false);
  r.children[0].emit('message', success);
  assert.equal((await collector.snapshot({ detail: true })).capacities[0].totalBytes, undefined);
  r.children[0].emit('exit', 0);
  assert.equal(r.children[1].expectedMount.id, '3');
  r.children[1].emit('message', success);
  r.children[1].emit('exit', 0);
  assert.equal((await collector.snapshot({ detail: true })).capacities[0].status, 'ok');
  await collector.dispose();
});

test('pending TTL mountinfo refresh neither blocks snapshots nor spawns after dispose on resolve or rejection', async () => {
  for (const rejectRead of [false, true]) {
    const f = fixture();
    const r = fakeRuntime();
    const collector = createCollector({ ...f, fork: r.fork, setTimeout: r.setTimeout, clearTimeout: r.clearTimeout,
      capacityIntervalMs: 1000, capacityTargets: [{ path: '/data' }] });
    await collector.snapshot({ detail: true });
    r.children[0].emit('message', success);
    r.children[0].emit('exit', 0);
    f.advance(1000);
    let release;
    f.files.set('/proc/self/mountinfo', () => new Promise((resolve, reject) => { release = rejectRead ? reject : resolve; }));
    const values = await Promise.all(Array.from({ length: 5 }, () => collector.snapshot({ detail: true })));
    assert.equal(values.every(value => value.capacities[0].totalBytes === 1000), true);
    assert.equal(f.reads.get('/proc/self/mountinfo'), 2);
    assert.equal(r.children.length, 1, 'no stale-identity worker starts while discovery is pending');
    const cleanup = collector.dispose();
    r.advance(250);
    await cleanup;
    release(rejectRead ? Object.assign(new Error('late denial'), { code: 'EACCES' }) : mountText);
    await nextTurn();
    assert.equal(r.children.length, 1);
    assert.equal(r.timers.size, 0);
  }
});

test('collector reports bounded-target overflow without evicting prior safety anchors', async () => {
  const f = fixture();
  const r = fakeRuntime();
  const rows = ['1 0 8:1 / / rw - xfs /dev/root rw'];
  for (let i = 0; i < 260; i++) rows.push(`${i + 2} 1 9:${i} / /target-${i} rw - xfs /dev/disk-${i} rw`);
  f.files.set('/proc/self/mountinfo', rows.join('\n'));
  const collector = createCollector({ ...f, fork: r.fork, setTimeout: r.setTimeout, clearTimeout: r.clearTimeout });
  const value = await collector.snapshot({ detail: true });
  assert.equal(value.capacities.length, 256);
  assert.ok(value.errors.some(item => item.section === 'capacities' && item.message.includes('CAPACITY_TARGET_LIMIT')));
  const cleanup = collector.dispose();
  r.advance(250);
  await cleanup;
  assert.equal(r.timers.size, 0);
});

test('disposal aborts an in-flight local read and remains idempotent', async () => {
  const f = fixture();
  const original = f.fs.readFile;
  let signal;
  f.fs.readFile = (path, options) => path !== '/proc/stat' ? original(path, options) : new Promise((resolve, reject) => {
    signal = options.signal;
    signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { code: 'ABORT_ERR' })), { once: true });
  });
  const collector = createCollector(f);
  const request = collector.snapshot();
  const rejection = assert.rejects(request, /disposed/);
  await nextTurn();
  const first = collector.dispose();
  assert.equal(collector.dispose(), first);
  await first;
  await rejection;
  assert.equal(signal.aborted, true);
});

test('cold process view scans twice so the first detail response already has process CPU', async t => {
  const f = fixture();
  const runtime = fakeRuntime();
  let ticks = 100;
  f.files.set('/proc/1/stat', () => procLine(1, { ticks: (ticks += 50) }));
  f.dirs.set('/proc', ['1']);
  const timers = [];
  const collector = createCollector({ ...f, fork: runtime.fork, processWarmupMs: 500,
    setTimeout(callback, delay) { timers.push(delay); f.advance(delay); queueMicrotask(callback); return timers.length; },
    clearTimeout() {} });
  t.after(() => collector.dispose());
  f.files.set('/proc/self/mountinfo', '');
  const first = await collector.snapshot({ detail: true });
  assert.ok(timers.includes(500), 'cold start waited for the warmup interval');
  assert.equal(typeof first.processes.items[0].cpuPercent, 'number');
  timers.length = 0;
  f.advance(2_000);
  await collector.snapshot({ detail: true });
  assert.equal(timers.includes(500), false, 'warm view does not wait again');
});

test('single-process detail returns verbatim argv, parent and runtime facts, and detects PID reuse', async t => {
  const f = fixture();
  const runtime = fakeRuntime();
  f.files.set('/proc/self/mountinfo', '');
  f.files.set('/proc/stat', 'cpu 100 0 100 700 100 0 0 0 50 0\ncpu0 100 0 100 700 100 0 0 0 50 0\nbtime 1700000000\n');
  f.files.set('/proc/7/status', `${statusText(1000, 64)}VmSwap:\t 8 kB\n`);
  f.files.set('/proc/7/cmdline', Buffer.from('python3\0train.py\0--token=abc\0'));
  f.files.set('/proc/1/stat', procLine(1, { name: 'bash' }));
  f.fs.readlink = async (path) => {
    if (path === '/proc/7/cwd') return '/work/project';
    throw Object.assign(new Error('denied'), { code: 'EACCES' });
  };
  // Parent PID lives in stat field 4; procLine writes 0 there, so point it at PID 1.
  f.files.set('/proc/7/stat', procLine(7, { name: 'python3', ticks: 250, starttime: 500 }).replace(/\) S 0 /, ') S 1 '));
  const collector = createCollector({ ...f, fork: runtime.fork });
  t.after(() => collector.dispose());
  const detail = (await collector.snapshot({ detail: true, pid: 7 })).processDetail;
  assert.equal(detail.name, 'python3');
  assert.deepEqual(detail.command, ['python3', 'train.py', '--token=abc']);
  assert.equal(detail.cwd, '/work/project');
  assert.equal(detail.ppid, 1);
  assert.equal(detail.parentName, 'bash');
  assert.equal(detail.user, 'reader');
  assert.equal(detail.cpuTimeSeconds, 2.5);
  assert.equal(detail.startedAt, (1_700_000_000 + 5) * 1000);
  assert.equal(detail.swapBytes, 8192);
  // A process owned by someone else keeps its other fields but reports the directory as denied.
  f.files.set('/proc/8/stat', procLine(8, { name: 'sshd' }));
  f.files.set('/proc/8/status', statusText(0, 4));
  f.files.set('/proc/8/cmdline', Buffer.from(''));
  const other = (await collector.snapshot({ detail: true, pid: 8 })).processDetail;
  assert.equal(other.cwd, null);
  assert.equal(other.cwdError, 'denied');
  assert.deepEqual(other.command, []);
  // starttime changing between the two stat reads means the PID was reused mid-read.
  let reads = 0;
  f.files.set('/proc/9/stat', () => procLine(9, { starttime: reads++ === 0 ? 10 : 20 }));
  f.files.set('/proc/9/status', statusText());
  f.files.set('/proc/9/cmdline', Buffer.from('a\0'));
  assert.deepEqual((await collector.snapshot({ detail: true, pid: 9 })).processDetail, { pid: 9, error: 'exited' });
  assert.deepEqual((await collector.snapshot({ detail: true, pid: 404 })).processDetail, { pid: 404, error: 'exited' });
  // Without detail no process detail is ever read.
  assert.equal('processDetail' in await collector.snapshot({ detail: false, pid: 7 }), false);
});

test('exact disk includes override stacked, loop and partition filters without adding lower devices', async t => {
  for (const requested of [['dm-0'], ['dm-0', 'sda', 'sda1', 'loop0', 'md0']]) {
    const f = fixture();
    f.files.set('/proc/diskstats', ['sda', 'sda1', 'dm-0', 'md0', 'loop0'].map(name => diskLine(name)).join('\n'));
    f.dirs.set('/sys/block', Object.assign(new Error('no sysfs'), { code: 'EACCES' }));
    const collector = createCollector({ ...f, diskDevices: requested, diskExcludeDevices: ['md0'] });
    t.after(() => collector.dispose());
    const first = await collector.snapshot();
    const expected = requested.filter(name => name !== 'md0').sort();
    assert.deepEqual(first.disks.devices.map(item => item.name), expected);
    assert.equal(f.reads.has('/sys/block'), false, 'explicit disk selection is independent of sysfs');
    f.advance(2000);
    f.files.set('/proc/diskstats', ['sda', 'sda1', 'dm-0', 'md0', 'loop0'].map(name => diskLine(name, 104, 208, 1200)).join('\n'));
    const second = await collector.snapshot();
    assert.equal(second.disks.readBytesPerSecond, 51200 * expected.length);
    assert.equal(second.errors.some(item => item.section === 'disks'), false);
  }
});

test('exact network includes override names and topology while exclusions win', async t => {
  for (const requested of [['bond0'], ['bond0', 'eth0', 'eth0.100', 'lo', 'veth123', 'docker0']]) {
    const f = fixture();
    const names = ['bond0', 'eth0', 'eth0.100', 'lo', 'veth123', 'docker0'];
    f.files.set('/proc/net/dev', names.map(name => netLine(name)).join('\n'));
    f.dirs.set('/sys/class/net/bond0', ['lower_eth0']);
    f.files.set('/sys/class/net/bond0/ifindex', '3');
    f.files.set('/sys/class/net/bond0/iflink', '3');
    const collector = createCollector({ ...f, networkInterfaces: requested, networkExcludeInterfaces: ['docker0'] });
    t.after(() => collector.dispose());
    const expected = requested.filter(name => name !== 'docker0').sort();
    assert.deepEqual((await collector.snapshot()).network.interfaces.map(item => item.name), expected);
    f.advance(2000);
    f.files.set('/proc/net/dev', names.map(name => netLine(name, 2000, 4000)).join('\n'));
    const second = await collector.snapshot();
    assert.equal(second.network.receiveBytesPerSecond, 500 * expected.length);
    assert.equal(second.errors.some(item => item.section === 'network'), false);
    assert.equal([...f.reads.keys()].some(path => path.startsWith('/sys/class/net/')), false);
  }
});

test('empty selectors preserve defaults and exclusions apply to automatic names before topology', async t => {
  const f = fixture();
  f.files.set('/proc/diskstats', ['sda', 'sdb', 'loop0', 'dm-0'].map(name => diskLine(name)).join('\n'));
  f.dirs.set('/sys/block', ['sda', 'sdb', 'loop0', 'dm-0']);
  f.files.set('/proc/net/dev', ['eth0', 'eth1', 'bond0', 'lo'].map(name => netLine(name)).join('\n'));
  for (const name of ['eth1', 'bond0']) {
    f.files.set(`/sys/class/net/${name}/ifindex`, '3');
    f.files.set(`/sys/class/net/${name}/iflink`, '3');
    f.dirs.set(`/sys/class/net/${name}`, name === 'bond0' ? ['lower_eth0'] : []);
  }
  const collector = createCollector({ ...f, diskDevices: [], diskExcludeDevices: ['sda'],
    networkInterfaces: [], networkExcludeInterfaces: ['eth0'] });
  t.after(() => collector.dispose());
  const value = await collector.snapshot();
  assert.deepEqual(value.disks.devices.map(item => item.name), ['sdb']);
  assert.deepEqual(value.network.interfaces.map(item => item.name), ['bond0', 'eth1']);
  assert.equal(value.host.scope, 'system-visible');
});

test('missing requested names are unknown rows and section errors, including after disappearing', async t => {
  const f = fixture();
  const collector = createCollector({ ...f, diskDevices: ['sda', 'missing', 'excluded'], diskExcludeDevices: ['excluded'],
    networkInterfaces: ['eth0', 'missing', 'excluded'], networkExcludeInterfaces: ['excluded'] });
  t.after(() => collector.dispose());
  await collector.snapshot();
  f.advance(2000);
  const second = await collector.snapshot();
  for (const [section, key] of [['disks', 'devices'], ['network', 'interfaces']]) {
    const missing = second[section][key].find(item => item.name === 'missing');
    assert.ok(missing);
    assert.equal(Object.entries(missing).filter(([field]) => field !== 'name').every(([, value]) => value === null), true);
    assert.equal(second.errors.some(item => item.section === section && item.message.startsWith('1 requested')), true);
    assert.equal(second[section][key].some(item => item.name === 'excluded'), false);
  }
  assert.equal(second.disks.devices[0].name, 'missing');
  assert.equal(second.disks.devices.find(item => item.name === 'sda').readBytesPerSecond, 0);
  assert.equal(second.disks.readBytesPerSecond, null, 'missing requested device prevents false idle total');
  assert.equal(second.network.receiveBytesPerSecond, null);
  f.advance(2000);
  f.files.set('/proc/diskstats', '');
  f.files.set('/proc/net/dev', '');
  const disappeared = await collector.snapshot();
  assert.equal(disappeared.disks.devices.find(item => item.name === 'sda').readBytesPerSecond, null);
  assert.equal(disappeared.network.interfaces.find(item => item.name === 'eth0').receiveBytesPerSecond, null);
  assert.equal(disappeared.errors.filter(item => item.message.startsWith('2 requested')).length, 2);
  f.advance(2000);
  f.files.set('/proc/diskstats', diskLine('sda'));
  f.files.set('/proc/net/dev', netLine('eth0'));
  const recovered = await collector.snapshot();
  assert.equal(recovered.disks.devices.find(item => item.name === 'sda').readBytesPerSecond, null, 'reappearing device needs a new baseline');
});

test('missing sysfs and denied proc files degrade only their sections, never into successful idle', async t => {
  const f = fixture();
  f.dirs.set('/sys/block', Object.assign(new Error('no sysfs'), { code: 'ENOENT' }));
  f.files.delete('/sys/class/net/eth0/ifindex');
  const collector = createCollector(f);
  t.after(() => collector.dispose());
  await collector.snapshot();
  f.advance(2000);
  const value = await collector.snapshot();
  assert.equal(value.disks.readBytesPerSecond, null);
  assert.equal(value.memory.totalBytes, 1024000);
  assert.equal(value.host.scope, 'system-visible');
  assert.equal(value.network.interfaces[0].receiveBytesPerSecond, 0, 'proc-only NIC counters remain usable');
  assert.deepEqual(value.errors.map(item => item.section).sort(), ['disks', 'network']);

  const denied = fixture();
  for (const path of ['/proc/stat', '/proc/diskstats', '/proc/net/dev']) {
    denied.files.set(path, Object.assign(new Error('private denial'), { code: 'EACCES' }));
  }
  const unavailable = createCollector({ ...denied, diskDevices: ['sda'], networkInterfaces: ['lo'] });
  t.after(() => unavailable.dispose());
  const snapshot = await unavailable.snapshot();
  assert.equal(snapshot.disks.devices[0].readBytesPerSecond, null);
  assert.equal(snapshot.network.interfaces[0].receiveBytesPerSecond, null);
  assert.equal(snapshot.memory.totalBytes, 1024000);
  assert.deepEqual(snapshot.errors.map(item => item.section).sort(), ['cpu', 'disks', 'network']);
  assert.equal(snapshot.host.scope, 'system-visible');
  assert.equal(JSON.stringify(snapshot).includes('private denial'), false);
});

test('denied auxv keeps process CPU unknown and uses status RSS without affecting aggregate sections', async t => {
  const f = fixture();
  f.files.set('/proc/self/mountinfo', '');
  f.files.set('/proc/self/auxv', Object.assign(new Error('restricted auxv'), { code: 'EACCES' }));
  f.files.set('/proc/2/status', 'Uid: 1000 1000 1000 1000\n');
  const collector = createCollector(f);
  t.after(() => collector.dispose());
  await collector.snapshot({ detail: true });
  f.advance(2000);
  const value = await collector.snapshot({ detail: true });
  assert.equal(value.processes.items.find(item => item.pid === 1).rssBytes, 10240);
  assert.equal(value.processes.items.find(item => item.pid === 2).rssBytes, null);
  assert.equal(value.processes.items.every(item => item.cpuPercent === null), true);
  assert.ok(value.errors.some(item => item.section === 'processes' && item.message.includes('EACCES')));
  assert.equal(value.errors.some(item => item.section !== 'processes'), false);
  assert.equal(value.disks.readBytesPerSecond, 0);
  assert.equal(value.memory.totalBytes, 1024000);
});

test('selector direct-call validation requires bounded exact arrays, including empty capacity targets', () => {
  for (const key of ['diskDevices', 'diskExcludeDevices', 'networkInterfaces', 'networkExcludeInterfaces',
    'capacityFsTypes', 'capacityExcludeFsTypes']) {
    for (const value of [null, '', {}, [''], ['../name'], ['with space'], Array(65).fill('name')]) {
      assert.throws(() => createCollector({ [key]: value }), TypeError, key);
    }
  }
  for (const capacityTargets of ['', { length: 0 }, Array(65).fill({ path: '/' })]) {
    assert.throws(() => createCollector({ capacityTargets }), TypeError);
  }
});

test('collector forwards capacity FS discovery selectors and explicit targets bypass them', async () => {
  for (const capacityTargets of [[], [{ path: '/chosen' }]]) {
    const f = fixture();
    const r = fakeRuntime();
    f.files.set('/proc/self/mountinfo', '1 0 0:1 / / rw - overlay overlay rw\n2 1 0:2 / /chosen rw - nfs server:/chosen rw');
    const collector = createCollector({ ...f, fork: r.fork, setTimeout: r.setTimeout, clearTimeout: r.clearTimeout,
      capacityTargets, capacityFsTypes: ['overlay', 'nfs'], capacityExcludeFsTypes: ['nfs'] });
    const value = await collector.snapshot({ detail: true });
    assert.deepEqual(value.capacities.map(item => item.path), capacityTargets.length ? ['/chosen'] : ['/']);
    assert.equal(value.capacities[0].scope, 'mount');
    r.children[0].emit('exit', 0);
    await collector.dispose();
  }
});
