import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { log } from '../logger'
import { getLlmApiKeyPlain, saveLlmConfig } from './llm'
import type { DshCliStatus } from '../../shared/types'

/**
 * DSH CLI 凭据管理
 * - dsh CLI（headless / acp）读取 ~/.dsh/.credentials.yaml 的 refs.DEEPSEEK_API_KEY
 * - 桌面版登录用的是 account-platform token，CLI 仍要单独的 API Key；key 失效时 CLI 全部报 AUTH 失败
 * - 这里提供状态查询与「写入新 API Key」（写前自动备份，保持文件其它内容不变）
 */

function credentialsFile(): string {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(home, '.credentials.yaml')
}

function mask(key: string): string {
  const trimmed = key.trim()
  if (trimmed.length <= 8) return trimmed ? '••••' : ''
  return `${trimmed.slice(0, 6)}••••${trimmed.slice(-4)}`
}

/** 读取 .credentials.yaml 里旧的 DEEPSEEK_API_KEY（仅作为兜底 / 展示） */
export function readStoredApiKey(): string {
  const file = credentialsFile()
  if (!fs.existsSync(file)) return ''
  const text = fs.readFileSync(file, 'utf8')
  const match = text.match(/^refs:\s*\n(?:[ \t]+.*\n)*?[ \t]+DEEPSEEK_API_KEY:\s*["']?([^"'\r\n]+)["']?/m)
  if (match) return match[1].trim()
  const fallback = text.match(/DEEPSEEK_API_KEY:\s*["']?([^"'\r\n]+)["']?/)
  return fallback ? fallback[1].trim() : ''
}

export function getDshCliStatus(): DshCliStatus {
  const file = credentialsFile()
  // 优先用本应用 LLM 配置里保存的 DeepSeek Key（与 LLM 节点共用），否则回退到 DSH 旧凭据文件
  const appKey = getLlmApiKeyPlain()
  const key = appKey || readStoredApiKey()
  return {
    credentialsFile: file,
    exists: fs.existsSync(file),
    hasApiKey: Boolean(key),
    maskedApiKey: mask(key),
    sessionId: process.env.DSH_SESSION_ID ?? '',
    cliHint: appKey
      ? 'Agent 任务通过 ACP 使用桌面版账号凭据执行；本应用 DeepSeek Key 作为 API Key 模式的兜底'
      : 'Agent 任务通过 ACP 使用桌面版账号凭据执行（无需额外配置）；如需 API Key 模式可在这里填写'
  }
}

export function saveDshApiKey(apiKey: string): DshCliStatus {
  const value = String(apiKey ?? '').trim()
  if (!/^sk-[A-Za-z0-9._-]{10,}$/.test(value)) {
    throw new Error('API Key 格式不对：应以 sk- 开头')
  }
  // 写入本应用的 LLM 配置（safeStorage 加密），Agent 执行时通过环境变量 DEEPSEEK_API_KEY 传给 dsh CLI
  saveLlmConfig({ apiKey: value })
  log('info', '更新 DSH CLI API Key（LLM 配置）', mask(value))
  return getDshCliStatus()
}
