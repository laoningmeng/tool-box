import http from 'node:http'
import { BrowserWindow } from 'electron'
import type { GameFlowNode, WebhookEvent, WebhookStatus } from '../../shared/types'
import { getDb } from '../store'
import { log } from '../logger'
import { IPC } from '../../shared/channels'

/**
 * 流程引擎 · Webhook 回调入口
 * - 本地起一个 127.0.0.1 的 HTTP 服务，路由 POST/GET /hook/:token
 * - 按 token 找到包含「回调入口」节点的流程，把事件广播给渲染层（自动运行 / 通知）
 * - 只绑定本机回环地址，不对外暴露；事件保留最近 30 条
 */

const PORT = 18573
const MAX_EVENTS = 30

let server: http.Server | null = null
let hits = 0
let lastError = ''
const events: WebhookEvent[] = []

function baseUrl(): string {
  return `http://127.0.0.1:${PORT}`
}

export function getWebhookStatus(): WebhookStatus {
  return {
    running: Boolean(server),
    port: PORT,
    baseUrl: baseUrl(),
    hits,
    error: lastError || undefined
  }
}

export function listWebhookEvents(): WebhookEvent[] {
  return JSON.parse(JSON.stringify(events)) as WebhookEvent[]
}

function findWebhookNode(token: string): { flowId: string; flowName: string; node: GameFlowNode } | null {
  const db = getDb()
  for (const flow of db.gameFlows ?? []) {
    for (const node of flow.nodes ?? []) {
      if (node.type === 'webhook' && node.config?.webhookToken === token) {
        return { flowId: flow.id, flowName: flow.name, node }
      }
    }
  }
  return null
}

function broadcast(event: WebhookEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(IPC.webhook.hit, event)
  }
}

function handleRequest(request: http.IncomingMessage, response: http.ServerResponse): void {
  const url = new URL(request.url ?? '/', baseUrl())
  const match = url.pathname.match(/^\/hook\/([A-Za-z0-9_-]+)\/?$/)
  const sendJson = (status: number, body: Record<string, unknown>) => {
    response.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*'
    })
    response.end(JSON.stringify(body))
  }
  if (request.method === 'OPTIONS') {
    response.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type'
    })
    response.end()
    return
  }
  if (!match) {
    sendJson(404, { ok: false, error: '未知路径，用法：/hook/:token' })
    return
  }
  const token = match[1]
  let raw = ''
  let finished = false
  request.on('data', (chunk) => {
    raw += chunk
    if (raw.length > 2 * 1024 * 1024) {
      if (!finished) {
        finished = true
        sendJson(413, { ok: false, error: '请求体超过 2MB' })
        request.destroy()
      }
    }
  })
  request.on('end', () => {
    if (finished) return
    const hit = findWebhookNode(token)
    if (!hit) {
      sendJson(404, { ok: false, error: 'token 未匹配到流程（检查回调节点的 token）' })
      return
    }
    const event: WebhookEvent = {
      token,
      flowId: hit.flowId,
      flowName: hit.flowName,
      nodeId: hit.node.id,
      nodeTitle: hit.node.title,
      method: request.method ?? 'POST',
      payload: raw.slice(0, 20000),
      receivedAt: new Date().toISOString()
    }
    hits += 1
    events.unshift(event)
    if (events.length > MAX_EVENTS) events.length = MAX_EVENTS
    log('info', 'Webhook 调用', `${hit.flowName} · ${request.method}`)
    broadcast(event)
    sendJson(200, {
      ok: true,
      flow: hit.flowName,
      flowId: hit.flowId,
      receivedAt: event.receivedAt,
      autoRun: hit.node.config?.webhookAutoRun !== false
    })
  })
}

export function startWebhookServer(): WebhookStatus {
  if (server) return getWebhookStatus()
  try {
    server = http.createServer((request, response) => {
      try {
        handleRequest(request, response)
      } catch (error) {
        try {
          response.writeHead(500, { 'Content-Type': 'application/json' })
          response.end(JSON.stringify({ ok: false, error: (error as Error).message }))
        } catch {
          /* ignore */
        }
      }
    })
    server.on('error', (error) => {
      lastError = (error as Error).message
      server = null
      log('warn', 'Webhook 服务启动失败', lastError)
    })
    server.listen(PORT, '127.0.0.1', () => {
      lastError = ''
      log('info', 'Webhook 服务已启动', baseUrl())
    })
  } catch (error) {
    lastError = (error as Error).message
    server = null
  }
  return getWebhookStatus()
}

export function stopWebhookServer(): WebhookStatus {
  if (server) {
    server.close()
    server = null
  }
  return getWebhookStatus()
}
