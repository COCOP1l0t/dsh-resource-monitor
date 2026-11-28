# DSH Linux 资源监控（scaffold）

**当前只有最小项目骨架，默认禁用，监控功能未实现。安装此包不会出现监控状态条或面板。**

这是一个标准单包 bundle，包名 `@caminowang/dsh-resource-monitor`，版本 `0.1.0-dev.0`，兼容目标精确锁定 DSH `0.2.2-rc.5`。仓库为私有开发用途（`private: true` / `UNLICENSED`），无外部依赖、构建步骤、安装生命周期脚本或 CI/CD。

## 当前内容

- [Host 入口](<index.js>) 仅导出空的 `apply`；不采集系统数据，不注册接口或定时器。
- [Client 入口](<client.js>) 使用 DSH 模块加载格式，工厂返回空的 `apply`；不注入模拟监控 UI，不发起请求。
- [Bundle patch](<cordis.patch.yml>) 默认 `disabled: true`。即使手动启用，当前也没有监控行为。
- [英文元数据](<locale/en.json>)、[中文元数据](<locale/zh.json>) 和[原创 SVG 图标](<icon.svg>) 供插件列表识别此骨架。
- [设计说明](<docs/design.md>) 记录已确认的目标方案，**不是已实现功能清单**。

可以通过 DSH 插件管理器安装本地仓库目录。安装包与启用插件是两步：该骨架的插件行默认禁用，安装登记成功不代表监控功能已经可用。

## 本地检查

使用与 DSH 0.2.2-rc.5 匹配的 Node.js（该版本 DSH 要求 Node.js >=24.9.0）。无需 `npm install`：

```sh
npm test
npm run check
```

[测试](<test/scaffold.test.js>) 使用内置 `node:test`，检查 manifest、导出资源、默认禁用 patch、Host 空生命周期以及 Client 模块登记和空生命周期。它们不等同于 DSH 安装、数据采样或浏览器集成测试。

## 验证边界

入口格式依据 DSH 0.2.2-rc.5 自带 `dsh-doc` 模板与规则。准备时 Client 的只读 Builtin / Slot 检查超时，未来接入 UI 前需重新检查。骨架没有采样或接口可供验收，安装登记不等同于运行功能验证。图标仅检查源码与资源结构，未验证浏览器解码、实际尺寸或明暗主题效果。尚无实际功能，因此不提供功能预览图。

不要将凭证、实际挂载路径或本机私密配置提交到仓库；[忽略规则](<.gitignore>) 已排除常见环境文件、依赖目录、压缩包及本机配置。
