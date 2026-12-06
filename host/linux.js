// Pure Linux parsers: counters stay bigint until subtraction, never enter JSON.
const MAX_COUNTER = (1n << 64n) - 1n;
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

function counter(value) {
  if (!/^\d{1,20}$/.test(value ?? '')) throw new Error('Invalid unsigned counter');
  const result = BigInt(value);
  if (result > MAX_COUNTER) throw new Error('Counter out of range');
  return result;
}

export function safeNumber(value) {
  if (typeof value !== 'bigint' || value < 0n || value > MAX_SAFE) {
    throw new Error('Value exceeds the safe JSON integer range');
  }
  return Number(value);
}

export function parseCpuStat(text) {
  const cpus = new Map();
  for (const line of String(text).split('\n')) {
    const fields = line.trim().split(/\s+/);
    if (!/^cpu\d*$/.test(fields[0])) continue;
    try {
      if (fields.length < 5) throw new Error('Missing CPU counters');
      // user/nice already INCLUDE guest/guest_nice. Only the first eight
      // counters are summed, so guests are not counted a second time.
      const ticks = Array.from({ length: 8 }, (_, i) => counter(fields[i + 1] ?? '0'));
      cpus.set(fields[0], ticks);
    } catch (error) {
      if (fields[0] === 'cpu') throw error;
    }
  }
  if (!cpus.has('cpu')) throw new Error('Missing aggregate CPU counters');
  return cpus;
}

export function cpuUsage(current, previous) {
  const unavailable = { percent: null, iowaitPercent: null, stealPercent: null };
  if (!previous || previous.length !== current.length) return unavailable;
  const delta = current.map((value, i) => value - previous[i]);
  if (delta.some(value => value < 0n)) return unavailable;
  const total = delta.reduce((sum, value) => sum + value, 0n);
  if (total === 0n) return unavailable;
  const percent = value => Math.max(0, Math.min(100, Number(value) / Number(total) * 100));
  return {
    percent: percent(total - delta[3] - delta[4]),
    iowaitPercent: percent(delta[4]),
    stealPercent: percent(delta[7]),
  };
}

export function parseMeminfo(text) {
  const values = new Map();
  for (const line of String(text).split('\n')) {
    const match = /^([A-Za-z_()]+):\s+(\d+)\s+kB\s*$/.exec(line);
    if (match) values.set(match[1], counter(match[2]) * 1024n);
  }
  if (!values.has('MemTotal') || !values.has('MemAvailable')) {
    throw new Error('MemTotal or MemAvailable is unavailable');
  }
  const total = values.get('MemTotal');
  const available = values.get('MemAvailable');
  if (available > total) throw new Error('MemAvailable exceeds MemTotal');
  const swapTotal = values.get('SwapTotal');
  const swapFree = values.get('SwapFree');
  if (swapTotal !== undefined && swapFree > swapTotal) throw new Error('Invalid swap counters');
  const cached = values.has('Cached')
    ? values.get('Cached') + (values.get('SReclaimable') ?? 0n) - (values.get('Shmem') ?? 0n)
    : null;
  return {
    totalBytes: safeNumber(total),
    usedBytes: safeNumber(total - available),
    availableBytes: safeNumber(available),
    cachedBytes: cached === null ? null : safeNumber(cached < 0n ? 0n : cached),
    swapTotalBytes: swapTotal === undefined ? null : safeNumber(swapTotal),
    swapUsedBytes: swapTotal === undefined || swapFree === undefined ? null : safeNumber(swapTotal - swapFree),
  };
}

export function isWholeDevice(name) {
  // /sys/block is the authoritative whole-device set. Skip memory/loop and
  // stacked dm/md devices, whose underlying physical I/O would be counted twice.
  return !/^(?:loop\d|ram\d|zram\d|dm-|md\d|fd\d)/.test(name);
}

export function parseDiskstats(text, wholeDevices, filter = isWholeDevice) {
  const devices = new Map();
  for (const line of String(text).split('\n')) {
    const fields = line.trim().split(/\s+/);
    const name = fields[2];
    if (!name || !wholeDevices.has(name) || !filter(name)) continue;
    if (fields.length < 14) throw new Error(`Incomplete disk counters: ${name}`);
    devices.set(name, {
      readOps: counter(fields[3]), readSectors: counter(fields[5]), readMs: counter(fields[6]),
      writeOps: counter(fields[7]), writeSectors: counter(fields[9]), writeMs: counter(fields[10]),
      ioMs: counter(fields[12]),
    });
  }
  return devices;
}

