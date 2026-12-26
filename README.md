# RoundTable（测试版 · Beta）

> ⚠️ **测试版声明（Early Beta）**  
> 本项目目前处于**早期测试阶段（v2.1.0-beta）**，功能与交互仍在快速重构和打磨中，**暂时无法提供完美的使用体验**。可能会存在 UI 细节不完善、部分模型接口适配边界或稳定性问题，欢迎试用与反馈，不建议直接用于高风险生产环境。

---

**RoundTable** 是一款基于 Electron + React + TypeScript 构建的多 AI Agent 桌面并行协作工作台，让不同的 AI（本地 CLI 与各大厂商 API 模型）在同一张桌子上并行工作、互看进展与接力协作。

## 当前已实现功能（Beta）

- **2×2 多 AI 并行工作台**：勾选多个 AI（支持全选）后直接下发任务，无需逐一 `@` 指定，所有勾选成员同时并行输出；支持切换「并行分栏」与「全局时间线」视图。
- **自动互看协作与 Swarm 模式**：支持「单轮并行 / 2轮互看 / 3轮互看 / Swarm 自主协同」，多轮协作中每个成员都可以看到同桌其他成员的上一轮产出与项目改动，自主查漏补缺。
- **混合接入（本地 CLI + LLM API）**：
  - 本地 CLI：`Claude Code CLI`（支持官方直连隔离第三方代理）、`Codex CLI`、`Gemini CLI` 及自定义命令。
  - LLM API：OpenAI 兼容（OpenAI / DeepSeek / OpenRouter / Ollama 等）、Anthropic Claude API、Google Gemini API，支持按需开启项目目录读写工具权限。
- **分栏内模型切换**：每个成员窗口顶部支持直接切换模型、搜索或输入自定义模型 ID，API 模式支持实时拉取模型列表。
- **Token 用量与速度统计**：每轮回复展示输入 / 输出 / 缓存 Token、生成速度（`tok/s`）、首字延迟（TTFT）与耗时，顶部提供按模型与按成员聚合的用量面板。
- **本地项目目录绑定**：按需展开项目文件树、查看 Git 变更、预览源码并附加文件到任务上下文。

## 本地开发与打包

```bash
# 安装依赖
npm install

# 开发模式（启动 Vite + Electron）
npm run dev

# 类型检查与测试
npm run typecheck
npm test

# 打包 Windows 便携版 .exe（输出到 release/）
npm run package:win
```

## 已知局限（测试版）

- 桌面客户端（如官方 Claude Desktop 闭源客户端）无法被外部程序直接驱动，目前仅通过官方 CLI 或官方 API 接入。
- 各模型厂商接口与 CLI 输出格式迭代较快，部分模型可能仅能显示估算 Token（以 `~` 标注）。
- 当前仅针对 Windows 10/11 进行过打包与冒烟验证，macOS / Linux 尚未适配测试。
