<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import {
  CircleCheckFilled,
  CircleCloseFilled,
  CopyDocument,
  Cpu,
  Delete,
  Document,
  FolderOpened,
  Loading,
  Picture,
  Refresh,
  VideoPlay
} from '@element-plus/icons-vue'
import type {
  LocalModelConfigStored,
  LocalModelImagePickResult,
  XiaomiOcrInferResult,
  XiaomiOcrStatus
} from '@shared/types'

/**
 * Xiaomi-OCR 本地模型页：
 * - 上半页配置「模型存储路径 / 推理设备 / 生成长度」，落到 database.json
 * - 中部检查模型文件与内置 Python 环境，并负责加载 / 卸载模型
 * - 下半页选图识文，结果可直接复制
 * - 最底部给出后端 REST 接口与可复制的 curl 示例
 *
 * 所有推理都发生在内置 Python 后端（FastAPI），渲染层只调 IPC，主进程再调 REST。
 */

const PACKAGE_HINT = 'npm run setup:ocr'

const config = ref<LocalModelConfigStored | null>(null)
const draftDir = ref('')
const draftDevice = ref<'auto' | 'cuda' | 'cpu'>('auto')
const draftMax = ref(4096)
const status = ref<XiaomiOcrStatus | null>(null)
const configLoading = ref(false)
const savingConfig = ref(false)
const probing = ref(false)
const loadingModel = ref(false)
const unloadingModel = ref(false)
const fillingFiles = ref(false)
const inferring = ref(false)
const showToken = ref(false)

const image = ref<LocalModelImagePickResult | null>(null)
const presetKey = ref('document')
const promptText = ref('')
const result = ref<XiaomiOcrInferResult | null>(null)
const inferError = ref('')

const configDirty = computed(() => {
  const current = config.value
  if (!current) return false
  return (
    draftDir.value.trim() !== current.xiaomiOcr.modelDir ||
    draftDevice.value !== current.xiaomiOcr.device ||
    draftMax.value !== current.xiaomiOcr.maxNewTokens
  )
})

const env = computed(() => status.value?.env ?? null)
const runtime = computed(() => status.value?.runtime ?? null)
const presets = computed(() => status.value?.presets ?? [])
const missingPresets = computed(() => presets.value.length === 0)

const stateTag = computed(() => {
  if (!status.value) return { label: '未连接后端', type: 'info' as const }
  if (!status.value.filesReady) return { label: '模型文件不完整', type: 'warning' as const }
  if (env.value?.missing.length) return { label: '缺少推理依赖', type: 'warning' as const }
  if (runtime.value?.state === 'ready') return { label: '模型已就绪', type: 'success' as const }
  if (runtime.value?.state === 'loading') return { label: '模型加载中', type: 'warning' as const }
  if (runtime.value?.state === 'error') return { label: '加载失败', type: 'danger' as const }
  return { label: '可加载', type: 'success' as const }
})

const canLoad = computed(
  () => Boolean(status.value?.filesReady && env.value && !env.value.missing.length) && !loadingModel.value
)

const restCurl = computed(() => {
  const rest = status.value?.rest
  if (!rest) return ''
  const body = JSON.stringify(
    {
      modelDir: status.value?.modelDir || draftDir.value || '',
      imagePath: image.value?.path || 'D:\\doc.png',
      preset: presetKey.value,
      maxNewTokens: draftMax.value
    },
    null,
    2
  )
  return [
    `curl.exe -X POST "${rest.baseUrl}/api/local-models/xiaomi-ocr/infer" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -H "X-App-Token: ${rest.token}" \\`,
    `  -d '${body}'`
  ].join('\n')
})

