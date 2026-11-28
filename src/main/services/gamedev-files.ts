import fs from 'node:fs'
import path from 'node:path'
import { BrowserWindow, dialog } from 'electron'
import type {
  GameFileCopyInput,
  GameFileCopyResult,
  GameFilePickResult,
  GameFlowFile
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
