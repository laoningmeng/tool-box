import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { log } from '../logger'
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

function readApiKey(): string {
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
  const key = readApiKey()
  return {
    credentialsFile: file,
    exists: fs.existsSync(file),
    hasApiKey: Boolean(key),
    maskedApiKey: mask(key),
    sessionId: process.env.DSH_SESSION_ID ?? '',
    cliHint: 'dsh CLI（headless / acp）使用这里配置的 API Key；桌面版登录用的是另一套账号凭据'
  }
}

export function saveDshApiKey(apiKey: string): DshCliStatus {
  const value = String(apiKey ?? '').trim()
  if (!/^sk-[A-Za-z0-9._-]{10,}$/.test(value)) {
    throw new Error('API Key 格式不对：应以 sk- 开头')
  }
  const file = credentialsFile()
  if (!fs.existsSync(file)) throw new Error(`找不到 DSH 凭据文件：${file}`)
  const text = fs.readFileSync(file, 'utf8')
  const backup = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`
  fs.copyFileSync(file, backup)
  let next: string
  if (/^(\s*)DEEPSEEK_API_KEY:.*$/m.test(text)) {
    next = text.replace(/^(\s*)DEEPSEEK_API_KEY:.*$/m, `$1DEEPSEEK_API_KEY: ${value}`)
  } else {
    next = text.replace(/^refs:\s*$/m, `refs:\n  DEEPSEEK_API_KEY: ${value}`)
  }
  fs.writeFileSync(file, next, 'utf8')
  log('info', '更新 DSH CLI API Key', `${mask(value)}（已备份 ${path.basename(backup)}）`)
  return getDshCliStatus()
}
