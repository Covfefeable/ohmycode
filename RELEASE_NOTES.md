# OhMyCode 1.2.1

本次更新新增模型思考强度配置，统一视觉设计与非流式模型调用解析，并修复网关 502、Windows 快照长路径等问题。

## 模型思考强度与调用优化

- 支持配置模型思考强度（Reasoning Effort），并接入普通会话、Multi-Agent 协作与背景任务。
- 统一非流式模型请求与响应解析逻辑，提升不同 OpenAI-compatible 供应商的兼容性。
- 强化用户约束保留，减少 Agent 在长对话中的重复排查。

## 界面与稳定性修复

- 统一设计令牌、表单控件、按钮及桌面各页面视觉细节。
- 修复 Nginx 动态刷新 API 容器地址问题，避免容器重建后网关返回 502。
- 修复工作区快照 Git 目录参数触发 Windows 长路径限制的问题，并补充快照失败诊断信息。
- 同步思考强度契约、审批与侧栏浏览器回归测试，修复 Windows 测试报告编码问题。

## 下载与安装

| 平台 | 安装文件 |
| --- | --- |
| Windows x64 | `OhMyCode-Setup-1.2.1-x64.exe` |
| Mac Apple Silicon | `OhMyCode-Setup-1.2.1-arm64.dmg` |
| Mac Intel | `OhMyCode-Setup-1.2.1-x64.dmg` |

安装包及 SHA-256 校验文件由 GitHub Actions 构建并上传，仅包含桌面客户端，不包含 API 服务或移动端安装包。

macOS 应用尚未签名及公证。如系统提示无法打开，请先核对下载来源和 SHA-256，安装至「应用程序」后执行：

```bash
xattr -dr com.apple.quarantine "/Applications/OhMyCode.app"
```

## 服务端升级与数据库迁移

- **先更新 API、worker、beat 并完成数据库迁移，再升级客户端。**
- 本版本包含 3 个数据库迁移（`f03xb798zv17`、`g14yc809aw28`、`h25zd910bx39`），新增模型思考强度级别、思考开关及成员思考强度字段，不删除已有数据。
- Docker API 启动脚本会自动执行 `flask db upgrade`；更新前建议先备份 PostgreSQL 数据库。
- 更新客户端后请完全退出并重新打开，使主进程加载最新配置与运行时。
