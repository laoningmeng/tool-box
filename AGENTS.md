# 项目约定（给 AI 协作/后续维护者）

## Git：改完就提交并推送

**每次功能开发或问题修复完成后，立即提交并推送到 GitHub，不要攒着。**

```bash
git add -A
git commit -m "fix(lab): 姿态模式网格不跟随骨骼"
git push origin main
```

- 远端：`origin` = https://github.com/laoningmeng/tool-box.git（fetch 走 HTTPS，push 走 SSH）
- 主分支：`main`（旧的 `master` 已废弃）
- 提交信息用中文，格式 `type(scope): 简述`，`type` ∈ feat / fix / refactor / style / docs / chore / test
- 一次改动一个提交，不要把不相关的改动混在一起
- 提交前确认 `git status` 里没有误加入的大文件或密钥

**不要提交的东西**（已在 `.gitignore` 里，别手动 `-f` 加进去）：

- `.userdata/`：本地数据库，含模型库记录和加密后的 API Key
- `runtime/python/`：首次运行 `scripts/setup-python.ps1` 下载的 Python 运行时
- `node_modules/`、`out/`、`release/`、`.tmp/`、`*.log`

## 代码约定

- TypeScript strict，改完必须跑 `npm run typecheck`（主进程 + 渲染层双份检查）
- 提交前跑一次 `npm run build`，确认打包不报错
- IPC 三层走通：`src/shared/channels.ts` → `src/preload/index.ts` → `src/main/ipc.ts`，类型放 `src/shared/types.ts`
- 渲染层样式用设计令牌（`src/renderer/src/styles/variables.css`），不写死颜色，亮/暗主题都要正常
- three.js 相关逻辑集中在 `ModelViewer.vue` 与 `src/renderer/src/rig/`（纯 TS，不依赖 Vue）

## 常用命令

```bash
npm run dev        # 开发模式（热更新）
npm run app        # 用当前构建启动
npm run app:debug  # 带 9355 调试端口
npm run typecheck  # 双份类型检查
npm run build      # 构建
npm run smoke      # 冒烟测试
npm run setup:ocr  # 本地大模型推理依赖（torch/transformers，装在 runtime/python）
```

## 本地大模型

- 页面：`本地大模型 · Xiaomi-OCR`（`#/local-models/xiaomi-ocr`），模型路径存在 `database.json` 的 `localModelConfig`
- 推理在 `runtime/backend/app/services/xiaomi_ocr.py`，接口在 `app/api/v1/local_models.py`，前缀 `/api/local-models`
- 主进程不加载模型，只通过 `pythonRunner` 调后端 REST；渲染层只走 IPC（`window.api.localModel`）
- 模型权重（1.7GB）不进仓库，缺失的 `config.json` / tokenizer 可由页面「补齐配置与分词器」从 ModelScope 拉取
- 流程编辑器（`views/gamedev/editor.vue`）里的「OCR 识别」节点走同一套 IPC（`window.api.localModel.infer`），支持上游图片节点 / 抽帧 / 批量处理 / 图片保存的产出
- 新增节点类型时别忘了 `src/main/services/gamedev.ts` 的 `normalizeFlow`：它按白名单裁剪 `config`，漏写的字段存盘后会被丢掉

## Agent 管理（模型 / 档位）

- 设置存在 `database.json` 的 `agentSettings`（键是 agent id，字段 `provider` / `model` / `effort`，空串 = CLI 默认）
- Claude Code 的「渠道」：选 DeepSeek 时会生成 `<userData>/agent-settings/claude-deepseek.json` 并用 `--settings` 传入——Claude Code 会把 `~/.claude/settings.json` 的 `env` 覆盖到进程环境，直接设环境变量无效；Key 取本应用 LLM 配置或 `~/.dsh/.credentials.yaml`
- 各 CLI 的 flag 差异集中在 `src/main/services/agents.ts` 的 `buildAgentArgs`（分 `interactive` / `exec` 两种模式）：codex 用 `-m` + `-c model_reasoning_effort=`，claude 用 `--model` + `--effort`，opencode 只在 `run` 子命令用 `--model provider/model#variant`（TUI 不接受 `--model`，传了会直接打印帮助退出）
- 「启动 CLI」「复制启动命令」和后台派发任务都会带上这些参数；新增 Agent 时同时补 `DEFINITIONS`、`agentTuning`、`buildAgentArgs` 和前端 `AGENT_META`
- 默认值写在 `src/shared/seed.ts` 的 `defaultAgentSettings`（Claude Code：DeepSeek 渠道 + `deepseek-v4-flash`；OpenCode：Opus 5.5 + Low），老库启动时按 id 合并、库里已有的以库里为准
- Skills 面板是**只读**的：`src/main/services/agents.ts` 的 `listAgentSkills` 扫 `DEFINITIONS[].skillCandidates`，解析 SKILL.md 的 YAML frontmatter；skill 目录大量是 junction / 符号链接，判断目录必须 `statSync`（`Dirent.isDirectory()` 对链接返回 false），并按 `realpath` 去重

## AI 流程助手 / 自定义组件

- 入口：`开发流程管理 → AI 助手`（`views/gamedev/flows.vue` 右侧抽屉），聊天、生成流程草案、生成自定义组件
- 主进程在 `src/main/services/ai-assistant.ts`：系统提示词里带「组件目录 + 现有流程」，模型要搭流程/造组件时按约定输出 ```json 指令块，服务端解析成 `AiFlowDraft` / `AiCustomNodeDraft` 再返回；落库由渲染层调 `saveFlow` / `customNodes.save`，不绕过校验
- 自定义组件：`db.customNodes`（`services/custom-nodes.ts`），节点类型 `custom` 只存 `customId/customName`，提示词从组件库取；运行时把上游文本拼到 `--- 上游材料 ---` 后面交给 `llm.chat`，输出可接「结果预览」或下一个自定义组件
- LLM 配置统一在 `系统设置 → AI 助手`（`views/settings/components/AiPanel.vue`）：`db.llmConfig`（apiKey 用 safeStorage 加密），默认模型 `deepseek-v4-flash`；AI 助手、LLM 节点、自定义组件共用这一份 Key
- 新增节点类型时别忘了三处：`shared/types.ts` 的 `GameFlowNodeType` + 配置字段、`main/services/gamedev.ts` 的 `normalizeFlow` 白名单、`editor.vue` 的 `NODE_DEFS` / `nodeSummary` / `runNode`
