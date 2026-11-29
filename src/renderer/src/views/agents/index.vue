<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage } from 'element-plus'
import { CopyDocument, FolderOpened, Key, Refresh, VideoPlay } from '@element-plus/icons-vue'
import type {
  AgentCommandPreview,
  AgentInfo,
  AgentRunSettings,
  AgentSkillsSummary,
  AgentTask,
  DshCliStatus
} from '@shared/types'

/** Agent 管理：检测本机的 DeepSeek Harness / Codex / ZCode，查看路径与进程，可打开目录、启动 CLI */
const route = useRoute()

const AGENT_META: Record<string, { name: string; tagline: string; color: string }> = {
  dsh: { name: 'DeepSeek Harness', tagline: 'DeepSeek 官方编码 Agent', color: '#4f46e5' },
  codex: { name: 'Codex', tagline: 'OpenAI Codex 编码 Agent', color: '#10b981' },
  claude: { name: 'Claude Code', tagline: 'Anthropic 终端编码 Agent', color: '#d97757' },
  opencode: { name: 'OpenCode', tagline: 'SST 开源终端编码 Agent', color: '#0ea5e9' },
  zcode: { name: 'ZCode', tagline: '智谱 ZCode 编码 Agent', color: '#f59e0b' }
}

const agents = ref<AgentInfo[]>([])
const loading = ref(false)
const launching = ref(false)
const tasks = ref<AgentTask[]>([])
const tasksLoading = ref(false)
const dshStatus = ref<DshCliStatus | null>(null)
const dshKeyInput = ref('')
const dshKeySaving = ref(false)
/** 每个 Agent 的模型 / 档位设置，键是 agent id */
const agentSettings = ref<Record<string, AgentRunSettings>>({})
const preview = ref<AgentCommandPreview>({ launch: '', exec: '', note: '' })
const savingTuning = ref(false)
/** 该 Agent 的 skills 扫描结果（只读） */
const skills = ref<AgentSkillsSummary | null>(null)
const skillsLoading = ref(false)
const skillFilter = ref('')
const filteredSkills = computed(() => {
  const list = skills.value?.skills ?? []
  const keyword = skillFilter.value.trim().toLowerCase()
  if (!keyword) return list
  return list.filter((item) =>
    `${item.name} ${item.id} ${item.description}`.toLowerCase().includes(keyword)
  )
})
const primarySkillRoot = computed(() => skills.value?.roots.find((item) => item.exists) ?? null)
let taskTimer: number | null = null

const agentId = computed(() => String(route.path.split('/').filter(Boolean).pop() ?? 'dsh'))
const agent = computed(() => agents.value.find((item) => item.id === agentId.value) ?? null)
const meta = computed(() => AGENT_META[agentId.value] ?? { name: agentId.value, tagline: '', color: '#4f46e5' })

const primaryCli = computed(() => agent.value?.cli.find((item) => item.found) ?? agent.value?.cli[0] ?? null)
const configDir = computed(() => agent.value?.dirs.config.find((item) => item.exists) ?? null)
const installDir = computed(() => agent.value?.dirs.install.find((item) => item.exists) ?? null)

const tuning = computed(() => agent.value?.tuning ?? null)
const currentSettings = computed<AgentRunSettings>(
  () => agentSettings.value[agentId.value] ?? { provider: '', model: '', effort: '' }
)

const agentTasks = computed(() =>
  tasks.value
    .filter((item) => item.agentId === agentId.value)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
)

const STATUS_LABEL: Record<string, string> = {
  pending: '待处理',
  running: '运行中',
  done: '已完成',
  failed: '失败'
}

function formatTime(iso: string): string {
  if (!iso) return '-'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('zh-CN', { hour12: false })
}

async function loadDshStatus(): Promise<void> {
  try {
    dshStatus.value = await window.api.agent.dshCliStatus()
  } catch {
    dshStatus.value = null
  }
}

