import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import type {
  GameFfmpegStatus,
  GameFramesInput,
  GameFramesResult,
  GameFlowFile
} from '../../shared/types'
import { getDb } from '../store'
import { getOutput } from './comfy'

/** 流程引擎 · 抽帧节点：用 ffmpeg 从视频里抽帧（多种内置策略） */

function run(command: string, args: string[], timeout = 300000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(`${command} 执行失败：${(stderr || error.message).slice(0, 500)}`))
        return
      }
      resolve(String(stdout ?? ''))
    })
  })
}

export async function getFfmpegStatus(): Promise<GameFfmpegStatus> {
  const result: GameFfmpegStatus = { available: false }
  try {
    const out = await run('ffmpeg', ['-version'], 15000)
    result.available = true
    result.ffmpeg = out.split('\n')[0]?.trim()
    result.version = out.match(/ffmpeg version (\S+)/)?.[1]
  } catch (error) {
    result.error = (error as Error).message
  }
  try {
    const probe = await run('ffprobe', ['-version'], 15000)
    result.ffprobe = probe.split('\n')[0]?.trim()
  } catch {
    /* ffprobe 可选 */
  }
  return result
}

async function writeTempVideo(dataUrl: string, name: string): Promise<string> {
  const base64 = dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl
  const target = path.join(
    os.tmpdir(),
    `gameflow_frames_${Date.now().toString(36)}_${name.replace(/[\\/:*?"<>|]/g, '_')}`
  )
  fs.writeFileSync(target, Buffer.from(base64, 'base64'))
  return target
}

/** 把来源解析成本地视频文件路径（media 走 ComfyUI output，url 下载到临时目录） */
async function resolveVideoPath(kind: string, ref: string): Promise<{ path: string; temp: boolean }> {
  if (kind === 'file') {
    if (!fs.existsSync(ref)) throw new Error(`视频不存在：${ref}`)
    return { path: ref, temp: false }
  }
  if (kind === 'media') {
    const item = getDb().media.find((entry) => entry.id === ref)
    if (!item) throw new Error('媒体库里找不到这个视频')
    const data = await getOutput(item.filename, item.subfolder ?? '', item.storage || 'output')
    return { path: await writeTempVideo(data.dataUrl, item.filename), temp: true }
  }
  if (kind === 'url') {
    if (!/^https?:\/\//i.test(ref)) throw new Error('URL 必须以 http(s):// 开头')
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 120000)
    try {
      const response = await fetch(ref, { signal: controller.signal })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const buffer = Buffer.from(await response.arrayBuffer())
      const name = ref.split('/').pop()?.split('?')[0] || 'video.mp4'
      const target = path.join(os.tmpdir(), `gameflow_frames_${Date.now().toString(36)}_${name}`)
      fs.writeFileSync(target, buffer)
      return { path: target, temp: true }
    } finally {
      clearTimeout(timer)
    }
  }
  throw new Error('没有视频来源')
}

async function probeDuration(filePath: string): Promise<number> {
  try {
    const out = await run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'csv=p=0',
      filePath
    ], 30000)
    const value = Number(out.trim())
    return Number.isFinite(value) && value > 0 ? value : 0
  } catch {
    return 0
  }
}

function strategyArgs(input: GameFramesInput, duration: number): string[] {
  const strategy = input.strategy || 'interval'
  if (strategy === 'fps') {
    const fps = Math.max(0.01, Math.min(60, Number(input.fps) || 1))
    return ['-vf', `fps=${fps}`]
  }
  if (strategy === 'keyframe') {
    return ['-skip_frame', 'nokey', '-vsync', 'vfr']
  }
  if (strategy === 'count') {
    const count = Math.max(1, Math.min(2000, Math.round(Number(input.count) || 12)))
    if (duration > 0) {
      const fps = Math.max(0.01, count / duration)
      return ['-vf', `fps=${fps.toFixed(4)}`, '-frames:v', String(count)]
    }
    return ['-vf', 'fps=1', '-frames:v', String(count)]
  }
  if (strategy === 'scene') {
    const threshold = Math.max(0.05, Math.min(0.9, Number(input.sceneThreshold) || 0.3))
    return ['-vf', `select='gt(scene,${threshold})'`, '-vsync', 'vfr']
  }
  const interval = Math.max(0.05, Math.min(600, Number(input.intervalSec) || 1))
  return ['-vf', `fps=${(1 / interval).toFixed(6)}`]
}

export async function extractFrames(input: GameFramesInput): Promise<GameFramesResult> {
  const outputDir = String(input?.outputDir ?? '').trim()
  if (!outputDir) return { ok: false, count: 0, files: [], error: '还没有填写输出目录' }
  const status = await getFfmpegStatus()
  if (!status.available) {
    return {
      ok: false,
      count: 0,
      files: [],
      error: '没有找到 ffmpeg：请先安装 ffmpeg 并加入 PATH（或放到 PATH 里后重开应用）'
    }
  }
  let sourcePath = ''
  let temp = false
  try {
    const source = await resolveVideoPath(String(input.kind ?? 'file'), String(input.ref ?? ''))
    sourcePath = source.path
    temp = source.temp
    const duration = await probeDuration(sourcePath)
    const maxFrames = Math.max(1, Math.min(2000, Math.round(Number(input.maxFrames) || 60)))
    const format = input.format === 'jpg' ? 'jpg' : 'png'
    const prefix = String(input.prefix || 'frame').replace(/[\\/:*?"<>|]/g, '_')
    fs.mkdirSync(outputDir, { recursive: true })
    for (const file of fs.readdirSync(outputDir)) {
      if (file.startsWith(`${prefix}_`) && /\.(png|jpg)$/i.test(file)) fs.unlinkSync(path.join(outputDir, file))
    }
    const outputPattern = path.join(outputDir, `${prefix}_%04d.${format}`)
    const args = ['-hide_banner', '-y', '-i', sourcePath, ...strategyArgs(input, duration)]
    args.push('-frames:v', String(maxFrames), '-start_number', '0', '-q:v', '2', outputPattern)
    await run('ffmpeg', args, 600000)
    const files = fs
      .readdirSync(outputDir)
      .filter((file) => file.startsWith(`${prefix}_`) && /\.(png|jpg)$/i.test(file))
      .sort()
      .map((file) => path.join(outputDir, file))
    if (!files.length) {
      return { ok: false, count: 0, files: [], dir: outputDir, duration, error: '没有抽到帧（可能是策略参数或视频时长问题）' }
    }
    return {
      ok: true,
      count: files.length,
      files,
      dir: outputDir,
      duration,
      command: `ffmpeg ${args.join(' ')}`
    }
  } catch (error) {
    return { ok: false, count: 0, files: [], error: (error as Error).message }
  } finally {
    if (temp && sourcePath) {
      try {
        fs.unlinkSync(sourcePath)
      } catch {
        /* ignore */
      }
    }
  }
}

/** 供编辑器展示已有帧文件（可选） */
export function listFrameFiles(dir: string, prefix: string): GameFlowFile[] {
  const outputDir = String(dir ?? '').trim()
  if (!outputDir || !fs.existsSync(outputDir)) return []
  return fs
    .readdirSync(outputDir)
    .filter((file) => file.startsWith(`${prefix || 'frame'}_`) && /\.(png|jpg)$/i.test(file))
    .sort()
    .slice(0, 12)
    .map((file) => {
      const full = path.join(outputDir, file)
      return { path: full, name: file, size: fs.statSync(full).size }
    })
}
