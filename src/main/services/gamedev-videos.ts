import fs from 'node:fs'
import path from 'node:path'
import { BrowserWindow, dialog } from 'electron'
import type {
  GameVideoSaveToInput,
  GameVideoSaveToResult,
  GameVideoPickResult,
  GameVideoResolveInput,
  GameVideoResolveResult,
  GameVideoSaveInput,
  GameVideoSaveResult
} from '../../shared/types'
import { getDb } from '../store'
import { getOutput } from './comfy'

/** 流程引擎 · 视频节点：选视频（媒体库 / 本地 / URL）、预览、保存到磁盘 */

const MAX_BYTES = 120 * 1024 * 1024

function mimeFor(name: string): string {
  const lower = name.toLowerCase()
  if (lower.endsWith('.webm')) return 'video/webm'
  if (lower.endsWith('.gif')) return 'image/gif'
  if (lower.endsWith('.mov')) return 'video/quicktime'
  if (lower.endsWith('.mkv')) return 'video/x-matroska'
  if (lower.endsWith('.avi')) return 'video/x-msvideo'
  return 'video/mp4'
}

function toDataUrl(buffer: Buffer, name: string): string {
  return `data:${mimeFor(name)};base64,${buffer.toString('base64')}`
}

async function readVideoFile(filePath: string): Promise<GameVideoResolveResult> {
  const stat = fs.statSync(filePath)
  if (stat.size > MAX_BYTES) return { ok: false, error: '视频超过 120MB，建议先压缩' }
  const name = path.basename(filePath)
  return { ok: true, name, dataUrl: toDataUrl(fs.readFileSync(filePath), name), bytes: stat.size }
}

export async function pickVideo(window: BrowserWindow | null): Promise<GameVideoPickResult> {
  const options = {
    title: '选择视频',
    properties: ['openFile'] as Array<'openFile'>,
    filters: [
      { name: '视频', extensions: ['mp4', 'webm', 'mov', 'mkv', 'gif', 'avi'] }
    ]
  }
  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true }
  const filePath = result.filePaths[0]
  try {
    const data = await readVideoFile(filePath)
    if (!data.ok) return { ok: false, error: data.error }
    return { ok: true, path: filePath, name: data.name, dataUrl: data.dataUrl, bytes: data.bytes }
  } catch (error) {
    return { ok: false, error: (error as Error).message }
  }
}

export async function resolveVideo(input: GameVideoResolveInput): Promise<GameVideoResolveResult> {
  const kind = String(input?.kind ?? '')
  const ref = String(input?.ref ?? '').trim()
  if (!ref) return { ok: false, error: '没有视频引用' }
  try {
    if (kind === 'file') {
      if (!fs.existsSync(ref)) return { ok: false, error: `文件不存在：${ref}` }
      return await readVideoFile(ref)
    }
    if (kind === 'media') {
      const item = getDb().media.find((entry) => entry.id === ref)
      if (!item) return { ok: false, error: '媒体库里找不到这条记录' }
      const data = await getOutput(item.filename, item.subfolder ?? '', item.storage || 'output')
      const dataUrl = data.dataUrl.startsWith('data:')
        ? data.dataUrl
        : `data:${data.mime || mimeFor(item.filename)};base64,${data.dataUrl}`
      return { ok: true, name: item.filename, dataUrl, bytes: data.bytes }
    }
    if (kind === 'url') {
      if (!/^https?:\/\//i.test(ref)) return { ok: false, error: 'URL 必须以 http(s):// 开头' }
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 60000)
      try {
        const response = await fetch(ref, { signal: controller.signal })
        if (!response.ok) return { ok: false, error: `HTTP ${response.status}` }
        const buffer = Buffer.from(await response.arrayBuffer())
        if (buffer.length > MAX_BYTES) return { ok: false, error: '视频超过 120MB' }
        const name = ref.split('/').pop()?.split('?')[0] || 'video.mp4'
        return { ok: true, name, dataUrl: toDataUrl(buffer, name), bytes: buffer.length }
      } finally {
        clearTimeout(timer)
      }
    }
    return { ok: false, error: `未知来源：${kind}` }
  } catch (error) {
    return { ok: false, error: (error as Error).message }
  }
}

/** 直接保存到指定目录（不弹对话框），同名文件自动加时间后缀 */
export async function saveVideoTo(
  input: GameVideoSaveToInput
): Promise<GameVideoSaveToResult> {
  const dataUrl = String(input?.dataUrl ?? '')
  const targetDir = String(input?.targetDir ?? '').trim()
  if (!dataUrl.startsWith('data:')) return { ok: false, error: '没有可保存的视频数据' }
  if (!targetDir) return { ok: false, error: '还没有设置保存位置' }
  try {
    fs.mkdirSync(targetDir, { recursive: true })
    const baseName = String(input.fileName || 'video.mp4').replace(/[\\/:*?"<>|]/g, '_')
    const ext = path.extname(baseName) || '.mp4'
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

export async function saveVideo(
  window: BrowserWindow | null,
  input: GameVideoSaveInput
): Promise<GameVideoSaveResult> {
  const dataUrl = String(input?.dataUrl ?? '')
  if (!dataUrl.startsWith('data:')) return { ok: false, error: '没有可保存的视频数据' }
  const mime = dataUrl.slice(5, dataUrl.indexOf(';')) || 'video/mp4'
  const suggested = String(input?.suggestedName || 'video.mp4').replace(/[\\/:*?"<>|]/g, '_')
  const ext = path.extname(suggested).replace('.', '').toLowerCase()
  const filters =
    ext && ext !== 'mp4'
      ? [{ name: '视频', extensions: [ext, 'mp4', 'webm', 'gif'] }]
      : [{ name: '视频', extensions: ['mp4', 'webm', 'gif', 'mov', 'mkv'] }]
  const options = { title: '保存视频', defaultPath: suggested, filters }
  const result = window
    ? await dialog.showSaveDialog(window, options)
    : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return { ok: false, canceled: true }
  try {
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
    fs.writeFileSync(result.filePath, Buffer.from(base64, 'base64'))
    void mime
    return { ok: true, path: result.filePath }
  } catch (error) {
    return { ok: false, error: (error as Error).message }
  }
}
