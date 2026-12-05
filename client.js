// Self-contained DSH Client module. No build step, private client imports, or second app.
window.__ModuleLoader__.load({
  id: '@cocop1l0t/dsh-resource-monitor',
  factory(require) {
    const POLL_MS = 2000;
    const TIMEOUT_MS = 8000;
    const STALE_MS = 6000;
    const HISTORY_MS = 60000;
    // Cover 60 seconds even at the shortest accepted client cadence (250ms).
    const HISTORY_SIZE = HISTORY_MS / 250 + 1;
    const dictionaries = {
      en: {
        title: 'Resource monitor', open: 'Open resource monitor', close: 'Close resource monitor', retry: 'Retry',
        cpu: 'CPU', memory: 'Memory', disks: 'Disk I/O', network: 'Network', capacities: 'Storage capacity', processes: 'Processes',
        loading: 'Connecting…', live: 'Live', partial: 'Partial', stale: 'Stale', unavailable: '—', failed: 'Unavailable', paused: 'Paused',
        statusLoading: 'Sampling', statusStale: 'Stale',
        statusPaused: 'Paused (page hidden)', statusPartial: 'Partial',
        errorNetwork: 'Host unreachable · auto-retry', errorTimeout: 'Timeout 8s · auto-retry',
        errorHttp: 'HTTP {status} · auto-retry',
        errorAuth: 'HTTP {status} · reconnect required',
        errorSchema: 'Unsupported data format',
        errorDialog: 'Dialog failed to open',
        hostUnknown: 'Host: —', cores: '{count} cores', hostLine: '{hostname} · {platform} · {cores}',
        sampled: 'Sampled {time}', noSample: 'Not sampled', cadence: 'Metrics {metrics}s · Capacity {capacity}s',
        uptime: 'Uptime {duration}', duration: '{days}d {hours}h {minutes}m',
        cpuTotal: 'Total · 0–100%', load: 'Load · 1 / 5 / 15 min',
        iowait: 'I/O wait', steal: 'Steal', core: 'Core {id}', perCore: 'Per-core usage',
        used: 'Used', available: 'Available', cached: 'Cached', swap: 'Swap', swapOff: 'Not configured',
        usedOf: '{used} / {total}', percent: '{value}%', read: 'Read', write: 'Write', receive: 'Receive', transmit: 'Transmit',
        diskScope: 'Scope: local block devices',
        networkScope: 'Scope: selected physical/VM leaf interfaces · excludes loopback, virtual bridges and tunnels',
        devices: 'Devices', device: 'Device', interfaces: 'Interfaces', interface: 'Interface', iops: 'IOPS · R / W', await: 'Await', util: 'Busy',
        noDevices: 'No data', noInterfaces: 'No data',
        minute: 'Last 1 min', history: '{label}: last minute, {count} samples',
        capacityCadence: 'Async · every {seconds}s', capacityLoading: 'Calculating…', capacityError: 'Unavailable', capacityTimeout: 'Timed out',
        noCapacities: 'No data', capacityFree: '{value} available',
        capacityStale: 'Stale', mountScope: 'Capacity source: mount (statfs)', mountScopeTitle: 'Quota semantics: depend on the mount driver',
        'capacity.system': 'System', 'capacity.data': 'Data', 'capacity.ceph': 'Ceph',
        processCount: 'Top {count} / {total}', processCpuNote: 'Process CPU: 100% = 1 core',
        sort: 'Sort processes', sortCpu: 'CPU usage', sortMemory: 'Memory (RSS)', pid: 'PID', user: 'User', name: 'Process', rss: 'RSS',
        noProcesses: 'No data', updating: 'Updating…',
        notes: 'Collection errors ({count})', sampler: 'Sampler {value}', processSampler: 'Processes {value}',
        'unit.B': 'B', 'unit.KiB': 'KiB', 'unit.MiB': 'MiB', 'unit.GiB': 'GiB', 'unit.TiB': 'TiB', 'unit.PiB': 'PiB',
        perSecond: '{value}/s', milliseconds: '{value} ms',
        every: 'every {seconds}s', loadShort: 'load {values}', diskShort: 'local block devices', netShort: 'selected interfaces',
        hostSummary: '{hostname} · {cores} · up {uptime}', capacityUsed: '{used} / {total} · {free} free',
        cpuAverage: 'avg of {count} cores', sectionFailed: 'Collection failed',
        detailCommand: 'Command', detailCwd: 'Directory', detailParent: 'Parent', detailStarted: 'Started', detailState: 'State', detailThreads: 'Threads', detailCpuTime: 'CPU time', detailMemory: 'Memory',
        detailMemoryValue: 'RSS {rss} · virtual {vsz} · swap {swap}', detailStartedValue: '{time} · up {duration}',
        detailKernel: 'kernel thread · no command line', detailTruncated: '(truncated)', detailDenied: 'no permission', detailLoading: 'Loading…',
        detailExited: 'Exited', detailUnavailable: 'Unreadable', copy: 'Copy', copied: 'Copied', copyFailed: 'Copy failed', expand: 'Show details for {name}', collapse: 'Hide details for PID {pid}',
        'state.R': 'running', 'state.S': 'sleeping', 'state.D': 'I/O wait', 'state.Z': 'zombie', 'state.T': 'stopped', 'state.t': 'traced', 'state.I': 'idle', 'state.X': 'dead',
        overview: 'Overview', splitColumns: 'Resize columns', splitRows: 'Resize storage and processes', splitHint: 'Drag: resize · Double-click: reset',
        model: 'Model', modelHealth: 'Model health', healthWindow: 'Last {count}', healthWindowPartial: 'Last {count}/{size}',
        rpm: 'RPM', healthShort: 'Health', recentMinute: 'Last 1 min', recentValue: '{requests} req · health {health}',
        recentTooltip: 'RPM: {requests} in the last minute · health: {health} over the last {count} chat attempts',
        healthTooltip: 'Model health {value} · last {count}', agoDays: '{value} d', agoHours: '{value} h', agoMinutes: '{value} min',
        healthInsufficient: 'No scored attempts',
        healthNone: 'No finished chat requests', healthFew: 'Scored {count}/{min}', healthIdle: 'Idle {duration}', healthUnavailable: 'Unavailable',
        'health.success': 'Succeeded', 'health.failure': 'Provider errors', 'health.config': 'Config errors',
        'health.refused': 'Refused / quota', 'health.aborted': 'Cancelled',
        latency: 'Duration p50 / p95', latencyTitle: 'Duration: dispatch → final chunk · successful only · p95: ≥ 20 samples', windowSince: 'Window start', lastError: 'Last error', lastErrorValue: '{code} · {time}',
        modelCol: 'Model', healthCol: 'Health', errorsCol: 'Errors', p95: 'p95', perModel: 'Per model',
        rpmTitle: 'Requests sent in the last 60 seconds · this provider/model · all purposes, retries and in-flight requests included',
        modelWindowTitle: 'Last {size} finished requests per model · all purposes',
        modelSamples: 'Health = succeeded ÷ (succeeded + provider errors) · last {size} finished requests · samples: {count}, scored: {scored} · all purposes',
        modelErrorsTitle: 'Provider errors in the last {size} finished requests per model',
        modelP95Title: 'p95 duration: dispatch → final chunk · successful requests among the last {size} finished per model · ≥20 successful samples',
        modelTableNote: 'RPM: last 60 s · other stats: last {size} finished/model · select health for samples',
        modelSamplesAction: '{model}: health {value} · sample details',
        noModels: 'No data', byPurpose: 'By purpose',
        'purpose.chat': 'Chat', 'purpose.compaction': 'Compaction', 'purpose.session-title': 'Title', 'purpose.auto-review': 'Auto review',
        healthTimeline: 'Attempts/min · all purposes · {minutes} min', timelineStart: '{minutes} min ago', timelineEnd: 'now', timelinePeak: 'peak {count}/min', notScored: 'Not scored',
        timelineAria: 'Last {minutes} min: {success} succeeded, {failure} provider errors, {other} not scored', purposeValue: '{health} · {count}',
        seconds: '{value} s',
        healthFormula: 'Health = succeeded ÷ (succeeded + provider errors) · window: last {size} · retries counted separately · not scored: config / refused / cancelled · headline: chat only',
        healthNote: 'Outcome window {size}/row · since {time}',
      },
      zh: {
        title: '资源监控', open: '打开资源监控', close: '关闭资源监控', retry: '重试',
        cpu: 'CPU', memory: '内存', disks: '磁盘 I/O', network: '网络', capacities: '存储容量', processes: '进程',
        loading: '连接中…', live: '实时', partial: '部分缺失', stale: '已过期', unavailable: '—', failed: '不可用', paused: '已暂停',
        statusLoading: '采样中', statusStale: '已过期',
        statusPaused: '已暂停（页面隐藏）', statusPartial: '部分缺失',
        errorNetwork: '主机不可达 · 自动重试', errorTimeout: '超时 8s · 自动重试',
        errorHttp: 'HTTP {status} · 自动重试',
        errorAuth: 'HTTP {status} · 需重新连接',
        errorSchema: '数据格式不支持',
        errorDialog: '无法打开弹窗',
        hostUnknown: '主机: —', cores: '{count} 核', hostLine: '{hostname} · {platform} · {cores}',
        sampled: '采样 {time}', noSample: '未采样', cadence: '指标 {metrics} 秒 · 容量 {capacity} 秒',
        uptime: '运行 {duration}', duration: '{days}天 {hours}小时 {minutes}分钟',
        cpuTotal: '总占用 · 0–100%', load: '负载 · 1 / 5 / 15 分钟',
        iowait: 'I/O 等待', steal: '被抢占', core: '核心 {id}', perCore: '各核心占用',
        used: '已用', available: '可用', cached: '缓存', swap: '交换空间', swapOff: '未配置',
        usedOf: '{used} / {total}', percent: '{value}%', read: '读取', write: '写入', receive: '接收', transmit: '发送',
        diskScope: '范围: 本地块设备',
        networkScope: '范围: 选定物理/虚拟机叶子接口 · 排除回环、虚拟网桥与隧道',
        devices: '设备', device: '设备', interfaces: '接口', interface: '接口', iops: 'IOPS · 读 / 写', await: '等待', util: '繁忙度',
        noDevices: '无数据', noInterfaces: '无数据',
        minute: '最近 1 分钟', history: '{label}：最近 1 分钟，{count} 个样本',
        capacityCadence: '异步 · 每 {seconds} 秒', capacityLoading: '计算中…', capacityError: '不可用', capacityTimeout: '已超时',
        noCapacities: '无数据', capacityFree: '可用 {value}',
        capacityStale: '已过期', mountScope: '容量来源: 挂载 (statfs)', mountScopeTitle: '配额口径: 取决于挂载驱动',
        'capacity.system': '系统盘', 'capacity.data': '数据盘', 'capacity.ceph': 'Ceph',
        processCount: '前 {count} / 共 {total}', processCpuNote: '进程 CPU: 100% = 1 核',
        sort: '进程排序', sortCpu: 'CPU 占用', sortMemory: '内存（RSS）', pid: 'PID', user: '用户', name: '进程', rss: '内存',
        noProcesses: '无数据', updating: '更新中…',
        notes: '采集异常（{count}）', sampler: '采样耗时 {value}', processSampler: '进程采样 {value}',
        'unit.B': 'B', 'unit.KiB': 'KiB', 'unit.MiB': 'MiB', 'unit.GiB': 'GiB', 'unit.TiB': 'TiB', 'unit.PiB': 'PiB',
        perSecond: '{value}/秒', milliseconds: '{value} 毫秒',
        every: '每 {seconds} 秒', loadShort: '负载 {values}', diskShort: '本地块设备', netShort: '选定接口',
        hostSummary: '{hostname} · {cores} · 运行 {uptime}', capacityUsed: '{used} / {total} · 可用 {free}',
        cpuAverage: '{count} 核平均', sectionFailed: '采集失败',
        detailCommand: '命令', detailCwd: '目录', detailParent: '父进程', detailStarted: '启动', detailState: '状态', detailThreads: '线程', detailCpuTime: 'CPU 时间', detailMemory: '内存',
        detailMemoryValue: '实际 {rss} · 虚拟 {vsz} · Swap {swap}', detailStartedValue: '{time} · 运行 {duration}',
        detailKernel: '内核线程 · 无命令行', detailTruncated: '（已截断）', detailDenied: '无权限', detailLoading: '加载中…',
        detailExited: '已退出', detailUnavailable: '不可读', copy: '复制', copied: '已复制', copyFailed: '复制失败', expand: '查看 {name} 的详情', collapse: '收起进程 {pid} 的详情',
        'state.R': '运行中', 'state.S': '睡眠', 'state.D': '等待 I/O', 'state.Z': '僵尸', 'state.T': '已停止', 'state.t': '被跟踪', 'state.I': '空闲', 'state.X': '已退出',
        overview: '资源概览', splitColumns: '调整左右栏宽度', splitRows: '调整存储与进程高度', splitHint: '拖动: 调整 · 双击: 恢复',
        model: '模型', modelHealth: '模型健康度', healthWindow: '最近 {count} 次', healthWindowPartial: '最近 {count}/{size} 次',
        rpm: 'RPM', healthShort: '健康度', recentMinute: '最近 1 分钟', recentValue: '{requests} 次 · 健康度 {health}',
        recentTooltip: 'RPM: 最近 1 分钟 {requests} 次 · 健康度: 最近 {count} 次对话请求 {health}',
        healthTooltip: '模型健康度 {value} · 最近 {count} 次', agoDays: '{value} 天', agoHours: '{value} 小时', agoMinutes: '{value} 分钟',
        healthInsufficient: '无可计分请求',
        healthNone: '暂无已结束的对话请求', healthFew: '计分 {count}/{min}', healthIdle: '空闲 {duration}', healthUnavailable: '不可用',
        'health.success': '成功', 'health.failure': '服务商错误', 'health.config': '配置错误',
        'health.refused': '拒绝 / 额度', 'health.aborted': '已取消',
        latency: '耗时 p50 / p95', latencyTitle: '耗时: 发出 → 最后分片 · 仅成功请求 · p95: ≥ 20 样本', windowSince: '窗口起点', lastError: '最近错误', lastErrorValue: '{code} · {time}',
        modelCol: '模型', healthCol: '健康度', errorsCol: '错误', p95: 'p95', perModel: '按模型',
        rpmTitle: '最近 60 秒内发出的请求数 · 当前服务商/模型 · 含全部用途、重试和进行中的请求',
        modelWindowTitle: '每模型最近 {size} 次已结束请求 · 全部用途',
        modelSamples: '健康度 = 成功 ÷（成功 + 服务商错误）· 最近 {size} 次已结束请求 · 当前样本 {count} 次，可计分 {scored} 次 · 全部用途',
        modelErrorsTitle: '每模型最近 {size} 次已结束请求中的服务商错误数',
        modelP95Title: 'p95 耗时：发出 → 最后分片 · 每模型最近 {size} 次已结束请求中的成功请求 · 至少 20 个成功样本',
        modelTableNote: 'RPM：最近 60 秒 · 其余统计：每模型最近 {size} 次已结束请求 · 点击健康度查看样本',
        modelSamplesAction: '{model}：健康度 {value} · 样本详情',
        noModels: '无数据', byPurpose: '按用途',
        'purpose.chat': '对话', 'purpose.compaction': '压缩', 'purpose.session-title': '标题', 'purpose.auto-review': '自动审查',
        healthTimeline: '请求/分钟 · 全部用途 · {minutes} 分钟', timelineStart: '{minutes} 分钟前', timelineEnd: '现在', timelinePeak: '峰值 {count}/分钟', notScored: '不计分',
        timelineAria: '最近 {minutes} 分钟：成功 {success} 次，服务商错误 {failure} 次，不计分 {other} 次', purposeValue: '{health} · {count} 次',
        seconds: '{value} 秒',
        healthFormula: '健康度 = 成功 ÷ (成功 + 服务商错误) · 窗口: 最近 {size} 次 · 重试单独计数 · 不计分: 配置错误/拒绝/取消 · 总览: 仅对话',
        healthNote: '结果窗口 {size} 次/项 · 统计起点 {time}',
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
    // Older Hosts lack per-model RPM: unknown must not look like an idle model (0).
    const requestCount = (value, t) => valid(value) && Number.isInteger(value) ? String(value) : t('unavailable');
    // New Hosts separate identity from truncated labels; retain old-Host compatibility.
    const modelRowKey = (item) => typeof item.id === 'string' && /^[a-f0-9]{64}$/.test(item.id)
      ? item.id : JSON.stringify([item.provider, item.model]);
    function bytes(value, t) {
      if (!valid(value)) return t('unavailable');
      const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
      const index = value === 0 ? 0 : Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
      const safeIndex = Math.max(0, index);
      const scaled = value / 1024 ** safeIndex;
      return `${scaled.toFixed(safeIndex === 0 || scaled >= 100 ? 0 : 1)} ${t(`unit.${units[safeIndex]}`)}`;
    }
    // Used and total share the total's unit so the pair reads at a glance: "32.8 / 62.3 GiB".
    function memoryAmount(memory, t) {
      const used = memory?.usedBytes;
      const total = memory?.totalBytes;
      if (!valid(total) || total <= 0) return t('usedOf', { used: bytes(used, t), total: bytes(total, t) });
      const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
      const index = Math.max(0, Math.min(units.length - 1, Math.floor(Math.log(total) / Math.log(1024))));
      const digits = index === 0 ? 0 : 1;
      return `${valid(used) ? (used / 1024 ** index).toFixed(digits) : t('unavailable')} / ${(total / 1024 ** index).toFixed(digits)} ${t(`unit.${units[index]}`)}`;
    }
    function memorySummary(memory, t) {
      return `${memoryAmount(memory, t)} · ${percent(ratio(memory?.usedBytes, memory?.totalBytes), t)}`;
    }
    // Shell-like rendering of argv: arguments with spaces or special characters are quoted.
    function formatCommand(args) {
      if (!Array.isArray(args)) return '';
      return args.filter((arg) => typeof arg === 'string')
        .map((arg) => arg !== '' && /^[\w@%+=:,./~-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`).join(' ');
    }
    // CPU time like ps(1): H:MM:SS, with days when longer than a day.
    function cpuClock(seconds) {
      if (!valid(seconds)) return null;
      const total = Math.floor(seconds);
      const days = Math.floor(total / 86400);
      const pad = (value) => String(value).padStart(2, '0');
      const clock = `${Math.floor(total / 3600) % 24}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`;
      return days ? `${days}-${clock}` : clock;
    }
    // Discrete tone: fallback colour (when color-mix is unsupported) and the unknown/stale state.
    const usageTone = (value) => !valid(value) ? 'unknown' : value >= 90 ? 'critical' : value >= 60 ? 'elevated' : 'normal';
    // Continuous load colour, built only from theme tokens:
    // 0–60% green · 60→80% green→yellow · 80→95% yellow→red · ≥95% red.
    const SUCCESS = 'var(--dsw-alias-state-success-primary)';
    const WARN = 'var(--dsw-alias-state-warn-primary)';
    const ERROR = 'var(--dsw-alias-state-error-primary)';
    function loadColor(value) {
      if (!valid(value)) return undefined;
      const v = clamp(value);
      const mix = (to, from, start, end) => `color-mix(in srgb, ${to} ${((v - start) / (end - start) * 100).toFixed(1)}%, ${from})`;
      if (v <= 60) return SUCCESS;
      if (v < 80) return mix(WARN, SUCCESS, 60, 80);
      if (v < 95) return mix(ERROR, WARN, 80, 95);
      return ERROR;
    }
    // Model health runs the other way (high is good):
    // ≥98% green · 98→90% green→yellow · 90→75% yellow→red · <75% red.
    const healthTone = (value) => !valid(value) ? 'unknown' : value >= 98 ? 'normal' : value >= 90 ? 'elevated' : 'critical';
    function healthColor(value) {
      if (!valid(value)) return undefined;
      const v = clamp(value);
      const mix = (to, from, start, end) => `color-mix(in srgb, ${to} ${((start - v) / (start - end) * 100).toFixed(1)}%, ${from})`;
      if (v >= 98) return SUCCESS;
      if (v > 90) return mix(WARN, SUCCESS, 98, 90);
      if (v > 75) return mix(ERROR, WARN, 90, 75);
      return ERROR;
    }
    // Header colour policy: four discrete levels, so only crossing a threshold changes colour and
    // a normal box shows none at all (level 0 keeps the theme text colour).
    //   CPU, memory (higher is worse): <50 · 50–69 · 70–84 · ≥85
    //   RPM         (higher is worse): <30 · 30–59 · 60–89 · ≥90
    //   health      (lower is worse): ≥90 · 80–89 · 75–79 · <75
    const LOAD_TIERS = [50, 70, 85];
    const RPM_TIERS = [30, 60, 90];
    const HEALTH_TIERS = [90, 80, 75];
    const ALARM_LEVEL = 3;
    // Counts are not percentages: compare the value as reported, never clamped to 100.
    function loadLevel(value, tiers = LOAD_TIERS) {
      if (!valid(value)) return 0;
      return value >= tiers[2] ? ALARM_LEVEL : value >= tiers[1] ? 2 : value >= tiers[0] ? 1 : 0;
    }
    function healthLevel(value) {
      if (!valid(value)) return 0;
      return value < HEALTH_TIERS[2] ? ALARM_LEVEL : value < HEALTH_TIERS[1] ? 2 : value < HEALTH_TIERS[0] ? 1 : 0;
    }
    // Inline style for a meter fill; stale data keeps the CSS idle grey.
    const fillStyle = (value, fresh, color = loadColor) => ({ width: `${clamp(value).toFixed(1)}%`, ...(fresh ? { backgroundColor: color(value) } : {}) });
    // Host snapshots without the field (older Host, or no LLM service) report null.
    const llmHealthOf = (data) => data?.llmHealth && typeof data.llmHealth === 'object' && data.llmHealth.overall ? data.llmHealth : null;
    // One-minute window over every purpose (Hosts before this field report null).
    const recentOf = (healthData) => healthData?.recent && typeof healthData.recent === 'object' ? healthData.recent : null;
    const windowSize = (healthData) => valid(healthData?.windowSize) ? healthData.windowSize : 100;
    // A count window never ages and retries count separately, so colour is withheld for a
    // handful of samples and for a rating whose last chat request is long past.
    function healthRating(healthData, summary = healthData?.overall) {
      const reliableAfter = valid(healthData?.reliableAfter) ? healthData.reliableAfter : 10;
      const staleAfterMs = valid(healthData?.staleAfterMs) ? healthData.staleAfterMs : 30 * 60_000;
      const scored = valid(summary?.scored) ? summary.scored : 0;
      return {
        scored, reliableAfter,
        reliable: scored >= reliableAfter,
        idle: valid(summary?.idleMs) && summary.idleMs > staleAfterMs,
      };
    }
    function latency(value, t) {
      if (!valid(value)) return t('unavailable');
      return value < 1000 ? t('milliseconds', { value: Math.round(value) }) : t('seconds', { value: (value / 1000).toFixed(1) });
    }
    const purposeLabel = (purpose, t) => Object.hasOwn(dictionaries.en, `purpose.${purpose}`) ? t(`purpose.${purpose}`) : purpose;
    // Total CPU is the average over every logical core (0–100%).
    const coreCount = (data) => valid(data?.host?.cpuCount) && data.host.cpuCount > 0 ? data.host.cpuCount
      : list(data?.cpu?.cores).length || null;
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
    // Compact age for idle notices: the largest one or two non-zero units, e.g. "2 h 5 min".
    function ago(ms, t) {
      if (!valid(ms)) return t('unavailable');
      const minutes = Math.max(1, Math.floor(ms / 60000));
      const days = Math.floor(minutes / 1440);
      const hours = Math.floor(minutes / 60) % 24;
      const parts = days ? [t('agoDays', { value: days }), hours && t('agoHours', { value: hours })]
        : hours ? [t('agoHours', { value: hours }), minutes % 60 && t('agoMinutes', { value: minutes % 60 })]
          : [t('agoMinutes', { value: minutes })];
      return parts.filter(Boolean).join(' ');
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
    function processView(state) {
      const items = sortedProcesses(state.data?.processes?.items, state.sort);
      const pid = state.expandedPid;
      const pinnedPid = Number.isSafeInteger(pid) && pid > 0 && !items.some(item => item.pid === pid) ? pid : null;
      return { items, pinnedPid, showTable: items.length > 0 || pinnedPid !== null };
    }
    // One feedback timer and operation generation per mounted detail. The newest copy wins;
    // disposal invalidates both pending clipboard promises and timer callbacks.
    function createCopyFeedback(env, publish) {
      let disposed = false;
      let generation = 0;
      let timer = null;
      const clear = () => { if (timer !== null) env.clearTimeout(timer); timer = null; };
      return {
        async copy(command) {
          if (disposed) return;
          const current = ++generation;
          clear();
          publish(null);
          let result = 'copied';
          try { await env.writeText(command); } catch { result = 'copyFailed'; }
          if (disposed || current !== generation) return;
          publish(result);
          timer = env.setTimeout(() => {
            if (disposed || current !== generation) return;
            timer = null;
            publish(null);
          }, 1500);
        },
        dispose() { disposed = true; generation += 1; clear(); },
      };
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
      return [...history.filter((item) => item.at !== sample.at && item.at >= sample.at - HISTORY_MS), sample].slice(-HISTORY_SIZE);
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
    const sectionFresh = (state, section) => !!state.data && health(state) !== 'stale' && !sectionFailed(state.data, section);
    function capacityView(state, item) {
      const hasCapacity = valid(item.totalBytes) && valid(item.usedBytes) && valid(item.availableBytes);
      const old = !valid(item.sampledAt) || hostNow(state) - item.sampledAt > capacityInterval(state.data) * 1.5;
      const refreshing = item.status === 'loading' && hasCapacity;
      const fresh = sectionFresh(state, 'capacities') && hasCapacity && (item.status === 'ok' || refreshing) && !old;
      const statusKey = item.status === 'ok' || refreshing ? (fresh ? null : 'capacityStale')
        : ({ loading: 'capacityLoading', error: 'capacityError', timeout: 'capacityTimeout' }[item.status] ?? 'capacityError');
      return { hasCapacity, fresh, statusKey };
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
      let state = { data: null, freshAt: null, history: [], open: false, sort: 'cpu', expandedPid: null, error: null, hidden: !env.visible(), now: env.now(), detailPending: false, dialogError: false };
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
        const request = { controller: new env.AbortController(), cancelled: false, timedOut: false, detail: state.open, sort: state.sort, pid: state.open ? state.expandedPid : null, timeout: null };
        inflight = request;
        lastRequest = { at: env.now(), detail: request.detail, sort: request.sort, status: null, error: null };
        request.timeout = env.setTimeout(() => { request.timedOut = true; request.controller.abort(); }, TIMEOUT_MS);
        try {
          const url = new URL('api/resource-monitor/snapshot', env.baseURI());
          url.searchParams.set('detail', request.detail ? '1' : '0');
          url.searchParams.set('sort', request.sort);
          if (request.pid !== null) url.searchParams.set('pid', String(request.pid));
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
              detailPending: state.open && (!request.detail || request.sort !== state.sort || request.pid !== state.expandedPid),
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
          publish({ open, detailPending: open, dialogError: false, ...(open ? {} : { expandedPid: null }) });
          syncActivity();
        },
        setSort(sort) {
          if (!['cpu', 'memory'].includes(sort) || state.sort === sort) return;
          publish({ sort, detailPending: state.open });
          if (state.open) requestNow();
        },
        // Expand one process row (or collapse it when clicked again); its detail rides on the
        // same single-flight poll, so no extra concurrent request is created.
        setExpanded(pid) {
          if (!state.open) return;
          const next = state.expandedPid === pid ? null : pid;
          publish({ expandedPid: next, detailPending: next !== null });
          if (next !== null) requestNow();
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

    // Visual rules: neutral text (label-primary/secondary) only; colour is reserved for data
    // marks (meters, sparklines, status dots). Load tone: <80 success, 80-90 warn, >=90 error.
    const DOCK_CSS = `
.dshr-dock{display:inline-flex;align-items:center;gap:4px;min-width:0;flex:none;font:inherit;font-size:11px;line-height:12px;color:var(--dsw-alias-label-secondary)}
.dshr-dock button{font:inherit;color:inherit;cursor:pointer;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;min-height:24px}
.dshr-pill{display:grid;grid-template-columns:auto 6ch auto 6ch;align-items:baseline;column-gap:6px;row-gap:3px;padding:2px 10px;line-height:11px;white-space:nowrap;text-align:start}
.dshr-pm-value{text-align:end}.dshr-pm-label:nth-child(4n+3){margin-inline-start:4px}
.dshr-pill b{font-weight:600;font-size:10px;color:var(--dsw-alias-label-primary);transition:color .4s ease}
.dshr-pill [data-stale=true]{color:var(--dsw-alias-label-secondary)}
.dshr-pill b[data-level="1"]{color:var(--dsw-alias-state-warn-primary);color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 80%,var(--dsw-alias-label-primary))}
.dshr-pill b[data-level="2"]{color:var(--dsw-alias-state-warn-primary);color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,var(--dsw-alias-state-warn-primary))}
.dshr-pill b[data-level="3"]{color:var(--dsw-alias-state-error-primary);animation:dshr-alarm 1.4s ease-in-out infinite}
@keyframes dshr-alarm{0%,100%{color:var(--dsw-alias-state-error-primary);opacity:1}50%{color:var(--dsw-alias-state-warn-primary);opacity:.6}}
.dshr-pill .dshr-dot{grid-column:5;grid-row:1 / 3;align-self:center}
.dshr-dock .dshr-retry{padding:2px 8px}
.dshr-fill{transition:width .4s ease,background-color .4s ease}
@media(prefers-reduced-motion:reduce){.dshr-fill,.dshr-pill b{transition:none}.dshr-pill b[data-level="3"]{animation:none;color:var(--dsw-alias-state-error-primary);opacity:1}}
.dshr-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums}
.dshr-fill[data-tone=normal]{background:var(--dsw-alias-state-success-primary)}
.dshr-fill[data-tone=elevated]{background:var(--dsw-alias-state-warn-primary)}
.dshr-fill[data-tone=critical]{background:var(--dsw-alias-state-error-primary)}
.dshr-dot{display:inline-block;flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-idle-primary)}
.dshr-dot[data-health=live]{background:var(--dsw-alias-state-success-primary)}
.dshr-dot[data-health=stale],.dshr-dot[data-health=partial]{background:var(--dsw-alias-state-warn-primary)}
.dshr-dot[data-health=failed]{background:var(--dsw-alias-state-error-primary)}
.dshr-dock button:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:1px}
@media(hover:hover){.dshr-dock button:hover{background:var(--dsw-alias-bg-layer-2)}}
@media(pointer:coarse){.dshr-dock button{min-height:36px}}
`;
    const PANEL_CSS = `
.dshr-dialog{pointer-events:auto;box-sizing:border-box;width:min(1100px,calc(100vw - 32px));max-width:none;height:min(820px,calc(100dvh - 48px));max-height:calc(100dvh - 48px);padding:0;margin:auto;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1.45;overflow:hidden}
.dshr-dialog{box-shadow:var(--dsw-elevation-prominent,none)}
.dshr-dialog[open]{display:flex;flex-direction:column;animation:dshr-pop .14s ease-out}
/* A light translucent scrim keeps the conversation visible behind the panel (the opaque overlay
   surface colour would paint the whole page grey); the panel's shadow and border separate it. */
.dshr-dialog::backdrop{background:var(--dsw-alias-bg-mask-2);pointer-events:auto;animation:dshr-fade .14s ease-out}
@keyframes dshr-pop{from{opacity:0;transform:translateY(4px) scale(.99)}}
@keyframes dshr-fade{from{opacity:0}}
@media(prefers-reduced-motion:reduce){.dshr-dialog[open],.dshr-dialog::backdrop{animation:none}}
.dshr-dialog *{box-sizing:border-box}
.dshr-dialog h1,.dshr-dialog h2,.dshr-dialog p{margin:0}
.dshr-dialog button{font:inherit;color:var(--dsw-alias-label-primary);background:transparent;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;cursor:pointer;padding:2px 10px;min-height:26px}
.dshr-dialog button:focus-visible,.dshr-dialog summary:focus-visible,.dshr-col:focus-visible,.dshr-pane:focus-visible,.dshr-scroll:focus-visible,.dshr-cores:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:1px}
.dshr-muted{color:var(--dsw-alias-label-secondary)}
.dshr-head{flex:none;display:flex;align-items:center;gap:12px;padding:10px 16px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dshr-dialog h1{font-size:14px;font-weight:600;flex:none}
.dshr-host{flex:1;min-width:0;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary)}
.dshr-status{display:inline-flex;align-items:center;gap:6px;flex:none;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dshr-dialog .dshr-close{border-color:transparent;width:28px;padding:0;font-size:18px;line-height:1}
.dshr-banner{flex:none;padding:6px 16px;border-bottom:1px solid var(--dsw-alias-border-l1);border-inline-start:3px solid var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 10%,transparent)}
.dshr-banner[data-health=failed]{border-inline-start-color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.dshr-body{flex:1;min-height:0;overflow:hidden;display:grid;grid-template-columns:minmax(0,var(--dshr-split-x,58%)) 8px minmax(0,1fr)}
.dshr-col{min-width:0;min-height:0;overflow:auto;overscroll-behavior:contain;display:flex;flex-direction:column}
.dshr-side{display:grid;grid-template-rows:minmax(0,var(--dshr-split-y,38%)) 8px minmax(0,1fr);overflow:hidden}
.dshr-pane{min-height:0;min-width:0;overflow:auto;overscroll-behavior:contain}
.dshr-pane>.dshr-sec{border-bottom:0}
.dshr-pane-procs{display:flex;flex-direction:column;overflow:hidden}
.dshr-pane-procs>.dshr-procs{flex:1;min-height:0;display:flex;flex-direction:column}
.dshr-split{position:relative;touch-action:none;outline:none;user-select:none}
.dshr-split::before{content:"";position:absolute;background:var(--dsw-alias-border-l1);transition:background-color .15s,box-shadow .15s}
.dshr-split-x{cursor:col-resize}.dshr-split-x::before{top:0;bottom:0;left:3.5px;width:1px}
.dshr-split-y{cursor:row-resize}.dshr-split-y::before{left:0;right:0;top:3.5px;height:1px}
.dshr-split:hover::before,.dshr-split:focus-visible::before,.dshr-split:active::before{background:var(--dsw-alias-label-secondary);box-shadow:0 0 0 1px var(--dsw-alias-label-secondary)}
.dshr-sec{padding:10px 16px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);min-width:0}
.dshr-col>.dshr-sec:last-child{border-bottom:0}
.dshr-sec-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:6px}
.dshr-dialog h2{font-size:12px;font-weight:600}
.dshr-sec-aside{color:var(--dsw-alias-label-secondary);text-align:end;min-width:0}
.dshr-flag{margin-bottom:6px!important;color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 55%,var(--dsw-alias-label-primary))}
.dshr-lead{display:flex;align-items:center;gap:12px;min-width:0}
.dshr-big{font-size:20px;line-height:24px;font-weight:600;flex:none;min-width:64px}
.dshr-cpu-meaning{flex:none}
.dshr-big[data-tone=unknown]{color:var(--dsw-alias-label-secondary)}
.dshr-lead .dshr-spark,.dshr-lead .dshr-bar{flex:1;min-width:60px}
.dshr-spark{display:block;height:32px;color:var(--dsw-alias-state-success-primary)}
.dshr-spark-line{fill:none;stroke:currentColor;stroke-width:2;stroke-linejoin:round;stroke-linecap:round;vector-effect:non-scaling-stroke}
.dshr-spark-line.dshr-s2{stroke:var(--dsw-alias-label-secondary);stroke-dasharray:3 3}
.dshr-spark-base{stroke:var(--dsw-alias-border-l1);stroke-width:1;vector-effect:non-scaling-stroke}
.dshr-bar{height:6px;border-radius:3px;background:var(--dsw-alias-bg-layer-2);overflow:hidden}
.dshr-fill{height:100%;border-radius:inherit;background:var(--dsw-alias-state-idle-primary)}
.dshr-kvs{display:flex;flex-wrap:wrap;gap:2px 16px;margin-top:6px}
.dshr-kv{display:inline-flex;align-items:baseline;gap:6px;white-space:nowrap}
.dshr-kv>span:first-child{color:var(--dsw-alias-label-secondary)}
.dshr-sw{display:inline-block;width:12px;height:0;border-top:2px solid var(--dsw-alias-state-success-primary);vertical-align:middle;margin-inline-end:4px}
.dshr-sw.dshr-s2{border-top-style:dashed;border-top-color:var(--dsw-alias-label-secondary)}
.dshr-rates{display:grid;gap:2px;flex:none;min-width:150px}
.dshr-cores{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:3px 14px;margin-top:8px;max-height:140px;overflow:auto;overscroll-behavior:contain}
.dshr-core{display:grid;grid-template-columns:18px minmax(0,1fr) 44px;align-items:center;gap:6px;font-size:11px;line-height:14px}
.dshr-core .dshr-bar{height:4px}
.dshr-core>span:last-child{text-align:end}
.dshr-scroll{overflow:auto;min-height:0;overscroll-behavior:contain;margin-top:8px}
.dshr-table{width:100%;border-collapse:collapse;white-space:nowrap}
.dshr-table th{text-align:start;font-weight:400;color:var(--dsw-alias-label-secondary);padding:3px 8px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);position:sticky;top:0;z-index:1}
.dshr-table td{padding:3px 8px;line-height:16px}
.dshr-table th:first-child,.dshr-table td:first-child{padding-inline-start:0}
.dshr-table th:last-child,.dshr-table td:last-child{padding-inline-end:0}
.dshr-table .dshr-num{text-align:end}
.dshr-procs .dshr-scroll{flex:1;min-height:0}
.dshr-procs .dshr-table{table-layout:fixed;min-width:360px}
.dshr-procs col.dshr-c-pid{width:64px}.dshr-procs col.dshr-c-user{width:88px}.dshr-procs col.dshr-c-cpu{width:72px}.dshr-procs col.dshr-c-mem{width:88px}
.dshr-procs td{overflow:hidden;text-overflow:ellipsis}
.dshr-proc-row{cursor:pointer}
.dshr-proc-row[data-open=true]>td{background:var(--dsw-alias-bg-layer-1)}
.dshr-dialog .dshr-proc-toggle{border:0;padding:0;min-height:0;background:transparent;color:inherit;font:inherit;text-align:start;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer;border-radius:3px}
.dshr-caret{display:inline-block;width:12px;color:var(--dsw-alias-label-secondary)}
.dshr-proc-detail-row>td{background:var(--dsw-alias-bg-layer-1);padding:6px 10px 10px 12px!important;white-space:normal;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dshr-proc-detail{display:grid;grid-template-columns:auto minmax(0,1fr);gap:3px 12px;margin:0}
.dshr-proc-detail dt{color:var(--dsw-alias-label-secondary)}
.dshr-proc-detail dd{margin:0;min-width:0;overflow-wrap:anywhere}
.dshr-proc-facts{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:3px 12px}
.dshr-proc-facts dd{margin-inline-end:8px}
.dshr-proc-command{display:flex;align-items:flex-start;gap:8px}
.dshr-proc-command code{flex:1;min-width:0;max-height:7.5em;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font-size:11px;line-height:1.5}
.dshr-dialog .dshr-copy{flex:none;min-height:22px;padding:0 8px;font-size:11px}
.dshr-proc-pinned{margin-bottom:4px!important;font-weight:600}
.dshr-dialog .dshr-sort{border:0;padding:0;min-height:0;color:inherit;border-radius:3px}
.dshr-sort[aria-pressed=true]{color:var(--dsw-alias-label-primary);font-weight:600}
.dshr-cap{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"name pct" "bar bar" "values values";align-items:center;gap:3px 12px;padding:5px 0;border-top:1px solid var(--dsw-alias-border-l1)}
.dshr-sec-head+.dshr-cap{border-top:0;padding-top:0}
.dshr-cap-name{grid-area:name;min-width:0;overflow-wrap:anywhere}
.dshr-cap-name b{font-weight:600;margin-inline-end:8px}
.dshr-cap-pct{grid-area:pct;text-align:end;white-space:nowrap}
.dshr-cap .dshr-bar{grid-area:bar}
.dshr-cap-values{grid-area:values;min-width:0;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.dshr-cap[data-fresh=false] .dshr-fill{background:var(--dsw-alias-state-idle-primary)}
.dshr-foot{margin-top:6px!important;color:var(--dsw-alias-label-secondary)}
.dshr-empty{padding:6px 0;color:var(--dsw-alias-label-secondary)}
.dshr-health{flex:1;display:flex;flex-direction:column;min-height:0}
.dshr-health-sum{flex:none;max-width:45%;text-align:end}
.dshr-models{flex:none;max-height:200px}
.dshr-models .dshr-table{table-layout:fixed;min-width:480px}
.dshr-model-note{caption-side:top;text-align:start;white-space:normal;overflow-wrap:anywhere;font-size:11px;line-height:1.5;padding-bottom:4px;color:var(--dsw-alias-label-secondary)}
.dshr-dialog .dshr-samples-toggle{font:inherit;color:inherit;background:none;border:0;border-radius:2px;padding:0;min-height:24px;cursor:pointer;text-decoration:underline dotted;text-underline-offset:3px}
.dshr-dialog .dshr-samples-toggle:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:-2px}
.dshr-models col.dshr-c-health{width:76px}.dshr-models col.dshr-c-count{width:64px}.dshr-models col.dshr-c-lat{width:80px}.dshr-models col.dshr-c-err{width:150px}
.dshr-models td,.dshr-models th{overflow:hidden;text-overflow:ellipsis}
.dshr-hdot{display:inline-block;width:6px;height:6px;border-radius:50%;margin-inline-end:6px;vertical-align:middle;background:var(--dsw-alias-state-idle-primary)}
.dshr-timeline{flex:1;display:flex;flex-direction:column;min-height:96px;margin-top:10px}
.dshr-tl-head{display:flex;justify-content:space-between;flex-wrap:wrap;gap:2px 12px;color:var(--dsw-alias-label-secondary)}
.dshr-tl-legend{display:inline-flex;gap:12px}
.dshr-lg{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
.dshr-lg>i{display:inline-block;width:8px;height:8px;border-radius:2px}
.dshr-tl{display:block;flex:1;width:100%;min-height:56px;max-height:160px;margin-top:4px}
.dshr-tl-ok{fill:var(--dsw-alias-state-success-primary);background:var(--dsw-alias-state-success-primary)}
.dshr-tl-err{fill:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-state-error-primary)}
.dshr-tl-other{fill:var(--dsw-alias-state-idle-primary);background:var(--dsw-alias-state-idle-primary)}
.dshr-timeline[data-fresh=false] rect{fill:var(--dsw-alias-state-idle-primary)}.dshr-timeline[data-fresh=false] .dshr-lg>i{background:var(--dsw-alias-state-idle-primary)}
.dshr-tl-axis{display:flex;justify-content:space-between;font-size:11px;margin-top:2px}
.dshr-notes{flex:none;max-height:30%;overflow:auto;padding:8px 16px;border-top:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary)}
.dshr-notes summary{cursor:pointer}
.dshr-notes ul{margin:4px 0 0;padding-inline-start:18px;overflow-wrap:anywhere}
@media(hover:hover){.dshr-dialog button:hover{background:var(--dsw-alias-bg-layer-2)}.dshr-table tbody tr:hover{background:var(--dsw-alias-bg-layer-1)}}
@media(max-width:900px){.dshr-dialog{height:auto}.dshr-body{display:block;overflow:auto}.dshr-col,.dshr-pane,.dshr-pane-procs{overflow:visible}.dshr-side{display:block;border-top:1px solid var(--dsw-alias-border-l1)}.dshr-split{display:none}.dshr-procs .dshr-scroll{max-height:380px}.dshr-head{flex-wrap:wrap}}
@media(max-width:600px){.dshr-dialog{width:calc(100vw - 16px);max-height:calc(100dvh - 16px)}.dshr-sec,.dshr-head{padding-inline:12px}.dshr-lead{flex-wrap:wrap}.dshr-lead .dshr-spark{flex-basis:100%}}
@media(pointer:coarse){.dshr-dialog button{min-height:40px}.dshr-dialog .dshr-close{width:40px}}
`;

    return {
      inject: ['slots', 'locale'],
      // Pure test surface; does not create timers, import React, or touch the DOM.
      internals: { dictionaries, valid, healthTone, healthColor, llmHealthOf, recentOf, healthRating, ago, latency, interval, capacityInterval, sectionFailed, ratio, percent, requestCount, modelRowKey, bytes, memorySummary, memoryAmount, usageTone, loadColor, loadLevel, healthLevel, ALARM_LEVEL, LOAD_TIERS, RPM_TIERS, HEALTH_TIERS, formatCommand, cpuClock, rate, time, duration, capacityLabel, sortedProcesses, processView, createCopyFeedback, sectionFresh, capacityView, appendSample, sparkPath, health, createStore, createSnapshotProbe },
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
        const LAYOUT_DEFAULT = Object.freeze({ x: 58, y: 38 });
        const layout = { ...LAYOUT_DEFAULT };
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
                  themeTokens: Object.fromEntries(['bg-base', 'bg-layer-1', 'bg-mask-2', 'border-l2', 'brand-primary', 'label-primary', 'label-secondary']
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
        function Bar({ value, label, fresh = true, tone = usageTone, color = loadColor }) {
          const known = valid(value);
          return h('div', { className: 'dshr-bar', role: known ? 'meter' : 'img', 'aria-label': `${label}: ${percent(value, t)}`,
            ...(known ? { 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': clamp(value) } : {}),
          }, known && h('div', { className: 'dshr-fill', 'data-tone': fresh ? tone(value) : 'unknown', style: fillStyle(value, fresh, color) }));
        }
        function Spark({ state, series, label, ceiling }) {
          const endAt = hostNow(state);
          const maximum = ceiling ?? Math.max(1, ...state.history.flatMap((point) => series.map((key) => valid(point[key]) ? point[key] : 0)));
          return h('svg', { className: 'dshr-spark', viewBox: '0 0 280 46', preserveAspectRatio: 'none', role: 'img',
            'aria-label': t('history', { label, count: state.history.filter((point) => point.at >= endAt - HISTORY_MS && point.at <= endAt).length }),
          }, h('path', { className: 'dshr-spark-base', d: 'M0,43H280', fill: 'none' }),
          series.map((key, index) => h('path', { key, className: `dshr-spark-line${index ? ' dshr-s2' : ''}`, d: sparkPath(state.history, key, maximum, endAt, interval(state.data)) })));
        }
        // swatch: undefined = none, 0 = primary series (solid), 1 = secondary series (dashed).
        function Kv({ label, value, swatch, title }) {
          return h('span', { className: 'dshr-kv', title },
            h('span', null, swatch !== undefined && h('i', { className: `dshr-sw${swatch ? ' dshr-s2' : ''}`, 'aria-hidden': true }), label),
            h('span', { className: 'dshr-mono' }, value));
        }
        function Section({ title, aside, asideTitle, stale = false, partial = false, className = '', children }) {
          return h('section', { className: `dshr-sec ${className}`, 'aria-label': title },
            h('div', { className: 'dshr-sec-head' }, h('h2', null, title), aside && h('span', { className: 'dshr-sec-aside', title: asideTitle }, aside)),
            (stale || partial) && h('p', { className: 'dshr-flag', role: 'status' }, t(stale ? 'sectionFailed' : 'statusPartial')), children);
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
          const fresh = (section) => sectionFresh(state, section);
          const cpuValue = data?.cpu?.percent;
          const memoryValue = ratio(data?.memory?.usedBytes, data?.memory?.totalBytes);
          // Two rows of plain numbers: CPU | memory, then model RPM | model health. Both model
          // figures cover every purpose over the last minute, so an idle minute reads "0 · —"
          // by itself instead of showing an old rating. Exact sizes and counts live in the tooltip.
          const recent = recentOf(llmHealthOf(data));
          const recentFresh = status !== 'stale' && !!recent;
          const rpm = valid(recent?.requests) ? String(recent.requests) : t('unavailable');
          // stale: out-of-date data (grey). level: 0 keeps the plain text colour, 1–2 colour the
          // digit, 3 pulses it. Missing values and unusable windows stay at level 0.
          const cell = (key, label, value, stale, level = 0) => [
            h('span', { className: 'dshr-pm-label', key: `${key}-label` }, label),
            h('b', { className: 'dshr-mono dshr-pm-value', key: `${key}-value`, 'data-stale': stale,
              'data-level': !stale && level ? String(level) : undefined }, value),
          ];
          // Health reads the stable count window (last 100 chat attempts), not the last minute: a
          // minute holds too few requests, so its colour would flip as attempts slide in and out.
          // Coloured once it holds enough scored attempts and the last chat is recent; else plain.
          const healthData = llmHealthOf(data);
          const overall = healthData?.overall;
          const rating = healthRating(healthData);
          const healthFresh = status !== 'stale' && !!healthData;
          const healthColored = valid(overall?.healthPercent) && rating.reliable && !rating.idle;
          const recentTip = !healthData ? `${t('modelHealth')} ${t('healthUnavailable')}`
            : t('recentTooltip', { requests: recent?.requests ?? 0, health: percent(overall.healthPercent, t), count: overall.attempts ?? 0 });
          const tooltip = state.dialogError ? t('errorDialog')
            : [t('open'), t(status), `${t('memory')} ${memoryAmount(data?.memory, t)}`, recentTip].join(' · ');
          return h(React.Fragment, null, h('style', null, DOCK_CSS),
            h('div', { ref: dockRef, className: 'dshr-dock', 'data-health': status },
              h('button', { type: 'button', className: 'dshr-pill', title: tooltip,
                'aria-haspopup': 'dialog', 'aria-expanded': state.open,
                onClick: (event) => { opener = event.currentTarget; store.setOpen(true); },
              },
              // CPU, memory and RPM climb through the same three levels; health descends through them.
              cell('cpu', t('cpu'), percent(cpuValue, t), !fresh('cpu'), fresh('cpu') ? loadLevel(cpuValue) : 0),
              cell('memory', t('memory'), percent(memoryValue, t), !fresh('memory'), fresh('memory') ? loadLevel(memoryValue) : 0),
              cell('rpm', t('rpm'), rpm, !recentFresh, recentFresh ? loadLevel(recent?.requests, RPM_TIERS) : 0),
              // Success ÷ (success + provider errors) over the last 100 chat attempts.
              cell('health', t('healthShort'), percent(overall?.healthPercent, t), !healthFresh,
                healthColored ? healthLevel(overall.healthPercent) : 0),
              // A healthy box needs no indicator; any other state adds one dot at the edge.
              status !== 'live' && h('span', { className: 'dshr-dot', 'data-health': status, role: 'img', 'aria-label': t(status) })),
              (state.error || state.dialogError) && h('button', { type: 'button', className: 'dshr-retry', onClick: () => store.retry(), title: errorText(state.error, t) || t('errorDialog') }, t('retry'))));
        }
        function Cpu({ state }) {
          const cpu = state.data?.cpu;
          const fresh = sectionFresh(state, 'cpu');
          const loads = [0, 1, 2].map((i) => number(cpu?.load?.[i], 2) ?? t('unavailable')).join(' · ');
          return h(Section, { title: t('cpu'), stale: sectionFailed(state.data, 'cpu'), aside: t('loadShort', { values: loads }), asideTitle: t('load') },
            h('div', { className: 'dshr-lead' },
              h('strong', { className: 'dshr-big dshr-mono', 'data-tone': valid(cpu?.percent) ? 'known' : 'unknown' }, percent(cpu?.percent, t)),
              coreCount(state.data) && h('span', { className: 'dshr-muted dshr-cpu-meaning' }, t('cpuAverage', { count: coreCount(state.data) })),
              h(Spark, { state, series: ['cpu'], label: t('cpu'), ceiling: 100 })),
            h('div', { className: 'dshr-kvs' },
              h(Kv, { label: t('iowait'), value: percent(cpu?.iowaitPercent, t) }), h(Kv, { label: t('steal'), value: percent(cpu?.stealPercent, t) })),
            h('div', { className: 'dshr-cores', tabIndex: 0, role: 'region', 'aria-label': t('perCore') }, list(cpu?.cores).map((core) => h('div', { className: 'dshr-core', key: core.id },
              h('span', { className: 'dshr-muted dshr-mono' }, core.id),
              h(Bar, { value: core.percent, label: t('core', { id: core.id }), fresh }),
              h('span', { className: 'dshr-mono' }, percent(core.percent, t))))));
        }
        function Memory({ state }) {
          const memory = state.data?.memory;
          const usage = ratio(memory?.usedBytes, memory?.totalBytes);
          const usedOf = (used, total) => t('usedOf', { used: bytes(used, t), total: bytes(total, t) });
          return h(Section, { title: t('memory'), stale: sectionFailed(state.data, 'memory') },
            h('div', { className: 'dshr-lead' },
              h('strong', { className: 'dshr-big dshr-mono', 'data-tone': valid(usage) ? 'known' : 'unknown' }, percent(usage, t)),
              h(Bar, { value: usage, label: t('memory'), fresh: sectionFresh(state, 'memory') }),
              h('span', { className: 'dshr-mono' }, memoryAmount(memory, t))),
            h('div', { className: 'dshr-kvs' },
              h(Kv, { label: t('available'), value: bytes(memory?.availableBytes, t) }),
              h(Kv, { label: t('cached'), value: bytes(memory?.cachedBytes, t) }),
              h(Kv, { label: t('swap'), value: memory?.swapTotalBytes === 0 ? t('swapOff') : usedOf(memory?.swapUsedBytes, memory?.swapTotalBytes) })));
        }
        function Table({ headers, rows, label }) {
          return h('div', { className: 'dshr-scroll', tabIndex: 0, role: 'region', 'aria-label': label }, h('table', { className: 'dshr-table' },
            h('thead', null, h('tr', null, headers.map((key, index) => h('th', { key, scope: 'col', className: index ? 'dshr-num' : '' }, t(key))))),
            h('tbody', null, rows.map((row, i) => h('tr', { key: i }, row.map((value, index) => h('td', { key: index, className: `dshr-mono${index ? ' dshr-num' : ''}` }, value)))))));
        }
        function IoLead({ state, first, second, firstValue, secondValue, series, label }) {
          return h('div', { className: 'dshr-lead' },
            h('div', { className: 'dshr-rates' }, h(Kv, { label: t(first), value: rate(firstValue, t), swatch: 0 }), h(Kv, { label: t(second), value: rate(secondValue, t), swatch: 1 })),
            h(Spark, { state, series, label }));
        }
        function Disk({ state }) {
          const disks = state.data?.disks;
          const devices = list(disks?.devices);
          return h(Section, { title: t('disks'), stale: sectionFailed(state.data, 'disks'), aside: t('diskShort'), asideTitle: t('diskScope') },
            h(IoLead, { state, first: 'read', second: 'write', firstValue: disks?.readBytesPerSecond, secondValue: disks?.writeBytesPerSecond, series: ['read', 'write'], label: t('disks') }),
            // Per-device rows carry IOPS, latency and busy time, which the totals do not.
            devices.length ? h(Table, { label: t('devices'), headers: ['device', 'read', 'write', 'iops', 'await', 'util'], rows: devices.map((device) => [
              device.name, rate(device.readBytesPerSecond, t), rate(device.writeBytesPerSecond, t),
              `${number(device.readIops) ?? t('unavailable')} / ${number(device.writeIops) ?? t('unavailable')}`, ms(device.awaitMs, t), percent(device.utilPercent, t),
            ]) }) : h('p', { className: 'dshr-empty' }, t('noDevices')));
        }
        function Network({ state }) {
          const network = state.data?.network;
          const interfaces = list(network?.interfaces);
          return h(Section, { title: t('network'), stale: sectionFailed(state.data, 'network'), aside: t('netShort'), asideTitle: t('networkScope') },
            h(IoLead, { state, first: 'receive', second: 'transmit', firstValue: network?.receiveBytesPerSecond, secondValue: network?.transmitBytesPerSecond, series: ['receive', 'transmit'], label: t('network') }),
            // One interface would only repeat the totals above.
            interfaces.length > 1 ? h(Table, { label: t('interfaces'), headers: ['interface', 'receive', 'transmit'], rows: interfaces.map((item) => [item.name, rate(item.receiveBytesPerSecond, t), rate(item.transmitBytesPerSecond, t)]) })
              : interfaces.length === 0 ? h('p', { className: 'dshr-empty' }, t('noInterfaces')) : null);
        }
        const failureText = (failure) => !failure ? null
          : `${failure.code}${valid(failure.status) && !String(failure.code).startsWith('HTTP_') ? ` · HTTP ${failure.status}` : ''}`;
        // Stacked per-minute bars: succeeded (bottom), provider errors, then attempts that are not scored.
        function Timeline({ timeline, fresh, bucketMs }) {
          const minutes = Math.round(timeline.length * (valid(bucketMs) ? bucketMs : 60000) / 60000);
          const width = 600;
          const height = 100;
          const slot = width / timeline.length;
          const other = (bucket) => (bucket.config ?? 0) + (bucket.refused ?? 0) + (bucket.aborted ?? 0);
          const peak = Math.max(0, ...timeline.map((bucket) => (bucket.success ?? 0) + (bucket.failure ?? 0) + other(bucket)));
          const scale = (height - 2) / Math.max(1, peak);
          const sums = timeline.reduce((sum, bucket) => ({ success: sum.success + (bucket.success ?? 0), failure: sum.failure + (bucket.failure ?? 0), other: sum.other + other(bucket) }), { success: 0, failure: 0, other: 0 });
          const rects = [];
          timeline.forEach((bucket, index) => {
            let y = height;
            for (const [kind, count] of [['ok', bucket.success ?? 0], ['err', bucket.failure ?? 0], ['other', other(bucket)]]) {
              if (!(count > 0)) continue;
              // Keep single attempts visible, but never let the stack leave the chart.
              const barHeight = Math.min(y, Math.max(1.5, count * scale));
              if (!(barHeight > 0)) break;
              y -= barHeight;
              rects.push(h('rect', { key: `${index}-${kind}`, className: `dshr-tl-${kind}`, x: (index * slot + slot * 0.15).toFixed(1), y: y.toFixed(1), width: (slot * 0.7).toFixed(1), height: barHeight.toFixed(1) }));
            }
          });
          const legend = (kind, key) => h('span', { className: 'dshr-lg', key }, h('i', { className: `dshr-tl-${kind}`, 'aria-hidden': true }), t(key));
          return h('div', { className: 'dshr-timeline', 'data-fresh': fresh },
            h('div', { className: 'dshr-tl-head' }, h('span', null, t('healthTimeline', { minutes })),
              h('span', { className: 'dshr-tl-legend' }, legend('ok', 'health.success'), legend('err', 'health.failure'), legend('other', 'notScored'))),
            h('svg', { className: 'dshr-tl', viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': t('timelineAria', { ...sums, minutes }) },
              h('path', { className: 'dshr-spark-base', d: `M0,${height - 0.5}H${width}`, fill: 'none' }), rects),
            h('div', { className: 'dshr-tl-axis dshr-muted' }, h('span', null, t('timelineStart', { minutes })),
              peak > 0 && h('span', null, t('timelinePeak', { count: peak })), h('span', null, t('timelineEnd'))));
        }
        function ModelHealth({ state, locale }) {
          const [sampleKey, setSampleKey] = React.useState(null);
          const sampleId = React.useId();
          const healthData = llmHealthOf(state.data);
          const size = windowSize(healthData);
          if (!healthData) {
            return h(Section, { title: t('modelHealth'), className: 'dshr-health' }, h('p', { className: 'dshr-empty' }, t(state.data ? 'healthUnavailable' : 'statusLoading')));
          }
          const overall = healthData.overall;
          const value = overall.healthPercent;
          const rating = healthRating(healthData);
          const fresh = health(state) !== 'stale';
          const models = list(healthData.models);
          const sampleModel = models.find(item => modelRowKey(item) === sampleKey);
          const sampleText = (item) => t('modelSamples', {
            size, count: requestCount(item.attempts, t), scored: requestCount(item.scored, t),
          });
          const purposes = list(healthData.purposes);
          const timeline = list(healthData.timeline);
          const attempted = overall.attempts > 0;
          // The counts below already say how many succeeded; only explain a missing rating.
          const summary = !attempted ? t('healthNone')
            : !valid(value) ? t('healthInsufficient')
              : rating.idle ? t('healthIdle', { duration: ago(overall.idleMs, t) })
                : !rating.reliable ? t('healthFew', { count: rating.scored, min: rating.reliableAfter }) : null;
          const windowLabel = t((overall.attempts ?? 0) < size ? 'healthWindowPartial' : 'healthWindow', { count: overall.attempts ?? 0, size });
          // A single chat-only purpose would just repeat the headline.
          const showPurposes = purposes.length > 1 || (purposes.length === 1 && purposes[0].purpose !== 'chat');
          const healthCell = (item) => {
            const itemRating = healthRating(healthData, item);
            const coloured = fresh && itemRating.reliable && !itemRating.idle;
            const key = modelRowKey(item);
            return h('td', { className: 'dshr-num dshr-mono' },
              h('button', { type: 'button', className: 'dshr-samples-toggle', title: sampleText(item),
                'aria-label': t('modelSamplesAction', { model: `${item.provider}/${item.model}`, value: percent(item.healthPercent, t) }),
                'aria-expanded': sampleKey === key, 'aria-controls': sampleId,
                onClick: () => setSampleKey(current => current === key ? null : key),
              },
              valid(item.healthPercent) && h('i', { className: 'dshr-hdot', 'aria-hidden': true, style: coloured ? { backgroundColor: healthColor(item.healthPercent) } : undefined }),
              percent(item.healthPercent, t)));
          };
          return h(Section, { title: t('modelHealth'), className: 'dshr-health', aside: windowLabel, asideTitle: t('healthFormula', { size }) },
            h('div', { className: 'dshr-lead' },
              h('strong', { className: 'dshr-big dshr-mono', 'data-tone': valid(value) ? 'known' : 'unknown' }, percent(value, t)),
              h(Bar, { value, label: t('modelHealth'), fresh: fresh && rating.reliable && !rating.idle, tone: healthTone, color: healthColor }),
              summary && h('span', { className: 'dshr-muted dshr-health-sum' }, summary)),
            attempted && h('div', { className: 'dshr-kvs' },
              recentOf(healthData) && h(Kv, { label: t('recentMinute'), value: t('recentValue', { requests: recentOf(healthData).requests ?? 0, health: percent(recentOf(healthData).healthPercent, t) }) }),
              ['success', 'failure', 'config', 'refused', 'aborted'].map((kind) => h(Kv, { key: kind, label: t(`health.${kind}`), value: valid(overall[kind]) ? overall[kind] : 0 })),
              h(Kv, { label: t('latency'), title: t('latencyTitle'), value: `${latency(overall.p50Ms, t)} / ${latency(overall.p95Ms, t)}` }),
              valid(overall.since) && h(Kv, { label: t('windowSince'), value: time(overall.since, locale, t) }),
              overall.lastFailure && h(Kv, { label: t('lastError'), value: t('lastErrorValue', { code: failureText(overall.lastFailure), time: time(overall.lastFailure.at, locale, t) }) })),
            models.length ? h('div', { className: 'dshr-scroll dshr-models', tabIndex: 0, role: 'region', 'aria-label': t('perModel') }, h('table', { className: 'dshr-table' },
              h('caption', { className: 'dshr-model-note' }, t('modelTableNote', { size })),
              h('colgroup', null, h('col', null), h('col', { className: 'dshr-c-health' }), h('col', { className: 'dshr-c-count' }), h('col', { className: 'dshr-c-count' }), h('col', { className: 'dshr-c-lat' }), h('col', { className: 'dshr-c-err' })),
              h('thead', null, h('tr', null, ['modelCol', 'healthCol', 'rpm', 'errorsCol', 'p95', 'lastError'].map((key, index) => h('th', {
                key, scope: 'col', className: index ? 'dshr-num' : '',
                title: key === 'rpm' ? t('rpmTitle') : key === 'errorsCol' ? t('modelErrorsTitle', { size })
                  : key === 'p95' ? t('modelP95Title', { size }) : key !== 'modelCol' ? t('modelWindowTitle', { size }) : undefined,
              }, t(key))))),
              h('tbody', null, models.map((item) => h('tr', { key: modelRowKey(item) },
                h('td', { className: 'dshr-mono', title: [`${item.provider}/${item.model}`, (Array.isArray(item.purposes) ? item.purposes : []).filter((purpose) => typeof purpose === 'string').map((purpose) => purposeLabel(purpose, t)).join(' · ')].filter(Boolean).join('\n') },
                  h('span', { className: 'dshr-muted' }, `${item.provider}/`), item.model),
                healthCell(item),
                h('td', { className: 'dshr-num dshr-mono', title: t('rpmTitle') }, requestCount(item.rpm, t)),
                h('td', { className: 'dshr-num dshr-mono' }, item.failure ?? 0),
                h('td', { className: 'dshr-num dshr-mono' }, latency(item.p95Ms, t)),
                h('td', { className: 'dshr-num dshr-mono dshr-muted', title: item.lastFailure ? t('lastErrorValue', { code: failureText(item.lastFailure), time: time(item.lastFailure.at, locale, t) }) : undefined }, failureText(item.lastFailure) ?? t('unavailable')))))))
              : (state.detailPending || attempted) && h('p', { className: 'dshr-empty' }, t(state.detailPending ? 'detailLoading' : 'noModels')),
            h('p', { id: sampleId, className: 'dshr-model-note', hidden: !sampleModel },
              sampleModel ? `${sampleModel.provider}/${sampleModel.model} · ${sampleText(sampleModel)}` : ''),
            showPurposes && h('div', { className: 'dshr-kvs' }, h('span', { className: 'dshr-muted' }, t('byPurpose')),
              purposes.map((item) => h(Kv, { key: item.purpose, label: purposeLabel(item.purpose, t), value: t('purposeValue', { health: percent(item.healthPercent, t), count: item.attempts ?? 0 }) }))),
            timeline.length > 0 && h(Timeline, { timeline, fresh, bucketMs: healthData.bucketMs }),
            h('p', { className: 'dshr-foot' }, t('healthNote', { size, time: time(healthData.trackingSince, locale, t) })));
        }
        function Capacities({ state, locale }) {
          const capacities = list(state.data?.capacities);
          const sampled = capacities.map((item) => item.sampledAt).filter(valid);
          const aside = [t('every', { seconds: capacityInterval(state.data) / 1000 }), sampled.length ? time(Math.max(...sampled), locale, t) : null].filter(Boolean).join(' · ');
          return h(Section, { title: t('capacities'), aside },
            capacities.length ? capacities.map((item) => {
              const label = capacityLabel(item, t);
              const usage = ratio(item.usedBytes, item.totalBytes);
              // Keep the last complete values visible while a refresh is loading or has failed.
              const { hasCapacity, fresh, statusKey } = capacityView(state, item);
              const statusText = statusKey ? t(statusKey) : null;
              const details = [
                hasCapacity && t('capacityUsed', { used: bytes(item.usedBytes, t), total: bytes(item.totalBytes, t), free: bytes(item.availableBytes, t) }),
                statusText, item.status === 'error' && item.error,
                !fresh && valid(item.sampledAt) && t('sampled', { time: time(item.sampledAt, locale, t) }),
              ].filter(Boolean).join(' · ');
              // Fixed areas (name | percent / bar / details) so no text can squeeze the name column.
              return h('div', { className: 'dshr-cap', key: item.path, 'data-fresh': fresh },
                h('div', { className: 'dshr-cap-name', title: item.fsType }, h('b', null, label), label !== item.path && h('span', { className: 'dshr-muted dshr-mono' }, item.path)),
                h('span', { className: 'dshr-mono dshr-cap-pct' }, hasCapacity ? percent(usage, t) : t('unavailable')),
                h(Bar, { value: hasCapacity ? usage : null, label, fresh }),
                h('div', { className: 'dshr-cap-values dshr-mono' }, details || t('unavailable')));
            }) : h('p', { className: 'dshr-empty' }, t(state.detailPending ? 'detailLoading' : 'noCapacities')),
            capacities.some((item) => item.scope === 'mount') && h('p', { className: 'dshr-foot', title: t('mountScopeTitle') }, t('mountScope')));
        }
        function Processes({ state, locale }) {
          const processes = state.data?.processes;
          const { items, pinnedPid, showTable } = processView(state);
          const sortHeader = (sort, key) => h('th', { scope: 'col', className: 'dshr-num', 'aria-sort': state.sort === sort ? 'descending' : 'none' },
            h('button', { type: 'button', className: 'dshr-sort', 'aria-pressed': state.sort === sort, onClick: () => store.setSort(sort) }, t(key), state.sort === sort ? ' ↓' : ''));
          const processStale = valid(processes?.sampledAt) && hostNow(state) - processes.sampledAt >= staleAfter(state.data);
          const aside = [
            valid(processes?.total) && t('processCount', { count: items.length, total: processes.total }),
            state.detailPending ? t('updating') : processStale ? t('stale') : null,
          ].filter(Boolean).join(' · ');
          // Partial process data is already announced once by the dialog banner and its notes.
          return h(Section, { title: t('processes'), className: 'dshr-procs', aside },
            showTable ? h('div', { className: 'dshr-scroll', tabIndex: 0, role: 'region', 'aria-label': t('processes') }, h('table', { className: 'dshr-table' },
              h('colgroup', null, h('col', { className: 'dshr-c-pid' }), h('col', { className: 'dshr-c-user' }), h('col', null), h('col', { className: 'dshr-c-cpu' }), h('col', { className: 'dshr-c-mem' })),
              h('thead', null, h('tr', null, h('th', { scope: 'col' }, t('pid')), h('th', { scope: 'col' }, t('user')), h('th', { scope: 'col' }, t('name')), sortHeader('cpu', 'cpu'), sortHeader('memory', 'rss'))),
              h('tbody', null,
                // An expanded process that fell out of the top list stays visible at the top.
                pinnedPid !== null
                  && h(ProcessDetail, { key: `detail-${state.expandedPid}`, state, locale, pinned: true }),
                items.flatMap((item) => {
                  const open = state.expandedPid === item.pid;
                  return [h('tr', { key: item.pid, className: 'dshr-proc-row', 'data-open': open, onClick: () => store.setExpanded(item.pid) },
                    h('td', { className: 'dshr-mono dshr-muted' }, item.pid), h('td', { className: 'dshr-muted', title: item.user }, item.user),
                    h('td', { className: 'dshr-mono', title: item.name },
                      h('button', { type: 'button', className: 'dshr-proc-toggle', 'aria-expanded': open, 'aria-label': t('expand', { name: item.name }),
                        onClick: (event) => { event.stopPropagation(); store.setExpanded(item.pid); } },
                        h('span', { className: 'dshr-caret', 'aria-hidden': true }, open ? '▾' : '▸'), item.name)),
                    h('td', { className: 'dshr-num dshr-mono' }, percent(item.cpuPercent, t, false)),
                    h('td', { className: 'dshr-num dshr-mono' }, bytes(item.rssBytes, t))),
                  open && h(ProcessDetail, { key: `detail-${item.pid}`, state, locale })];
                }))))
              : h('p', { className: 'dshr-empty' }, t(state.detailPending ? 'detailLoading' : 'noProcesses')),
            h('p', { className: 'dshr-foot' }, t('processCpuNote')));
        }
        // Detail row under an expanded process. Rides on the regular poll, so it refreshes
        // every interval while open. Read-only: no signal or kill actions.
        function ProcessDetail({ state, locale, pinned = false }) {
          const [copied, setCopied] = React.useState(null);
          const copyFeedback = React.useRef(null);
          const detailId = React.useId();
          React.useEffect(() => {
            const feedback = createCopyFeedback({
              writeText: (command) => navigator.clipboard.writeText(command),
              setTimeout, clearTimeout,
            }, setCopied);
            copyFeedback.current = feedback;
            setCopied(null);
            return () => { feedback.dispose(); copyFeedback.current = null; };
          }, [state.expandedPid]);
          const detail = state.data?.processDetail?.pid === state.expandedPid ? state.data.processDetail : null;
          const field = (label, value, className = '') => value !== null && value !== undefined && value !== ''
            && [h('dt', { key: `${label}-k` }, label), h('dd', { key: `${label}-v`, className }, value)];
          let body;
          if (!detail) body = h('p', { className: 'dshr-muted' }, t('detailLoading'));
          else if (detail.error) body = h('p', { className: 'dshr-muted' }, t(detail.error === 'exited' ? 'detailExited' : 'detailUnavailable'));
          else {
            const command = formatCommand(detail.command);
            const copy = () => { void copyFeedback.current?.copy(command); };
            const started = valid(detail.startedAt)
              ? t('detailStartedValue', { time: time(detail.startedAt, locale, t), duration: duration(Math.max(0, (hostNow(state) - detail.startedAt) / 1000), t) }) : null;
            const stateName = Object.hasOwn(dictionaries.en, `state.${detail.state}`) ? `${t(`state.${detail.state}`)} (${detail.state})` : detail.state;
            body = h('dl', { className: 'dshr-proc-detail' },
              h('dt', null, t('detailCommand')),
              h('dd', { className: 'dshr-proc-command' },
                command ? h('code', { className: 'dshr-mono' }, command, detail.commandTruncated ? ` ${t('detailTruncated')}` : '')
                  : h('span', { className: 'dshr-muted' }, t('detailKernel')),
                command && h('button', { type: 'button', className: 'dshr-copy', onClick: copy }, t(copied ?? 'copy'))),
              field(t('detailCwd'), detail.cwd ?? (detail.cwdError === 'denied' ? h('span', { className: 'dshr-muted' }, t('detailDenied')) : null), 'dshr-mono'),
              field(t('detailParent'), detail.ppid > 0 ? `${detail.parentName ?? t('unavailable')} (${detail.ppid})` : null, 'dshr-mono'),
              field(t('detailStarted'), started),
              h('div', { className: 'dshr-proc-facts' },
                field(t('detailState'), stateName), field(t('detailThreads'), valid(detail.threads) ? String(detail.threads) : null, 'dshr-mono'),
                field(t('detailCpuTime'), cpuClock(detail.cpuTimeSeconds), 'dshr-mono')),
              field(t('detailMemory'), t('detailMemoryValue', { rss: bytes(detail.rssBytes, t), vsz: bytes(detail.vmSizeBytes, t), swap: bytes(detail.swapBytes, t) }), 'dshr-mono'));
          }
          return h('tr', { className: 'dshr-proc-detail-row' }, h('td', { colSpan: 5 },
            pinned && h('p', { className: 'dshr-proc-pinned dshr-mono' },
              h('button', { type: 'button', className: 'dshr-proc-toggle', 'aria-expanded': true, 'aria-controls': detailId,
                'aria-label': t('collapse', { pid: state.expandedPid }), onClick: () => store.setExpanded(state.expandedPid) },
              h('span', { className: 'dshr-caret', 'aria-hidden': true }, '▾'), `${detail?.name ?? t('pid')} (${state.expandedPid})`)),
            h('div', { id: detailId }, body)));
        }
        // Draggable divider: a vertical line resizes columns left/right, a horizontal one
        // resizes rows up/down. Values are percentages of the containing element; arrow keys
        // step 2% (Shift 10%), Home/End jump to the limits, double-click or Enter resets.
        function Splitter({ orientation, value, onChange, min, max, fallback, containerRef, label }) {
          const columns = orientation === 'vertical';
          const dragging = React.useRef(false);
          const limit = (next) => Math.max(min, Math.min(max, Math.round(next * 10) / 10));
          const fromPointer = (event) => {
            const rect = containerRef.current?.getBoundingClientRect();
            if (!rect || !rect.width || !rect.height) return value;
            return limit(columns ? (event.clientX - rect.left) / rect.width * 100 : (event.clientY - rect.top) / rect.height * 100);
          };
          return h('div', { className: `dshr-split ${columns ? 'dshr-split-x' : 'dshr-split-y'}`, role: 'separator', tabIndex: 0,
            'aria-orientation': orientation, 'aria-label': label, 'aria-valuemin': min, 'aria-valuemax': max, 'aria-valuenow': Math.round(value), title: t('splitHint'),
            onPointerDown: (event) => { if (event.button !== 0) return; dragging.current = true; event.currentTarget.setPointerCapture?.(event.pointerId); event.preventDefault(); },
            onPointerMove: (event) => { if (dragging.current) onChange(fromPointer(event)); },
            onPointerUp: (event) => { dragging.current = false; event.currentTarget.releasePointerCapture?.(event.pointerId); },
            onPointerCancel: () => { dragging.current = false; },
            onDoubleClick: () => onChange(fallback),
            onKeyDown: (event) => {
              const step = event.shiftKey ? 10 : 2;
              const next = { [columns ? 'ArrowLeft' : 'ArrowUp']: value - step, [columns ? 'ArrowRight' : 'ArrowDown']: value + step, Home: min, End: max, Enter: fallback }[event.key];
              if (next === undefined) return;
              event.preventDefault();
              onChange(limit(next));
            },
          });
        }
        function Overlay() {
          const locale = useLocale();
          const state = useStore();
          const dialogRef = React.useRef(null);
          const closeRef = React.useRef(null);
          const backdropDown = React.useRef(false);
          const titleId = React.useId();
          const descriptionId = React.useId();
          const bodyRef = React.useRef(null);
          const sideRef = React.useRef(null);
          const [splitX, setSplitX] = React.useState(layout.x);
          const [splitY, setSplitY] = React.useState(layout.y);
          const resizeX = (value) => { layout.x = value; setSplitX(value); };
          const resizeY = (value) => { layout.y = value; setSplitY(value); };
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
          const hostText = host ? t('hostSummary', { hostname: host.hostname, cores: t('cores', { count: valid(host.cpuCount) ? host.cpuCount : t('unavailable') }), uptime: duration(host.uptimeSeconds, t) }) : t('hostUnknown');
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
              h('h1', { id: titleId }, t('title')),
              h('p', { className: 'dshr-host', id: descriptionId }, hostText),
              h('span', { className: 'dshr-status' }, h('span', { className: 'dshr-dot', 'data-health': status, 'aria-hidden': true }),
                h('span', { className: 'dshr-mono' }, [t(status), data ? time(data.sampledAt, locale, t) : null, t('every', { seconds: interval(data) / 1000 })].filter(Boolean).join(' · '))),
              state.error && h('button', { type: 'button', onClick: () => store.retry() }, t('retry')),
              h('button', { type: 'button', className: 'dshr-close', ref: closeRef, 'aria-label': t('close'), title: t('close'), onClick: () => store.setOpen(false) }, h('span', { 'aria-hidden': true }, '×'))),
            notice && h('p', { className: 'dshr-banner', 'data-health': status, role: 'status' }, state.data && state.error ? `${t('statusStale')} · ${notice}` : notice),
            state.open && h('div', { className: 'dshr-body', ref: bodyRef, style: { '--dshr-split-x': `${splitX}%` } },
              h('div', { className: 'dshr-col', tabIndex: 0, role: 'region', 'aria-label': t('overview') }, h(Cpu, { state }), h(Memory, { state }), h(Disk, { state }), h(Network, { state }), h(ModelHealth, { state, locale })),
              h(Splitter, { orientation: 'vertical', value: splitX, onChange: resizeX, min: 30, max: 75, fallback: LAYOUT_DEFAULT.x, containerRef: bodyRef, label: t('splitColumns') }),
              h('div', { className: 'dshr-col dshr-side', ref: sideRef, style: { '--dshr-split-y': `${splitY}%` } },
                h('div', { className: 'dshr-pane', tabIndex: 0, role: 'region', 'aria-label': t('capacities') }, h(Capacities, { state, locale })),
                h(Splitter, { orientation: 'horizontal', value: splitY, onChange: resizeY, min: 12, max: 80, fallback: LAYOUT_DEFAULT.y, containerRef: sideRef, label: t('splitRows') }),
                h('div', { className: 'dshr-pane dshr-pane-procs' }, h(Processes, { state, locale })))),
            state.open && list(data?.errors).length > 0 && h('details', { className: 'dshr-notes' }, h('summary', null, t('notes', { count: data.errors.length })),
              h('ul', null, data.errors.map((error, index) => h('li', { key: index }, `${Object.hasOwn(dictionaries.en, error.section) ? t(error.section) : error.section}: ${error.message}`))))));
        }
        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities', id: 'resource-monitor-strip', order: -10,
        }, Dock));
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay', id: 'resource-monitor-panel', order: 20,
        }, Overlay));
      },
    };
  },
});