async function saveDshKey(): Promise<void> {
  const key = dshKeyInput.value.trim()
  if (!key) {
    ElMessage.warning('请先粘贴 DeepSeek API Key（sk- 开头）')
    return
  }
  dshKeySaving.value = true
  try {
    dshStatus.value = await window.api.agent.saveDshApiKey(key)
    dshKeyInput.value = ''
    ElMessage.success('已写入 DSH CLI 凭据（原文件已备份）')
  } catch (error) {
    ElMessage.error(`保存失败：${(error as Error).message}`)
  } finally {
    dshKeySaving.value = false
  }
}

async function loadTasks(): Promise<void> {
  tasksLoading.value = true
  try {
    tasks.value = await window.api.gameDev.listTasks()
  } catch (error) {
    ElMessage.error(`读取任务失败：${(error as Error).message}`)
  } finally {
    tasksLoading.value = false
  }
}

async function setTaskStatus(task: AgentTask, status: AgentTask['status']): Promise<void> {
  await window.api.gameDev.updateTaskStatus(task.id, status, status === 'done' ? '人工标记完成' : '人工重置')
  await loadTasks()
}

async function pushTaskToChat(task: AgentTask): Promise<void> {
  const result = await window.api.agent.pushDshChat({ text: task.task, submit: true })
  if (result.ok) ElMessage.success(result.message || '已发送到 DSH 对话')
  else ElMessage.warning(result.message || '发送失败')
}

async function removeTask(task: AgentTask): Promise<void> {
  await window.api.gameDev.removeTask(task.id)
  await loadTasks()
}

async function refresh(): Promise<void> {
  await Promise.all([loadTasks(), refreshAgents(), loadDshStatus(), loadAgentSettings(), loadSkills()])
}

/** 扫描 skills 目录（只读展示，不改文件、不启停） */
async function loadSkills(): Promise<void> {
  skillsLoading.value = true
  try {
    skills.value = await window.api.agent.skills(agentId.value)
  } catch (error) {
    skills.value = null
    ElMessage.error(`读取 skills 失败：${(error as Error).message}`)
  } finally {
    skillsLoading.value = false
  }
}

/** 模型 / 档位：从主进程读全量设置，再算一遍「真正会执行的启动命令」 */
async function loadAgentSettings(): Promise<void> {
  try {
    agentSettings.value = await window.api.agent.settings()
  } catch {
    agentSettings.value = {}
  }
  await loadPreviewCommand()
}

async function loadPreviewCommand(): Promise<void> {
  try {
    preview.value = await window.api.agent.previewCommand(agentId.value)
  } catch {
    preview.value = { launch: '', exec: '', note: '' }
  }
}

async function saveTuning(patch: Partial<AgentRunSettings>): Promise<void> {
  const next: AgentRunSettings = { ...currentSettings.value, ...patch }
  savingTuning.value = true
  try {
    agentSettings.value = await window.api.agent.saveSettings(agentId.value, next)
    await loadPreviewCommand()
    ElMessage.success(
      next.model || next.effort ? `已保存：${preview.value.launch}` : '已恢复为 CLI 默认'
    )
  } catch (error) {
    ElMessage.error(`保存失败：${(error as Error).message}`)
  } finally {
    savingTuning.value = false
  }
}

async function refreshAgents(): Promise<void> {
  loading.value = true
  try {
    agents.value = await window.api.agent.list()
  } catch (error) {
    ElMessage.error(`检测失败：${(error as Error).message}`)
  } finally {
    loading.value = false
  }
}

async function openDir(target: string | undefined): Promise<void> {
  if (!target) {
    ElMessage.warning('没有可打开的目录')
    return
  }
  const result = await window.api.agent.openDir(target)
  if (!result.ok) ElMessage.warning(result.message || '打开失败')
}

async function launch(): Promise<void> {
  launching.value = true
  try {
    const result = await window.api.agent.launch(agentId.value)
    if (result.ok) ElMessage.success(result.message || '已启动')
    else ElMessage.warning(result.message || '启动失败')
  } finally {
    launching.value = false
  }
}

