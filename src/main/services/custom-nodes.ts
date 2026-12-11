import type { CustomFlowNode, CustomNodeInput } from '../../shared/types'
import { getDb, now, persist } from '../store'
import { log } from '../logger'

/**
 * 自定义组件：AI 助手生成或用户手写的「可复用节点」。
 * 节点本体只存 customId，运行时用定义里的 prompt 调大模型处理上游材料。
 */

const DEFAULT_COLOR = '#7c3aed'
const MAX_NAME = 40

function normalizeColor(value?: string): string {
  const color = String(value ?? '').trim()
  return /^#[0-9a-f]{6}$/i.test(color) ? color : DEFAULT_COLOR
}

export function listCustomNodes(): CustomFlowNode[] {
  const list = getDb().customNodes ?? []
  return [...list].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
}

export function saveCustomNode(input: CustomNodeInput): CustomFlowNode {
  const db = getDb()
  const name = String(input?.name ?? '').trim().slice(0, MAX_NAME)
  if (!name) throw new Error('组件名不能为空')
  const prompt = String(input?.prompt ?? '').trim().slice(0, 8000)
  if (!prompt) throw new Error('组件提示词不能为空')
  const description = String(input?.description ?? '').trim().slice(0, 200)
  const color = normalizeColor(input?.color)
  const id = String(input?.id ?? '').trim()

  const list = db.customNodes ?? (db.customNodes = [])
  const index = id ? list.findIndex((item) => item.id === id) : -1
  const stamp = now()
  const item: CustomFlowNode =
    index >= 0
      ? { ...list[index], name, description, prompt, color, updatedAt: stamp }
      : {
          id: `cn_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
          name,
          description,
          prompt,
          color,
          createdAt: stamp,
          updatedAt: stamp
        }

  if (index >= 0) list[index] = item
  else list.unshift(item)
  persist()
  log('info', index >= 0 ? '更新自定义组件' : '新增自定义组件', item.name)
  return item
}

export function removeCustomNode(id: string): { ok: boolean } {
  const db = getDb()
  const before = (db.customNodes ?? []).length
  db.customNodes = (db.customNodes ?? []).filter((item) => item.id !== id)
  if (db.customNodes.length === before) return { ok: false }
  persist()
  log('info', '删除自定义组件', id)
  return { ok: true }
}
