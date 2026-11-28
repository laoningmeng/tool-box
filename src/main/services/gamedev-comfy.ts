import type { GameComfyRunInput, GameComfyRunResult } from '../../shared/types'
import { getDb } from '../store'
import { convertUiToApi } from './workflow-convert'
import { injectInputs } from './comfy'

/**
 * 流程引擎 · ComfyUI 节点：把「工作流」模块里的流程提交到本地/远程 ComfyUI 执行。
 * - 本地：渲染层直接走既有 comfy.run（有进度/媒体库登记），这里只处理远程
 * - 远程：直接请求目标 ComfyUI（/object_info → 转换 UI 格式 → /prompt → 轮询 /history）
 */

function normalizeBase(url: string): string {
  return String(url ?? '').trim().replace(/\/+$/, '')
}

function timeout(ms: number): AbortSignal {
  const controller = new AbortController()
  setTimeout(() => controller.abort(), ms)
  return controller.signal
}

async function fetchJson(url: string, init: RequestInit, ms = 15000): Promise<any> {
  const response = await fetch(url, { ...init, signal: timeout(ms) })
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}：${text.slice(0, 300)}`)
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('返回内容不是 JSON')
  }
}

export async function runRemoteComfy(input: GameComfyRunInput): Promise<GameComfyRunResult> {
  const baseUrl = normalizeBase(input?.baseUrl)
  if (!/^https?:\/\//i.test(baseUrl)) {
    return { ok: false, message: '远程 ComfyUI 地址必须以 http(s):// 开头', outputs: [] }
  }
  const db = getDb()
  const workflow = db.workflows.find((item) => item.id === input?.workflowId)
  const graphRow = db.workflowGraphs?.[input?.workflowId]
  if (!workflow || !graphRow) {
    return { ok: false, message: '流程不存在（先在「工作流管理」里上传流程）', outputs: [] }
  }
  const raw = graphRow as Record<string, unknown>
  if (!raw || typeof raw !== 'object') {
    return { ok: false, message: '流程图为空', outputs: [] }
  }
  try {
    let apiGraph: Record<string, any>
    if (Array.isArray((raw as { nodes?: unknown }).nodes)) {
      const objectInfo = await fetchJson(`${baseUrl}/object_info`, { method: 'GET' }, 20000)
      const converted = convertUiToApi(raw, objectInfo)
      apiGraph = converted.graph as Record<string, any>
    } else {
      apiGraph = raw as Record<string, any>
    }
    const graph = injectInputs(apiGraph, {
      prompt: input.prompt,
      negative: input.negative
    }) as Record<string, unknown>
    const submitted = await fetchJson(
      `${baseUrl}/prompt`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: graph, client_id: `gameflow_${Date.now().toString(36)}` })
      },
      20000
    )
    const promptId = String(submitted?.prompt_id ?? '')
    if (!promptId) {
      const detail = submitted?.node_errors ? JSON.stringify(submitted.node_errors).slice(0, 200) : '没有返回 prompt_id'
      return { ok: false, message: `提交失败：${detail}`, outputs: [] }
    }
    const deadline = Date.now() + 240000
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      const history = await fetchJson(`${baseUrl}/history/${encodeURIComponent(promptId)}`, { method: 'GET' }, 15000)
      const entry = history?.[promptId]
      if (!entry) continue
      const status = entry?.status?.status_str
      if (status === 'error' || entry?.status?.completed === false) {
        return { ok: false, message: 'ComfyUI 执行出错', outputs: [] }
      }
      const outputs: string[] = []
      for (const nodeOutput of Object.values(entry?.outputs ?? {}) as Array<Record<string, any>>) {
        for (const item of nodeOutput?.images ?? []) {
          if (item?.filename) outputs.push(String(item.filename))
        }
      }
      return {
        ok: true,
        message: `远程生成完成：${outputs.length} 个结果`,
        outputs
      }
    }
    return { ok: false, message: '等待远程 ComfyUI 超时（240s）', outputs: [] }
  } catch (error) {
    return { ok: false, message: `远程 ComfyUI 调用失败：${(error as Error).message}`, outputs: [] }
  }
}
