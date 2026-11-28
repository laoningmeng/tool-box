import { safeStorage } from 'electron'
import type {
  LlmChatInput,
  LlmChatResult,
  LlmConfigInput,
  LlmConfigView,
  LlmModel
} from '../../shared/types'
import { getDb, persist } from '../store'
import { log } from '../logger'

/**
 * LLM 大模型调用（默认 DeepSeek）
 * - API Key 用 Electron safeStorage 加密后落库，对外只返回掩码
 * - 目前内置 DeepSeek 两个模型：deepseek-chat / deepseek-reasoner，baseUrl 可改（兼容第三方 OpenAI 格式服务）
 */

const SECRET_PREFIX = 'enc:v1:'
const MODELS: LlmModel[] = [
  { id: 'deepseek-chat', name: 'DeepSeek Chat (V3)', description: '通用对话/写作/编码，速度快' },
  { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner (R1)', description: '深度推理，复杂任务更稳' }
]

function seal(plain: string): string {
  if (!plain) return ''
  if (!safeStorage.isEncryptionAvailable()) return plain
  return SECRET_PREFIX + safeStorage.encryptString(plain).toString('base64')
}

function open(stored: string): string {
  if (!stored) return ''
  if (!stored.startsWith(SECRET_PREFIX)) return stored
  if (!safeStorage.isEncryptionAvailable()) return ''
  try {
    return safeStorage.decryptString(Buffer.from(stored.slice(SECRET_PREFIX.length), 'base64'))
  } catch (error) {
    log('warn', '解密 LLM API Key 失败', (error as Error).message)
    return ''
  }
}

function mask(key: string): string {
  if (!key) return ''
  if (key.length <= 8) return '••••'
  return `${key.slice(0, 4)}••••${key.slice(-4)}`
}

function readConfig() {
  const fallback = { apiKey: '', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' }
  const stored = getDb().llmConfig
  if (!stored) return fallback
  return { ...fallback, ...stored }
}

/** 主进程内部使用：取明文 API Key（不会经 IPC 返回给渲染层） */
export function getLlmApiKeyPlain(): string {
  return open(readConfig().apiKey)
}

export function getLlmConfigView(): LlmConfigView {
  const config = readConfig()
  const key = open(config.apiKey)
  return {
    provider: 'deepseek',
    models: MODELS,
    baseUrl: config.baseUrl,
    model: config.model || MODELS[0].id,
    hasKey: Boolean(key),
    maskedKey: mask(key)
  }
}

export function saveLlmConfig(input: LlmConfigInput): LlmConfigView {
  const db = getDb()
  const current = readConfig()
  const next = { ...current }
  if (input?.apiKey !== undefined) next.apiKey = seal(String(input.apiKey).trim())
  if (input?.baseUrl !== undefined) {
    const url = String(input.baseUrl).trim() || 'https://api.deepseek.com'
    if (!/^https?:\/\//i.test(url)) throw new Error('baseUrl 必须以 http(s):// 开头')
    next.baseUrl = url.replace(/\/+$/, '')
  }
  if (input?.model !== undefined) {
    const model = String(input.model).trim()
    next.model = MODELS.some((item) => item.id === model) ? model : MODELS[0].id
  }
  db.llmConfig = next
  persist()
  log('info', '更新 LLM 配置', `${next.model} · key=${input?.apiKey !== undefined ? 'changed' : 'kept'}`)
  return getLlmConfigView()
}

export async function llmChat(input: LlmChatInput): Promise<LlmChatResult> {
  const prompt = String(input?.prompt ?? '').trim()
  if (!prompt) return { ok: false, content: '', error: '提示词为空' }
  const config = readConfig()
  const key = open(config.apiKey)
  if (!key) {
    return { ok: false, content: '', error: '还没有配置 DeepSeek API Key：在 LLM 节点里点「配置 API Key」' }
  }
  const model = String(input.model || config.model || MODELS[0].id)
  const messages: Array<{ role: string; content: string }> = []
  if (input.system) messages.push({ role: 'system', content: input.system })
  messages.push({ role: 'user', content: prompt })
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 120000)
  try {
    const response = await fetch(`${config.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: Math.max(0, Math.min(2, Number(input.temperature ?? 0.7))),
        stream: false
      }),
      signal: controller.signal
    })
    const text = await response.text()
    if (!response.ok) {
      return { ok: false, content: '', error: `HTTP ${response.status}：${text.slice(0, 300)}` }
    }
    let data: any = null
    try {
      data = JSON.parse(text)
    } catch {
      return { ok: false, content: '', error: '返回内容不是 JSON' }
    }
    const content = String(data?.choices?.[0]?.message?.content ?? '')
    const usage = data?.usage
    return {
      ok: Boolean(content),
      content,
      model: String(data?.model ?? model),
      error: content ? undefined : '返回内容为空',
      usage: usage
        ? { promptTokens: Number(usage.prompt_tokens ?? 0), completionTokens: Number(usage.completion_tokens ?? 0) }
        : undefined
    }
  } catch (error) {
    return { ok: false, content: '', error: `调用失败：${(error as Error).message}` }
  } finally {
    clearTimeout(timer)
  }
}
