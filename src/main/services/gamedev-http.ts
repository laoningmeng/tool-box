import type { GameHttpRequestInput, GameHttpResponse } from '../../shared/types'

/** 流程引擎 · HTTP 请求节点：在主进程里真正发请求（走 Node 的 fetch） */
export async function runHttpRequest(input: GameHttpRequestInput): Promise<GameHttpResponse> {
  const method = String(input?.method ?? 'GET').toUpperCase()
  const url = String(input?.url ?? '').trim()
  if (!/^https?:\/\//i.test(url)) {
    return { ok: false, status: 0, body: '', error: 'URL 必须是以 http(s):// 开头' }
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (input?.headers) {
    try {
      const parsed = JSON.parse(input.headers)
      if (parsed && typeof parsed === 'object') {
        for (const [key, value] of Object.entries(parsed)) headers[key] = String(value)
      }
    } catch {
      return { ok: false, status: 0, body: '', error: 'Headers 不是合法 JSON' }
    }
  }
  const init: RequestInit = { method, headers }
  if (!['GET', 'HEAD'].includes(method) && input?.body) init.body = input.body
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20000)
  init.signal = controller.signal
  try {
    const response = await fetch(url, init)
    const text = await response.text()
    return {
      ok: response.ok,
      status: response.status,
      body: text.slice(0, 4000)
    }
  } catch (error) {
    return { ok: false, status: 0, body: '', error: (error as Error).message }
  } finally {
    clearTimeout(timer)
  }
}
