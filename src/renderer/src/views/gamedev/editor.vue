<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import {
  ArrowLeft,
  Close,
  Delete,
  MagicStick,
  Plus,
  Promotion,
  VideoPlay
} from '@element-plus/icons-vue'
import type {
  AgentInfo,
  AgentTask,
  GameFlow,
  GameFlowEdge,
  GameFlowNode,
  GameFlowNodeType
} from '@shared/types'

/** 游戏开发 · 流程编辑器：拖节点 / 连线 / 给 Agent 派任务 / 运行流程 */
const route = useRoute()
const router = useRouter()

const NODE_TYPES: Array<{ type: GameFlowNodeType; label: string; color: string; desc: string }> = [
  { type: 'start', label: '开始', color: '#10b981', desc: '流程入口' },
  { type: 'task', label: '任务', color: '#6366f1', desc: '通用任务/检查项' },
  { type: 'agent', label: 'Agent', color: '#0ea5e9', desc: '把任务派给某个 Agent' },
  { type: 'approval', label: '人工确认', color: '#f59e0b', desc: '停下来人工过一遍' },
  { type: 'end', label: '结束', color: '#ef4444', desc: '流程出口' }
]

const NODE_W = 210
const NODE_H = 96
const CANVAS_W = 2400
const CANVAS_H = 1500

const flowId = computed(() => String(route.params.id ?? ''))
const flowName = ref('未命名流程')
const flowDesc = ref('')
const createdAt = ref('')
const nodes = ref<GameFlowNode[]>([])
const edges = ref<GameFlowEdge[]>([])
const selectedId = ref('')
const scale = ref(1)
const dirty = ref(false)
const saving = ref(false)
const running = ref(false)
const sidebarTab = ref<'inspector' | 'tasks'>('inspector')
const tasks = ref<AgentTask[]>([])
const agents = ref<AgentInfo[]>([])
const runLog = ref<string[]>([])

const canvasRef = ref<HTMLElement | null>(null)
const connecting = ref<{ from: string; x: number; y: number } | null>(null)
const dragging = ref<{ id: string; offsetX: number; offsetY: number } | null>(null)

const selectedNode = computed(() => nodes.value.find((node) => node.id === selectedId.value) ?? null)
const typeMeta = (type: GameFlowNodeType) => NODE_TYPES.find((item) => item.type === type) ?? NODE_TYPES[1]

const agentOptions = computed(() =>
  agents.value.map((agent) => ({
    id: agent.id,
    name: agent.name,
    installed: agent.cli.some((cli) => cli.found) || agent.process.running
  }))
)

