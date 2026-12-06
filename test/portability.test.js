import test from 'node:test';
import assert from 'node:assert/strict';
import { CAPACITY_MOUNT, discoverCapacityTargets, exactNames, parseAuxv } from '../host/linux.js';

const root = (fsType = 'overlay') => `1 0 0:1 / / rw - ${fsType} root rw`;
const mount = (id, path, fsType, device = `0:${id}`, source = 'storage', subtree = '/') =>
  `${id} 1 ${device} ${subtree} ${path} rw - ${fsType} ${source} rw`;

test('generic discovery includes overlay/tmpfs root and varied local, network and FUSE storage', () => {
  const rows = [root(), mount(2, '/vol/zfs', 'zfs'), mount(3, '/vol/old', 'ext2'),
    mount(4, '/vol/journal', 'ext3'), mount(5, '/vol/flash', 'f2fs'),
    mount(6, '/remote/nfs', 'nfs'), mount(7, '/remote/nfs4', 'nfs4'),
    mount(8, '/remote/windows', 'cifs'), mount(9, '/remote/cluster', 'ceph'),
    mount(10, '/remote/ceph-client', 'fuse.ceph'), mount(11, '/remote/dop', 'fuse.dop-fuse'),
    mount(12, '/remote/ssh', 'fuse.sshfs'), mount(13, '/storage/unknown', 'futurefs'),
    mount(14, '/vol/local', 'xfs'), mount(15, '/generic-fuse', 'fuse')];
  const values = discoverCapacityTargets(rows.join('\n'));
  assert.equal(values.length, rows.length);
  assert.deepEqual(values.find(value => value.path === '/'), {
    path: '/', fsType: 'overlay', scope: 'mount', labelKey: 'system',
  });
  for (const value of values) {
    const local = ['zfs', 'ext2', 'ext3', 'f2fs', 'xfs'].includes(value.fsType);
    assert.equal(value.scope, local ? 'filesystem' : 'mount', value.fsType);
    assert.equal(value.labelKey === 'ceph', ['ceph', 'fuse.ceph'].includes(value.fsType));
    assert.equal(value.scope.includes('quota'), false);
    assert.ok(value[CAPACITY_MOUNT]);
  }
  for (const fsType of ['tmpfs', 'overlay', 'ceph']) {
    const [value] = discoverCapacityTargets(root(fsType));
    assert.equal(value.fsType, fsType);
    assert.equal(value.labelKey, 'system');
    assert.equal(value.scope, 'mount');
  }
});

test('auto selection excludes kernel/pseudo/non-root transient filesystems without excluding their storage descendants', () => {
  const excluded = ['tmpfs', 'devtmpfs', 'ramfs', 'overlay', 'aufs', 'proc', 'sysfs', 'cgroup', 'cgroup2',
    'securityfs', 'selinuxfs', 'debugfs', 'tracefs', 'configfs', 'pstore', 'efivarfs', 'bpf', 'resctrl',
    'devpts', 'fusectl', 'mqueue', 'hugetlbfs', 'rpc_pipefs', 'binfmt_misc', 'autofs', 'nsfs', 'fuse.lxcfs'];
  const text = [root('ext4'), ...excluded.map((type, i) => mount(i + 2, `/pseudo/${type}`, type)),
    '99 2 0:99 / /pseudo/tmpfs/storage rw - nfs server:/export rw'].join('\n');
  assert.deepEqual(discoverCapacityTargets(text).map(value => value.path), ['/', '/pseudo/tmpfs/storage']);
  assert.deepEqual(discoverCapacityTargets(text, undefined, { capacityFsTypes: ['proc', 'tmpfs'] }), []);
  const explicit = discoverCapacityTargets(text, [{ path: '/pseudo/proc' }], {
    capacityFsTypes: ['zfs'], capacityExcludeFsTypes: ['proc'],
  });
  assert.equal(explicit[0].fsType, 'proc', 'explicit paths retain their audited bypass');
  assert.equal(explicit[0].scope, 'mount');
});

test('desktop image and session FUSE mounts are opt-in while pseudo filesystems stay filtered', () => {
  const hidden = [['/snap/core/1', 'squashfs'], ['/images/root', 'erofs'], ['/images/small', 'cramfs'],
    ['/media/cdrom', 'iso9660'], ['/media/dvd', 'udf'], ['/run/user/1000/gvfs', 'fuse.gvfsd-fuse'],
    ['/run/user/1000/doc', 'fuse.portal'], ['/run/user/2000/doc', 'fuse.xdg-document-portal'],
    ['/snap/session/1', 'fuse.snapfuse']];
  const text = [root('ext4'), ...hidden.map(([path, type], i) => mount(i + 2, path, type)),
    mount(20, '/proc', 'proc'), mount(21, '/var/tmp', 'tmpfs'), mount(22, '/remote', 'nfs4')].join('\n');
  assert.deepEqual(discoverCapacityTargets(text).map(item => item.path), ['/', '/remote']);
  for (const [path, fsType] of hidden) {
    assert.deepEqual(discoverCapacityTargets(text, undefined, { capacityFsTypes: [fsType] }).map(item => item.path), [path]);
    assert.deepEqual(discoverCapacityTargets(text, undefined, { capacityFsTypes: [fsType], capacityExcludeFsTypes: [fsType] }), []);
    assert.equal(discoverCapacityTargets(text, [{ path }], { capacityExcludeFsTypes: [fsType] })[0].fsType, fsType);
  }
  assert.deepEqual(discoverCapacityTargets(text, undefined, { capacityFsTypes: ['proc', 'tmpfs'] }), []);
  // A read-only live-system root must not lose its only root capacity entry.
  assert.equal(discoverCapacityTargets(root('squashfs'))[0].path, '/');
});

