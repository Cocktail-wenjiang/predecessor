# GitHub Reference Notes

本目录下拉取了几个和 `Predecessor` 高度相关、值得借鉴的开源项目，位置在：

```text
references/github/
├─ open-multi-agent-canvas
├─ agent-chat-ui
├─ OpenLoaf
└─ obot
```

## 1. `open-multi-agent-canvas`

本地路径：

```text
references/github/open-multi-agent-canvas
```

适合借鉴的点：

- 多 Agent 同屏聊天与任务画布
- MCP server 管理入口
- 聊天区之外的“侧边配置面板”设计
- 将 agent 能力和 UI 结构清晰拆分

对 `Predecessor` 的价值：

- 适合我们后续做“前任人格 + Workspace Agent + MCP Agent”三轨协作
- 可以借鉴它的“Agent 切换 / Agent 身份可视化 / MCP servers 按钮入口”
- 很适合做后续的“多人格 / 多技能 / 多工作流会话”

建议吸收优先级：

- 高

## 2. `agent-chat-ui`

本地路径：

```text
references/github/agent-chat-ui
```

适合借鉴的点：

- 聊天主区域与 artifact 侧栏的结构
- 流式消息显示逻辑
- 隐藏特定消息 / 工具结果的渲染策略
- 面向 Agent 后端的轻前端模式

对 `Predecessor` 的价值：

- 可以借鉴它的 artifact side panel 模式，把：
  - 工具调用详情
  - 文件 diff
  - Memory Summary
  - Persona Profile
  拆成更明确的右侧可展开内容
- 适合我们后续把 Workspace 输出从“文本堆叠”升级成“结果面板”

建议吸收优先级：

- 高

## 3. `OpenLoaf`

本地路径：

```text
references/github/OpenLoaf
```

适合借鉴的点：

- Project-centric 本地优先 AI 工作台
- 多项目 / 多记忆 / 多技能架构
- Secretary / Project / Worker 的分层 agent 设计
- 本地 memory 与 project linking 的组织方式
- 内置文件、终端、任务板、画布的一体化产品思路

对 `Predecessor` 的价值：

- 它非常适合给 `Workspace Agent` 的长期演进提供产品结构参考
- 我们可以借鉴它的：
  - `memory` 分层方式
  - `skills` 目录与项目局部技能机制
  - “项目即工作区”的产品建模
- 对将来做“前任人格项目”、“聊天记录知识库项目”、“代码工作区项目”的互联很有帮助

建议吸收优先级：

- 很高

## 4. `obot`

本地路径：

```text
references/github/obot
```

适合借鉴的点：

- MCP registry / gateway / hosting 的平台化思路
- MCP 审计、权限、统一入口
- 面向组织级 MCP 管理的产品概念

对 `Predecessor` 的价值：

- 不是直接照搬 UI
- 更适合借鉴它的 MCP 管理抽象：
  - MCP server catalog
  - 统一网关入口
  - request logging
  - server visibility / auth
- 如果后面我们要做“本地 MCP 配置面板”和“每个 persona / workspace 选择可用 MCP tools”，它会很有参考意义

建议吸收优先级：

- 中高

## 推荐下一步吸收顺序

1. `agent-chat-ui`
   - 优先吸收 artifact 侧栏与消息渲染策略
2. `open-multi-agent-canvas`
   - 优先吸收 MCP server 管理入口与多 agent UI
3. `OpenLoaf`
   - 优先吸收 memory / skills / workspace 架构
4. `obot`
   - 优先吸收 MCP registry 与治理思路

## 适合立刻并入 Predecessor 的改造项

### A. Artifact Side Panel

借鉴来源：

- `agent-chat-ui`

建议内容：

- 右侧从单纯状态栏升级为：
  - `Overview`
  - `Artifacts`
  - `Tools`
  - `Memory`

artifact 可承载：

- 工具输出
- 文件内容预览
- git diff
- 微信导入分析结果
- persona 画像

### B. MCP Server Manager

借鉴来源：

- `open-multi-agent-canvas`
- `obot`

建议内容：

- 新增 MCP servers 管理弹层
- 展示：
  - 已发现端口
  - 当前 mcp 端口
  - 可配置 server 列表
  - server 启用/禁用

### C. Memory / Skills 分层

借鉴来源：

- `OpenLoaf`

建议内容：

- 记忆分层为：
  - user memory
  - persona memory
  - workspace memory
  - imported chat memory
- skills 分层为：
  - global skills
  - workspace skills
  - imported GitHub skills

### D. 工具调用结果视图

借鉴来源：

- `agent-chat-ui`
- `OpenLoaf`

建议内容：

- 工具执行不只显示在聊天流里
- 增加专门的 `ToolExecution` 历史面板
- 支持点击查看输入 / 输出 / 时间 / workspace

## 备注

这些仓库只是“借鉴参考”，不是直接合并依赖。对 `Predecessor` 最合适的方式是：

- 借结构
- 借交互模式
- 借信息布局
- 借 agent / memory / MCP 的抽象

而不是把现有项目改造成某个上游仓库的外观克隆。
