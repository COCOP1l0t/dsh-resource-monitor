# DSH 资源监控

在 DeepSeek Harness 里实时查看这台 Linux 机器的 CPU、内存、磁盘、网络和进程。

![顶部资源框](docs/screenshots/header.png)

![资源面板](docs/screenshots/panel.png)

## 展示什么

**顶部资源框**（聊天页右上角）

- CPU、内存两行，用量条 + 百分比，每 2 秒刷新
- 颜色随负载连续变化：60% 以下绿色，逐渐过渡到黄色，95% 以上红色

**资源面板**（点击资源框打开）

| 区域 | 内容 |
|---|---|
| CPU | 全部核平均占用、1 分钟曲线、负载、I/O 等待，以及每个核心的占用 |
| 内存 | 已用 / 总量、可用、缓存、Swap |
| 磁盘 I/O | 读写速率曲线；每块盘的读写、IOPS、等待、繁忙度 |
| 网络 | 收发速率曲线；多网卡时列出每个接口 |
| 存储容量 | 系统盘、数据盘、Ceph 挂载的已用 / 总量 / 可用，每 60 秒刷新 |
| 进程 | 占用最高的 20 个进程，可按 CPU 或内存排序 |

## 使用

- 看一眼右上角就知道 CPU 和内存是否吃紧。
- 点击资源框打开面板；按 `Esc` 或点击面板外关闭。
- 进程表头的 **CPU** / **内存** 可以切换排序。

顶部的 CPU 是所有核的平均值，100% 表示全部满载；进程列表里的 CPU 以单个核为 100%。

## 安装

适用于 DSH 0.2.2-rc.5，运行在 Linux 主机上。

```sh
git clone git@git.woa.com:caminowang/dsh-resource-monitor.git
```

在 DSH 中打开 **插件 → 添加插件**，填入仓库目录的绝对路径，安装后自动启用。

## 配置（可选）

默认自动识别本地磁盘和 Ceph 挂载，无需配置。需要调整时，在 DSH 用户配置中覆盖：

```yaml
- id: caminowang-resource-monitor
  config:
    sampleIntervalMs: 2000      # 实时指标刷新间隔
    capacityIntervalMs: 60000   # 存储容量刷新间隔
    capacityTargets:            # 留空则自动识别
      - path: /
        label: 系统盘
```

## 开发

```sh
npm ci --ignore-scripts
npm test
```