function newNodeId(): string {
  return `node_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
}

function markDirty(): void {
  dirty.value = true
}

function addNode(type: GameFlowNodeType, x?: number, y?: number): void {
  const meta = typeMeta(type)
  const offset = nodes.value.length * 34
  const node: GameFlowNode = {
    id: newNodeId(),
    type,
    title: meta.label,
    x: x ?? 80 + (offset % 320),
    y: y ?? 80 + (offset % 420),
    config: { agentId: '', agentName: '', task: '', note: '' }
  }
  nodes.value.push(node)
  selectedId.value = node.id
  sidebarTab.value = 'inspector'
  markDirty()
}

function removeNode(id: string): void {
  nodes.value = nodes.value.filter((node) => node.id !== id)
  edges.value = edges.value.filter((edge) => edge.from !== id && edge.to !== id)
  if (selectedId.value === id) selectedId.value = ''
  markDirty()
}

function selectNode(node: GameFlowNode): void {
  selectedId.value = node.id
  sidebarTab.value = 'inspector'
}

/* ------------------------------ 拖拽节点 ------------------------------ */

function onNodePointerDown(event: PointerEvent, node: GameFlowNode): void {
  if (event.button !== 0) return
  const target = event.target as HTMLElement
  if (target.closest('.port')) return
  const rect = canvasRef.value?.getBoundingClientRect()
  if (!rect) return
  selectNode(node)
  dragging.value = {
    id: node.id,
    offsetX: (event.clientX - rect.left) / scale.value - node.x,
    offsetY: (event.clientY - rect.top) / scale.value - node.y
  }
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
  event.preventDefault()
}

function onCanvasPointerMove(event: PointerEvent): void {
  const rect = canvasRef.value?.getBoundingClientRect()
  if (!rect) return
  const x = (event.clientX - rect.left) / scale.value
  const y = (event.clientY - rect.top) / scale.value
  if (dragging.value) {
    const node = nodes.value.find((item) => item.id === dragging.value?.id)
    if (!node) return
    node.x = Math.max(0, Math.min(CANVAS_W - NODE_W, Math.round(x - dragging.value.offsetX)))
    node.y = Math.max(0, Math.min(CANVAS_H - NODE_H, Math.round(y - dragging.value.offsetY)))
    markDirty()
    return
  }
  if (connecting.value) {
    connecting.value = { ...connecting.value, x, y }
  }
}

function onCanvasPointerUp(): void {
  dragging.value = null
}

/* ------------------------------ 连线 ------------------------------ */

function startConnect(event: PointerEvent, node: GameFlowNode): void {
  event.stopPropagation()
  const rect = canvasRef.value?.getBoundingClientRect()
  if (!rect) return
  connecting.value = {
    from: node.id,
    x: (event.clientX - rect.left) / scale.value,
    y: (event.clientY - rect.top) / scale.value
  }
}

function finishConnect(event: PointerEvent, target: GameFlowNode): void {
  event.stopPropagation()
  const from = connecting.value?.from
  connecting.value = null
  if (!from || from === target.id) return
  if (edges.value.some((edge) => edge.from === from && edge.to === target.id)) return
  edges.value.push({
    id: `edge_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 4)}`,
    from,
    to: target.id
  })
  markDirty()
}

function removeEdge(id: string): void {
  edges.value = edges.value.filter((edge) => edge.id !== id)
  markDirty()
}

const edgePaths = computed(() =>
  edges.value
    .map((edge) => {
      const from = nodes.value.find((node) => node.id === edge.from)
      const to = nodes.value.find((node) => node.id === edge.to)
      if (!from || !to) return null
      const x1 = from.x + NODE_W
      const y1 = from.y + NODE_H / 2
      const x2 = to.x
      const y2 = to.y + NODE_H / 2
      const dx = Math.max(40, Math.abs(x2 - x1) * 0.5)
      return {
        id: edge.id,
        d: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`
      }
    })
    .filter((item): item is { id: string; d: string } => Boolean(item))
)

function tempPath(): string {
  if (!connecting.value) return ''
  const from = nodes.value.find((node) => node.id === connecting.value?.from)
  if (!from) return ''
  const x1 = from.x + NODE_W
  const y1 = from.y + NODE_H / 2
  const x2 = connecting.value.x
  const y2 = connecting.value.y
  return `M ${x1} ${y1} C ${x1 + 70} ${y1}, ${x2 - 70} ${y2}, ${x2} ${y2}`
}

/* ------------------------------ 保存 / 加载 ------------------------------ */

function toFlow(): GameFlow {
  return {
    id: flowId.value,
    name: flowName.value.trim() || '未命名流程',
    description: flowDesc.value,
    nodes: nodes.value.map((node) => ({ ...node, config: { ...node.config } })),
    edges: edges.value.map((edge) => ({ ...edge })),
    createdAt: createdAt.value,
    updatedAt: ''
  }
}

async function save(): Promise<GameFlow | null> {
  saving.value = true
  try {
    const saved = await window.api.gameDev.saveFlow(toFlow())
    createdAt.value = saved.createdAt
    dirty.value = false
    ElMessage.success('流程已保存')
    return saved
  } catch (error) {
    ElMessage.error(`保存失败：${(error as Error).message}`)
    return null
  } finally {
    saving.value = false
  }
}

async function loadFlow(): Promise<void> {
  const list = await window.api.gameDev.listFlows()
  const flow = list.find((item) => item.id === flowId.value)
  if (!flow) {
    ElMessage.warning('流程不存在，已返回列表')
    void router.replace('/game-dev/flows')
    return
  }
  flowName.value = flow.name
  flowDesc.value = flow.description
  createdAt.value = flow.createdAt
  nodes.value = flow.nodes.map((node) => ({ ...node, config: { ...node.config } }))
  edges.value = flow.edges.map((edge) => ({ ...edge }))
  dirty.value = false
  if (!nodes.value.length) {
    addNode('start', 90, 200)
    addNode('agent', 380, 200)
    addNode('end', 690, 200)
    edges.value = [
      { id: 'edge_seed_1', from: nodes.value[0].id, to: nodes.value[1].id },
      { id: 'edge_seed_2', from: nodes.value[1].id, to: nodes.value[2].id }
    ]
    dirty.value = true
  }
}