export function diskUsage(name, current, previous, elapsedMs) {
  const result = { name, readBytesPerSecond: null, writeBytesPerSecond: null,
    readIops: null, writeIops: null, awaitMs: null, utilPercent: null };
  if (!previous || !Number.isFinite(elapsedMs) || elapsedMs <= 0) return result;
  const delta = {};
  for (const key of Object.keys(current)) {
    delta[key] = current[key] - previous[key];
    if (delta[key] < 0n || delta[key] > MAX_SAFE) return result;
  }
  const seconds = elapsedMs / 1000;
  const rate = value => {
    const result = value / seconds;
    return Number.isFinite(result) ? result : null;
  };
  // Linux diskstats sectors are always 512 bytes, including 4K-sector devices.
  result.readBytesPerSecond = rate(Number(delta.readSectors) * 512);
  result.writeBytesPerSecond = rate(Number(delta.writeSectors) * 512);
  result.readIops = rate(Number(delta.readOps));
  result.writeIops = rate(Number(delta.writeOps));
  const operations = delta.readOps + delta.writeOps;
  result.awaitMs = operations === 0n ? 0 : Number(delta.readMs + delta.writeMs) / Number(operations);
  result.utilPercent = Math.max(0, Math.min(100, Number(delta.ioMs) / elapsedMs * 100));
  return result;
}

export function isVisibleInterface(name) {
  // Physical and VM interfaces (eth/en/ib/wlan/...) remain visible by default.
  return name !== 'lo' && !/^(?:veth|docker|br(?:-|\d)|virbr|cni|flannel|cali|cbr|kube|tun\d|tap\d|tailscale|wg\d|zt|dummy|ifb|sit\d|ip6tnl|gre\d|gretap|erspan|vxlan)/.test(name);
}

export function selectLeafInterfaces(names, topology) {
  const selected = new Set(names);
  const validIndex = value => Number.isSafeInteger(value) && value > 0;
  return names.filter(name => {
    const info = topology.get(name);
    if (!info || info.error || !validIndex(info.index) || !validIndex(info.link)) return true;
    // iflink may refer to a peer in another netns and its numeric index can
    // collide with an unrelated local NIC. Only lower_* proves local stacking.
    return !(info.lower ?? []).some(lower => selected.has(lower));
  });
}

export function parseNetDev(text, filter = isVisibleInterface) {
  const interfaces = new Map();
  for (const line of String(text).split('\n')) {
    const colon = line.lastIndexOf(':');
    if (colon < 0) continue;
    const name = line.slice(0, colon).trim();
    if (!name || !filter(name)) continue;
    const fields = line.slice(colon + 1).trim().split(/\s+/);
    if (fields.length < 16) throw new Error(`Incomplete network counters: ${name}`);
    interfaces.set(name, { receive: counter(fields[0]), transmit: counter(fields[8]) });
  }
  return interfaces;
}

export function networkUsage(name, current, previous, elapsedMs) {
  const result = { name, receiveBytesPerSecond: null, transmitBytesPerSecond: null };
  if (!previous || !Number.isFinite(elapsedMs) || elapsedMs <= 0) return result;
  const receive = current.receive - previous.receive;
  const transmit = current.transmit - previous.transmit;
  if (receive < 0n || transmit < 0n || receive > MAX_SAFE || transmit > MAX_SAFE) return result;
  const receiveRate = Number(receive) * 1000 / elapsedMs;
  const transmitRate = Number(transmit) * 1000 / elapsedMs;
  result.receiveBytesPerSecond = Number.isFinite(receiveRate) ? receiveRate : null;
  result.transmitBytesPerSecond = Number.isFinite(transmitRate) ? transmitRate : null;
  return result;
}

export function parseProcessStat(text) {
  text = String(text).trim();
  const open = text.indexOf(' (');
  const close = text.lastIndexOf(') ');
  if (open < 1 || close <= open || !/^\d+$/.test(text.slice(0, open))) throw new Error('Invalid process stat');
  const pid = Number(text.slice(0, open));
  const fields = text.slice(close + 2).trim().split(/\s+/);
  if (!Number.isSafeInteger(pid) || pid <= 0 || fields.length < 22 || !/^[A-Za-z]$/.test(fields[0])) {
    throw new Error('Incomplete process stat');
  }
  return {
    pid,
    name: text.slice(open + 2, close).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 256),
    state: fields[0],
    ppid: safeNumber(counter(fields[1])),
    ticks: counter(fields[11]) + counter(fields[12]),
    threads: safeNumber(counter(fields[17])),
    starttime: counter(fields[19]),
    vsizeBytes: counter(fields[20]),
    rssPages: counter(fields[21]),
  };
}

