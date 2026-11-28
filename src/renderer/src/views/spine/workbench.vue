<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { Link, Refresh, RefreshRight, VideoPause } from '@element-plus/icons-vue'
import type { SpineWorkbenchStatus } from '@shared/types'

/**
 * 骨骼动画 · 美术工作台
 * 内嵌本地 sidecar 服务（spine-workbench：素材库 / Spine 换装与改贴图 / ComfyUI 生图 / 骨骼动作编辑 / 导出）
 */
const status = ref<SpineWorkbenchStatus | null>(null)
const frameKey = ref(0)
const busy = ref(false)
const autoTried = ref(false)

const running = computed(() => status.value?.running === true)
const frameSrc = computed(() => {
  if (!status.value) return 'about:blank'
  return `${status.value.url}?frame=${frameKey.value}`
})

let timer: number | null = null

async function refreshStatus(): Promise<void> {
  status.value = await window.api.spineWorkbench.status()
}

async function startWorkbench(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    status.value = await window.api.spineWorkbench.start()
  } finally {
    busy.value = false
  }
}

async function stopWorkbench(): Promise<void> {
  busy.value = true
  try {
    status.value = await window.api.spineWorkbench.stop()
    ElMessage.success('工作台已停止')
  } finally {
    busy.value = false
  }
}

async function openInBrowser(): Promise<void> {
  const result = await window.api.spineWorkbench.openInBrowser()
  if (!result.ok) ElMessage.warning('工作台还没启动起来')
}

function reloadFrame(): void {
  frameKey.value += 1
}

function schedulePoll(): void {
  timer = window.setInterval(async () => {
    if (busy.value) return
    await refreshStatus()
    // 起来了就停掉轮询
    if (status.value?.running && timer !== null) {
      window.clearInterval(timer)
      timer = null
    }
  }, 1500)
}

onMounted(async () => {
  await refreshStatus()
  if (!status.value?.running) {
    if (!autoTried.value) {
      autoTried.value = true
      void startWorkbench()
    }
    schedulePoll()
  }
})

onBeforeUnmount(() => {
  if (timer !== null) window.clearInterval(timer)
})
</script>

<template>
  <div class="app-page workbench-page">
    <header class="page-head">
      <div>
        <h1 class="page-title">Spine 美术工作台</h1>
        <p class="page-desc">
          通用 Spine 素材平台：扫描素材目录建库（当前 2000+ 骨骼）、任意骨骼预览换装、ComfyUI 生成/风格化贴图、
          骨骼与动作编辑、导出运行时包 / Spine 工程 / Godot 4 工程。路径与工作流可在内嵌页面右上角「设置」里改。
        </p>
      </div>
      <div class="page-actions">
        <el-button :icon="RefreshRight" :disabled="!running" @click="reloadFrame">重新加载</el-button>
        <el-button :icon="Link" :disabled="!running" @click="openInBrowser">浏览器打开</el-button>
        <el-button v-if="running" :icon="VideoPause" :loading="busy" @click="stopWorkbench">停止</el-button>
        <el-button v-else type="primary" :icon="Refresh" :loading="busy" @click="startWorkbench">
          {{ status?.error ? '重新启动' : '启动工作台' }}
        </el-button>
      </div>
    </header>

    <section v-if="!running" class="panel workbench-status">
      <div class="workbench-status__body">
        <el-icon class="workbench-status__icon" :class="{ 'is-busy': busy || status?.starting }"><Refresh /></el-icon>
        <template v-if="busy || status?.starting">
          <h2>正在启动本地工作台…</h2>
          <p class="text-muted">首次启动会拉起 Node 服务并扫描素材库（2000+ 骨骼），稍等几秒。</p>
        </template>
        <template v-else-if="status?.error">
          <h2>启动失败</h2>
          <p class="text-muted">{{ status.error }}</p>
          <pre v-if="status.logTail?.length" class="workbench-status__log">{{ status.logTail.join('\n') }}</pre>
          <el-button type="primary" :loading="busy" @click="startWorkbench">重试</el-button>
        </template>
        <template v-else>
          <h2>工作台未运行</h2>
          <p class="text-muted">点右上角「启动工作台」，或等待自动启动完成。</p>
          <el-button type="primary" :loading="busy" @click="startWorkbench">启动工作台</el-button>
        </template>
      </div>
    </section>

    <section v-else class="panel workbench-panel">
      <iframe :key="frameKey" :src="frameSrc" class="workbench-frame" title="Spine 美术工作台" allow="fullscreen" />
    </section>
  </div>
</template>

<style scoped>
.workbench-page {
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.workbench-panel {
  flex: 1;
  min-height: 0;
  background: #0b1220;
}

.workbench-frame {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 0;
  border: 0;
  background: #0b1220;
}

.workbench-status {
  flex: 1;
  display: grid;
  place-items: center;
  min-height: 0;
}

.workbench-status__body {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  max-width: 640px;
  padding: 30px 26px;
  text-align: center;
}

.workbench-status__icon {
  font-size: 30px;
  color: var(--accent);
}

.workbench-status__icon.is-busy {
  animation: spin 1.1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.workbench-status__body h2 {
  margin: 0;
  font-size: 16px;
}

.workbench-status__body p {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.7;
}

.workbench-status__log {
  width: 100%;
  max-height: 200px;
  overflow: auto;
  margin: 0;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font-size: 11px;
  text-align: left;
  white-space: pre-wrap;
}
</style>
