// Self-contained DSH Client module. No build step, private client imports, or second app.
window.__ModuleLoader__.load({
  id: '@caminowang/dsh-resource-monitor',
  factory(require) {
    const POLL_MS = 2000;
    const TIMEOUT_MS = 8000;
    const STALE_MS = 6000;
    const HISTORY_MS = 60000;
    const HISTORY_SIZE = 30;
    const dictionaries = {
      en: {
        title: 'Resource monitor', open: 'Open resource monitor', close: 'Close resource monitor', retry: 'Retry',
        cpu: 'CPU', memory: 'Memory', disks: 'Disk I/O', network: 'Network', capacities: 'Storage capacity', processes: 'Processes',
        loading: 'Connecting…', live: 'Live', partial: 'Partial data', stale: 'Stale', unavailable: '—', failed: 'Unavailable', paused: 'Paused',
        statusLoading: 'Waiting for the first host sample.', statusStale: 'Showing the last sample; these values are out of date.',
        statusPaused: 'Polling is paused while this page is hidden.', statusPartial: 'Some metrics are unavailable. See collection notes below.',
        errorNetwork: 'Host unreachable. Retrying automatically.', errorTimeout: 'The request timed out after 8 seconds. Retrying.',
        errorHttp: 'The host returned HTTP {status}. Retrying automatically.',
        errorAuth: 'Authentication or owner access is required (HTTP {status}). Reconnect to DSH, then retry.',
        errorSchema: 'The host returned an unsupported snapshot. Retrying.',
        errorDialog: 'This browser could not open the monitor dialog.',
        hostUnknown: 'Host unavailable', cores: '{count} logical cores', hostLine: '{hostname} · {platform} · {cores}',
        sampled: 'Sampled {time}', noSample: 'Not sampled yet', cadence: 'Metrics {metrics}s · Capacity {capacity}s',
        uptime: 'Uptime {duration}', duration: '{days}d {hours}h {minutes}m',
        cpuTotal: 'Total · 0–100%', cpuWaiting: 'Waiting for a CPU interval sample', load: 'Load · 1 / 5 / 15 min',
        iowait: 'I/O wait', steal: 'Steal', core: 'Core {id}', perCore: 'Per-core usage',
        used: 'Used', available: 'Available', cached: 'Cached', swap: 'Swap', swapOff: 'Not configured',
        usedOf: '{used} / {total}', percent: '{value}%', read: 'Read', write: 'Write', receive: 'Receive', transmit: 'Transmit',
        diskScope: 'Local block devices only. Ceph capacity and total network traffic are shown separately.',
        networkScope: 'Total interface traffic; not attributed to Ceph or to a specific filesystem.',
        devices: 'Devices', device: 'Device', interfaces: 'Interfaces', interface: 'Interface', iops: 'IOPS · R / W', await: 'Await', util: 'Busy',
        noDevices: 'No local block-device metrics available.', noInterfaces: 'No interface metrics available.',
        minute: 'Last 1 min', history: '{label}: last minute, {count} of 30 samples',
        capacityCadence: 'Asynchronous · every {seconds}s', capacityLoading: 'Calculating…', capacityError: 'Unavailable', capacityTimeout: 'Timed out',
        noCapacities: 'No capacity data available.', capacityFree: '{value} available',
        capacityStale: 'Older capacity sample', mountScope: 'Mount-reported capacity; quota semantics depend on the driver.',
        'capacity.system': 'System', 'capacity.data': 'Data', 'capacity.ceph': 'Ceph',
        processCount: 'Top {count} of {total}', processCpuNote: 'Process CPU: 100% = one logical core; values may exceed 100%.',
        sort: 'Sort processes', sortCpu: 'CPU usage', sortMemory: 'Memory (RSS)', pid: 'PID', user: 'User', name: 'Process', rss: 'Memory · RSS',
        noProcesses: 'No process data available.', detailLoading: 'Loading detail…', updating: 'Updating…',
        notes: 'Collection notes ({count})', sampler: 'Sampler {value}', processSampler: 'Processes {value}',
        'unit.B': 'B', 'unit.KiB': 'KiB', 'unit.MiB': 'MiB', 'unit.GiB': 'GiB', 'unit.TiB': 'TiB', 'unit.PiB': 'PiB',
        perSecond: '{value}/s', milliseconds: '{value} ms',
      },
      zh: {
        title: '资源监控', open: '打开资源监控', close: '关闭资源监控', retry: '重试',
        cpu: 'CPU', memory: '内存', disks: '磁盘 I/O', network: '网络', capacities: '存储容量', processes: '进程',
        loading: '连接中…', live: '实时', partial: '部分数据', stale: '已过期', unavailable: '—', failed: '不可用', paused: '已暂停',
        statusLoading: '等待主机首次采样。', statusStale: '当前显示的是上次采样，数值已过期。',
        statusPaused: '页面不可见时暂停轮询。', statusPartial: '部分指标不可用，请查看下方采集说明。',
        errorNetwork: '无法连接主机，正在自动重试。', errorTimeout: '请求超过 8 秒未响应，正在重试。',
        errorHttp: '主机返回 HTTP {status}，正在自动重试。',
        errorAuth: '需要认证或所有者权限（HTTP {status}）。请重新连接 DSH 后重试。',
        errorSchema: '主机返回了不支持的快照，正在重试。',
        errorDialog: '当前浏览器无法打开监控弹窗。',
        hostUnknown: '主机信息不可用', cores: '{count} 个逻辑核', hostLine: '{hostname} · {platform} · {cores}',
        sampled: '采样于 {time}', noSample: '尚未采样', cadence: '指标 {metrics} 秒 · 容量 {capacity} 秒',
        uptime: '运行时长 {duration}', duration: '{days}天 {hours}小时 {minutes}分钟',
        cpuTotal: '总占用 · 0–100%', cpuWaiting: '等待 CPU 区间采样', load: '负载 · 1 / 5 / 15 分钟',
        iowait: 'I/O 等待', steal: '被抢占', core: '核心 {id}', perCore: '各核心占用',
        used: '已用', available: '可用', cached: '缓存', swap: '交换空间', swapOff: '未配置',
        usedOf: '{used} / {total}', percent: '{value}%', read: '读取', write: '写入', receive: '接收', transmit: '发送',
        diskScope: '仅本地块设备。Ceph 容量与主机总网络流量单独展示，不计入此磁盘 I/O。',
        networkScope: '各接口总流量，不代表 Ceph 或某个文件系统的专属流量。',
        devices: '设备', device: '设备', interfaces: '接口', interface: '接口', iops: 'IOPS · 读 / 写', await: '等待', util: '繁忙度',
        noDevices: '暂无本地块设备指标。', noInterfaces: '暂无网络接口指标。',
        minute: '最近 1 分钟', history: '{label}：最近 1 分钟，已有 {count} / 30 个样本',
        capacityCadence: '异步采集 · 每 {seconds} 秒', capacityLoading: '计算中…', capacityError: '不可用', capacityTimeout: '已超时',
        noCapacities: '暂无容量数据。', capacityFree: '可用 {value}',
        capacityStale: '较早的容量采样', mountScope: '挂载返回的容量；配额口径取决于驱动。',
        'capacity.system': '系统盘', 'capacity.data': '数据盘', 'capacity.ceph': 'Ceph',
        processCount: '前 {count} / 共 {total} 个', processCpuNote: '进程 CPU：100% 等于一个逻辑核，可超过 100%。',
        sort: '进程排序', sortCpu: 'CPU 占用', sortMemory: '内存（RSS）', pid: 'PID', user: '用户', name: '进程', rss: '内存 · RSS',
        noProcesses: '暂无进程数据。', detailLoading: '加载详情中…', updating: '更新中…',
        notes: '采集说明（{count}）', sampler: '采样耗时 {value}', processSampler: '进程采样 {value}',
        'unit.B': 'B', 'unit.KiB': 'KiB', 'unit.MiB': 'MiB', 'unit.GiB': 'GiB', 'unit.TiB': 'TiB', 'unit.PiB': 'PiB',
        perSecond: '{value}/秒', milliseconds: '{value} 毫秒',
      },
    };

    const valid = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
    const list = (value) => Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : [];
    const clamp = (value) => Math.max(0, Math.min(100, value));
    const interval = (data) => valid(data?.settings?.sampleIntervalMs) && data.settings.sampleIntervalMs >= 250 ? data.settings.sampleIntervalMs : POLL_MS;
    const capacityInterval = (data) => valid(data?.settings?.capacityIntervalMs) && data.settings.capacityIntervalMs >= 1000 ? data.settings.capacityIntervalMs : 60000;
    const staleAfter = (data) => Math.max(STALE_MS, interval(data) * 3);
    const ratio = (used, total) => valid(used) && valid(total) && total > 0 ? clamp(used / total * 100) : null;
    const number = (value, digits = 1) => valid(value) ? value.toFixed(digits) : null;
    function percent(value, t, total = true) {
      return valid(value) ? t('percent', { value: number(total ? clamp(value) : value) }) : t('unavailable');
    }
    function bytes(value, t) {
      if (!valid(value)) return t('unavailable');
      const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
      const index = value === 0 ? 0 : Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
      const safeIndex = Math.max(0, index);
      const scaled = value / 1024 ** safeIndex;
      return `${scaled.toFixed(safeIndex === 0 || scaled >= 100 ? 0 : 1)} ${t(`unit.${units[safeIndex]}`)}`;
    }
    const rate = (value, t) => valid(value) ? t('perSecond', { value: bytes(value, t) }) : t('unavailable');
    const ms = (value, t) => valid(value) ? t('milliseconds', { value: number(value) }) : t('unavailable');
    function time(value, locale, t) {
      if (!valid(value)) return t('unavailable');
      const date = new Date(value);
      if (!Number.isFinite(date.getTime())) return t('unavailable');
      try {
        return date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
      } catch {
        return date.toLocaleTimeString('en', { hour12: false });
      }
    }
    function duration(value, t) {
      return valid(value) ? t('duration', {
        days: Math.floor(value / 86400), hours: Math.floor(value / 3600) % 24, minutes: Math.floor(value / 60) % 60,
      }) : t('unavailable');
    }
    function capacityLabel(item, t) {
      return typeof item.label === 'string' && item.label.trim() ? item.label : ['system', 'data', 'ceph'].includes(item.labelKey) ? t(`capacity.${item.labelKey}`) : item.path;
    }
    function sortedProcesses(items, sort) {
      const field = sort === 'memory' ? 'rssBytes' : 'cpuPercent';
      return list(items).slice().sort((a, b) => {
        const av = valid(a[field]) ? a[field] : -1;
        const bv = valid(b[field]) ? b[field] : -1;
        return bv - av || (a.pid ?? 0) - (b.pid ?? 0);
      }).slice(0, 20);
    }
    const sectionFailed = (data, section) => list(data?.errors).some((error) => error.section === section);
    function sampleOf(data) {
      return {
        at: data.sampledAt, cpu: !sectionFailed(data, 'cpu') && valid(data.cpu?.percent) ? clamp(data.cpu.percent) : null,
        memory: sectionFailed(data, 'memory') ? null : ratio(data.memory?.usedBytes, data.memory?.totalBytes),
        read: sectionFailed(data, 'disks') ? null : data.disks?.readBytesPerSecond,
        write: sectionFailed(data, 'disks') ? null : data.disks?.writeBytesPerSecond,
        receive: sectionFailed(data, 'network') ? null : data.network?.receiveBytesPerSecond,
        transmit: sectionFailed(data, 'network') ? null : data.network?.transmitBytesPerSecond,
      };
    }
    const sampleAge = (state) => valid(state.freshAt) ? Math.max(0, state.now - state.freshAt) : Infinity;
    const hostNow = (state) => (state.data?.sampledAt ?? 0) + (valid(state.freshAt) ? sampleAge(state) : 0);
    function appendSample(history, data) {
      const sample = sampleOf(data);
      const latest = history[history.length - 1];
      if (latest && sample.at < latest.at) return history;
      return [...history.filter((item) => item.at !== sample.at && item.at > sample.at - HISTORY_MS), sample].slice(-HISTORY_SIZE);
    }
    // Nulls and long gaps break the line instead of manufacturing zero usage.
    function sparkPath(history, key, ceiling, endAt, intervalMs = POLL_MS) {
      const end = endAt ?? history[history.length - 1]?.at ?? 0;
      let previous = null;
      let result = '';
      for (const sample of history) {
        if (!valid(sample[key]) || sample.at < end - HISTORY_MS || sample.at > end) { previous = null; continue; }
        const x = 280 * (sample.at - (end - HISTORY_MS)) / HISTORY_MS;
        const y = 42 - Math.min(1, sample[key] / Math.max(1, ceiling)) * 38;
        const join = previous !== null && sample.at - previous <= intervalMs * 2.5;
        result += `${join ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
        // A single point remains visible with round linecaps.
        if (!join) result += `l0.1,0`;
        previous = sample.at;
      }
      return result;
    }
    function health(state) {
      if (state.data && (state.error || sampleAge(state) >= staleAfter(state.data))) return 'stale';
      if (state.hidden) return 'paused';
      if (state.error) return 'failed';
      if (!state.data) return 'loading';
      return list(state.data.errors).length ? 'partial' : 'live';
    }
    function errorText(error, t) {
      if (!error) return '';
      const key = { auth: 'errorAuth', http: 'errorHttp', timeout: 'errorTimeout', schema: 'errorSchema' }[error.kind] ?? 'errorNetwork';
      return t(key, { status: error.status });
    }

    // Explicit read-only Inspect probe, deliberately separate from UI polling/state.
    // Calling this verifies authenticated transport, NOT visibility or UI interaction.
    function createSnapshotProbe(env) {
      const pending = new Set();
      let disposed = false;
      return {
        async snapshot(input = {}, outerSignal) {
          if (!input || typeof input !== 'object' || Array.isArray(input)
            || Object.keys(input).some((key) => !['detail', 'sort'].includes(key))
            || (input.detail !== undefined && typeof input.detail !== 'boolean')
            || (input.sort !== undefined && !['cpu', 'memory'].includes(input.sort))) {
            throw new Error('Invalid resource monitor snapshot inspection input');
          }
          const base = new URL(env.baseURI());
          const baseURI = `${base.origin}${base.pathname}`;
          if (disposed || outerSignal?.aborted) return { httpStatus: null, baseURI, snapshot: null, error: 'cancelled' };
          const controller = new env.AbortController();
          const abort = () => controller.abort();
          let timedOut = false;
          let httpStatus = null;
          const timeout = env.setTimeout(() => { timedOut = true; controller.abort(); }, TIMEOUT_MS);
          pending.add(controller);
          outerSignal?.addEventListener('abort', abort, { once: true });
          try {
            const url = new URL('api/resource-monitor/snapshot', base);
            url.searchParams.set('detail', input.detail === true ? '1' : '0');
            url.searchParams.set('sort', input.sort ?? 'cpu');
            const response = await env.fetch(url, { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: controller.signal });
            httpStatus = response.status;
            if (!response.ok) return { httpStatus, baseURI, snapshot: null, error: 'http' };
            const data = await response.json();
            if (!data || data.schemaVersion !== 1 || !valid(data.sampledAt)) return { httpStatus, baseURI, snapshot: null, error: 'schema' };
            return { httpStatus, baseURI, snapshot: data };
          } catch {
            return { httpStatus, baseURI, snapshot: null, error: timedOut ? 'timeout' : controller.signal.aborted ? 'cancelled' : 'network' };
          } finally {
            env.clearTimeout(timeout);
            outerSignal?.removeEventListener('abort', abort);
            pending.delete(controller);
          }
        },
        dispose() {
          disposed = true;
          for (const controller of pending) controller.abort();
          pending.clear();
        },
      };
    }

    // A single store per apply owns polling across all session docks and the root overlay.
    // The injected clock/transport are plain interfaces so tests require neither React nor a DOM.
    function createStore(env) {
      let state = { data: null, freshAt: null, history: [], open: false, sort: 'cpu', error: null, hidden: !env.visible(), now: env.now(), detailPending: false, dialogError: false };
      const listeners = new Set();
      let docks = 0;
      let overlays = 0;
      let disposed = false;
      let timer = null;
      let staleTimer = null;
      let inflight = null;
      let queued = false;
      let blocked = false;
      let offVisibility = null;
      let lastRequest = null;
      const active = () => !disposed && (docks > 0 || state.open);
      const allowed = () => active() && env.visible() && !blocked;
      function publish(patch) {
        if (disposed) return;
        state = { ...state, ...patch, now: env.now() };
        for (const listener of listeners) listener();
      }
      function clearTimers() {
        if (timer !== null) env.clearTimeout(timer);
        if (staleTimer !== null) env.clearTimeout(staleTimer);
        timer = staleTimer = null;
      }
      function armStale() {
        if (staleTimer !== null) env.clearTimeout(staleTimer);
        staleTimer = null;
        if (!active() || !env.visible() || !state.data || state.error) return;
        const remaining = state.freshAt + staleAfter(state.data) - env.now();
        if (remaining > 0) staleTimer = env.setTimeout(() => { staleTimer = null; publish({}); }, remaining);
      }
      function cancelRequest() {
        if (inflight) {
          inflight.cancelled = true;
          env.clearTimeout(inflight.timeout);
          inflight.controller.abort();
        }
        queued = false;
      }
      async function poll() {
        if (!allowed()) return;
        if (inflight) { queued = true; return; }
        if (timer !== null) env.clearTimeout(timer);
        timer = null;
        queued = false;
        const request = { controller: new env.AbortController(), cancelled: false, timedOut: false, detail: state.open, sort: state.sort, timeout: null };
        inflight = request;
        lastRequest = { at: env.now(), detail: request.detail, sort: request.sort, status: null, error: null };
        request.timeout = env.setTimeout(() => { request.timedOut = true; request.controller.abort(); }, TIMEOUT_MS);
        try {
          const url = new URL('api/resource-monitor/snapshot', env.baseURI());
          url.searchParams.set('detail', request.detail ? '1' : '0');
          url.searchParams.set('sort', request.sort);
          const response = await env.fetch(url, { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: request.controller.signal });
          lastRequest = { ...lastRequest, status: response.status };
          if (!response.ok) throw { kind: response.status === 401 || response.status === 403 ? 'auth' : 'http', status: response.status };
          const data = await response.json();
          if (!data || data.schemaVersion !== 1 || !valid(data.sampledAt)) throw { kind: 'schema' };
          if (request.cancelled || disposed) return;
          // Single-flight responses are ordered. A host clock reset starts a new history.
          {
            const reset = state.data && data.sampledAt < state.data.sampledAt;
            const freshAt = !state.data || data.sampledAt !== state.data.sampledAt ? env.now() : state.freshAt;
            publish({ data, freshAt, history: appendSample(reset ? [] : state.history, data), error: null,
              detailPending: state.open && (!request.detail || request.sort !== state.sort),
            });
            armStale();
          }
        } catch (error) {
          if (!request.cancelled && !disposed) {
            const failure = request.timedOut ? { kind: 'timeout' } : error?.kind ? error : { kind: 'network' };
            blocked = failure.kind === 'auth';
            lastRequest = { ...lastRequest, error: failure };
            publish({ error: failure });
          }
        } finally {
          env.clearTimeout(request.timeout);
          inflight = null;
          if (allowed()) {
            // Detail/sort changes coalesce into ONE next request, never parallel fetches.
            const delay = queued ? 0 : interval(state.data);
            timer = env.setTimeout(() => { timer = null; void poll(); }, delay);
          }
        }
      }
      function requestNow() {
        if (timer !== null) env.clearTimeout(timer);
        timer = null;
        if (allowed()) void poll();
      }
      function visibilityChanged() {
        publish({ hidden: !env.visible() });
        clearTimers();
        if (!env.visible()) { cancelRequest(); return; }
        blocked = false;
        armStale();
        requestNow();
      }
      function syncActivity() {
        if (active()) {
          if (!offVisibility) offVisibility = env.onVisibility(visibilityChanged);
          publish({ hidden: !env.visible() });
          armStale();
          requestNow();
        } else {
          clearTimers();
          cancelRequest();
          if (offVisibility) offVisibility();
          offVisibility = null;
        }
      }
      const store = {
        getSnapshot: () => state,
        inspect: () => ({ docks, overlays, polling: allowed(), inflight: !!inflight, blocked, lastRequest, health: health({ ...state, now: env.now() }), ...state }),
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        mountDock() {
          docks += 1;
          if (docks === 1) syncActivity();
          let released = false;
          return () => { if (released) return; released = true; docks -= 1; if (!docks) syncActivity(); };
        },
        mountOverlay() {
          overlays += 1;
          let released = false;
          return () => { if (released) return; released = true; overlays -= 1; if (!overlays) store.setOpen(false); };
        },
        setOpen(open) {
          if (disposed || state.open === open) return;
          publish({ open, detailPending: open, dialogError: false });
          syncActivity();
        },
        setSort(sort) {
          if (!['cpu', 'memory'].includes(sort) || state.sort === sort) return;
          publish({ sort, detailPending: state.open });
          if (state.open) requestNow();
        },
        retry() { blocked = false; requestNow(); },
        dialogFailed() { store.setOpen(false); publish({ dialogError: true }); },
        dispose() {
          if (disposed) return;
          clearTimers();
          cancelRequest();
          if (offVisibility) offVisibility();
          offVisibility = null;
          disposed = true;
          listeners.clear();
        },
      };
      return store;
    }

    const DOCK_CSS = `
.dshr-dock{display:flex;align-items:center;gap:4px;width:100%;min-width:0;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px}
.dshr-dock button{font:inherit;color:inherit;cursor:pointer;background:transparent;border:0;border-radius:7px}
.dshr-dock-open{display:flex;flex:1;align-items:center;flex-wrap:wrap;gap:6px 14px;min-width:0;padding:6px 8px;text-align:start}
.dshr-dock-metric{display:inline-flex;align-items:baseline;gap:5px;white-space:nowrap}
.dshr-mono{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-variant-numeric:tabular-nums}
.dshr-dock strong{font-weight:500;color:var(--dsw-alias-label-primary)}
.dshr-dock-state{display:inline-flex;align-items:center;gap:5px;margin-inline-start:auto;white-space:nowrap}
.dshr-dot{display:inline-block;flex:none;width:5px;height:5px;border-radius:50%;background:var(--dsw-alias-state-idle-primary)}
.dshr-dot[data-health=live]{background:var(--dsw-alias-state-success-primary)}
.dshr-dot[data-health=stale],.dshr-dot[data-health=partial]{background:var(--dsw-alias-state-warn-primary)}
.dshr-dot[data-health=failed]{background:var(--dsw-alias-state-error-primary)}
.dshr-dock[data-health=stale] strong{color:var(--dsw-alias-label-secondary)}
.dshr-dock .dshr-section-stale{color:var(--dsw-alias-state-warn-primary);font-size:10px;margin:0!important}
.dshr-dock-retry{padding:6px 8px;flex:none}
.dshr-dock button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
@media(hover:hover){.dshr-dock button:hover{background:var(--dsw-alias-bg-layer-2)}}
@media(max-width:480px){.dshr-dock-open{gap:6px 10px}.dshr-dock-state{margin-inline-start:0}}
`;
    const PANEL_CSS = `
.dshr-dialog{pointer-events:auto;box-sizing:border-box;width:min(1120px,calc(100vw - 32px));max-width:none;max-height:calc(100dvh - 32px);padding:0;margin:auto;border:1px solid var(--dsw-alias-border-l2);border-radius:16px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1.5;overflow:hidden}
.dshr-dialog[open]{display:flex;flex-direction:column}
.dshr-dialog::backdrop{background:var(--dsw-alias-bg-overlay);pointer-events:auto}
.dshr-dialog *{box-sizing:border-box}
.dshr-dialog h1,.dshr-dialog h2,.dshr-dialog p{margin:0}
.dshr-dialog h1{font-size:17px;font-weight:600;letter-spacing:-.02em}
.dshr-dialog h2{font-size:12px;font-weight:600;letter-spacing:.025em}
.dshr-dialog button,.dshr-dialog select{font:inherit;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:7px;cursor:pointer;padding:6px 10px;min-height:32px}
.dshr-dialog button:focus-visible,.dshr-dialog select:focus-visible,.dshr-dialog summary:focus-visible,.dshr-scroll:focus-visible,.dshr-cores:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dshr-dialog select option{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}
.dshr-head{flex:none;padding:18px 22px 14px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dshr-head-row,.dshr-section-head,.dshr-meta,.dshr-stat-row,.dshr-footer{display:flex;align-items:center;justify-content:space-between;gap:10px}
.dshr-head-row{align-items:flex-start;gap:16px}
.dshr-actions{display:flex;align-items:center;gap:8px;flex:none}
.dshr-dialog .dshr-close{display:grid;place-items:center;padding:6px;width:32px;background:transparent;font-size:20px;line-height:1}
.dshr-host{margin-top:4px!important;overflow-wrap:anywhere}
.dshr-muted{color:var(--dsw-alias-label-secondary)}
.dshr-meta{flex-wrap:wrap;justify-content:flex-start;font-size:11px;margin-top:10px;gap:4px 16px}
.dshr-badge{display:inline-flex;align-items:center;gap:6px;font-size:11px;white-space:nowrap}
.dshr-banner{margin-top:10px!important;color:var(--dsw-alias-state-warn-primary);font-size:12px}
.dshr-banner[data-health=failed]{color:var(--dsw-alias-state-error-primary)}
.dshr-body{overflow:auto;overscroll-behavior:contain;min-height:0;padding:16px 20px 20px;display:grid;gap:12px}
.dshr-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}
.dshr-card{min-width:0;border:1px solid var(--dsw-alias-border-l1);border-radius:11px;padding:14px;background:var(--dsw-alias-bg-layer-1)}
.dshr-section-head{margin-bottom:10px;min-height:20px}
.dshr-hero-row{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
.dshr-hero{font-size:28px;line-height:1.25;letter-spacing:-.04em;font-weight:500}
.dshr-primary{color:var(--dsw-alias-brand-primary)}
.dshr-secondary{color:var(--dsw-alias-state-success-primary)}
.dshr-spark{display:block;width:100%;height:48px;margin:6px 0;color:var(--dsw-alias-brand-primary)}
.dshr-spark-line{fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;vector-effect:non-scaling-stroke}
.dshr-spark-base{stroke:var(--dsw-alias-border-l1);stroke-width:1;vector-effect:non-scaling-stroke}
.dshr-stat-row{font-size:11px;flex-wrap:wrap;justify-content:flex-start;gap:5px 18px;margin-top:8px}
.dshr-stat{display:flex;align-items:baseline;justify-content:space-between;gap:10px;min-width:0}
.dshr-stat-row .dshr-stat{gap:6px}
.dshr-stats{display:grid;grid-template-columns:1fr 1fr;gap:8px 20px;margin-top:12px}
.dshr-meter{height:4px;border-radius:3px;background:var(--dsw-alias-bg-layer-2);overflow:hidden;margin-top:6px}
.dshr-meter-fill{height:100%;background:var(--dsw-alias-brand-primary);border-radius:inherit}
.dshr-meter-fill[data-high=true]{background:var(--dsw-alias-state-warn-primary)}
.dshr-cores{display:grid;grid-template-columns:repeat(auto-fill,minmax(67px,1fr));gap:9px 12px;max-height:116px;overflow:auto;padding:2px;margin-top:12px}
.dshr-core{font-size:10px;min-width:0}
.dshr-core-head{display:flex;justify-content:space-between;gap:4px}
.dshr-core .dshr-meter{height:3px;margin-top:4px}
.dshr-rate-pair{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}
.dshr-rate-value{font-size:21px;line-height:1.4;letter-spacing:-.035em;white-space:nowrap}
.dshr-note{font-size:10px;line-height:1.5;margin-top:9px!important;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.dshr-scroll{overflow:auto;max-height:150px;overscroll-behavior:contain;border-top:1px solid var(--dsw-alias-border-l1);margin-top:12px}
.dshr-table{width:100%;border-collapse:collapse;font-size:10px;white-space:nowrap}
.dshr-table th{text-align:start;color:var(--dsw-alias-label-secondary);font-weight:500;background:var(--dsw-alias-bg-layer-1);position:sticky;top:0;z-index:1}
.dshr-table th,.dshr-table td{padding:7px 8px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dshr-table th:first-child,.dshr-table td:first-child{padding-inline-start:0}
.dshr-table th:last-child,.dshr-table td:last-child{padding-inline-end:0}
.dshr-table tbody tr:last-child td{border-bottom:0}
.dshr-table .dshr-numeric{text-align:end}
.dshr-capacity-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px}
.dshr-capacity{min-width:0;padding:11px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base)}
.dshr-capacity-title{font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.dshr-capacity .dshr-meter{height:5px;margin:8px 0}
.dshr-path{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px;margin-top:3px}
.dshr-capacity-stat{font-size:11px;display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap}
.dshr-section-stale{color:var(--dsw-alias-state-warn-primary);font-size:10px;margin-bottom:6px!important}
.dshr-capacity-error{color:var(--dsw-alias-state-warn-primary);overflow-wrap:anywhere;font-size:10px;margin-top:5px!important}
.dshr-processes .dshr-scroll{max-height:340px;margin-top:8px}
.dshr-processes .dshr-table{font-size:11px}
.dshr-processes .dshr-table th,.dshr-processes .dshr-table td{padding-top:8px;padding-bottom:8px}
.dshr-dialog .dshr-sort-button{border:0;background:transparent;padding:0;min-height:24px;color:inherit;font-weight:500;border-radius:3px}
.dshr-process-name{max-width:280px;overflow:hidden;text-overflow:ellipsis}
.dshr-user{max-width:140px;overflow:hidden;text-overflow:ellipsis}
.dshr-empty{padding:16px 0;font-size:12px;color:var(--dsw-alias-label-secondary)}
.dshr-details{font-size:11px;color:var(--dsw-alias-label-secondary)}
.dshr-details summary{cursor:pointer;padding:4px 0}
.dshr-details ul{margin:8px 0 0;padding-inline-start:18px;overflow-wrap:anywhere}
.dshr-footer{border-top:1px solid var(--dsw-alias-border-l1);padding:9px 22px;flex-wrap:wrap;flex:none;font-size:10px;color:var(--dsw-alias-label-secondary)}
@media(hover:hover){.dshr-dialog button:hover{background:var(--dsw-alias-bg-layer-2)}.dshr-table tbody tr:hover{background:var(--dsw-alias-bg-layer-2)}}
@media(max-width:720px){.dshr-dialog{width:calc(100vw - 16px);max-height:calc(100dvh - 16px);border-radius:12px}.dshr-head{padding:14px}.dshr-body{padding:12px}.dshr-grid{grid-template-columns:minmax(0,1fr)}.dshr-actions{gap:5px}.dshr-head-row{gap:8px}.dshr-actions .dshr-badge{display:none}.dshr-process-name{max-width:180px}.dshr-footer{padding:9px 14px}}
@media(max-width:380px){.dshr-rate-value{font-size:17px;white-space:normal;overflow-wrap:anywhere}.dshr-capacity-grid{grid-template-columns:minmax(0,1fr)}}
@media(pointer:coarse){.dshr-dialog button,.dshr-dialog select{min-height:40px}.dshr-dialog select{font-size:16px}.dshr-dialog .dshr-close{width:40px}.dshr-dock-open{min-height:36px}}
`;

    return {
      inject: ['slots', 'locale'],
      // Pure test surface; does not create timers, import React, or touch the DOM.
      internals: { dictionaries, valid, interval, capacityInterval, sectionFailed, ratio, percent, bytes, rate, time, duration, capacityLabel, sortedProcesses, appendSample, sparkPath, health, createStore, createSnapshotProbe },
      apply(ctx) {
        const React = require('react');
        const h = React.createElement;
        const browserEnv = {
          fetch: (url, options) => fetch(url, options),
          // DSH 0.2.2-rc.5 frontend-static injects <base href="./"> after index transforms.
          // Resolve relative to that base, not to a root-absolute URL (subpath deployments).
          baseURI: () => document.baseURI,
          visible: () => !document.hidden,
          now: () => Date.now(),
          setTimeout: (callback, delay) => setTimeout(callback, delay),
          clearTimeout: (id) => clearTimeout(id),
          AbortController,
          onVisibility(callback) {
            document.addEventListener('visibilitychange', callback);
            return () => document.removeEventListener('visibilitychange', callback);
          },
        };
        const store = createStore(browserEnv);
        const probe = createSnapshotProbe(browserEnv);
        ctx.effect(() => () => store.dispose());
        ctx.effect(() => () => probe.dispose());
        ctx.effect(() => ctx.locale.register('resource-monitor', 'en', dictionaries.en));
        ctx.effect(() => ctx.locale.register('resource-monitor', 'zh', dictionaries.zh));
        const t = ctx.locale.bind('resource-monitor');
        const localeSubscribe = (listener) => ctx.locale.subscribe(listener);
        const localeSnapshot = () => ctx.locale.getSnapshot();
        let opener = null;
        const dockElements = new Set();
        const dialogElements = new Set();
        ctx.effect(() => ctx.get('cordisInspect')?.register({
          manifest: {
            id: 'ResourceMonitorUI', description: 'Read-only diagnostics for the resource monitor Client UI.',
            methods: [{ name: 'status', description: 'Read cached samples, polling state and this plugin’s own element bounds; makes no request and changes no UI.',
              inputSchema: { type: 'object', properties: {}, additionalProperties: false },
              outputSchema: { type: 'object', additionalProperties: true },
            }, {
              name: 'snapshot',
              description: 'Make one read-only authenticated snapshot GET (8s timeout). Independent of UI polling; does not change cached state, visibility or modal. This is transport verification, not a UI interaction test.',
              inputSchema: { type: 'object', properties: { detail: { type: 'boolean' }, sort: { type: 'string', enum: ['cpu', 'memory'] } }, additionalProperties: false },
              outputSchema: { type: 'object', additionalProperties: true },
            }],
          },
          async query(method, input, outer) {
            if (method === 'snapshot') return probe.snapshot(input, outer?.signal);
            if (method !== 'status') throw new Error('Unknown resource monitor inspection method');
            const base = new URL(document.baseURI);
            const bounds = (element) => {
              const rect = element.getBoundingClientRect();
              return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
            };
            return { ...store.inspect(), baseURI: `${base.origin}${base.pathname}`,
              dockBounds: [...dockElements].map(bounds),
              dialogs: [...dialogElements].map((element) => {
                const style = getComputedStyle(element);
                const backdrop = getComputedStyle(element, '::backdrop');
                const title = element.querySelector('h1'); // Only this component's own descendants.
                return {
                  open: element.open, bounds: bounds(element),
                  ariaLabelledBy: element.getAttribute('aria-labelledby'), titleText: title?.textContent ?? null,
                  computedStyle: { pointerEvents: style.pointerEvents, display: style.display, color: style.color,
                    backgroundColor: style.backgroundColor, borderColor: style.borderColor },
                  backdropStyle: { pointerEvents: backdrop.pointerEvents, backgroundColor: backdrop.backgroundColor },
                  themeTokens: Object.fromEntries(['bg-base', 'bg-layer-1', 'bg-overlay', 'border-l2', 'brand-primary', 'label-primary', 'label-secondary']
                    .map((name) => [name, style.getPropertyValue(`--dsw-alias-${name}`).trim()])),
                };
              }),
            };
          },
        }));
        function useLocale() {
          return React.useSyncExternalStore(localeSubscribe, localeSnapshot, localeSnapshot).active;
        }
        function useStore() { return React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot); }
        function Badge({ state }) {
          const status = health(state);
          return h('span', { className: 'dshr-badge', role: 'status' },
            h('span', { className: 'dshr-dot', 'data-health': status, 'aria-hidden': true }), t(status));
        }
        function Meter({ value, label }) {
          const known = valid(value);
          return h('div', { className: 'dshr-meter', role: known ? 'meter' : 'img', 'aria-label': `${label}: ${percent(value, t)}`,
            ...(known ? { 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': clamp(value) } : {}),
          }, known && h('div', { className: 'dshr-meter-fill', 'data-high': value >= 90, style: { width: `${clamp(value)}%` } }));
        }
        function Spark({ state, series, label, ceiling }) {
          const endAt = hostNow(state);
          const maximum = ceiling ?? Math.max(1, ...state.history.flatMap((point) => series.map((key) => valid(point[key]) ? point[key] : 0)));
          return h('svg', { className: 'dshr-spark', viewBox: '0 0 280 46', preserveAspectRatio: 'none', role: 'img',
            'aria-label': t('history', { label, count: state.history.filter((point) => point.at > endAt - HISTORY_MS).length }),
          }, h('path', { className: 'dshr-spark-base', d: 'M0,43H280', fill: 'none' }),
          series.map((key, index) => h('path', { key, className: `dshr-spark-line${index ? ' dshr-secondary' : ''}`, d: sparkPath(state.history, key, maximum, endAt, interval(state.data)) })));
        }
        function Stat({ label, value }) {
          return h('div', { className: 'dshr-stat' }, h('span', { className: 'dshr-muted' }, label), h('span', { className: 'dshr-mono' }, value));
        }
        function Card({ title, aside, className = '', stale = false, partial = false, children }) {
          return h('section', { className: `dshr-card ${className}`, 'aria-label': title },
            h('div', { className: 'dshr-section-head' }, h('h2', null, title), aside),
            (stale || partial) && h('p', { className: 'dshr-section-stale', role: 'status' }, t(stale ? 'statusStale' : 'statusPartial')), children);
        }
        function Dock() {
          useLocale();
          const state = useStore();
          const dockRef = React.useRef(null);
          React.useEffect(() => {
            const element = dockRef.current;
            dockElements.add(element);
            const release = store.mountDock();
            return () => { dockElements.delete(element); release(); };
          }, []);
          const data = state.data;
          const status = health(state);
          const metric = (key, value) => {
            const failed = sectionFailed(data, key === 'read' || key === 'write' ? 'disks' : key);
            return h('span', { className: 'dshr-dock-metric', key, title: failed ? t('statusStale') : undefined },
              h('span', null, t(key)), h('strong', { className: 'dshr-mono' }, value),
              failed && h('span', { className: 'dshr-section-stale' }, t('stale')));
          };
          return h(React.Fragment, null, h('style', null, DOCK_CSS),
            h('div', { ref: dockRef, className: 'dshr-dock', 'data-health': status },
              h('button', { type: 'button', className: 'dshr-dock-open', title: state.dialogError ? t('errorDialog') : t('open'),
                'aria-haspopup': 'dialog', 'aria-expanded': state.open,
                onClick: (event) => { opener = event.currentTarget; store.setOpen(true); },
              }, metric('cpu', percent(data?.cpu?.percent, t)), metric('memory', percent(ratio(data?.memory?.usedBytes, data?.memory?.totalBytes), t)),
              metric('read', rate(data?.disks?.readBytesPerSecond, t)), metric('write', rate(data?.disks?.writeBytesPerSecond, t)),
              h('span', { className: 'dshr-dock-state' }, h(Badge, { state }), h('span', { 'aria-hidden': true }, '↗'))),
              (state.error || state.dialogError) && h('button', { type: 'button', className: 'dshr-dock-retry', onClick: () => store.retry(), title: errorText(state.error, t) || t('errorDialog') }, t('retry'))));
        }
        function Cpu({ state }) {
          const cpu = state.data?.cpu;
          const loads = [0, 1, 2].map((i) => number(cpu?.load?.[i], 2) ?? t('unavailable')).join(' / ');
          return h(Card, { title: t('cpu'), stale: sectionFailed(state.data, 'cpu'), aside: h('span', { className: 'dshr-muted' }, t('minute')) },
            h('div', { className: 'dshr-hero-row' }, h('strong', { className: 'dshr-hero dshr-mono dshr-primary' }, percent(cpu?.percent, t)), h('span', { className: 'dshr-muted' }, t('cpuTotal'))),
            h(Spark, { state, series: ['cpu'], label: t('cpu'), ceiling: 100 }),
            !valid(cpu?.percent) && h('p', { className: 'dshr-note' }, t('cpuWaiting')),
            h(Stat, { label: t('load'), value: loads }),
            h('div', { className: 'dshr-stat-row' }, h(Stat, { label: t('iowait'), value: percent(cpu?.iowaitPercent, t) }), h(Stat, { label: t('steal'), value: percent(cpu?.stealPercent, t) })),
            h('div', { className: 'dshr-cores', tabIndex: 0, role: 'region', 'aria-label': t('perCore') }, list(cpu?.cores).map((core) => h('div', { className: 'dshr-core', key: core.id },
              h('div', { className: 'dshr-core-head dshr-mono' }, h('span', { className: 'dshr-muted', title: t('core', { id: core.id }) }, core.id), h('span', null, percent(core.percent, t))),
              h(Meter, { value: core.percent, label: t('core', { id: core.id }) })))));
        }
        function Memory({ state }) {
          const memory = state.data?.memory;
          const usage = ratio(memory?.usedBytes, memory?.totalBytes);
          const usedOf = (used, total) => t('usedOf', { used: bytes(used, t), total: bytes(total, t) });
          return h(Card, { title: t('memory'), stale: sectionFailed(state.data, 'memory'), aside: h('span', { className: 'dshr-muted' }, t('minute')) },
            h('div', { className: 'dshr-hero-row' }, h('strong', { className: 'dshr-hero dshr-mono dshr-primary' }, percent(usage, t)), h('span', { className: 'dshr-mono dshr-muted' }, usedOf(memory?.usedBytes, memory?.totalBytes))),
            h(Spark, { state, series: ['memory'], label: t('memory'), ceiling: 100 }),
            h(Meter, { value: usage, label: t('memory') }),
            h('div', { className: 'dshr-stats' }, h(Stat, { label: t('available'), value: bytes(memory?.availableBytes, t) }), h(Stat, { label: t('cached'), value: bytes(memory?.cachedBytes, t) })),
            h('div', { className: 'dshr-stat-row' }, h(Stat, { label: t('swap'), value: memory?.swapTotalBytes === 0 ? t('swapOff') : usedOf(memory?.swapUsedBytes, memory?.swapTotalBytes) })));
        }
        function Rates({ first, second, firstValue, secondValue }) {
          return h('div', { className: 'dshr-rate-pair' }, [[first, firstValue], [second, secondValue]].map(([label, value], index) =>
            h('div', { key: label }, h('div', { className: index ? 'dshr-secondary' : 'dshr-primary' }, t(label)), h('div', { className: 'dshr-rate-value dshr-mono' }, rate(value, t)))));
        }
        function Table({ headers, rows, label }) {
          return h('div', { className: 'dshr-scroll', tabIndex: 0, role: 'region', 'aria-label': label }, h('table', { className: 'dshr-table' },
            h('thead', null, h('tr', null, headers.map((key, index) => h('th', { key, scope: 'col', className: index ? 'dshr-numeric' : '' }, t(key))))),
            h('tbody', null, rows.map((row, i) => h('tr', { key: i }, row.map((value, index) => h('td', { key: index, className: `dshr-mono${index ? ' dshr-numeric' : ''}` }, value)))))));
        }
        function Disk({ state }) {
          const disks = state.data?.disks;
          const devices = list(disks?.devices);
          return h(Card, { title: t('disks'), stale: sectionFailed(state.data, 'disks'), aside: h('span', { className: 'dshr-muted' }, t('minute')) },
            h(Rates, { first: 'read', second: 'write', firstValue: disks?.readBytesPerSecond, secondValue: disks?.writeBytesPerSecond }),
            h(Spark, { state, series: ['read', 'write'], label: t('disks') }),
            h('p', { className: 'dshr-note' }, t('diskScope')),
            devices.length ? h(Table, { label: t('devices'), headers: ['device', 'read', 'write', 'iops', 'await', 'util'], rows: devices.map((device) => [
              device.name, rate(device.readBytesPerSecond, t), rate(device.writeBytesPerSecond, t),
              `${number(device.readIops) ?? t('unavailable')} / ${number(device.writeIops) ?? t('unavailable')}`, ms(device.awaitMs, t), percent(device.utilPercent, t),
            ]) }) : h('p', { className: 'dshr-note' }, t('noDevices')));
        }
        function Network({ state }) {
          const network = state.data?.network;
          const interfaces = list(network?.interfaces);
          return h(Card, { title: t('network'), stale: sectionFailed(state.data, 'network'), aside: h('span', { className: 'dshr-muted' }, t('minute')) },
            h(Rates, { first: 'receive', second: 'transmit', firstValue: network?.receiveBytesPerSecond, secondValue: network?.transmitBytesPerSecond }),
            h(Spark, { state, series: ['receive', 'transmit'], label: t('network') }),
            h('p', { className: 'dshr-note' }, t('networkScope')),
            interfaces.length ? h(Table, { label: t('interfaces'), headers: ['interface', 'receive', 'transmit'], rows: interfaces.map((item) => [item.name, rate(item.receiveBytesPerSecond, t), rate(item.transmitBytesPerSecond, t)]) }) : h('p', { className: 'dshr-note' }, t('noInterfaces')));
        }
        function Capacities({ state, locale }) {
          const capacities = list(state.data?.capacities);
          return h(Card, { title: t('capacities'), aside: h('span', { className: 'dshr-muted' }, t('capacityCadence', { seconds: capacityInterval(state.data) / 1000 })) },
            capacities.length ? h('div', { className: 'dshr-capacity-grid' }, capacities.map((item) => {
              const label = capacityLabel(item, t);
              const usage = ratio(item.usedBytes, item.totalBytes);
              const ok = item.status === 'ok';
              const old = valid(item.sampledAt) && hostNow(state) - item.sampledAt > capacityInterval(state.data) * 1.5;
              const status = { loading: 'capacityLoading', error: 'capacityError', timeout: 'capacityTimeout' }[item.status] ?? 'capacityError';
              return h('div', { className: 'dshr-capacity', key: item.path },
                h('div', { className: 'dshr-stat' }, h('div', { className: 'dshr-capacity-title', title: label }, label), h('span', { className: 'dshr-mono' }, ok ? percent(usage, t) : t(status))),
                h('span', { className: 'dshr-path dshr-mono dshr-muted', title: item.path }, item.path),
                h(Meter, { value: ok ? usage : null, label }),
                ok ? h('div', { className: 'dshr-capacity-stat dshr-mono' }, h('span', null, t('usedOf', { used: bytes(item.usedBytes, t), total: bytes(item.totalBytes, t) })), h('span', { className: 'dshr-muted' }, t('capacityFree', { value: bytes(item.availableBytes, t) }))) : null,
                item.error && h('p', { className: 'dshr-capacity-error' }, item.error),
                h('p', { className: 'dshr-note' }, [item.fsType, valid(item.sampledAt) ? t('sampled', { time: time(item.sampledAt, locale, t) }) : t('noSample')].filter(Boolean).join(' · ')),
                old && h('p', { className: 'dshr-capacity-error' }, t('capacityStale')),
                item.scope === 'mount' && h('p', { className: 'dshr-note' }, t('mountScope')));
            })) : h('p', { className: 'dshr-empty' }, t(state.detailPending ? 'detailLoading' : 'noCapacities')));
        }
        function Processes({ state, locale }) {
          const processes = state.data?.processes;
          const items = sortedProcesses(processes?.items, state.sort);
          const sortHeader = (sort, key) => h('th', { scope: 'col', className: 'dshr-numeric', 'aria-sort': state.sort === sort ? 'descending' : 'none' },
            h('button', { type: 'button', className: 'dshr-sort-button', onClick: () => store.setSort(sort) }, t(key), state.sort === sort ? ' ↓' : ''));
          return h(Card, { title: t('processes'), partial: sectionFailed(state.data, 'processes'), className: 'dshr-processes', aside: h('select', { value: state.sort, 'aria-label': t('sort'), onChange: (event) => store.setSort(event.target.value) },
            h('option', { value: 'cpu' }, t('sortCpu')), h('option', { value: 'memory' }, t('sortMemory'))) },
            h('div', { className: 'dshr-stat-row dshr-muted' }, h('span', null, t('processCount', { count: items.length, total: valid(processes?.total) ? processes.total : t('unavailable') })),
              h('span', null, valid(processes?.sampledAt) ? t('sampled', { time: time(processes.sampledAt, locale, t) }) : t('noSample')),
              state.detailPending ? h('span', { role: 'status' }, t('updating')) : valid(processes?.sampledAt) && hostNow(state) - processes.sampledAt >= staleAfter(state.data) ? h('span', null, t('stale')) : null),
            items.length ? h('div', { className: 'dshr-scroll', tabIndex: 0, role: 'region', 'aria-label': t('processes') }, h('table', { className: 'dshr-table' },
              h('thead', null, h('tr', null, h('th', { scope: 'col' }, t('pid')), h('th', { scope: 'col' }, t('user')), h('th', { scope: 'col' }, t('name')), sortHeader('cpu', 'cpu'), sortHeader('memory', 'rss'))),
              h('tbody', null, items.map((item) => h('tr', { key: item.pid }, h('td', { className: 'dshr-mono' }, item.pid), h('td', { className: 'dshr-user', title: item.user }, item.user),
                h('td', { className: 'dshr-process-name dshr-mono', title: item.name }, item.name), h('td', { className: 'dshr-numeric dshr-mono' }, percent(item.cpuPercent, t, false)), h('td', { className: 'dshr-numeric dshr-mono' }, bytes(item.rssBytes, t)))))))
              : h('p', { className: 'dshr-empty' }, t(state.detailPending ? 'detailLoading' : 'noProcesses')),
            h('p', { className: 'dshr-note' }, t('processCpuNote')));
        }
        function Overlay() {
          const locale = useLocale();
          const state = useStore();
          const dialogRef = React.useRef(null);
          const closeRef = React.useRef(null);
          const backdropDown = React.useRef(false);
          const titleId = React.useId();
          const descriptionId = React.useId();
          React.useEffect(() => {
            const element = dialogRef.current;
            dialogElements.add(element);
            const release = store.mountOverlay();
            return () => { dialogElements.delete(element); release(); };
          }, []);
          React.useEffect(() => {
            if (!state.open) return;
            const dialog = dialogRef.current;
            const returnTo = opener;
            try {
              // Native top-layer modal supplies focus containment and background inertness.
              dialog.showModal();
              closeRef.current?.focus({ preventScroll: true });
            } catch {
              store.dialogFailed();
              return;
            }
            return () => {
              if (dialog.open) dialog.close();
              if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
            };
          }, [state.open]);
          const data = state.data;
          const host = data?.host;
          const status = health(state);
          const notice = errorText(state.error, t) || ({ loading: t('statusLoading'), stale: t('statusStale'), paused: t('statusPaused'), partial: t('statusPartial') }[status] ?? '');
          const outside = (event) => {
            if (event.target !== event.currentTarget) return false;
            const bounds = event.currentTarget.getBoundingClientRect();
            return event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom;
          };
          return h(React.Fragment, null, h('style', null, DOCK_CSS + PANEL_CSS),
            h('dialog', { ref: dialogRef, className: 'dshr-dialog', 'aria-labelledby': titleId, 'aria-describedby': descriptionId,
              onCancel: (event) => { event.preventDefault(); store.setOpen(false); },
              onClose: () => { if (!dialogRef.current?.open) store.setOpen(false); },
              onPointerDown: (event) => { backdropDown.current = outside(event); },
              onClick: (event) => { if (backdropDown.current && outside(event)) store.setOpen(false); backdropDown.current = false; },
            },
            h('header', { className: 'dshr-head' },
              h('div', { className: 'dshr-head-row' }, h('div', null, h('h1', { id: titleId }, t('title')),
                h('p', { className: 'dshr-host dshr-muted dshr-mono' }, host ? t('hostLine', { hostname: host.hostname, platform: host.platform, cores: t('cores', { count: valid(host.cpuCount) ? host.cpuCount : t('unavailable') }) }) : t('hostUnknown'))),
                h('div', { className: 'dshr-actions' }, h(Badge, { state }), state.error && h('button', { type: 'button', onClick: () => store.retry() }, t('retry')),
                  h('button', { type: 'button', className: 'dshr-close', ref: closeRef, 'aria-label': t('close'), title: t('close'), onClick: () => store.setOpen(false) }, h('span', { 'aria-hidden': true }, '×')))),
              h('div', { className: 'dshr-meta dshr-muted', id: descriptionId }, h('span', { className: 'dshr-mono' }, data ? t('sampled', { time: time(data.sampledAt, locale, t) }) : t('noSample')),
                h('span', null, t('cadence', { metrics: interval(data) / 1000, capacity: capacityInterval(data) / 1000 })), h('span', null, t('uptime', { duration: duration(host?.uptimeSeconds, t) }))),
              notice && h('p', { className: 'dshr-banner', 'data-health': status, role: 'status' }, state.data && state.error ? `${t('statusStale')} ${notice}` : notice)),
            state.open && h('div', { className: 'dshr-body' },
              h('div', { className: 'dshr-grid' }, h(Cpu, { state }), h(Memory, { state })),
              h('div', { className: 'dshr-grid' }, h(Disk, { state }), h(Network, { state })),
              h(Capacities, { state, locale }), h(Processes, { state, locale }),
              list(data?.errors).length > 0 && h('details', { className: 'dshr-details' }, h('summary', null, t('notes', { count: data.errors.length })),
                h('ul', null, data.errors.map((error, index) => h('li', { key: index }, `${Object.hasOwn(dictionaries.en, error.section) ? t(error.section) : error.section}: ${error.message}`))))),
            h('footer', { className: 'dshr-footer' }, h('span', null, t('minute')), h('span', { className: 'dshr-mono' },
              t('sampler', { value: ms(data?.diagnostics?.sampleDurationMs, t) }), valid(data?.diagnostics?.processDurationMs) ? ` · ${t('processSampler', { value: ms(data.diagnostics.processDurationMs, t) })}` : ''))));
        }
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock', id: 'resource-monitor-strip', order: 20,
        }, Dock));
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay', id: 'resource-monitor-panel', order: 20,
        }, Overlay));
      },
    };
  },
});
