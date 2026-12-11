<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  ChatDotRound,
  Delete,
  Edit,
  MagicStick,
  Plus,
  Promotion,
  Refresh,
  Setting
} from '@element-plus/icons-vue'
import type {
  AgentTask,
  AiCustomNodeDraft,
  AiFlowDraft,
  GameFlow,
  GameFlowNodeType,
  LlmConfigView
} from '@shared/types'
import { renderMarkdown } from '@renderer/utils/markdown'

/** 游戏开发 · 开发流程管理：流程列表 + 派发任务概览 + AI 流程助手 */
const router = useRouter()
const flows = ref<GameFlow[]>([])
const tasks = ref<AgentTask[]>([])
const loading = ref(false)

const pendingCount = computed(() => tasks.value.filter((task) => task.status === 'pending').length)

/* ------------------------------ AI 流程助手 ------------------------------ */

interface AiMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  flow?: AiFlowDraft
  node?: AiCustomNodeDraft
  applied?: boolean
  error?: string
}

const aiOpen = ref(false)
const aiMessages = ref<AiMessage[]>([])
const aiInput = ref('')
const aiLoading = ref(false)
const aiConfig = ref<LlmConfigView | null>(null)
const aiScrollRef = ref<HTMLElement | null>(null)

const AI_SUGGESTIONS = [
  '帮我搭一个「图片加载 → OCR 识别 → 结果预览」的流程',
  '搭一个批量处理图片的流程：抽帧 → 批量处理 → 结果预览',
  '帮我做一个新组件：把上游文本翻译成英文',
  '生成一个组件：检查文本里的敏感词并给出修改建议'
]

const NODE_LABELS: Record<string, string> = {
  start: '开始',
  task: '任务',
  agent: 'Agent',
  approval: '人工确认',
  condition: 'IF 判断',
  loop: '循环',
  http: 'HTTP 请求',
  mcp: 'MCP 调用',
  comfy: 'ComfyUI 生成',
  llm: 'LLM 大模型',
  ocr: 'OCR 识别',
  image: '图片加载',
  imagesave: '图片保存',
  upload: '文件上传',
  video: '视频',
  frames: '抽帧',
  batchcomfy: '批量处理',
  webhook: '回调入口',
  subflow: '子流程',
  delay: '延时等待',
  preview: '结果预览',
  custom: '自定义组件',
  end: '结束'
}

const aiHasKey = computed(() => Boolean(aiConfig.value?.hasKey))

watch(
  () => aiMessages.value.length,
  () => void scrollAiToBottom()
)

async function loadAiConfig(): Promise<void> {
  try {
    aiConfig.value = await window.api.llm.config()
  } catch {
    aiConfig.value = null
  }
}

async function scrollAiToBottom(): Promise<void> {
  await nextTick()
  const el = aiScrollRef.value
  if (el) el.scrollTop = el.scrollHeight
}

function openAi(): void {
  aiOpen.value = true
  void loadAiConfig()
  void scrollAiToBottom()
}

function useSuggestion(text: string): void {
  aiInput.value = text
}

async function sendAi(): Promise<void> {
  const text = aiInput.value.trim()
  if (!text || aiLoading.value) return
  aiMessages.value.push({
    id: `msg_${Date.now().toString(36)}`,
    role: 'user',
    content: text
  })
  aiInput.value = ''
  aiLoading.value = true
  void scrollAiToBottom()
  try {
    const history = aiMessages.value
      .filter((item) => !item.error)
      .map((item) => ({ role: item.role, content: item.content }))
    const result = await window.api.ai.assist({ messages: history })
    if (!result.ok) {
      aiMessages.value.push({
        id: `msg_${Date.now().toString(36)}`,
        role: 'assistant',
        content: '',
        error: result.error || '调用失败'
      })
      await loadAiConfig()
      return
    }
    aiMessages.value.push({
      id: `msg_${Date.now().toString(36)}`,
      role: 'assistant',
      content: result.reply || '（没有回复内容）',
      flow: result.flow,
      node: result.node
    })
  } catch (error) {
    aiMessages.value.push({
      id: `msg_${Date.now().toString(36)}`,
      role: 'assistant',
      content: '',
      error: (error as Error).message
    })
  } finally {
    aiLoading.value = false
    void scrollAiToBottom()
  }
}

