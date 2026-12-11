<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { Connection } from '@element-plus/icons-vue'
import type { LlmConfigView } from '@shared/types'
import SettingRow from './SettingRow.vue'
import PanelActions from './PanelActions.vue'

/**
 * AI 助手设置：DeepSeek API Key / 接口地址 / 模型。
 * 同一份配置供「AI 流程助手」和流程里的 LLM / 自定义组件节点使用，Key 加密落库。
 */

const loading = ref(false)
const saving = ref(false)
const testing = ref(false)
const testMessage = ref('')
const testOk = ref(false)
const config = ref<LlmConfigView | null>(null)

const draft = reactive({
  apiKey: '',
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-v4-flash'
})

const dirty = computed(() => {
  if (!config.value) return false
  return (
    Boolean(draft.apiKey.trim()) ||
    draft.baseUrl.trim() !== config.value.baseUrl ||
    draft.model.trim() !== config.value.model
  )
})

const modelOptions = computed(() => {
  const list = config.value?.models ?? []
  if (!draft.model || list.some((item) => item.id === draft.model)) return list
  return [...list, { id: draft.model, name: `${draft.model}（自定义）`, description: '' }]
})

async function load(): Promise<void> {
  loading.value = true
  try {
    const next = await window.api.llm.config()
    config.value = next
    draft.apiKey = ''
    draft.baseUrl = next.baseUrl
    draft.model = next.model
    testMessage.value = ''
  } catch (error) {
    ElMessage.error(`读取配置失败：${(error as Error).message}`)
  } finally {
    loading.value = false
  }
}

function discard(): void {
  if (!config.value) return
  draft.apiKey = ''
  draft.baseUrl = config.value.baseUrl
  draft.model = config.value.model
  testMessage.value = ''
}

async function save(): Promise<void> {
  if (!dirty.value || saving.value) return
  saving.value = true
  try {
    const next = await window.api.llm.saveConfig({
      ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {}),
      baseUrl: draft.baseUrl.trim(),
      model: draft.model.trim()
    })
    config.value = next
    draft.apiKey = ''
    draft.model = next.model
    ElMessage.success('AI 助手配置已保存（API Key 加密存储）')
  } catch (error) {
    ElMessage.error(`保存失败：${(error as Error).message}`)
  } finally {
    saving.value = false
  }
}

async function testConnection(): Promise<void> {
  if (testing.value) return
  testing.value = true
  testMessage.value = ''
  try {
    const result = await window.api.llm.chat({
      prompt: '这是一次连接测试，请只回复：OK',
      system: '你是测试助手，只回复用户要求的那两个字母。',
      model: draft.model.trim() || undefined,
      temperature: 0
    })
    testOk.value = result.ok
    testMessage.value = result.ok
      ? `连接成功 · 模型 ${result.model || draft.model} · 返回 ${result.content.trim().slice(0, 40)}`
      : result.error || '调用失败'
  } catch (error) {
    testOk.value = false
    testMessage.value = (error as Error).message
  } finally {
    testing.value = false
  }
}

onMounted(() => void load())
</script>

<template>
  <article v-loading="loading" class="panel">
    <header class="panel__head">
      <div>
        <h2 class="panel__title">AI 助手</h2>
        <p class="panel__subtitle">
          「开发流程管理 → AI 助手」用它帮你搭流程、生成自定义组件；流程里的 LLM / 自定义组件节点也共用这份配置。
        </p>
      </div>
    </header>
    <div class="panel__body">
      <SettingRow
        title="DeepSeek API Key"
        desc="保存在本机用户数据目录，使用系统加密（safeStorage）后落库；只用于调用大模型，不会上传到别处。"
      >
        <el-input
          v-model="draft.apiKey"
          type="password"
          show-password
          autocomplete="off"
          :placeholder="config?.hasKey ? `已保存 ${config.maskedKey}（留空表示不修改）` : 'sk-...（粘贴你的 DeepSeek API Key）'"
        />
      </SettingRow>

      <SettingRow title="接口地址" desc="默认 https://api.deepseek.com；换成兼容 OpenAI 格式的第三方地址也可以。">
        <el-input v-model="draft.baseUrl" placeholder="https://api.deepseek.com" />
      </SettingRow>

      <SettingRow
        title="默认模型"
        desc="AI 助手和流程节点都默认用它；默认 DeepSeek V4 Flash，速度快、成本低。"
      >
        <el-select v-model="draft.model" filterable allow-create default-first-option placeholder="选择模型">
          <el-option
            v-for="item in modelOptions"
            :key="item.id"
            :label="item.name"
            :value="item.id"
          >
            <span>{{ item.name }}</span>
            <small v-if="item.description" class="model-option__desc">{{ item.description }}</small>
          </el-option>
        </el-select>
      </SettingRow>

      <SettingRow title="连接测试" desc="用当前填写的 Key 和模型发一次最小请求，确认网络与 Key 都可用。">
        <div class="test-cell">
          <el-button :icon="Connection" :loading="testing" :disabled="!config?.hasKey && !draft.apiKey" @click="testConnection">
            测试连接
          </el-button>
          <span v-if="testMessage" class="test-cell__msg" :class="testOk ? 'is-ok' : 'is-error'">
            {{ testMessage }}
          </span>
        </div>
      </SettingRow>

      <p class="ai-hint">
        提示：还没有 Key 时，AI 助手面板会提示去这里配置；配置保存后无需重启，回到「开发流程管理」即可使用。
      </p>
    </div>
    <PanelActions :dirty="dirty" :saving="saving" @save="save" @discard="discard" />
  </article>
</template>

<style scoped>
.model-option__desc {
  margin-left: 8px;
  font-size: 11px;
  color: var(--text-tertiary);
}

.test-cell {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  min-width: 0;
}

.test-cell__msg {
  max-width: 320px;
  font-size: 11.5px;
  line-height: 1.5;
  word-break: break-word;
  text-align: right;
}

.test-cell__msg.is-ok {
  color: var(--success);
}

.test-cell__msg.is-error {
  color: var(--danger);
}

.ai-hint {
  margin: 12px 0 0;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  border: 1px dashed var(--border-color);
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--text-tertiary);
}
</style>