async function loadSideData(): Promise<void> {
  const [taskList, agentList] = await Promise.all([
    window.api.gameDev.listTasks(),
    window.api.agent.list()
  ])
  tasks.value = taskList
  agents.value = agentList
}

/* ------------------------------ 运行 / 派发 ------------------------------ */

function orderedNodes(): GameFlowNode[] {
  const start = nodes.value.find((node) => node.type === 'start')
  const order: GameFlowNode[] = []
  const visited = new Set<string>()
  const queue: GameFlowNode[] = start ? [start] : [...nodes.value]
  while (queue.length) {
    const node = queue.shift()
    if (!node || visited.has(node.id)) continue
    visited.add(node.id)
    order.push(node)
    for (const edge of edges.value.filter((item) => item.from === node.id)) {
      const next = nodes.value.find((item) => item.id === edge.to)
      if (next) queue.push(next)
    }
  }
  for (const node of nodes.value) if (!visited.has(node.id)) order.push(node)
  return order
}

async function dispatchNode(node: GameFlowNode): Promise<boolean> {
  const agentId = node.config.agentId ?? ''
  const agentName = node.config.agentName || agentOptions.value.find((item) => item.id === agentId)?.name || ''
  const task = (node.config.task || node.title).trim()
  if (!agentId || !agentName) {
    ElMessage.warning(`节点「${node.title}」还没选 Agent`)
    return false
  }
  if (!task) {
    ElMessage.warning(`节点「${node.title}」没有任务内容`)
    return false
  }
  try {
    const created = await window.api.gameDev.dispatchTask({
      flowId: flowId.value,
      flowName: flowName.value,
      nodeId: node.id,
      nodeTitle: node.title,
      agentId,
      agentName,
      task
    })
    tasks.value = [created, ...tasks.value]
    ElMessage.success(`已派发给 ${created.agentName}`)
    return true
  } catch (error) {
    ElMessage.error(`派发失败：${(error as Error).message}`)
    return false
  }
}

async function runFlow(): Promise<void> {
  if (!nodes.value.length) {
    ElMessage.warning('先加几个节点')
    return
  }
  running.value = true
  runLog.value = []
  try {
    if (dirty.value) {
      const saved = await save()
      if (!saved) return
    }
    const order = orderedNodes()
    for (const node of order) {
      runLog.value.push(`▶ ${typeMeta(node.type).label} · ${node.title}`)
      if (node.type === 'agent') {
        const ok = await dispatchNode(node)
        runLog.value.push(ok ? `  ✓ 已派发 ${node.config.agentName}` : '  ✗ 跳过（缺 Agent 或任务）')
      }
      await new Promise((resolve) => setTimeout(resolve, 160))
    }
    runLog.value.push('— 流程跑完 —')
    sidebarTab.value = 'tasks'
    ElMessage.success('流程运行完成，任务已派发')
  } finally {
    running.value = false
  }
}

async function autoLayout(): Promise<void> {
  const order = orderedNodes()
  order.forEach((node, index) => {
    node.x = 100 + (index % 3) * 300
    node.y = 120 + Math.floor(index / 3) * 170
  })
  markDirty()
}

async function markTask(task: AgentTask, status: AgentTask['status']): Promise<void> {
  await window.api.gameDev.updateTaskStatus(task.id, status)
  task.status = status
  await loadSideData()
}

async function removeTask(task: AgentTask): Promise<void> {
  await window.api.gameDev.removeTask(task.id)
  tasks.value = tasks.value.filter((item) => item.id !== task.id)
}

function onKeydown(event: KeyboardEvent): void {
  const target = event.target as HTMLElement
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
  if (event.key === 'Escape') {
    connecting.value = null
    return
  }
  if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId.value) {
    event.preventDefault()
    removeNode(selectedId.value)
  }
}