test('FS type selectors are exact, [] is automatic, and exclusions win only for discovery', () => {
  const text = [root(), mount(2, '/z', 'zfs'), mount(3, '/n', 'nfs'), mount(4, '/n4', 'nfs4'),
    mount(5, '/f', 'fuse.sshfs')].join('\n');
  assert.deepEqual(discoverCapacityTargets(text, undefined, { capacityFsTypes: [], capacityExcludeFsTypes: [] }),
    discoverCapacityTargets(text));
  assert.deepEqual(discoverCapacityTargets(text, undefined, { capacityFsTypes: ['nfs'] }).map(value => value.path), ['/n']);
  assert.deepEqual(discoverCapacityTargets(text, undefined, {
    capacityFsTypes: ['nfs', 'zfs'], capacityExcludeFsTypes: ['nfs'],
  }).map(value => value.path), ['/z']);
  assert.equal(discoverCapacityTargets(text, undefined, { capacityFsTypes: ['fuse.*'] }).length, 0);
  assert.equal(discoverCapacityTargets(text, undefined, { capacityExcludeFsTypes: ['overlay'] }).some(value => value.path === '/'), false);
  assert.equal(discoverCapacityTargets(text, [{ path: '/z' }], { capacityExcludeFsTypes: ['zfs'] })[0].fsType, 'zfs');
});

test('mount metadata does not invent data/Ceph labels and remote mounts are not incorrectly collapsed', () => {
  const text = [root('xfs'), mount(2, '/data', 'ext4', '8:2'), mount(3, '/local-bind', 'ext4', '8:2'),
    mount(4, '/some\\040odd\\134name', 'fuse.dop-fuse'),
    mount(5, '/remote/one', 'nfs', '0:80', 'server:/one'),
    mount(6, '/remote/two', 'nfs', '0:80', 'server:/two'),
    mount(7, '/unknown/one', 'newfs', '0:90'), mount(8, '/unknown/two', 'newfs', '0:90')].join('\n');
  const values = discoverCapacityTargets(text);
  assert.equal(values.some(value => value.path === '/local-bind'), false);
  assert.equal(values.find(value => value.path === '/data').labelKey, undefined);
  assert.equal(values.find(value => value.fsType === 'fuse.dop-fuse').labelKey, undefined);
  assert.equal(values.find(value => value.fsType === 'fuse.dop-fuse').path, '/some odd\\name');
  assert.equal(values.filter(value => value.fsType === 'nfs').length, 2);
  assert.equal(values.filter(value => value.fsType === 'newfs').length, 2);
  assert.deepEqual(discoverCapacityTargets(text, [{ path: '/data/work', label: '  project α  ' }]), [
    { path: '/data/work', fsType: 'ext4', scope: 'filesystem', label: 'project α' },
  ]);
});

test('direct selectors reject invalid/unbounded arrays without changing exact names', () => {
  assert.deepEqual([...exactNames(['dm-0', 'eth0.100', 'fuse.sshfs', 'eth0.100'])], ['dm-0', 'eth0.100', 'fuse.sshfs']);
  for (const value of [null, '', {}, [''], [' '], ['a/b'], ['a\0b'], ['.'], ['..'], ['a'.repeat(129)],
    Array(1), Array(65).fill('name')]) {
    assert.throws(() => exactNames(value), TypeError);
    assert.throws(() => discoverCapacityTargets(root(), undefined, { capacityFsTypes: value }), TypeError);
    assert.throws(() => discoverCapacityTargets(root(), undefined, { capacityExcludeFsTypes: value }), TypeError);
  }
  assert.throws(() => discoverCapacityTargets(root(), Array(65).fill({ path: '/' })), TypeError);
  assert.throws(() => discoverCapacityTargets(root(), Array(1)), TypeError);
});

test('auxv parses 32/64-bit native scales in either endian and rejects missing/unsafe scales', () => {
  for (const wordSize of [4, 8]) for (const littleEndian of [true, false]) {
    const bytes = Buffer.alloc(wordSize * 6);
    const write = (value, offset) => wordSize === 4
      ? (littleEndian ? bytes.writeUInt32LE(value, offset) : bytes.writeUInt32BE(value, offset))
      : (littleEndian ? bytes.writeBigUInt64LE(BigInt(value), offset) : bytes.writeBigUInt64BE(BigInt(value), offset));
    write(6, 0); write(65536, wordSize); write(17, wordSize * 2); write(250, wordSize * 3);
    assert.deepEqual(parseAuxv(bytes, wordSize, littleEndian), { pageSize: 65536, clockTicks: 250 });
    write(0, wordSize);
    assert.throws(() => parseAuxv(bytes, wordSize, littleEndian), /Invalid auxv scale/);
    assert.throws(() => parseAuxv(bytes.subarray(1), wordSize, littleEndian), /Invalid auxv/);
  }
  assert.deepEqual(parseAuxv(Buffer.alloc(16)), {});
  const unsafe = Buffer.alloc(16);
  unsafe.writeBigUInt64LE(17n, 0); unsafe.writeBigUInt64LE(1n << 63n, 8);
  assert.throws(() => parseAuxv(unsafe), /safe JSON integer/);
});