/** 把 AI 的流程草案落库：下标转 node id、自动排布坐标，再交给 saveFlow 校验 */
async function applyAiFlow(message: AiMessage): Promise<void> {
  if (!message.flow || message.applied || loading.value) return
  const draft = message.flow
  const prefix = `ai_${Date.now().toString(36)}`
  const nodes = draft.nodes.map((item, index) => ({
    id: `${prefix}_n${index}`,
    type: item.type as GameFlowNodeType,
    title: (item.title || NODE_LABELS[item.type] || item.type).slice(0, 60),
    x: 100 + index * 260,
    y: 200,
    width: 196,
    height: 104,
    config: (item.config ?? {}) as GameFlow['nodes'][number]['config']
  }))
  const edges = (draft.edges ?? []).map((edge, index) => ({
    id: `${prefix}_e${index}`,
    from: `${prefix}_n${edge.from}`,
    to: `${prefix}_n${edge.to}`,
    fromPort: edge.fromPort || 'out',
    toPort: edge.toPort || 'in'
  }))
  try {
    // 转成纯数据再走 IPC：AI 草案在 reactive 数组里，直接传 Proxy 会报 "could not be cloned"
    const payload = JSON.parse(
      JSON.stringify({
        id: '',
        name: draft.name,
        description: draft.description || 'AI 助手生成',
        nodes,
        edges,
        createdAt: '',
        updatedAt: ''
      })
    ) as GameFlow
    const saved = await window.api.gameDev.saveFlow(payload)
    message.applied = true
    ElMessage.success(`已创建流程「${saved.name}」`)
    await refresh()
    void router.push(`/game-dev/flows/${saved.id}`)
  } catch (error) {
    ElMessage.error(`创建失败：${(error as Error).message}`)
  }
}

async function applyAiNode(message: AiMessage): Promise<void> {
  if (!message.node || message.applied) return
  try {
    const saved = await window.api.customNodes.save({
      name: message.node.name,
      description: message.node.description,
      prompt: message.node.prompt,
      color: message.node.color
    })
    message.applied = true
    ElMessage.success(`已加入组件库「${saved.name}」，到流程编辑器左侧「自定义组件」里使用`)
  } catch (error) {
    ElMessage.error(`保存失败：${(error as Error).message}`)
  }
}

function clearAiChat(): void {
  aiMessages.value = []
}