/** Extra /proc/PID/status fields used only by the single-process detail view. */
export function parseProcessStatusDetail(text) {
  const kib = (key) => {
    const match = new RegExp(`^${key}:\\s+(\\d+)\\s+kB\\s*$`, 'm').exec(String(text));
    return match ? safeNumber(counter(match[1]) * 1024n) : null;
  };
  return { swapBytes: kib('VmSwap') };
}

const CMDLINE_MAX_BYTES = 64 * 1024;
const CMDLINE_MAX_ARGS = 1024;

/** NUL-separated argv; empty for kernel threads. Bounded so one process cannot bloat a response. */
export function parseCmdline(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer));
  const truncatedBytes = bytes.length > CMDLINE_MAX_BYTES;
  const parts = bytes.subarray(0, CMDLINE_MAX_BYTES).toString('utf8').split('\0');
  if (parts.at(-1) === '') parts.pop();
  const args = parts.slice(0, CMDLINE_MAX_ARGS).map(arg => arg.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' '));
  return { args, truncated: truncatedBytes || parts.length > CMDLINE_MAX_ARGS };
}

/** Boot time in epoch seconds from the btime line of /proc/stat. */
export function parseBootTime(text) {
  const match = /^btime\s+(\d+)\s*$/m.exec(String(text));
  if (!match) throw new Error('Boot time is unavailable');
  return safeNumber(counter(match[1]));
}

export function parseProcessStatus(text) {
  const uid = /^Uid:\s+(\d+)\b/m.exec(String(text));
  if (!uid) throw new Error('Process UID is unavailable');
  const rss = /^VmRSS:\s+(\d+)\s+kB\s*$/m.exec(String(text));
  return { uid: safeNumber(counter(uid[1])), rssBytes: rss ? safeNumber(counter(rss[1]) * 1024n) : null };
}

export function parsePasswd(text) {
  const users = new Map();
  for (const line of String(text).split('\n')) {
    const fields = line.split(':');
    if (fields.length >= 7 && fields[0] && /^\d+$/.test(fields[2])) {
      const uid = Number(fields[2]);
      if (Number.isSafeInteger(uid) && !users.has(uid)) users.set(uid, fields[0].slice(0, 256));
    }
  }
  return users;
}

export function parseAuxv(buffer, wordSize = 8, littleEndian = true) {
  if (!Buffer.isBuffer(buffer) || ![4, 8].includes(wordSize) || buffer.length % (2 * wordSize) !== 0) {
    throw new Error('Invalid auxv');
  }
  const read = wordSize === 8
    ? offset => littleEndian ? buffer.readBigUInt64LE(offset) : buffer.readBigUInt64BE(offset)
    : offset => BigInt(littleEndian ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset));
  const result = {};
  for (let offset = 0; offset < buffer.length; offset += 2 * wordSize) {
    const key = read(offset);
    if (key === 0n) break;
    const value = read(offset + wordSize);
    if (key === 6n || key === 17n) {
      if (value === 0n) throw new Error('Invalid auxv scale');
      result[key === 6n ? 'pageSize' : 'clockTicks'] = safeNumber(value);
    }
  }
  return result;
}

export function processCpuPercent(current, previous, clockTicks) {
  if (!previous || current.starttime !== previous.starttime || current.ticks < previous.ticks) return null;
  const elapsedMs = current.at - previous.at;
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0 || !Number.isFinite(clockTicks) || clockTicks <= 0) return null;
  const delta = current.ticks - previous.ticks;
  if (delta > MAX_SAFE) return null;
  // 100% = one fully occupied logical CPU. Multithreaded processes may exceed 100%.
  const percent = Number(delta) / clockTicks / (elapsedMs / 1000) * 100;
  return Number.isFinite(percent) ? percent : null;
}

// Non-enumerable internal metadata is never part of snapshot JSON.
export const CAPACITY_MOUNT = Symbol('capacityMountIdentity');