async function copyCommand(): Promise<void> {
  const command =
    preview.value.launch ||
    (primaryCli.value?.found ? primaryCli.value.command : '') ||
    agent.value?.launchCommand ||
    ''
  if (!command) return
  try {
    await navigator.clipboard.writeText(command)
    ElMessage.success(`已复制启动命令：${command}`)
  } catch {
    ElMessage.warning(`请手动复制：${command}`)
  }
}

watch(agentId, () => void refresh())
onMounted(() => {
  void refresh()
  taskTimer = window.setInterval(() => void loadTasks(), 10000)
})
onBeforeUnmount(() => {
  if (taskTimer !== null) {
    window.clearInterval(taskTimer)
    taskTimer = null
  }
})
</script>

<template>
  <div class="app-page">
    <header class="page-head">
      <div>
        <h1 class="page-title">Agent 管理</h1>
        <p class="page-desc">
          本机编码 Agent 的安装与运行状态：CLI 是否在 PATH、配置/安装目录、当前进程。可打开目录，或在新终端里启动 CLI。
        </p>
      </div>
      <div class="page-actions">
        <el-button :icon="CopyDocument" @click="copyCommand">复制启动命令</el-button>
        <el-button :icon="Refresh" :loading="loading" @click="refresh">重新检测</el-button>
        <el-button type="primary" :icon="VideoPlay" :loading="launching" :disabled="!primaryCli?.found" @click="launch">
          启动 CLI
        </el-button>
      </div>
    </header>

    <div class="agent-switch">
      <button
        v-for="(value, id) in AGENT_META"
        :key="id"
        type="button"
        class="agent-chip"
        :class="{ 'is-active': agentId === id }"
        :style="{ '--chip-color': value.color }"
        @click="$router.push(`/agents/${id}`)"
      >
        <span class="agent-chip__dot" />
        <span>{{ value.name }}</span>
        <el-icon v-if="agents.find((item) => item.id === id)?.process.running" class="agent-chip__live">
          <VideoPlay />
        </el-icon>
      </button>
    </div>

    <template v-if="agent">
      <section class="agent-hero panel">
        <div class="agent-hero__main">
          <div class="agent-hero__icon" :style="{ background: meta.color }">{{ meta.name.slice(0, 1) }}</div>
          <div class="agent-hero__text">
            <h2>{{ agent.name }}</h2>
            <p>{{ agent.description }}</p>
          </div>
        </div>
        <div class="agent-hero__status">
          <span class="status-pill" :class="agent.process.running ? 'is-on' : 'is-off'">
            {{ agent.process.running ? '运行中' : '未运行' }}
          </span>
          <span class="status-pill" :class="primaryCli?.found ? 'is-on' : 'is-off'">
            {{ primaryCli?.found ? 'CLI 已安装' : 'CLI 未在 PATH' }}
          </span>
        </div>
      </section>

      <div class="agent-grid">
        <section class="panel agent-card">
          <header class="panel__head">
            <h3 class="panel__title">CLI</h3>
            <span class="text-muted">在 PATH 中查找</span>
          </header>
          <div class="panel__body agent-body">
            <div v-for="cli in agent.cli" :key="cli.command" class="agent-row">
              <span class="agent-row__label mono">{{ cli.command }}</span>
              <span class="agent-row__value">
                <template v-if="cli.found">
                  <span class="dot is-on" />
                  <span class="mono">{{ cli.path }}</span>
                </template>
                <template v-else>
                  <span class="dot is-off" />
                  <span class="text-muted">不在 PATH</span>
                </template>
              </span>
              <span v-if="cli.version" class="text-muted mono">{{ cli.version }}</span>
            </div>
            <p class="agent-hint">启动命令：<code class="mono">{{ agent.launchCommand }}</code></p>
            <p v-if="!primaryCli?.found" class="agent-hint">
              没有在 PATH 里找到 CLI。桌面版可以点「安装目录 → 打开」手动启动，或在系统终端里用自带命令。
            </p>
          </div>
        </section>

        <section class="panel agent-card">
          <header class="panel__head">
            <h3 class="panel__title">目录</h3>
            <span class="text-muted">配置 / 安装位置</span>
          </header>
          <div class="panel__body agent-body">
            <div class="dir-block">
              <div class="dir-block__head">
                <strong>配置目录</strong>
                <el-button v-if="configDir" link type="primary" size="small" :icon="FolderOpened" @click="openDir(configDir.path)">
                  打开
                </el-button>
              </div>
              <div v-if="agent.dirs.config.length" class="dir-list">
                <div v-for="dir in agent.dirs.config" :key="dir.path" class="dir-row">
                  <span class="dot" :class="dir.exists ? 'is-on' : 'is-off'" />
                  <span class="mono" :class="{ 'text-muted': !dir.exists }">{{ dir.path }}</span>
                </div>
              </div>
              <p v-else class="text-muted agent-hint">未找到候选目录</p>
            </div>
            <div class="dir-block">
              <div class="dir-block__head">
                <strong>安装目录</strong>
                <el-button v-if="installDir" link type="primary" size="small" :icon="FolderOpened" @click="openDir(installDir.path)">
                  打开
                </el-button>
              </div>
              <div v-if="agent.dirs.install.length" class="dir-list">
                <div v-for="dir in agent.dirs.install.slice(0, 4)" :key="dir.path" class="dir-row">
                  <span class="dot" :class="dir.exists ? 'is-on' : 'is-off'" />
                  <span class="mono" :class="{ 'text-muted': !dir.exists }">{{ dir.path }}</span>
                </div>
              </div>
              <p v-else class="text-muted agent-hint">未找到候选目录</p>
            </div>
          </div>
        </section>

        <section class="panel agent-card">
          <header class="panel__head">
            <h3 class="panel__title">进程</h3>
            <span class="text-muted">tasklist 检测</span>
          </header>
          <div class="panel__body agent-body">
            <div class="agent-row">
              <span class="agent-row__label">状态</span>
              <span class="agent-row__value">
                <span class="dot" :class="agent.process.running ? 'is-on' : 'is-off'" />
                {{ agent.process.running ? '正在运行' : '没有检测到进程' }}
              </span>
            </div>
            <div v-if="agent.process.names.length" class="agent-row">
              <span class="agent-row__label">进程名</span>
              <span class="agent-row__value mono">{{ agent.process.names.join(' · ') }}</span>
            </div>
            <div v-if="agent.process.pids.length" class="agent-row">
              <span class="agent-row__label">PID</span>
              <span class="agent-row__value mono">{{ agent.process.pids.slice(0, 8).join(', ') }}</span>
            </div>
            <p class="agent-hint">
              进程检测按进程名匹配（{{ agent.process.running ? '运行中' : '未运行' }}）。刷新可更新状态；不会结束任何进程。
            </p>
          </div>
        </section>
      </div>

      <section class="panel agent-skills">
        <header class="panel__head agent-skills__head">
          <h3 class="panel__title">
            Skills
            <span v-if="skills" class="text-muted agent-skills__count">
              {{ skills.validCount }} 个可用<template v-if="skills.invalidCount">
                · {{ skills.invalidCount }} 个有问题</template>
            </span>
          </h3>
          <div class="agent-skills__actions">
            <el-input
              v-model="skillFilter"
              size="small"
              class="agent-skills__filter"
              placeholder="过滤 skill"
              clearable
            />
            <el-button size="small" :icon="Refresh" :loading="skillsLoading" @click="loadSkills">
              刷新
            </el-button>
            <el-button
              v-if="primarySkillRoot"
              size="small"
              :icon="FolderOpened"
              @click="openDir(primarySkillRoot.path)"
            >
              打开目录
            </el-button>
          </div>
        </header>
        <div class="panel__body agent-skills__body">
          <div class="agent-skills__roots">
            <span
              v-for="root in skills?.roots ?? []"
              :key="root.path"
              class="agent-skills__root"
              :class="{ 'is-missing': !root.exists }"
            >
              <span class="dot" :class="root.exists ? 'is-on' : 'is-off'" />
              <span class="mono">{{ root.path }}</span>
              <span v-if="root.exists" class="text-muted">· {{ root.count }}</span>
            </span>
          </div>

          <div v-if="filteredSkills.length" class="skills-list">
            <div
              v-for="skill in filteredSkills"
              :key="skill.dir"
              class="skill-row"
              :class="{ 'is-invalid': !skill.valid }"
              :title="skill.dir"
            >
              <div class="skill-row__title">
                <span class="skill-row__name">{{ skill.name }}</span>
                <span v-if="!skill.valid" class="skill-row__badge">无效</span>
                <el-button link size="small" :icon="FolderOpened" @click="openDir(skill.dir)">
                  打开
                </el-button>
              </div>
              <p class="skill-row__desc">
                {{ skill.description || skill.error || '（SKILL.md 里没有 description）' }}
              </p>
            </div>
          </div>
          <p v-else class="agent-hint">
            <template v-if="skillsLoading">扫描中…</template>
            <template v-else-if="skills?.skills.length">没有匹配的 skill。</template>
            <template v-else>
              这个目录下还没有 skill。把 skill 文件夹（含带 YAML frontmatter 的 SKILL.md）放进去，CLI
              下次启动就会加载；这里只做展示，不会修改文件。
            </template>
          </p>
        </div>
      </section>

      <section class="panel agent-tuning">
        <header class="panel__head">
          <h3 class="panel__title">模型与档位</h3>
          <span class="text-muted">{{ tuning?.hint || '选择后写进启动命令，留空就用 CLI 自己的默认' }}</span>
        </header>
        <div class="panel__body agent-tuning__body">
          <div v-if="tuning?.providerSupported" class="tuning-row">
            <span class="tuning-label">渠道</span>
            <el-select
              :model-value="currentSettings.provider || 'cli'"
              class="tuning-select"
              :disabled="savingTuning"
              @update:model-value="
                (value: string | number | boolean | undefined) => saveTuning({ provider: value ? String(value) : 'cli' })
              "
            >
              <el-option
                v-for="item in tuning?.providers ?? []"
                :key="item.value"
                :label="item.label"
                :value="item.value"
              />
            </el-select>
            <span class="text-muted tuning-note">
              选 DeepSeek 时用 --settings 临时文件切端点，不改 ~/.claude/settings.json。
            </span>
          </div>

          <div class="tuning-row">
            <span class="tuning-label">模型</span>
            <el-select
              :model-value="currentSettings.model"
              class="tuning-select"
              filterable
              allow-create
              clearable
              default-first-option
              :disabled="!tuning?.modelSupported || savingTuning"
              :placeholder="tuning?.modelSupported ? 'CLI 默认（不指定）' : '该 CLI 不支持指定模型'"
              @update:model-value="
                (value: string | number | boolean | undefined) => saveTuning({ model: value ? String(value) : '' })
              "
            >
              <el-option
                v-for="item in tuning?.models ?? []"
                :key="item.value"
                :label="item.label"
                :value="item.value"
              />
            </el-select>
            <span
              v-if="tuning?.detectedModel && (currentSettings.provider || 'cli') !== 'deepseek'"
              class="text-muted tuning-note"
            >
              CLI 配置里的默认：<code class="mono">{{ tuning.detectedModel }}</code>
            </span>
          </div>

          <div class="tuning-row">
            <span class="tuning-label">档位</span>
            <el-select
              :model-value="currentSettings.effort"
              class="tuning-select"
              clearable
              :disabled="!tuning?.effortSupported || savingTuning"
              :placeholder="tuning?.effortSupported ? '默认（不指定）' : '该 CLI 不支持档位参数'"
              @update:model-value="
                (value: string | number | boolean | undefined) => saveTuning({ effort: value ? String(value) : '' })
              "
            >
              <el-option
                v-for="item in tuning?.efforts ?? []"
                :key="item.value"
                :label="item.label"
                :value="item.value"
              />
            </el-select>
            <span class="text-muted tuning-note">
              档位越高推理越细、越慢；不同 CLI 的档位名不一样。
            </span>
          </div>

          <p class="agent-hint">
            启动命令预览：<code class="mono">{{ preview.launch || '—' }}</code>
          </p>
          <p v-if="preview.note" class="agent-hint">
            {{ preview.note }}
          </p>
          <p v-if="preview.exec && preview.exec !== preview.launch" class="agent-hint">
            后台任务命令：<code class="mono">{{ preview.exec }}</code>
            <span class="text-muted">（流程派发 / 一次性任务用这个）</span>
          </p>
        </div>
      </section>

      <section v-if="agentId === 'dsh'" class="panel dsh-credentials">
        <header class="panel__head">
          <h3 class="panel__title">CLI 凭据（dsh headless / acp）</h3>
          <span class="text-muted">桌面版登录与 CLI 是两套凭据</span>
        </header>
        <div class="panel__body dsh-credentials__body">
          <div class="agent-row">
            <span class="agent-row__label">当前 Key</span>
            <span class="agent-row__value mono">{{ dshStatus?.hasApiKey ? dshStatus.maskedApiKey : '未配置' }}</span>
          </div>
          <div class="agent-row">
            <span class="agent-row__label">桌面会话</span>
            <span class="agent-row__value mono">{{ dshStatus?.sessionId || '未检测到（任务将开新会话执行）' }}</span>
          </div>
          <div class="dsh-key-row">
            <el-input
              v-model="dshKeyInput"
              type="password"
              show-password
              placeholder="粘贴有效的 DeepSeek API Key（sk-...）"
              :disabled="dshKeySaving"
              @keyup.enter="saveDshKey"
            />
            <el-button type="primary" :icon="Key" :loading="dshKeySaving" @click="saveDshKey">写入</el-button>
          </div>
          <p class="agent-hint">
            Agent 任务现在通过 <code>ACP</code> 调用桌面版自带的 dsh 运行时（走桌面版账号凭据，不需要额外 Key），
            每次任务启动一个独立会话执行并回传结果。这里的 API Key 仅用于 <code>dsh headless</code> / API Key 模式兜底，
            写入会保存到本应用 LLM 配置（加密存储）。
            当前桌面会话：<code>{{ dshStatus?.sessionId || '未检测到' }}</code>（正在被桌面窗口占用，ACP 无法并发写入，
            因此任务会在同级新会话执行）。任务卡上的「复制并切到 DSH」会把任务放进剪贴板并激活 DSH 窗口，Ctrl+V 回车即可发进当前对话。
          </p>
        </div>
      </section>

      <section class="panel agent-tasks">
        <header class="panel__head">
          <h3 class="panel__title">任务（{{ agentTasks.length }}）</h3>
          <div class="agent-tasks__actions">
            <span class="text-muted">来自游戏开发流程的 Agent 节点</span>
            <el-button size="small" :icon="Refresh" :loading="tasksLoading" @click="loadTasks">刷新</el-button>
          </div>
        </header>
        <div class="panel__body">
          <div v-if="agentTasks.length" class="agent-task-list">
            <article
              v-for="task in agentTasks"
              :key="task.id"
              class="agent-task"
              :class="`is-${task.status}`"
            >
              <div class="agent-task__head">
                <span class="agent-task__status">{{ STATUS_LABEL[task.status] || task.status }}</span>
                <span class="agent-task__flow">{{ task.flowName }} · {{ task.nodeTitle }}</span>
                <span class="text-muted mono">{{ formatTime(task.createdAt) }}</span>
              </div>
              <p class="agent-task__text">{{ task.task }}</p>
              <pre v-if="task.message" class="agent-task__msg">{{ task.message }}</pre>
              <div class="agent-task__actions">
                <el-button v-if="agentId === 'dsh'" size="small" type="primary" link @click="pushTaskToChat(task)">
                  复制并切到 DSH
                </el-button>
                <el-button v-if="task.status !== 'done'" size="small" type="success" link @click="setTaskStatus(task, 'done')">
                  标记完成
                </el-button>
                <el-button v-if="task.status !== 'pending'" size="small" link @click="setTaskStatus(task, 'pending')">
                  重新排队
                </el-button>
                <el-button v-if="task.status !== 'running'" size="small" link @click="setTaskStatus(task, 'running')">
                  标记运行中
                </el-button>
                <el-button size="small" type="danger" link @click="removeTask(task)">删除</el-button>
              </div>
            </article>
          </div>
          <el-empty
            v-else
            description="这个 Agent 还没有接收任务：在流程图的 Agent 节点里选中它并运行流程，任务会实时出现在这里"
            :image-size="72"
          />
        </div>
      </section>
    </template>

    <section v-else class="panel">
      <div class="panel__body">
        <el-empty description="没有检测到该 Agent 的信息，点「重新检测」试试" />
      </div>
    </section>
  </div>
