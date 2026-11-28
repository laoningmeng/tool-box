<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Delete, Edit, Plus, Refresh } from '@element-plus/icons-vue'
import type { AgentTask, GameFlow } from '@shared/types'

/** 游戏开发 · 开发流程管理：流程列表 + 派发任务概览 */
const router = useRouter()
const flows = ref<GameFlow[]>([])
const tasks = ref<AgentTask[]>([])
const loading = ref(false)

const pendingCount = computed(() => tasks.value.filter((task) => task.status === 'pending').length)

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

onMounted(() => void refresh())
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
</style>