// Classification is deliberately narrower than discovery: unrecognized and
// remote filesystems are included, but their statfs values describe a mount,
// not a verified whole local filesystem and never a per-user/project quota.
const localTypes = new Set(['ext2', 'ext3', 'ext4', 'xfs', 'btrfs', 'zfs', 'f2fs',
  'jfs', 'reiserfs', 'reiser4', 'bcachefs', 'nilfs2', 'ntfs', 'ntfs3', 'vfat',
  'msdos', 'exfat', 'udf', 'iso9660', 'squashfs', 'erofs', 'ubifs', 'jffs2']);
const cephTypes = new Set(['ceph', 'fuse.ceph']);
// Exclude control/pseudo filesystems and ephemeral/container layers by default,
// rather than requiring an ever-growing allowlist of storage implementations.
const pseudoTypes = new Set(['proc', 'sysfs', 'devtmpfs', 'devpts', 'cgroup', 'cgroup2',
  'securityfs', 'selinuxfs', 'smackfs', 'debugfs', 'tracefs', 'configfs', 'pstore', 'efivarfs', 'bpf',
  'resctrl', 'nfsd', 'usbfs', 'usbdevfs', 'gadgetfs', 'functionfs', 'binder', 'binderfs',
  'fusectl', 'mqueue', 'hugetlbfs', 'rpc_pipefs', 'binfmt_misc', 'autofs',
  'nsfs', 'sockfs', 'pipefs', 'anon_inodefs', 'ramfs', 'tmpfs', 'rootfs',
  'overlay', 'aufs', 'fuse.lxcfs']);
// Storage that is usually noise or inaccessible outside a desktop session.
// Unlike pseudoTypes, these may be explicitly enabled by capacityFsTypes.
// UDF is often optical media (though writable media exist), so it is opt-in too.
const defaultExcludedTypes = new Set(['squashfs', 'erofs', 'cramfs', 'iso9660', 'udf',
  'fuse.gvfsd-fuse', 'fuse.portal', 'fuse.xdg-document-portal', 'fuse.snapfuse']);

// Public schema validation also lives at the plugin boundary. Keep direct
// collector/parser calls bounded and prohibit path components in exact names.
export function exactNames(value = [], option = 'selector') {
  if (!Array.isArray(value) || value.length > 64 || Array.from(value).some(name =>
    typeof name !== 'string' || !name.length || name.length > 128 ||
    name === '.' || name === '..' || /[\s/\u0000-\u001f\u007f]/u.test(name))) {
    throw new TypeError(`${option} must be an array of at most 64 exact names`);
  }
  return new Set(value);
}
const decodeMount = value => value.replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));

export function parseMountinfo(text) {
  const mounts = [];
  for (const line of String(text).split('\n')) {
    const fields = line.split(' ');
    const separator = fields.indexOf('-');
    if (separator < 6 || fields.length < separator + 4 || !/^\d+$/.test(fields[0]) || !/^\d+$/.test(fields[1]) || !/^\d+:\d+$/.test(fields[2])) continue;
    const path = decodeMount(fields[4]);
    const root = decodeMount(fields[3]);
    if (!path.startsWith('/') || /\0/.test(path + root)) continue;
    mounts.push({ id: fields[0], parentId: fields[1], path, root, device: fields[2],
      fsType: fields[separator + 1], source: decodeMount(fields[separator + 2]) });
  }
  return mounts;
}

const containsPath = (mountPath, path) => mountPath === '/' || path === mountPath || path.startsWith(`${mountPath}/`);