</template>

<style scoped>
.page-actions {
  display: flex;
  gap: 8px;
}

.agent-switch {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.agent-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 14px;
  border: 1px solid var(--border-color);
  border-radius: 999px;
  background: var(--bg-surface);
  color: var(--text-secondary);
  font-size: 12.5px;
  cursor: pointer;
  transition: all var(--dur-fast) linear;
}

.agent-chip:hover {
  border-color: color-mix(in srgb, var(--chip-color) 45%, var(--border-color));
}

.agent-chip.is-active {
  border-color: transparent;
  background: color-mix(in srgb, var(--chip-color) 16%, var(--bg-surface));
  color: var(--text-primary);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--chip-color) 55%, transparent);
}

.agent-chip__dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--chip-color);
}

.agent-chip__live {
  font-size: 11px;
  color: var(--chip-color);
}

.agent-hero {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 18px;
  flex-wrap: wrap;
}

.agent-hero__main {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

.agent-hero__icon {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: var(--radius-md);
  color: #fff;
  font-size: 20px;
  font-weight: 600;
  flex: none;
}

.agent-hero__text h2 {
  margin: 0 0 2px;
  font-size: 16px;
}

.agent-hero__text p {
  margin: 0;
  font-size: 12px;
  color: var(--text-secondary);
}

.agent-hero__status {
  display: flex;
  gap: 8px;
}

.status-pill {
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 11.5px;
  border: 1px solid var(--border-color);
  color: var(--text-secondary);
}

.status-pill.is-on {
  border-color: color-mix(in srgb, #10b981 45%, var(--border-color));
  background: color-mix(in srgb, #10b981 12%, transparent);
  color: #0f766e;
}

.status-pill.is-off {
  border-color: var(--border-color);
  color: var(--text-tertiary);
}

.dsh-credentials {
  margin-top: 4px;
}

.dsh-credentials__body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dsh-key-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dsh-key-row .el-input {
  flex: 1;
}

.agent-hint code {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--bg-subtle);
  font-size: 10.5px;
}

.agent-tasks {
  margin-top: 4px;
}

.agent-tasks__actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.agent-tasks .text-muted {
  font-size: 11px;
}

.agent-task-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.agent-task {
  padding: 10px 12px;
  border: 1px solid var(--border-color);
  border-left: 3px solid #f59e0b;
  border-radius: var(--radius-md);
  background: var(--bg-surface);
}

.agent-task.is-running {
  border-left-color: #0ea5e9;
}

.agent-task.is-done {
  border-left-color: #10b981;
}

.agent-task.is-failed {
  border-left-color: #ef4444;
}

.agent-task__head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  font-size: 11.5px;
}

.agent-task__status {
  flex: none;
  padding: 0 8px;
  border-radius: 999px;
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font-size: 10.5px;
  line-height: 18px;
}

.agent-task.is-running .agent-task__status {
  background: color-mix(in srgb, #0ea5e9 18%, transparent);
  color: #0369a1;
}

.agent-task.is-done .agent-task__status {
  background: color-mix(in srgb, #10b981 18%, transparent);
  color: #047857;
}

.agent-task.is-failed .agent-task__status {
  background: color-mix(in srgb, #ef4444 18%, transparent);
  color: #b91c1c;
}

.agent-task__flow {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-secondary);
}

.agent-task__head .mono {
  flex: none;
  font-size: 10.5px;
  color: var(--text-tertiary);
}

.agent-task__text {
  margin: 6px 0 4px;
  font-size: 12px;
  color: var(--text-primary);
}

.agent-task__msg {
  margin: 0 0 6px;
  padding: 6px 8px;
  max-height: 140px;
  overflow-y: auto;
  border-radius: 4px;
  background: var(--bg-subtle);
  color: var(--text-tertiary);
  font-size: 10.5px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-all;
}

.agent-task__actions {
  display: flex;
  gap: 6px;
  justify-content: flex-end;
}

.agent-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 12px;
}

.agent-card {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.agent-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.agent-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  min-width: 0;
}

.agent-row__label {
  flex: none;
  min-width: 56px;
  color: var(--text-tertiary);
  font-size: 11.5px;
}

.agent-row__value {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: none;
  background: var(--text-tertiary);
}

.dot.is-on {
  background: #10b981;
}

.dot.is-off {
  background: color-mix(in srgb, var(--text-tertiary) 60%, transparent);
}

.dir-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
}

.dir-block__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.dir-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.dir-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agent-hint {
  margin: 0;
  font-size: 11px;
  color: var(--text-tertiary);
  line-height: 1.7;
}

.agent-hint code {
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--bg-subtle);
  font-size: 11px;
}