onMounted(async () => {
  window.addEventListener('keydown', onKeydown)
  await Promise.all([loadFlow(), loadSideData()])
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="app-page editor-page">
    <header class="page-head">
      <div class="editor-title">
        <el-button link :icon="ArrowLeft" @click="router.push('/game-dev/flows')">返回</el-button>
        <el-input v-model="flowName" class="editor-title__input" @input="markDirty" />
        <span v-if="dirty" class="dirty-dot" title="未保存">● 未保存</span>
      </div>
      <div class="page-actions">
        <el-button :icon="MagicStick" @click="autoLayout">自动整理</el-button>
        <el-button :loading="saving" @click="save">保存</el-button>
        <el-button type="primary" :icon="VideoPlay" :loading="running" @click="runFlow">运行流程</el-button>
      </div>
    </header>

    <div class="editor-body">
      <aside class="panel palette">
        <header class="panel__head">
          <h2 class="panel__title">节点</h2>
          <span class="text-muted">点击添加</span>
        </header>
        <div class="panel__body palette-body">
          <button
            v-for="type in NODE_TYPES"
            :key="type.type"
            type="button"
            class="palette-item"
            :style="{ '--node-color': type.color }"
            @click="addNode(type.type)"
          >
            <span class="palette-item__dot" />
            <span class="palette-item__text">
              <strong>{{ type.label }}</strong>
              <span>{{ type.desc }}</span>
            </span>
            <el-icon><Plus /></el-icon>
          </button>
          <p class="palette-hint">
            拖节点标题栏移动位置；从节点右侧圆点拖到另一个节点左侧圆点即可连线；选中节点按 Delete 删除。
          </p>
        </div>
      </aside>

      <section class="panel canvas-panel">
        <header class="panel__head">
          <h2 class="panel__title">画布</h2>
          <div class="canvas-tools">
            <el-button size="small" @click="scale = Math.max(0.5, Math.round((scale - 0.1) * 10) / 10)">−</el-button>
            <span class="num">{{ Math.round(scale * 100) }}%</span>
            <el-button size="small" @click="scale = Math.min(1.6, Math.round((scale + 0.1) * 10) / 10)">＋</el-button>
            <el-button size="small" @click="scale = 1">100%</el-button>
          </div>
        </header>
        <div class="canvas-scroll">
          <div
            ref="canvasRef"
            class="canvas"
            :style="{ width: `${CANVAS_W}px`, height: `${CANVAS_H}px`, transform: `scale(${scale})` }"
            @pointermove="onCanvasPointerMove"
            @pointerup="onCanvasPointerUp"
            @pointerleave="onCanvasPointerUp"
            @click.self="selectedId = ''"
          >
            <svg class="edges" :width="CANVAS_W" :height="CANVAS_H">
              <path
                v-for="path in edgePaths"
                :key="path.id"
                :d="path.d"
                class="edge"
                @click.stop="removeEdge(path.id)"
              >
                <title>点击删除这条连线</title>
              </path>
              <path v-if="connecting" :d="tempPath()" class="edge is-temp" />
            </svg>

            <article
              v-for="node in nodes"
              :key="node.id"
              class="node"
              :class="{ 'is-selected': selectedId === node.id }"
              :style="{ left: `${node.x}px`, top: `${node.y}px`, width: `${NODE_W}px`, height: `${NODE_H}px`, '--node-color': typeMeta(node.type).color }"
              @click.stop="selectNode(node)"
            >
              <header class="node__head" @pointerdown="onNodePointerDown($event, node)">
                <span class="node__type">{{ typeMeta(node.type).label }}</span>
                <span class="node__title" :title="node.title">{{ node.title }}</span>
              </header>
              <div class="node__body">
                <template v-if="node.type === 'agent'">
                  <span class="node__agent">{{ node.config.agentName || '未选择 Agent' }}</span>
                  <span class="node__task">{{ node.config.task || '（没有任务内容）' }}</span>
                </template>
                <template v-else>
                  <span class="node__task">{{ node.config.note || typeMeta(node.type).desc }}</span>
                </template>
              </div>
              <span class="port port--in" @pointerup.stop="finishConnect($event, node)" />
              <span class="port port--out" @pointerdown.stop="startConnect($event, node)" />
            </article>
          </div>
        </div>
      </section>

      <aside class="panel inspector">
        <header class="panel__head">
          <div class="inspector-tabs">
            <button
              type="button"
              :class="{ 'is-active': sidebarTab === 'inspector' }"
              @click="sidebarTab = 'inspector'"
            >
              节点配置
            </button>
            <button
              type="button"
              :class="{ 'is-active': sidebarTab === 'tasks' }"
              @click="sidebarTab = 'tasks'"
            >
              任务 ({{ tasks.length }})
            </button>
          </div>
        </header>
        <div class="panel__body inspector-body">
          <template v-if="sidebarTab === 'inspector'">
            <template v-if="selectedNode">
              <el-form label-position="top" size="small">
                <el-form-item label="节点标题">
                  <el-input v-model="selectedNode.title" maxlength="60" @input="markDirty" />
                </el-form-item>
                <el-form-item label="类型">
                  <el-tag :color="typeMeta(selectedNode.type).color" effect="dark" style="color: #fff">
                    {{ typeMeta(selectedNode.type).label }}
                  </el-tag>
                </el-form-item>
                <template v-if="selectedNode.type === 'agent'">
                  <el-form-item label="分配给 Agent">
                    <el-select
                      :model-value="selectedNode.config.agentId || ''"
                      placeholder="选择 Agent"
                      @update:model-value="
                        (value: string) => {
                          selectedNode!.config.agentId = value
                          selectedNode!.config.agentName = agentOptions.find((item) => item.id === value)?.name ?? ''
                          markDirty()
                        }
                      "
                    >
                      <el-option
                        v-for="option in agentOptions"
                        :key="option.id"
                        :label="`${option.name}${option.installed ? '' : '（未检测到运行环境）'}`"
                        :value="option.id"
                      />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="任务内容 / 提示词">
                    <el-input
                      v-model="selectedNode.config.task"
                      type="textarea"
                      :rows="6"
                      maxlength="4000"
                      placeholder="例如：用 Godot 4 实现玩家移动与二段跳，输出脚本与场景说明"
                      @input="markDirty"
                    />
                  </el-form-item>
                  <el-button
                    type="primary"
                    plain
                    size="small"
                    :icon="Promotion"
                    :disabled="!selectedNode.config.agentId"
                    @click="dispatchNode(selectedNode)"
                  >
                    只派发这个任务
                  </el-button>
                </template>
                <el-form-item label="备注" class="inspector-note">
                  <el-input
                    v-model="selectedNode.config.note"
                    type="textarea"
                    :rows="3"
                    maxlength="2000"
                    placeholder="补充说明（任务 / 人工确认节点用）"
                    @input="markDirty"
                  />
                </el-form-item>
              </el-form>
              <el-button type="danger" plain size="small" :icon="Delete" @click="removeNode(selectedNode.id)">
                删除节点
              </el-button>
            </template>
            <el-empty v-else description="点画布上的节点进行配置" :image-size="60" />
          </template>

          <template v-else>
            <div class="run-log">
              <p v-if="!runLog.length" class="text-muted">还没有运行记录</p>
              <p v-for="(line, index) in runLog" :key="index">{{ line }}</p>
            </div>
            <div v-if="tasks.length" class="task-mini-list">
              <div v-for="task in tasks.slice(0, 20)" :key="task.id" class="task-mini" :class="`is-${task.status}`">
                <div class="task-mini__head">
                  <strong>{{ task.agentName }}</strong>
                  <span class="text-muted">{{ task.nodeTitle }}</span>
                  <el-button link size="small" :icon="Close" @click="removeTask(task)" />
                </div>
                <p class="task-mini__text">{{ task.task }}</p>
                <div class="task-mini__actions">
                  <el-button size="small" link @click="markTask(task, 'running')">进行中</el-button>
                  <el-button size="small" link type="success" @click="markTask(task, 'done')">完成</el-button>
                </div>
              </div>
            </div>
            <el-empty v-else description="运行流程或点「只派发这个任务」后，任务会出现在这里" :image-size="60" />
          </template>
        </div>
      </aside>
    </div>

    <section v-if="sidebarTab === 'inspector'" class="editor-footer">
      <span class="text-muted">{{ flowDesc || '流程说明' }}</span>
      <el-input v-model="flowDesc" size="small" placeholder="流程说明（可选）" class="editor-footer__desc" @input="markDirty" />
    </section>
  </div>
</template>

<style scoped>
.editor-page {
  height: 100%;
  min-height: 0;
  overflow: hidden;
  gap: 10px;
}

.editor-title {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.editor-title__input {
  width: 280px;
}

.editor-title__input :deep(.el-input__wrapper) {
  font-size: 18px;
  font-weight: 600;
}

.dirty-dot {
  font-size: 11px;
  color: #b45309;
}

.page-actions {
  display: flex;
  gap: 8px;
}

.editor-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 210px minmax(0, 1fr) 320px;
  gap: 10px;
}

.palette,
.inspector {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.palette-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow-y: auto;
}

.palette-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-surface);
  cursor: pointer;
  text-align: left;
  font-size: 12px;
  transition: border-color var(--dur-fast) linear;
}