export function visibleMounts(mounts) {
  // proc_pid_mountinfo(5): an overmount's parent is the mount it covers, not
  // whichever entry has a smaller ID or appears earlier in the file.
  const byId = new Map(mounts.map(mount => [mount.id, mount]));
  const children = new Map();
  const roots = [];
  for (const mount of mounts) {
    if (mount.parentId === mount.id || !byId.has(mount.parentId)) roots.push(mount);
    else {
      if (!children.has(mount.parentId)) children.set(mount.parentId, []);
      children.get(mount.parentId).push(mount);
    }
  }
  const visible = [];
  const visited = new Set();
  const pending = [roots];
  while (pending.length) {
    // Sorting places every path prefix before its descendants, avoiding a
    // quadratic all-sibling scan on hosts with thousands of bind mounts.
    const siblings = pending.pop().map(mount => ({ mount, key: mount.path === '/' ? '/' : `${mount.path}/` }))
      .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0).map(item => item.mount);
    let coveringPath;
    for (let i = 0; i < siblings.length; i++) {
      let mount = siblings[i];
      if (coveringPath && containsPath(coveringPath, mount.path)) continue;
      coveringPath = mount.path;
      // Equal-path siblings are malformed/ambiguous, not ordered overmounts.
      if (siblings[i + 1]?.path === mount.path) continue;
      while (mount) {
        if (visited.has(mount.id)) { mount = undefined; break; }
        visited.add(mount.id);
        const stacked = (children.get(mount.id) ?? []).filter(child => child.path === mount.path);
        if (!stacked.length) break;
        mount = stacked.length === 1 ? stacked[0] : undefined;
      }
      if (!mount) continue;
      // Only the top mount's descendants are reachable. Descendants attached
      // to a covered mount must not leak into discovery or identity checks.
      visible.push(mount);
      pending.push((children.get(mount.id) ?? []).filter(child => child.path !== mount.path && containsPath(mount.path, child.path)));
    }
  }
  return visible;
}

export function resolveMount(mounts, path) {
  let selected;
  for (const mount of visibleMounts(mounts)) {
    if (containsPath(mount.path, path) && (!selected || mount.path.length > selected.path.length)) selected = mount;
  }
  return selected;
}

export function assertMountIdentity(text, path, expected) {
  const actual = resolveMount(parseMountinfo(text), path);
  if (!actual || actual.path !== expected.path) throw Object.assign(new Error('Target mount disappeared'), { code: 'UNMOUNTED' });
  for (const key of ['id', 'device', 'root', 'fsType', 'path', 'source']) {
    if (actual[key] !== expected[key]) throw Object.assign(new Error('Target mount changed'), { code: 'MOUNT_CHANGED' });
  }
}

function targetMetadata(path, mount, label) {
  const fsType = mount?.fsType ?? 'unknown';
  const ceph = cephTypes.has(fsType);
  const target = { path, fsType, scope: mount && localTypes.has(fsType) ? 'filesystem' : 'mount' };
  if (typeof label === 'string' && label.trim()) target.label = label.trim().slice(0, 120);
  if (path === '/') target.labelKey = 'system';
  else if (ceph) target.labelKey = 'ceph';
  if (mount) Object.defineProperty(target, CAPACITY_MOUNT, { value: { ...mount } });
  return target;
}

export function discoverCapacityTargets(text, overrides, options = {}) {
  const mounts = parseMountinfo(text);
  const include = exactNames(options.capacityFsTypes, 'capacityFsTypes');
  const exclude = exactNames(options.capacityExcludeFsTypes, 'capacityExcludeFsTypes');
  if (overrides !== undefined) {
    if (!Array.isArray(overrides) || overrides.length > 64) throw new TypeError('capacityTargets must be an array of at most 64 targets');
    const seen = new Set();
    return Array.from(overrides).map(target => {
      if (!target || typeof target.path !== 'string' || !target.path.startsWith('/') || target.path.includes('\0') || target.path.length > 4096) {
        throw new TypeError('Capacity target must have an absolute path');
      }
      // Collapsing .. before following a symlink changes path semantics. Reject
      // it rather than doing any potentially blocking path lookup in the host.
      const parts = target.path.split('/');
      if (parts.includes('..')) throw new TypeError('Capacity target must not contain .. components');
      const path = `/${parts.filter(part => part && part !== '.').join('/')}`;
      const mount = resolveMount(mounts, path);
      return targetMetadata(path, mount, target.label);
    }).filter(target => !seen.has(target.path) && seen.add(target.path));
  }
  const seen = new Set();
  return visibleMounts(mounts).filter(mount => (mount.path === '/' || !pseudoTypes.has(mount.fsType)) &&
      (mount.path === '/' || !defaultExcludedTypes.has(mount.fsType) || include.has(mount.fsType)) &&
      (!include.size || include.has(mount.fsType)) && !exclude.has(mount.fsType))
    .sort((a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path))
    .filter(mount => {
      // Local bind mounts share whole-filesystem totals. Remote/unknown mounts
      // may expose different subtrees or server-side capacity: never collapse
      // them solely by device number (which is not universally meaningful).
      const key = localTypes.has(mount.fsType) ? `${mount.fsType}:${mount.device}` : mount.path;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).map(mount => targetMetadata(mount.path, mount));
}