/* 模型 / 档位设置 */
.agent-tuning {
  margin-top: 0;
}

.agent-tuning__body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.tuning-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.tuning-label {
  flex: none;
  width: 56px;
  font-size: 12.5px;
  color: var(--text-secondary);
}

.tuning-select {
  width: 280px;
  max-width: 100%;
}

.tuning-note {
  font-size: 11.5px;
  line-height: 1.6;
}

.agent-tuning .agent-hint code {
  white-space: pre-wrap;
  word-break: break-all;
}

/* Skills */
.agent-skills {
  margin-top: 0;
}

.agent-skills__head {
  gap: 10px;
}

.agent-skills__count {
  margin-left: 6px;
  font-size: 11.5px;
  font-weight: 400;
}

.agent-skills__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.agent-skills__filter {
  width: 160px;
}

.agent-skills__body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.agent-skills__roots {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 11px;
}

.agent-skills__root {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.agent-skills__root .mono {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agent-skills__root.is-missing {
  opacity: 0.55;
}

.skills-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 8px;
  max-height: 330px;
  overflow-y: auto;
}

.skill-row {
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid transparent;
  background: var(--bg-subtle);
}

.skill-row.is-invalid {
  border-color: color-mix(in srgb, var(--danger) 35%, transparent);
}

.skill-row__title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.skill-row__name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-primary);
}

.skill-row__badge {
  flex: none;
  padding: 0 6px;
  border-radius: var(--radius-pill);
  font-size: 10px;
  color: var(--danger);
  background: var(--danger-soft);
}

.skill-row__desc {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  margin: 4px 0 0;
  font-size: 11px;
  line-height: 1.55;
  color: var(--text-tertiary);
}
</style>
