import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, dialog } from 'electron'
import type {
  GameFileCopyInput,
  GameFileCopyResult,
  GameFilePickResult,
  GameFlowFile,
  GamePreviewPickResult,
  GamePreviewReadResult,
  GameTextSaveInput,
  GameTextSaveResult
} from '../../shared/types'
import { log } from '../logger'

/** 流程引擎 · 文件上传节点：选本地文件（多选），运行时复制到指定目录 */

const MAX_FILES = 50

export async function pickFiles(window: BrowserWindow | null): Promise<GameFilePickResult> {
  const options = {
    title: '选择文件（可多选）',
    properties: ['openFile', 'multiSelections'] as Array<'openFile' | 'multiSelections'>
  }
  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true, files: [] }
  const files: GameFlowFile[] = []
  for (const filePath of result.filePaths.slice(0, MAX_FILES)) {
    try {
      const stat = fs.statSync(filePath)
      if (!stat.isFile()) continue
      files.push({ path: filePath, name: path.basename(filePath), size: stat.size })
    } catch {
      continue
    }
  }
  if (!files.length) return { ok: false, files: [], error: '没有可用的文件' }
  return { ok: true, files }
}

export function copyFiles(input: GameFileCopyInput): GameFileCopyResult {
  const targetDir = String(input?.targetDir ?? '').trim()
  const paths = (Array.isArray(input?.paths) ? input.paths : []).map((item) => String(item))
  if (!targetDir) return { ok: false, copied: [], errors: [], error: '没有填写目标目录' }
  if (!paths.length) return { ok: false, copied: [], errors: [], error: '没有要复制的文件' }
  const resolved = path.resolve(targetDir)
  try {
    fs.mkdirSync(resolved, { recursive: true })
  } catch (error) {
    return { ok: false, copied: [], errors: [], error: `创建目录失败：${(error as Error).message}` }
  }
  const copied: string[] = []
  const errors: string[] = []
  for (const source of paths.slice(0, MAX_FILES)) {
    try {
      if (!fs.existsSync(source)) {
        errors.push(`${path.basename(source)}：文件不存在`)
        continue
      }
      let target = path.join(resolved, path.basename(source))
      if (fs.existsSync(target)) {
        const ext = path.extname(target)
        const base = path.basename(target, ext)
        target = path.join(resolved, `${base}_${Date.now().toString(36)}${ext}`)
      }
      fs.copyFileSync(source, target)
      copied.push(target)
    } catch (error) {
      errors.push(`${path.basename(source)}：${(error as Error).message}`)
    }
  }
  log('info', '文件节点复制', `${copied.length}/${paths.length} → ${resolved}`)
  return { ok: copied.length > 0, copied, errors, targetDir: resolved }
}

const TEXT_MAX = 8 * 1024 * 1024

/* ----------------------------- 结果预览：读文件 ----------------------------- */

const PREVIEW_TEXT_MAX = 2 * 1024 * 1024
const PREVIEW_IMAGE_MAX = 30 * 1024 * 1024
const PREVIEW_IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.avif']
const PREVIEW_MARKDOWN_EXTS = ['.md', '.markdown', '.mdx']
const PREVIEW_TEXT_EXTS = [
  '.txt',
  '.log',
  '.json',
  '.csv',
  '.tsv',
  '.yml',
  '.yaml',
  '.ini',
  '.xml',
  '.html',
  '.css',
  '.js',
  '.ts',
  '.py',
  '.sql'
]

function previewImageMime(name: string): string {
  const lower = name.toLowerCase()
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.gif')) return 'image/gif'
  if (lower.endsWith('.bmp')) return 'image/bmp'
  if (lower.endsWith('.svg')) return 'image/svg+xml'
  if (lower.endsWith('.avif')) return 'image/avif'
  return 'image/png'
}

/** 选一个可预览的文件（结果预览节点用） */
export async function pickPreviewFile(window: BrowserWindow | null): Promise<GamePreviewPickResult> {
  const options: Electron.OpenDialogOptions = {
    title: '选择要预览的文件',
    properties: ['openFile'],
    filters: [
      { name: '文本 / Markdown', extensions: ['txt', 'md', 'markdown', 'mdx', 'log', 'json', 'csv', 'yml', 'yaml'] },
      { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'avif'] },
      { name: '所有文件', extensions: ['*'] }
    ]
  }
  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true }
  const filePath = result.filePaths[0]
  try {
    const stat = fs.statSync(filePath)
    if (!stat.isFile()) return { ok: false, error: '选择的不是文件' }
    return {
      ok: true,
      file: { path: filePath, name: path.basename(filePath), size: stat.size }
    }
  } catch (error) {
    return { ok: false, error: (error as Error).message }
  }
}

