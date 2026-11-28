import fs from 'node:fs'
import path from 'node:path'
import { BrowserWindow, dialog } from 'electron'
import type {
  GameFlowFile,
  GameImageSaveToInput,
  GameImageSaveToResult,
  GameImagePickResult,
  GameImageResolveInput,
  GameImageResolveResult,
  GameImageSaveInput,
  GameImageSaveResult
} from '../../shared/types'
import { getDb } from '../store'
import { getOutput } from './comfy'

/** 流程引擎 · 图片节点：选图（媒体库 / 本地文件 / 远程 URL）、预览、保存到磁盘 */

function dataUrlFromBuffer(buffer: Buffer, name: string): string {
  const lower = name.toLowerCase()
  const mime = lower.endsWith('.jpg') || lower.endsWith('.jpeg')
    ? 'image/jpeg'
    : lower.endsWith('.webp')
      ? 'image/webp'
      : lower.endsWith('.gif')
        ? 'image/gif'
        : 'image/png'
  return `data:${mime};base64,${buffer.toString('base64')}`
}

export async function pickImage(window: BrowserWindow | null): Promise<GameImagePickResult> {
  const result = window
    ? await dialog.showOpenDialog(window, {
        title: '选择图片',
        properties: ['openFile'],
        filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }]
      })
    : await dialog.showOpenDialog({
        title: '选择图片',
        properties: ['openFile'],
        filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }]
      })
  if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true }
  const filePath = result.filePaths[0]
  try {
    const buffer = fs.readFileSync(filePath)
    if (buffer.length > 30 * 1024 * 1024) {
      return { ok: false, error: '图片超过 30MB' }
    }
    return {
      ok: true,
      path: filePath,
      name: path.basename(filePath),
      dataUrl: dataUrlFromBuffer(buffer, filePath)
    }
  } catch (error) {
    return { ok: false, error: (error as Error).message }
  }
}

export async function resolveImage(input: GameImageResolveInput): Promise<GameImageResolveResult> {
  const kind = String(input?.kind ?? '')
  const ref = String(input?.ref ?? '').trim()
  if (!ref) return { ok: false, error: '没有图片引用' }
  try {
    if (kind === 'file') {
      if (!fs.existsSync(ref)) return { ok: false, error: `文件不存在：${ref}` }
      const buffer = fs.readFileSync(ref)
      return { ok: true, name: path.basename(ref), dataUrl: dataUrlFromBuffer(buffer, ref) }
    }
    if (kind === 'media') {
      const item = getDb().media.find((entry) => entry.id === ref)
      if (!item) return { ok: false, error: '媒体库里找不到这条记录' }
      const data = await getOutput(item.filename, item.subfolder ?? '', item.storage || 'output')
      return {
        ok: true,
        name: item.filename,
        dataUrl: data.dataUrl.startsWith('data:')
          ? data.dataUrl
          : `data:image/png;base64,${data.dataUrl}`
      }
    }
    if (kind === 'url') {
      if (!/^https?:\/\//i.test(ref)) return { ok: false, error: 'URL 必须以 http(s):// 开头' }
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 20000)
      try {
        const response = await fetch(ref, { signal: controller.signal })
        if (!response.ok) return { ok: false, error: `HTTP ${response.status}` }
        const buffer = Buffer.from(await response.arrayBuffer())
        const name = ref.split('/').pop()?.split('?')[0] || 'image.png'
        return { ok: true, name, dataUrl: dataUrlFromBuffer(buffer, name) }
      } finally {
        clearTimeout(timer)
      }
    }
    return { ok: false, error: `未知来源：${kind}` }
  } catch (error) {
    return { ok: false, error: (error as Error).message }
  }
}

/** 直接写到指定目录（不弹对话框），同名自动加时间后缀 */
export function saveImageTo(input: GameImageSaveToInput): GameImageSaveToResult {
  const dataUrl = String(input?.dataUrl ?? '')
  const targetDir = String(input?.targetDir ?? '').trim()
  if (!dataUrl.startsWith('data:image/')) return { ok: false, error: '没有可保存的图片数据' }
  if (!targetDir) return { ok: false, error: '还没有设置输出目录' }
  try {
    fs.mkdirSync(targetDir, { recursive: true })
    const baseName = String(input.fileName || 'image.png').replace(/[\\/:*?"<>|]/g, '_')
    const ext = path.extname(baseName) || '.png'
    const stem = path.basename(baseName, ext)
    let target = path.join(targetDir, baseName)
    if (fs.existsSync(target)) {
      target = path.join(targetDir, `${stem}_${Date.now().toString(36)}${ext}`)
    }
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
    fs.writeFileSync(target, Buffer.from(base64, 'base64'))
    return { ok: true, path: target }
  } catch (error) {
    return { ok: false, error: (error as Error).message }
  }
}

/** 列出目录里的图片（批量处理图片序列） */
export function listImageFiles(dir: string): GameFlowFile[] {
  const target = String(dir ?? '').trim()
  if (!target || !fs.existsSync(target)) return []
  return fs
    .readdirSync(target)
    .filter((file) => /\.(png|jpe?g|webp|bmp)$/i.test(file))
    .sort()
    .map((file) => {
      const full = path.join(target, file)
      return { path: full, name: file, size: fs.statSync(full).size }
    })
}

export async function saveImage(
  window: BrowserWindow | null,
  input: GameImageSaveInput
): Promise<GameImageSaveResult> {
  const dataUrl = String(input?.dataUrl ?? '')
  if (!dataUrl.startsWith('data:image/')) return { ok: false, error: '没有可保存的图片数据' }
  const suggested = String(input?.suggestedName || 'image.png').replace(/[\\/:*?"<>|]/g, '_')
  const result = window
    ? await dialog.showSaveDialog(window, {
        title: '保存图片',
        defaultPath: suggested,
        filters: [{ name: 'PNG 图片', extensions: ['png'] }]
      })
    : await dialog.showSaveDialog({
        title: '保存图片',
        defaultPath: suggested,
        filters: [{ name: 'PNG 图片', extensions: ['png'] }]
      })
  if (result.canceled || !result.filePath) return { ok: false, canceled: true }
  try {
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
    fs.writeFileSync(result.filePath, Buffer.from(base64, 'base64'))
    return { ok: true, path: result.filePath }
  } catch (error) {
    return { ok: false, error: (error as Error).message }
  }
}