function formatTime(value: string): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const pad = (num: number): string => String(num).padStart(2, '0')
  return `${date.getMonth() + 1}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

async function refresh(): Promise<void> {
  loading.value = true
  try {
    const [flowList, taskList] = await Promise.all([
      window.api.gameDev.listFlows(),
      window.api.gameDev.listTasks()
    ])
    flows.value = flowList
    tasks.value = taskList
  } catch (error) {
    ElMessage.error(`加载失败：${(error as Error).message}`)
  } finally {
    loading.value = false
  }
}

async function createFlow(): Promise<void> {
  let name = ''
  try {
    const result = await ElMessageBox.prompt('流程名称', '新建开发流程', {
      confirmButtonText: '创建',
      cancelButtonText: '取消',
      inputValue: '新流程'
    })
    name = result.value.trim()
  } catch {
    return
  }
  if (!name) return
  try {
    const flow = await window.api.gameDev.saveFlow({
      id: '',
      name,
      description: '',
      nodes: [],
      edges: [],
      createdAt: '',
      updatedAt: ''
    })
    await refresh()
    void router.push(`/game-dev/flows/${flow.id}`)
  } catch (error) {
    ElMessage.error(`创建失败：${(error as Error).message}`)
  }
}

function openFlow(flow: GameFlow): void {
  void router.push(`/game-dev/flows/${flow.id}`)
}

async function removeFlow(flow: GameFlow): Promise<void> {
  try {
    await ElMessageBox.confirm(`删除流程「${flow.name}」？派发记录不会删除。`, '删除流程', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消'
    })
  } catch {
    return
  }
  const result = await window.api.gameDev.removeFlow(flow.id)
  if (result.ok) {
    ElMessage.success('已删除流程')
    await refresh()
  }
}

function flowTaskStats(flow: GameFlow): { pending: number; done: number } {
  const related = tasks.value.filter((task) => task.flowId === flow.id)
  return {
    pending: related.filter((task) => task.status !== 'done').length,
    done: related.filter((task) => task.status === 'done').length
  }
}

onMounted(() => {
  void refresh()
  void loadAiConfig()
})
</script>

<template>
  <div class="app-page">
    <header class="page-head">
      <div>
        <h1 class="page-title">开发流程管理</h1>
        <p class="page-desc">
          用节点拖出开发流程：开始 → 任务 → Agent（把任务派给 DeepSeek Harness / Codex / OpenCode / ZCode）→ 人工确认 → 结束。
        </p>
      </div>
      <div class="page-actions">
        <el-button :icon="MagicStick" type="primary" plain @click="openAi">AI 助手</el-button>
        <el-button :icon="Refresh" :loading="loading" @click="refresh">刷新</el-button>
        <el-button type="primary" :icon="Plus" @click="createFlow">新建流程</el-button>
      </div>
    </header>

    <section class="overview">
      <article class="stat-card">
        <span class="stat-card__label">流程</span>
        <strong class="stat-card__value num">{{ flows.length }}</strong>
        <span class="stat-card__hint">可拖拽编辑</span>
      </article>
      <article class="stat-card">
        <span class="stat-card__label">派发任务</span>
        <strong class="stat-card__value num">{{ tasks.length }}</strong>
        <span class="stat-card__hint">给 Agent 的任务单</span>
      </article>
      <article class="stat-card">
        <span class="stat-card__label">待处理</span>
        <strong class="stat-card__value num">{{ pendingCount }}</strong>
        <span class="stat-card__hint">未完成任务</span>
      </article>
    </section>

    <section class="panel">
      <header class="panel__head">
        <div>
          <h2 class="panel__title">流程列表</h2>
          <p class="panel__subtitle">点卡片进编辑器：拖节点、连线、给 Agent 写任务、运行派发</p>
        </div>
        <span class="text-muted">{{ flows.length }} 个流程</span>
      </header>
      <div class="panel__body">
        <el-empty v-if="!loading && !flows.length" description="还没有流程：点右上角「新建流程」开始">
          <el-button type="primary" plain :icon="Plus" @click="createFlow">新建第一个流程</el-button>
        </el-empty>
        <div v-else class="flow-grid">
          <article v-for="flow in flows" :key="flow.id" class="flow-card" @click="openFlow(flow)">
            <header class="flow-card__head">
              <strong :title="flow.name">{{ flow.name }}</strong>
              <span class="flow-card__time num">{{ formatTime(flow.updatedAt) }}</span>
            </header>
            <p class="flow-card__desc">{{ flow.description || '没有描述' }}</p>
            <div class="flow-card__meta">
              <span>{{ flow.nodes.length }} 节点</span>
              <span>{{ flow.edges.length }} 连线</span>
              <span v-if="flowTaskStats(flow).pending" class="is-pending">
                待处理 {{ flowTaskStats(flow).pending }}
              </span>
              <span v-else-if="flowTaskStats(flow).done">已完成 {{ flowTaskStats(flow).done }}</span>
            </div>
            <div class="flow-card__actions" @click.stop>
              <el-button link type="primary" size="small" :icon="Edit" @click="openFlow(flow)">编辑</el-button>
              <el-button link type="danger" size="small" :icon="Delete" @click="removeFlow(flow)">删除</el-button>
            </div>
          </article>
        </div>
      </div>
    </section>

    <section v-if="tasks.length" class="panel">
      <header class="panel__head">
        <h2 class="panel__title">最近派发的任务</h2>
        <span class="text-muted">在流程编辑器里运行 / 点「派发」产生</span>
      </header>
      <div class="panel__body">
        <div class="task-list">
          <div v-for="task in tasks.slice(0, 12)" :key="task.id" class="task-row">
            <span class="task-row__agent">{{ task.agentName }}</span>
            <span class="task-row__title">{{ task.nodeTitle || task.flowName }}</span>
            <span class="task-row__text">{{ task.task }}</span>
            <span class="task-row__status" :class="`is-${task.status}`">
              {{ task.status === 'done' ? '已完成' : task.status === 'running' ? '进行中' : '待处理' }}
            </span>
            <span class="task-row__time num">{{ formatTime(task.createdAt) }}</span>
          </div>
        </div>
      </div>
    </section>

    <el-drawer v-model="aiOpen" size="480px" append-to-body class="ai-drawer">
      <template #header>
        <div class="ai-head">
          <span class="ai-head__icon"><el-icon><MagicStick /></el-icon></span>
          <div class="ai-head__text">
            <strong>AI 流程助手</strong>
            <small>{{ aiConfig?.model || 'deepseek-v4-flash' }} · 搭流程 / 造组件</small>
          </div>
          <el-button v-if="aiMessages.length" link size="small" @click="clearAiChat">清空</el-button>
        </div>
      </template>

      <div class="ai-body">
        <div v-if="aiConfig && !aiHasKey" class="ai-warn">
          <span>还没有配置 API Key，AI 助手用不了。</span>
          <el-button size="small" type="primary" plain :icon="Setting" @click="router.push('/settings')">
            去系统设置
          </el-button>
        </div>

        <div ref="aiScrollRef" class="ai-scroll">
          <div v-if="!aiMessages.length" class="ai-welcome">
            <p class="ai-welcome__title">想搭个什么流程？</p>
            <p class="ai-welcome__desc">
              我会用现有的流程组件帮你拼流程，也能直接生成新的「自定义组件」。
            </p>
            <button
              v-for="text in AI_SUGGESTIONS"
              :key="text"
              type="button"
              class="ai-chip"
              @click="useSuggestion(text)"
            >
              {{ text }}
            </button>
          </div>

          <div
            v-for="message in aiMessages"
            :key="message.id"
            class="ai-msg"
            :class="`is-${message.role}`"
          >
            <div v-if="message.error" class="ai-msg__error">{{ message.error }}</div>
            <div v-else-if="message.role === 'assistant'" class="ai-msg__md" v-html="renderMarkdown(message.content)"></div>
            <div v-else class="ai-msg__bubble">{{ message.content }}</div>

            <div v-if="message.flow" class="ai-action">
              <div class="ai-action__head">
                <strong>{{ message.flow.name }}</strong>
                <span class="chip">{{ message.flow.nodes.length }} 节点 / {{ message.flow.edges.length }} 连线</span>
              </div>
              <p v-if="message.flow.description" class="ai-action__desc">{{ message.flow.description }}</p>
              <div class="ai-action__nodes">
                <span v-for="(node, index) in message.flow.nodes" :key="index" class="ai-action__node">
                  {{ NODE_LABELS[node.type] || node.type }}
                </span>
              </div>
              <el-button
                size="small"
                type="primary"
                :disabled="message.applied"
                @click="applyAiFlow(message)"
              >
                {{ message.applied ? '已创建' : '创建并打开' }}
              </el-button>
            </div>

            <div v-if="message.node" class="ai-action">
              <div class="ai-action__head">
                <strong>{{ message.node.name }}</strong>
                <span class="chip">自定义组件</span>
              </div>
              <p v-if="message.node.description" class="ai-action__desc">{{ message.node.description }}</p>
              <pre class="ai-action__prompt">{{ message.node.prompt }}</pre>
              <el-button
                size="small"
                type="primary"
                :disabled="message.applied"
                @click="applyAiNode(message)"
              >
                {{ message.applied ? '已加入组件库' : '保存为新组件' }}
              </el-button>
            </div>
          </div>

          <div v-if="aiLoading" class="ai-msg is-assistant">
            <div class="ai-msg__typing"><ChatDotRound /> 正在思考…</div>
          </div>
        </div>
      </div>

      <template #footer>
        <div class="ai-composer">
          <el-input
            v-model="aiInput"
            type="textarea"
            :rows="2"
            resize="none"
            placeholder="描述你要的流程或组件，Ctrl+Enter 发送"
            @keydown.ctrl.enter.prevent="sendAi"
          />
          <el-button
            type="primary"
            :icon="Promotion"
            :loading="aiLoading"
            :disabled="!aiInput.trim()"
            @click="sendAi"
          >
            发送
          </el-button>
        </div>
      </template>
    </el-drawer>
  </div>
</template>

<style scoped>
.page-actions {
  display: flex;
  gap: 8px;
}

.overview {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.stat-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 14px 16px;
  border-radius: var(--radius-lg);
  border: 1px solid var(--border-color);
  background: var(--bg-surface);
  box-shadow: var(--shadow-sm);
}

.stat-card__label {
  font-size: 12px;
  color: var(--text-tertiary);
}

.stat-card__value {
  font-size: 24px;
  font-weight: 600;
}

.stat-card__hint {
  font-size: 11px;
  color: var(--text-tertiary);
}

.flow-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px;
}

.flow-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: var(--bg-surface);
  cursor: pointer;
  transition: border-color var(--dur-fast) linear, transform var(--dur-fast) linear;
}

.flow-card:hover {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border-color));
  transform: translateY(-1px);
}

.flow-card__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
}

.flow-card__head strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.flow-card__time {
  font-size: 10.5px;
  color: var(--text-tertiary);
  flex: none;
}

.flow-card__desc {
  margin: 0;
  font-size: 11.5px;
  color: var(--text-tertiary);
  min-height: 32px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.flow-card__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 11px;
  color: var(--text-secondary);
}

.flow-card__meta .is-pending {
  color: #b45309;
}

.flow-card__actions {
  display: flex;
  justify-content: flex-end;
  gap: 4px;
  margin-top: 2px;
}

.task-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.task-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 10px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
  font-size: 11.5px;
}

.task-row__agent {
  flex: none;
  min-width: 110px;
  color: var(--accent);
}

.task-row__title {
  flex: none;
  min-width: 120px;
  color: var(--text-secondary);
}

.task-row__text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-tertiary);
}

.task-row__status {
  flex: none;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 10.5px;
  border: 1px solid var(--border-color);
  color: var(--text-secondary);
}

.task-row__status.is-pending {
  border-color: color-mix(in srgb, #f59e0b 45%, var(--border-color));
  color: #b45309;
}

.task-row__status.is-done {
  border-color: color-mix(in srgb, #10b981 45%, var(--border-color));
  color: #0f766e;
}

.task-row__time {
  flex: none;
  font-size: 10.5px;
  color: var(--text-tertiary);
}

/* ------------------------------ AI 流程助手 ------------------------------ */

.ai-head {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
}

.ai-head__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  flex: none;
  border-radius: 10px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 17px;
}

.ai-head__text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1;
}

.ai-head__text strong {
  font-size: 14px;
}

.ai-head__text small {
  font-size: 11px;
  color: var(--text-tertiary);
}

.ai-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: 100%;
  min-height: 0;
}

.ai-warn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--warning);
  border-radius: var(--radius-md);
  background: var(--warning-soft);
  font-size: 11.5px;
  color: var(--text-primary);
}

.ai-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 4px 2px 8px;
}

.ai-welcome {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 4px;
}

.ai-welcome__title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.ai-welcome__desc {
  margin: 0 0 4px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-tertiary);
}

.ai-chip {
  padding: 7px 10px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: border-color var(--dur-fast) linear, background var(--dur-fast) linear;
}

.ai-chip:hover {
  border-color: var(--accent-border);
  background: var(--accent-softer);
  color: var(--text-primary);
}

.ai-msg {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 100%;
}

.ai-msg.is-user {
  align-items: flex-end;
}

.ai-msg__bubble {
  max-width: 88%;
  padding: 8px 12px;
  border-radius: var(--radius-md);
  background: var(--accent);
  color: var(--accent-ink);
  font-size: 12.5px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}

.ai-msg__md {
  padding: 10px 12px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-surface);
  color: var(--text-primary);
  font-size: 12.5px;
  line-height: 1.7;
  word-break: break-word;
}

.ai-msg__md :deep(p) {
  margin: 6px 0;
}

.ai-msg__md :deep(p:first-child) {
  margin-top: 0;
}

.ai-msg__md :deep(p:last-child) {
  margin-bottom: 0;
}

.ai-msg__md :deep(h1),
.ai-msg__md :deep(h2),
.ai-msg__md :deep(h3) {
  margin: 10px 0 6px;
  font-size: 13.5px;
  font-weight: 600;
}

.ai-msg__md :deep(ul),
.ai-msg__md :deep(ol) {
  margin: 6px 0;
  padding-left: 20px;
}

.ai-msg__md :deep(code) {
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--bg-hover);
  font-family: var(--font-mono);
  font-size: 11.5px;
}

.ai-msg__md :deep(pre) {
  margin: 8px 0;
  padding: 8px 10px;
  overflow: auto;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  border: 1px solid var(--border-color);
}

.ai-msg__md :deep(pre code) {
  padding: 0;
  background: transparent;
}

.ai-msg__md :deep(table) {
  width: 100%;
  margin: 8px 0;
  border-collapse: collapse;
  font-size: 11.5px;
}

.ai-msg__md :deep(th),
.ai-msg__md :deep(td) {
  padding: 4px 6px;
  border: 1px solid var(--border-color);
  text-align: left;
}

.ai-msg__md :deep(blockquote) {
  margin: 8px 0;
  padding: 4px 10px;
  border-left: 3px solid var(--accent-border);
  background: var(--bg-subtle);
  color: var(--text-secondary);
}

.ai-msg__error {
  padding: 8px 10px;
  border: 1px solid var(--danger);
  border-radius: var(--radius-md);
  background: var(--danger-soft);
  color: var(--text-primary);
  font-size: 12px;
  line-height: 1.6;
  word-break: break-word;
}

.ai-msg__typing {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  color: var(--text-tertiary);
  font-size: 12px;
}

.ai-action {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--accent-border);
  border-radius: var(--radius-md);
  background: var(--accent-softer);
}

.ai-action__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
}

.ai-action__desc {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--text-secondary);
}

.ai-action__nodes {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.ai-action__node {
  padding: 1px 7px;
  border: 1px solid var(--border-color);
  border-radius: 999px;
  background: var(--bg-surface);
  font-size: 10.5px;
  color: var(--text-secondary);
}

.ai-action__prompt {
  margin: 0;
  max-height: 120px;
  overflow: auto;
  padding: 8px;
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
  border: 1px solid var(--border-color);
  font-family: var(--font-mono);
  font-size: 10.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text-secondary);
}

.ai-action .el-button {
  align-self: flex-start;
}

.ai-composer {
  display: flex;
  align-items: flex-end;
  gap: 8px;
}

.ai-composer .el-textarea {
  flex: 1;
}
</style>
