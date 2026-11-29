import fs from 'node:fs'
import path from 'node:path'
import { BrowserWindow, dialog } from 'electron'
import type {
  LocalModelConfigPatch,
  LocalModelConfigStored,
  LocalModelFillResult,
  LocalModelImagePickResult,
  LocalModelRestInfo,
  XiaomiOcrInferInput,
  XiaomiOcrInferResult,
  XiaomiOcrStatus
} from '../../shared/types'
import { getLocalModelConfig, saveLocalModelConfig } from '../store'
import { pythonRunner } from '../python'
import { log } from '../logger'

/**
 * 本地大模型（Xiaomi-OCR）服务：
 *
 * 主进程不加载模型，只做三件事——
 *   1. 保存「模型存储路径」等配置（database.json）；
 *   2. 通过内置 Python 后端的 REST 接口（127.0.0.1 + X-App-Token）下发调用；
 *   3. 把后端的返回整理成渲染层要的形状，并附带 REST 地址供页面展示 curl 示例。
 *
 * 各接口耗时差很多：加载模型可能几十秒，单张推理可能几分钟，
 * 所以每个调用单独给自己的超时，不要用默认值。
 */

const API_BASE = '/api/local-models/xiaomi-ocr'

/** 读一次后端 REST 的地址与令牌（未启动时先拉起） */
export async function getLocalModelRest(): Promise<LocalModelRestInfo> {
  if (!pythonRunner.running) await pythonRunner.start()
  const status = pythonRunner.status()
  return {
    baseUrl: `http://127.0.0.1:${status.port}`,
    token: status.token,
    docsUrl: `http://127.0.0.1:${status.port}/api/docs`
  }
}

function queryString(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue
    search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

async function readStatus(deep: boolean): Promise<XiaomiOcrStatus> {
  const { xiaomiOcr } = getLocalModelConfig()
  const payload = await pythonRunner.request<{ ok: boolean; item: XiaomiOcrStatus }>({
    path:
      `${API_BASE}/status` +
      queryString({
        modelDir: xiaomiOcr.modelDir,
        device: xiaomiOcr.device,
        deep: deep ? 1 : 0
      }),
    timeout: deep ? 120_000 : 20_000
  })
  return { ...(payload.item as XiaomiOcrStatus), rest: await getLocalModelRest() }
}

export function getLocalModelConfigView(): LocalModelConfigStored {
  return getLocalModelConfig()
}

export function saveLocalModelConfigView(patch: LocalModelConfigPatch): LocalModelConfigStored {
  const next = saveLocalModelConfig(patch)
  log('info', '本地大模型配置已保存', next.xiaomiOcr.modelDir || '(未设置)')
  return next
}

export async function pickLocalModelDir(window: BrowserWindow | null): Promise<string | null> {
  const options: Electron.OpenDialogOptions = {
    title: '选择模型存储路径（含 model.safetensors 的目录）',
    properties: ['openDirectory', 'createDirectory']
  }
  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)
  return result.canceled ? null : (result.filePaths[0] ?? null)
}

function mimeOf(name: string): string {
  const lower = name.toLowerCase()
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.bmp')) return 'image/bmp'
  if (lower.endsWith('.gif')) return 'image/gif'
  return 'image/png'
}

export async function pickLocalModelImage(
  window: BrowserWindow | null
): Promise<LocalModelImagePickResult> {
  const options: Electron.OpenDialogOptions = {
    title: '选择要识别的图片',
    properties: ['openFile'],
    filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }]
  }
  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true }
  const filePath = result.filePaths[0]
  try {
    const stat = fs.statSync(filePath)
    if (stat.size > 40 * 1024 * 1024) return { ok: false, error: '图片超过 40MB' }
    const buffer = fs.readFileSync(filePath)
    return {
      ok: true,
      path: filePath,
      name: path.basename(filePath),
      bytes: stat.size,
      dataUrl: `data:${mimeOf(filePath)};base64,${buffer.toString('base64')}`
    }
  } catch (error) {
    return { ok: false, error: (error as Error).message }
  }
}

export async function getXiaomiOcrStatus(deep = false): Promise<XiaomiOcrStatus> {
  return readStatus(deep)
}

/** 加载模型：首次调用要给足时间（读 1.7GB 权重 + 初始化 CUDA） */
export async function loadXiaomiOcrModel(): Promise<XiaomiOcrStatus> {
  const { xiaomiOcr } = getLocalModelConfig()
  await pythonRunner.request({
    method: 'POST',
    path: `${API_BASE}/load`,
    body: { modelDir: xiaomiOcr.modelDir, device: xiaomiOcr.device },
    timeout: 900_000
  })
  return readStatus(true)
}

export async function unloadXiaomiOcrModel(): Promise<XiaomiOcrStatus> {
  await pythonRunner.request({
    method: 'POST',
    path: `${API_BASE}/unload`,
    timeout: 60_000
  })
  return readStatus(true)
}

/** 从 ModelScope 补齐 config.json / tokenizer.json 等小文件（不含 1.7GB 权重） */
export async function fillXiaomiOcrFiles(): Promise<LocalModelFillResult> {
  const { xiaomiOcr } = getLocalModelConfig()
  const payload = await pythonRunner.request<{ ok: boolean; item: LocalModelFillResult }>({
    method: 'POST',
    path: `${API_BASE}/fill-files`,
    body: { modelDir: xiaomiOcr.modelDir },
    timeout: 600_000
  })
  return payload.item as LocalModelFillResult
}

export async function inferXiaomiOcr(input: XiaomiOcrInferInput): Promise<XiaomiOcrInferResult> {
  const { xiaomiOcr } = getLocalModelConfig()
  const imagePath = String(input?.imagePath ?? '').trim()
  const imageBase64 = String(input?.imageBase64 ?? '').trim()
  // 本地路径优先（后端直接读文件，不用搬 base64）；否则必须给 base64（媒体库 / 远程图）
  if (imagePath) {
    if (!fs.existsSync(imagePath)) throw new Error(`图片不存在：${imagePath}`)
  } else if (!imageBase64) {
    throw new Error('请先选择要识别的图片')
  }

  const payload = await pythonRunner.request<{ ok: boolean; item: XiaomiOcrInferResult }>({
    method: 'POST',
    path: `${API_BASE}/infer`,
    body: {
      modelDir: xiaomiOcr.modelDir,
      device: xiaomiOcr.device,
      imagePath,
      imageBase64,
      preset: input.preset ?? '',
      prompt: input.prompt ?? '',
      maxNewTokens: input.maxNewTokens ?? xiaomiOcr.maxNewTokens,
      autoLoad: input.autoLoad ?? true
    },
    // 整页解析可能几千 token，CPU 上会很久；给 20 分钟上限
    timeout: 1_200_000
  })
  return payload.item as XiaomiOcrInferResult
}