.palette-item:hover {
  border-color: color-mix(in srgb, var(--node-color) 55%, var(--border-color));
}

.palette-item__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--node-color);
  flex: none;
}

.palette-item__text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  flex: 1;
  min-width: 0;
}

.palette-item__text span {
  font-size: 10.5px;
  color: var(--text-tertiary);
}

.palette-hint {
  margin: 8px 0 0;
  font-size: 10.5px;
  line-height: 1.7;
  color: var(--text-tertiary);
}

.canvas-panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
}

.canvas-tools {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--text-secondary);
}

.canvas-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  background:
    radial-gradient(circle, color-mix(in srgb, var(--text-tertiary) 28%, transparent) 1px, transparent 1px) 0 0 / 22px 22px,
    #0b1220;
}

.canvas {
  position: relative;
  transform-origin: 0 0;
}

.edges {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.edge {
  fill: none;
  stroke: color-mix(in srgb, var(--accent) 65%, #64748b);
  stroke-width: 2;
  pointer-events: stroke;
  cursor: pointer;
}

.edge:hover {
  stroke: #ef4444;
}

.edge.is-temp {
  stroke-dasharray: 6 5;
  stroke: #94a3b8;
  pointer-events: none;
}

.node {
  position: absolute;
  border: 1px solid color-mix(in srgb, var(--node-color) 45%, var(--border-color));
  border-radius: var(--radius-md);
  background: var(--bg-surface);
  box-shadow: var(--shadow-md);
  overflow: visible;
  cursor: pointer;
}

.node.is-selected {
  box-shadow: 0 0 0 2px var(--accent);
}

.node__head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-color);
  border-radius: var(--radius-md) var(--radius-md) 0 0;
  background: color-mix(in srgb, var(--node-color) 16%, var(--bg-surface));
  cursor: grab;
  user-select: none;
}