function formatBytes(bytes: number): string {
  if (!bytes) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function formatMs(ms: number): string {
  if (!ms) return '—'
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`
}

function syncDraft(): void {
  const current = config.value
  if (!current) return
  draftDir.value = current.xiaomiOcr.modelDir
  draftDevice.value = current.xiaomiOcr.device
  draftMax.value = current.xiaomiOcr.maxNewTokens
}

function applyStatus(next: XiaomiOcrStatus | null): void {
  status.value = next
  if (!next) return
  const preset = next.presets.find((item) => item.key === presetKey.value)
  if (preset && !promptText.value.trim()) promptText.value = preset.prompt
}

async function loadConfig(): Promise<void> {
  configLoading.value = true
  try {
    config.value = await window.api.localModel.config()
    syncDraft()
  } catch (error) {
    ElMessage.error(`读取配置失败：${(error as Error).message}`)
  } finally {
    configLoading.value = false
  }
}

/** deep=true 会 import torch 探测显卡，较慢，只在需要时调用 */
async function refresh(deep = false): Promise<void> {
  probing.value = true
  try {
    applyStatus(await window.api.localModel.status(deep))
  } catch (error) {
    ElMessage.error(`读取模型状态失败：${(error as Error).message}`)
  } finally {
    probing.value = false
  }
}

async function handlePickDir(): Promise<void> {
  try {
    const picked = await window.api.localModel.pickModelDir()
    if (picked) draftDir.value = picked
  } catch (error) {
    ElMessage.error(`选择目录失败：${(error as Error).message}`)
  }
}

async function handleSaveConfig(): Promise<void> {
  if (!configDirty.value || savingConfig.value) return
  savingConfig.value = true
  try {
    config.value = await window.api.localModel.saveConfig({
      xiaomiOcr: {
        modelDir: draftDir.value.trim(),
        device: draftDevice.value,
        maxNewTokens: draftMax.value
      }
    })
    syncDraft()
    ElMessage.success('模型路径已保存')
    await refresh(true)
  } catch (error) {
    ElMessage.error(`保存失败：${(error as Error).message}`)
  } finally {
    savingConfig.value = false
  }
}

async function handleFillFiles(): Promise<void> {
  if (fillingFiles.value) return
  fillingFiles.value = true
  try {
    const result = await window.api.localModel.fillFiles()
    if (result.downloaded.length) {
      ElMessage.success(`已补齐：${result.downloaded.join('、')}`)
    } else if (result.failed.length === 0) {
      ElMessage.info('文件已齐全，无需下载')
    }
    if (result.failed.length) {
      ElMessage.warning(`有 ${result.failed.length} 个文件下载失败：${result.failed[0].error}`)
    }
    await refresh(true)
  } catch (error) {
    ElMessage.error(`补齐文件失败：${(error as Error).message}`)
  } finally {
    fillingFiles.value = false
  }
}

async function handleLoadModel(): Promise<void> {
  if (loadingModel.value) return
  loadingModel.value = true
  try {
    applyStatus(await window.api.localModel.load())
    ElMessage.success('模型已加载，可以开始识图')
  } catch (error) {
    ElMessage.error(`加载失败：${(error as Error).message}`)
    await refresh(false)
  } finally {
    loadingModel.value = false
  }
}

async function handleUnloadModel(): Promise<void> {
  if (unloadingModel.value) return
  unloadingModel.value = true
  try {
    applyStatus(await window.api.localModel.unload())
    ElMessage.success('模型已卸载，显存已释放')
  } catch (error) {
    ElMessage.error(`卸载失败：${(error as Error).message}`)
  } finally {
    unloadingModel.value = false
  }
}

async function handlePickImage(): Promise<void> {
  try {
    const picked = await window.api.localModel.pickImage()
    if (picked.canceled) return
    if (!picked.ok) {
      ElMessage.error(picked.error || '选择图片失败')
      return
    }
    image.value = picked
    result.value = null
    inferError.value = ''
  } catch (error) {
    ElMessage.error(`选择图片失败：${(error as Error).message}`)
  }
}

function handlePresetChange(): void {
  const preset = presets.value.find((item) => item.key === presetKey.value)
  if (preset) promptText.value = preset.prompt
}

function clearImage(): void {
  image.value = null
  result.value = null
  inferError.value = ''
}

async function handleInfer(): Promise<void> {
  if (!image.value?.path || inferring.value) return
  inferring.value = true
  inferError.value = ''
  result.value = null
  try {
    result.value = await window.api.localModel.infer({
      imagePath: image.value.path,
      preset: presetKey.value,
      prompt: promptText.value.trim(),
      maxNewTokens: draftMax.value,
      autoLoad: true
    })
    ElMessage.success(`识别完成，用时 ${formatMs(result.value.elapsedMs)}`)
    await refresh(false)
  } catch (error) {
    inferError.value = (error as Error).message
    ElMessage.error(`识别失败：${inferError.value}`)
  } finally {
    inferring.value = false
  }
}

async function copyText(text: string, label = '内容'): Promise<void> {
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    ElMessage.success(`${label}已复制`)
  } catch (error) {
    ElMessage.error(`复制失败：${(error as Error).message}`)
  }
}

onMounted(async () => {
  await loadConfig()
  await refresh(false)
  void refresh(true)
})
</script>

<template>
  <div class="app-page">
    <header class="page-head">
      <div>
        <h1 class="page-title">
          本地大模型 · Xiaomi-OCR
          <span class="chip">本地推理</span>
        </h1>
        <p class="page-desc">
          0.8B 文档解析 / OCR 专用视觉语言模型，用内置 Python（FastAPI）加载 safetensors 权重并对外提供
          REST 接口。模型文件与推理都在本机，不联网、不上传图片。
        </p>
      </div>
      <div class="page-head__actions">
        <el-tag :type="stateTag.type" effect="light" size="default">{{ stateTag.label }}</el-tag>
        <el-button :icon="Refresh" :loading="probing" @click="refresh(true)">重新检测</el-button>
      </div>
    </header>

    <div v-if="status?.notes.length" class="notice notice--warn">
      <el-icon><Cpu /></el-icon>
      <div class="notice__body">
        <p v-for="note in status.notes" :key="note">{{ note }}</p>
      </div>
    </div>

    <!-- 1. 模型存储路径 -->
    <section class="panel">
      <header class="panel__head">
        <div>
          <h2 class="panel__title">模型存储路径</h2>
          <p class="panel__subtitle">
            指向 <code>model.safetensors</code> 所在的目录（也可以直接填文件路径）。权重需自行下载，
            后端只会补齐 config / tokenizer 这类小文件。
          </p>
        </div>
        <el-tag size="small" effect="plain" :type="status?.filesReady ? 'success' : 'warning'">
          {{ status?.filesReady ? '文件齐全' : '文件不完整' }}
        </el-tag>
      </header>
      <div class="panel__body">
        <el-form label-width="120px" label-position="left">
          <el-form-item label="模型存储路径">
            <div class="path-row">
              <el-input
                v-model="draftDir"
                class="path-input mono"
                placeholder="例如 D:\model_repo"
                clearable
              >
                <template #prefix><el-icon><FolderOpened /></el-icon></template>
              </el-input>
              <el-button :icon="FolderOpened" @click="handlePickDir">选择目录</el-button>
            </div>
          </el-form-item>
          <el-form-item label="推理设备">
            <el-radio-group v-model="draftDevice">
              <el-radio-button label="auto">自动（优先 GPU）</el-radio-button>
              <el-radio-button label="cuda">CUDA</el-radio-button>
              <el-radio-button label="cpu">CPU</el-radio-button>
            </el-radio-group>
            <span class="inline-hint">
              GPU 用 float16，CPU 用 float32；CPU 单页解析可能要数分钟。
            </span>
          </el-form-item>
          <el-form-item label="最大生成 token">
            <el-input-number v-model="draftMax" :min="128" :max="16384" :step="512" />
            <span class="inline-hint">整页解析建议 4096；只识一行文本可以调到 512。</span>
          </el-form-item>
        </el-form>

        <div class="path-actions">
          <span class="path-actions__state">
            <template v-if="configDirty">有未保存的修改</template>
            <template v-else>配置已保存到本机</template>
          </span>
          <div class="path-actions__buttons">
            <el-button :disabled="!configDirty || savingConfig" @click="syncDraft">放弃修改</el-button>
            <el-button type="primary" :loading="savingConfig" :disabled="!configDirty" @click="handleSaveConfig">
              保存配置
            </el-button>
          </div>
        </div>

        <div class="file-table">
          <div class="file-table__head">
            <span>模型目录文件</span>
            <span class="file-table__dir mono">{{ status?.modelDir || '未配置' }}</span>
            <el-button
              size="small"
              :icon="Loading"
              :loading="fillingFiles"
              :disabled="!status?.modelDir || fillingFiles"
              @click="handleFillFiles"
            >
              补齐配置与分词器
            </el-button>
          </div>
          <el-table :data="status?.files ?? []" size="small" class="file-table__body">
            <el-table-column prop="name" label="文件" min-width="200">
              <template #default="{ row }">
                <span class="mono">{{ row.name }}</span>
                <span v-if="row.required" class="required-dot" title="必需文件"> *</span>
              </template>
            </el-table-column>
            <el-table-column label="状态" width="110">
              <template #default="{ row }">
                <span class="file-state" :class="row.present ? 'is-ok' : 'is-bad'">
                  <el-icon><component :is="row.present ? CircleCheckFilled : CircleCloseFilled" /></el-icon>
                  {{ row.present ? '已就位' : '缺失' }}
                </span>
              </template>
            </el-table-column>
            <el-table-column label="大小" width="110">
              <template #default="{ row }">
                <span class="num">{{ formatBytes(row.bytes) }}</span>
              </template>
            </el-table-column>
            <el-table-column prop="hint" label="说明" min-width="220" show-overflow-tooltip />
          </el-table>
        </div>
      </div>
    </section>

    <!-- 2. 运行环境 -->
    <section class="panel">
      <header class="panel__head">
        <div>
          <h2 class="panel__title">运行环境与模型加载</h2>
          <p class="panel__subtitle">
            推理跑在项目自带的 <code>runtime/python</code> 解释器里；依赖缺失时先执行
            <code>{{ PACKAGE_HINT }}</code>。
          </p>
        </div>
        <el-tag
          size="small"
          effect="light"
          :type="runtime?.state === 'ready' ? 'success' : runtime?.state === 'error' ? 'danger' : 'info'"
        >
          {{ runtime?.state === 'ready' ? `已加载 ${runtime.device} / ${runtime.dtype}` : '未加载' }}
        </el-tag>
      </header>
      <div class="panel__body">
        <div class="env-grid">
          <div class="env-item">
            <span class="env-item__label">Python</span>
            <span class="env-item__value mono">{{ env?.pythonVersion || '未探测' }}</span>
          </div>
          <div class="env-item">
            <span class="env-item__label">torch</span>
            <span class="env-item__value mono" :class="{ 'is-bad': !env?.torch }">
              {{ env?.torch || '未安装' }}
            </span>
          </div>
          <div class="env-item">
            <span class="env-item__label">transformers</span>
            <span class="env-item__value mono" :class="{ 'is-bad': !env?.transformers }">
              {{ env?.transformers || '未安装' }}
            </span>
          </div>
          <div class="env-item">
            <span class="env-item__label">torchvision</span>
            <span class="env-item__value mono" :class="{ 'is-bad': !env?.torchvision }">
              {{ env?.torchvision || '未安装' }}
            </span>
          </div>
          <div class="env-item">
            <span class="env-item__label">CUDA</span>
            <span class="env-item__value mono" :class="{ 'is-bad': env && !env.cudaAvailable }">
              {{ env ? (env.cudaAvailable ? `可用 ${env.cudaVersion}` : '不可用') : '未探测' }}
            </span>
          </div>
          <div class="env-item env-item--wide">
            <span class="env-item__label">GPU</span>
            <span class="env-item__value">{{ env?.cudaDevice || '—' }}</span>
          </div>
        </div>

        <div class="env-actions">
          <el-button
            type="primary"
            :icon="VideoPlay"
            :loading="loadingModel"
            :disabled="!canLoad || runtime?.state === 'ready'"
            @click="handleLoadModel"
          >
            加载模型
          </el-button>
          <el-button
            :icon="Delete"
            :loading="unloadingModel"
            :disabled="runtime?.state !== 'ready'"
            @click="handleUnloadModel"
          >
            卸载模型
          </el-button>
          <span v-if="runtime?.state === 'ready'" class="env-actions__meta">
            加载耗时 {{ runtime.loadSeconds }}s · 已推理 {{ runtime.requestCount }} 次
          </span>
          <span v-else-if="runtime?.state === 'error'" class="env-actions__meta is-bad">
            {{ runtime.lastError }}
          </span>
        </div>
      </div>
    </section>

    <!-- 3. 识图测试 -->
    <section class="panel">
      <header class="panel__head">
        <div>
          <h2 class="panel__title">识图测试</h2>
          <p class="panel__subtitle">支持整页文档、纯文本、表格、公式与关键信息抽取。</p>
        </div>
      </header>
      <div class="panel__body">
        <div class="ocr">
          <div class="ocr__left">
            <div class="drop" :class="{ 'has-image': Boolean(image?.dataUrl) }">
              <img v-if="image?.dataUrl" :src="image.dataUrl" :alt="image.name" class="drop__img" />
              <div v-else class="drop__empty">
                <el-icon class="drop__icon"><Picture /></el-icon>
                <p>还没有选择图片</p>
              </div>
            </div>
            <div class="ocr__pick">
              <el-button :icon="FolderOpened" @click="handlePickImage">选择图片</el-button>
              <span class="text-muted ocr__name" :title="image?.path || ''">
                {{ image?.name || '支持 png / jpg / webp / bmp' }}
              </span>
              <el-button v-if="image?.path" link type="danger" @click="clearImage">清除</el-button>
            </div>
          </div>

          <div class="ocr__right">
            <el-form label-width="88px" label-position="left">
              <el-form-item label="任务预设">
                <el-select
                  v-model="presetKey"
                  class="preset-select"
                  :disabled="missingPresets"
                  @change="handlePresetChange"
                >
                  <el-option
                    v-for="item in presets"
                    :key="item.key"
                    :label="item.label"
                    :value="item.key"
                  />
                </el-select>
              </el-form-item>
              <el-form-item label="提示词">
                <el-input
                  v-model="promptText"
                  type="textarea"
                  :rows="5"
                  resize="vertical"
                  placeholder="选择预设会自动填入，也可以自己改"
                />
              </el-form-item>
            </el-form>
            <div class="ocr__run">
              <el-button
                type="primary"
                :icon="VideoPlay"
                :loading="inferring"
                :disabled="!image?.path || inferring"
                @click="handleInfer"
              >
                开始识别
              </el-button>
              <span class="text-muted">
                {{
                  runtime?.state === 'ready'
                    ? '模型已加载，直接推理'
                    : '模型未加载时会先自动加载（首次较慢）'
                }}
              </span>
            </div>
            <p v-if="inferError" class="ocr__error">{{ inferError }}</p>
          </div>
        </div>

        <div v-if="result" class="result">
          <div class="result__head">
            <span class="result__meta">
              <el-tag size="small" effect="plain">{{ result.preset }}</el-tag>
              <span class="num">{{ formatMs(result.elapsedMs) }}</span>
              <span class="num">{{ result.outputTokens }} tokens</span>
              <span class="mono">{{ result.device }} / {{ result.dtype }}</span>
            </span>
            <el-button link :icon="CopyDocument" @click="copyText(result.text, '识别结果')">
              复制全部
            </el-button>
          </div>
          <pre class="result__text">{{ result.text || '（模型没有返回内容）' }}</pre>
        </div>
      </div>
    </section>

    <!-- 4. REST 接口 -->
    <section class="panel">
      <header class="panel__head">
        <div>
          <h2 class="panel__title">REST 接口</h2>
          <p class="panel__subtitle">
            由内置 Python（FastAPI）提供，只监听 127.0.0.1，需带 <code>X-App-Token</code>。
            主进程调用的就是这套接口，页面外的脚本也能直接用。
          </p>
        </div>
        <el-button
          v-if="status?.rest"
          :icon="CopyDocument"
          @click="copyText(`${status.rest.baseUrl}/api/docs`, '接口文档地址')"
        >
          接口文档
        </el-button>
      </header>
      <div class="panel__body">
        <div class="rest-info">
          <div class="env-item">
            <span class="env-item__label">Base URL</span>
            <span class="env-item__value mono">{{ status?.rest.baseUrl || '后端未启动' }}</span>
          </div>
          <div class="env-item env-item--wide">
            <span class="env-item__label">X-App-Token</span>
            <span class="env-item__value mono token">
              {{ status?.rest ? (showToken ? status.rest.token : '••••••••••••••••') : '—' }}
            </span>
            <el-button
              v-if="status?.rest"
              link
              size="small"
              @click="showToken = !showToken"
            >
              {{ showToken ? '隐藏' : '显示' }}
            </el-button>
            <el-button
              v-if="status?.rest"
              link
              size="small"
              :icon="CopyDocument"
              @click="copyText(status.rest.token, 'Token')"
            />
          </div>
        </div>

        <el-table
          :data="[
            { method: 'GET', path: '/api/local-models/xiaomi-ocr/status', desc: '文件 / 依赖 / 加载状态' },
            { method: 'POST', path: '/api/local-models/xiaomi-ocr/load', desc: '加载模型' },
            { method: 'POST', path: '/api/local-models/xiaomi-ocr/unload', desc: '卸载模型' },
            { method: 'POST', path: '/api/local-models/xiaomi-ocr/fill-files', desc: '补齐 config / tokenizer' },
            { method: 'POST', path: '/api/local-models/xiaomi-ocr/infer', desc: '识图，返回文本与耗时' }
          ]"
          size="small"
          class="rest-table"
        >
          <el-table-column label="方法" width="90">
            <template #default="{ row }">
              <el-tag size="small" :type="row.method === 'GET' ? 'info' : 'success'" effect="plain">
                {{ row.method }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="path" label="路径" min-width="300">
            <template #default="{ row }"><span class="mono">{{ row.path }}</span></template>
          </el-table-column>
          <el-table-column prop="desc" label="说明" min-width="200" />
        </el-table>

        <div class="code-block">
          <div class="code-block__head">
            <span>调用示例</span>
            <el-button link :icon="CopyDocument" @click="copyText(restCurl, 'curl 示例')">复制</el-button>
          </div>
          <pre class="code-block__body">{{ restCurl || '后端启动后显示真实端口与令牌' }}</pre>
        </div>

        <p class="rest-note">
          <el-icon><Document /></el-icon>
          返回体统一是 <code>{ ok, item }</code> 信封；失败时 <code>ok=false</code> 并带
          <code>error</code> / <code>code</code> / <code>traceId</code>。图片可以走
          <code>imagePath</code>（本地路径），也可以走 <code>imageBase64</code>。
        </p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.notice {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 14px;
  border-radius: var(--radius-md);
  font-size: 12.5px;
  border: 1px solid var(--border-color);
  background: var(--bg-subtle);
  color: var(--text-secondary);
}

.notice--warn {
  border-color: color-mix(in srgb, var(--warning) 40%, transparent);
  background: var(--warning-soft);
  color: var(--text-primary);
}

.notice__body p {
  margin: 0;
  line-height: 1.7;
}

.path-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  max-width: 720px;
}

.path-input {
  flex: 1;
  min-width: 0;
}

.inline-hint {
  margin-left: 10px;
  font-size: 12px;
  color: var(--text-tertiary);
  line-height: 1.6;
}

.path-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  margin: 4px 0 14px;
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
}

.path-actions__state {
  font-size: 12.5px;
  color: var(--text-secondary);
}

.path-actions__buttons {
  display: flex;
  gap: 8px;
}

.file-table__head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 8px;
  font-size: 12.5px;
  color: var(--text-secondary);
}

.file-table__dir {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  color: var(--text-tertiary);
}

.required-dot {
  color: var(--danger);
}

.file-state {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
}

.file-state.is-ok {
  color: var(--success);
}

.file-state.is-bad {
  color: var(--danger);
}

.env-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 10px;
}

.env-item {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 8px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  font-size: 12.5px;
  min-width: 0;
}

.env-item--wide {
  grid-column: span 2;
}

.env-item__label {
  flex: none;
  color: var(--text-tertiary);
  font-size: 11.5px;
}

.env-item__value {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-primary);
}

.env-item__value.is-bad {
  color: var(--danger);
}

.env-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
  flex-wrap: wrap;
}

.env-actions__meta {
  font-size: 12px;
  color: var(--text-tertiary);
}

.env-actions__meta.is-bad {
  color: var(--danger);
}

.ocr {
  display: grid;
  grid-template-columns: minmax(220px, 320px) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}

.drop {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 220px;
  border-radius: var(--radius-md);
  border: 1px dashed var(--border-color);
  background: var(--bg-subtle);
  overflow: hidden;
}

.drop.has-image {
  border-style: solid;
}

.drop__img {
  max-width: 100%;
  max-height: 220px;
  object-fit: contain;
}

.drop__empty {
  text-align: center;
  color: var(--text-tertiary);
  font-size: 12.5px;
}

.drop__icon {
  font-size: 28px;
  margin-bottom: 6px;
}

.ocr__pick {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  min-width: 0;
}

.ocr__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}

.preset-select {
  width: 320px;
  max-width: 100%;
}

.ocr__run {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.ocr__run .text-muted {
  font-size: 12px;
}

.ocr__error {
  margin: 10px 0 0;
  color: var(--danger);
  font-size: 12.5px;
  line-height: 1.6;
  white-space: pre-wrap;
}

.result {
  margin-top: 16px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
  background: var(--bg-subtle);
  overflow: hidden;
}

.result__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border-color);
}

.result__meta {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: var(--text-secondary);
}

.result__text {
  margin: 0;
  padding: 12px;
  max-height: 460px;
  overflow: auto;
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text-primary);
}

.rest-info {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 10px;
  margin-bottom: 12px;
}

.rest-info .env-item--wide {
  grid-column: span 2;
  align-items: center;
}

.token {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.code-block {
  margin-top: 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
  background: var(--bg-subtle);
  overflow: hidden;
}

.code-block__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 12px;
  border-bottom: 1px solid var(--border-color);
  font-size: 12px;
  color: var(--text-secondary);
}

.code-block__body {
  margin: 0;
  padding: 12px;
  overflow-x: auto;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.65;
  color: var(--text-primary);
  white-space: pre;
}

.rest-note {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 12px 0 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--text-tertiary);
}

.rest-note code,
.panel__subtitle code,
.panel__body code {
  padding: 0 4px;
  border-radius: 4px;
  background: var(--bg-hover);
  font-family: var(--font-mono);
  font-size: 11.5px;
}

@media (max-width: 1100px) {
  .ocr {
    grid-template-columns: 1fr;
  }

  .env-item--wide {
    grid-column: span 1;
  }

  .rest-info .env-item--wide {
    grid-column: span 1;
  }
}
</style>