/**
 * 读取可预览的资源：
 * - 图片（png / jpg / webp / gif / bmp / svg / avif）→ dataUrl
 * - Markdown（md / markdown / mdx）→ 原文，渲染交给前端
 * - 文本（txt / log / json / csv / yaml …）→ 原文
 */
export function readPreviewFile(filePath: string): GamePreviewReadResult {
  const target = String(filePath ?? '').trim()
  if (!target) return { ok: false, error: '没有文件路径' }
  try {
    const stat = fs.statSync(target)
    if (!stat.isFile()) return { ok: false, error: `不是文件：${target}` }
    const name = path.basename(target)
    const ext = path.extname(name).toLowerCase()

    if (PREVIEW_IMAGE_EXTS.includes(ext)) {
      if (stat.size > PREVIEW_IMAGE_MAX) return { ok: false, error: '图片超过 30MB，换张小一点的' }
      const buffer = fs.readFileSync(target)
      return {
        ok: true,
        path: target,
        name,
        kind: 'image',
        dataUrl: `data:${previewImageMime(name)};base64,${buffer.toString('base64')}`,
        bytes: stat.size
      }
    }

    if (PREVIEW_MARKDOWN_EXTS.includes(ext) || PREVIEW_TEXT_EXTS.includes(ext)) {
      const markdown = PREVIEW_MARKDOWN_EXTS.includes(ext)
      const truncated = stat.size > PREVIEW_TEXT_MAX
      const buffer = fs.readFileSync(target)
      const slice = truncated ? buffer.subarray(0, PREVIEW_TEXT_MAX) : buffer
      return {
        ok: true,
        path: target,
        name,
        kind: markdown ? 'markdown' : 'text',
        text: slice.toString('utf-8'),
        bytes: stat.size,
        truncated
      }
    }

    return {
      ok: false,
      error: `不支持的文件类型：${ext || '（无扩展名）'}，支持 txt / md / json 等文本和 png / jpg / webp 等图片`
    }
  } catch (error) {
    return { ok: false, error: `读取失败：${(error as Error).message}` }
  }
}

/**
 * 保存文本（OCR 结果等）。
 * 给了 dir 就直接写进去（流程运行时自动落盘）；没给 dir 就弹保存对话框（面板里手动保存）。
 */
export async function saveTextTo(
  window: BrowserWindow | null,
  input: GameTextSaveInput
): Promise<GameTextSaveResult> {
  const content = String(input?.content ?? '')
  if (!content.trim()) return { ok: false, error: '没有可保存的内容' }
  if (Buffer.byteLength(content, 'utf-8') > TEXT_MAX) return { ok: false, error: '内容超过 8MB' }

  const dir = String(input?.dir ?? '').trim()
  const safeName = (String(input?.fileName ?? '').trim() || `ocr-${Date.now().toString(36)}.md`).replace(
    /[\\/:*?"<>|]/g,
    '_'
  )
  const fileName = /\.[a-z0-9]{1,8}$/i.test(safeName) ? safeName : `${safeName}.md`

  try {
    let target: string
    if (dir) {
      const resolved = path.resolve(dir)
      fs.mkdirSync(resolved, { recursive: true })
      target = path.join(resolved, fileName)
      if (fs.existsSync(target)) {
        const ext = path.extname(fileName)
        target = path.join(resolved, `${path.basename(fileName, ext)}_${Date.now().toString(36)}${ext}`)
      }
    } else {
      const options: Electron.SaveDialogOptions = {
        title: '保存识别结果',
        defaultPath: path.join(app.getPath('documents'), fileName),
        filters: [
          { name: 'Markdown', extensions: ['md'] },
          { name: '纯文本', extensions: ['txt'] }
        ]
      }
      const picked = window
        ? await dialog.showSaveDialog(window, options)
        : await dialog.showSaveDialog(options)
      if (picked.canceled || !picked.filePath) return { ok: false, canceled: true }
      target = picked.filePath
    }
    fs.writeFileSync(target, content, 'utf-8')
    const bytes = fs.statSync(target).size
    log('info', '保存文本', `${target}（${bytes} 字节）`)
    return { ok: true, path: target, bytes }
  } catch (error) {
    return { ok: false, error: (error as Error).message }
  }
}