.node__type {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--node-color);
  color: #fff;
  font-size: 10px;
  flex: none;
}

.node__title {
  font-size: 11.5px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.node__body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px;
  font-size: 10.5px;
  color: var(--text-secondary);
  min-height: 0;
}

.node__agent {
  color: var(--accent);
  font-size: 11px;
}

.node__task {
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.port {
  position: absolute;
  top: 50%;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid var(--bg-surface);
  background: var(--node-color);
  transform: translateY(-50%);
  z-index: 2;
}

.port--in {
  left: -7px;
}

.port--out {
  right: -7px;
  cursor: crosshair;
}

.inspector-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.inspector-tabs {
  display: flex;
  gap: 6px;
}

.inspector-tabs button {
  padding: 3px 9px;
  border: 1px solid var(--border-color);
  border-radius: 999px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11.5px;
  cursor: pointer;
}

.inspector-tabs button.is-active {
  border-color: transparent;
  background: var(--accent);
  color: #fff;
}

.inspector-note {
  margin-top: 6px;
}

.run-log {
  margin-bottom: 10px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  font-size: 11px;
  line-height: 1.7;
  color: var(--text-secondary);
  max-height: 150px;
  overflow-y: auto;
}

.run-log p {
  margin: 0;
  white-space: pre-wrap;
}

.task-mini-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.task-mini {
  padding: 8px 10px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-surface);
  border-left: 3px solid #f59e0b;
}

.task-mini.is-running {
  border-left-color: #0ea5e9;
}

.task-mini.is-done {
  border-left-color: #10b981;
}

.task-mini__head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-size: 11.5px;
}

.task-mini__head strong {
  color: var(--accent);
}

.task-mini__head .text-muted {
  flex: 1;
  font-size: 10.5px;
}

.task-mini__text {
  margin: 4px 0 2px;
  font-size: 10.5px;
  color: var(--text-tertiary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.task-mini__actions {
  display: flex;
  justify-content: flex-end;
  gap: 2px;
}

.editor-footer {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 11px;
}

.editor-footer__desc {
  flex: 1;
}

@media (max-width: 1200px) {
  .editor-body {
    grid-template-columns: 170px minmax(0, 1fr) 280px;
  }
}
</style>
