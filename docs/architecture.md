# Architecture

## Flow

Frontend
-> Backend API / Socket.IO
-> Bridge
-> CC Switch current provider / current endpoint
-> Claude compatible upstream

## Responsibilities

- `bridge`
  - 扫描 CC Switch 配置目录
  - 解析 sqlite/json 配置
  - 探测本地运行端口
  - 提供 `/api/status`, `/api/models`, `/api/chat`, `/api/stream`
- `backend`
  - 聊天记录、人格、记忆、workspace 管理
  - 微信聊天记录导入和人格分析
  - GitHub skill 自动搜索与安装
  - Shell / Git / 文件系统工具调用
- `frontend`
  - DeepSeek 风格粉色毛玻璃 UI
  - 聊天、记忆、workspace 三栏视图
  - Token / provider / emotion / memory 状态展示

## Security

- API Key never goes to browser
- bridge only returns `redactedApiKey`
- workspace operations are root-confined
- shell commands block known destructive patterns
- express rate limit and helmet enabled
