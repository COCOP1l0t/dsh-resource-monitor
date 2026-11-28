# DSH 资源监控

一个面向 Linux 主机的轻量 DSH 插件。在**聊天页顶部右侧**显示一个窄资源框，上下两行对齐展示 CPU 与内存（含已用 / 总量）。点击打开居中的高密度详情面板，不占用左侧栏入口，也不挤占输入区域。

顶部 CPU 百分比是**全部逻辑核的平均占用**（100% = 所有核满载）；详情面板另有每个核心的占用。进程排行中的 CPU 则以单核为 100%。

## 功能

- CPU 总使用率、各逻辑核、系统负载、I/O 等待与 steal。
- 内存已用/总量、可用内存、缓存、Swap；已用按 `MemTotal - MemAvailable` 计算。
- 本地块设备读写速率、IOPS、平均 I/O 延迟和繁忙度；分区不重复累加。
- 网络收发速率和接口分项，默认排除回环及常见虚拟接口。
- 本地文件系统与 Ceph 挂载的容量。只调用 `statfs`，不使用 `du`，不遍历文件。
- 只读进程排行，可按 CPU 或 RSS 排序，默认前 20 个；只有详情面板打开时采样。
- 当前页面最近一分钟的短曲线。没有历史数据库、告警、GPU、结束进程或系统修改功能。

实时指标默认每 **2 秒** 刷新，容量每 **60 秒** 异步刷新。页面隐藏时暂停轮询；初次速率采样显示等待，错误或断连明确标记，不用零值冒充有效数据。

## 安装与开发

包名为 `@caminowang/dsh-resource-monitor`，初版兼容 DSH **0.2.2-rc.5**，Node.js **24.9+**。这是私有工蜂项目，不发布公共 npm，没有 CI/CD。

```sh
git clone git@git.woa.com:caminowang/dsh-resource-monitor.git
cd dsh-resource-monitor
npm ci --ignore-scripts
npm test
npm run check
```

在 DSH 的 **插件 → 添加插件** 中填入此目录的绝对路径，或者让 DSH agent 使用 `plugin_manager` 安装本地目录。首次安装默认启用。旧骨架版本若保留了禁用覆盖，需要在插件管理页开启本插件。

Host/Client 都是可直接运行的 JavaScript，没有构建步骤与安装生命周期脚本。React 和界面主题由 DSH 提供。开发时不能仅凭磁盘文件已改就假设浏览器已经更新；通过插件管理器重新加载并验证当前页面，必要时刷新。

## 配置

无需配置即可自动识别本地 ext4/xfs/btrfs 与 Ceph (`ceph`、`fuse.dop-fuse`) 挂载，排除临时、容器叠加和容量口径不可信的其他虚拟网盘。

可在 DSH 用户配置层覆盖本插件，**不要编辑插件包的默认配置来保存机器差异**：

```yaml
- id: caminowang-resource-monitor
  config:
    sampleIntervalMs: 2000
    capacityIntervalMs: 60000
    capacityTimeoutMs: 2000
    processLimit: 20
    capacityTargets: [] # 空数组自动发现；也可指定绝对路径与 label
```

指定容量目标的例子（仅示意，不是本机路径）：

```yaml
capacityTargets:
  - path: /
    label: 系统盘
  - path: /mnt/personal
    label: 个人共享盘
```

## 统计口径与安全

- 监控的是 **DSH Host 所在 Linux 的可见资源**。若在容器中运行，其 namespace、权限及 cgroup 可能影响口径，不承诺穿透容器看到宿主机全部资源。
- 总 CPU 为 0–100%；进程 CPU **100% 表示占满一个逻辑核**，多线程进程可以超过 100%。新进程先等待区间采样，PID 复用不会沿用旧计数。
- 磁盘 I/O 是本地块设备口径，不把 Ceph 流量归给本地盘。网络显示接口总流量，不单独归因 Ceph。
- 容量展示挂载返回的统计。Ceph 的配额语义取决于挂载驱动，不能一概将返回值视作整个集群容量或个人配额。普通用户可用空间也可能小于总容量减已用，因为文件系统会预留空间。
- 容量查询在独立子进程执行，最多两个并行，超时终止；未退出的任务继续占有槽位，避免失联挂载造成无限任务堆积。查询前后核对挂载身份，防止卸载共享盘后误报底层本地盘空间。初版固定首次发现的挂载集合；新增、卸载或重新挂载磁盘后，请在插件管理器中关闭再开启本插件以重新发现。
- 数据通过 DSH `connection` 的 owner-only 精确 GET 路由提供，复用登录和请求来源检查。没有开放无认证端口，也不返回进程完整命令行或环境变量。
- 每个 profile 共享采样缓存；禁用/卸载会清理定时器、请求、路由及采集子进程。不同 DSH 进程仍分别采样。

## 验证

```sh
npm test
npm run check
# 在 DSH 会话环境中，用当前安装的 Cordis/Connection 做真实集成测试：
node scripts/test-dsh-integration.mjs
```

测试覆盖计数器差分、重置、缺失数据、PID 复用、容量超时隔离、轮询生命周期与请求参数约束。集成测试验证实际 DSH Connection 的 owner/guest 访问边界和插件卸载/重启后路由状态。浏览器界面的视觉结果仍需在实际 DSH 页面验收，静态检查不能代替视觉验证。

初始需求记录见 [设计说明](docs/design.md)，目标机器上的实测与验证边界见 [验证记录](docs/verification.md)。
