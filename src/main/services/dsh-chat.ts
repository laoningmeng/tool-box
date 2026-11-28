import { execFile } from 'node:child_process'
import { log } from '../logger'

/**
 * 把任务文本交给正在运行的 DSH 桌面窗口：
 * - DSH 桌面版会话被 GUI 独占写句柄，ACP 无法并发写入当前会话
 * - GUI 内部输入框没有公开 API，模拟点击/粘贴在不同窗口状态下不可靠
 * - 因此采用稳妥方案：把任务复制到剪贴板 + 激活 DSH 窗口，用户在输入框 Ctrl+V 回车即可发进当前对话
 */

export interface PushDshChatInput {
  text: string
  submit?: boolean
}

export interface PushDshChatResult {
  ok: boolean
  message?: string
  activated?: boolean
}

function runPowerShell(script: string, timeout = 30000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout, windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error((stderr || error.message).slice(0, 500)))
          return
        }
        resolve(String(stdout ?? '').trim())
      }
    )
  })
}

export async function pushToDshChat(input: PushDshChatInput): Promise<PushDshChatResult> {
  const text = String(input?.text ?? '').trim()
  if (!text) return { ok: false, message: '任务内容为空' }
  const b64 = Buffer.from(text, 'utf8').toString('base64')
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'public class DshWin {',
    '  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);',
    '  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);',
    '  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);',
    '}',
    '"@',
    "$proc = Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue |",
    "  Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1",
    "if (-not $proc) { Write-Output 'NO_WINDOW'; exit 2 }",
    `$text = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}'))`,
    'Set-Clipboard -Value $text',
    '$h = $proc.MainWindowHandle',
    'if ([DshWin]::IsIconic($h)) { [void][DshWin]::ShowWindow($h, 9) }',
    '[void][DshWin]::ShowWindow($h, 9)',
    '[void][DshWin]::SetForegroundWindow($h)',
    'Start-Sleep -Milliseconds 500',
    "Write-Output 'ACTIVATED'"
  ].join('\n')
  try {
    const output = await runPowerShell(script)
    if (output.includes('NO_WINDOW')) {
      return { ok: false, message: '没有找到 DSH 桌面窗口，请先打开 DeepSeek Harness' }
    }
    log('info', '任务已复制并激活 DSH 窗口', text.slice(0, 80))
    return {
      ok: true,
      activated: true,
      message: '任务已复制，并已切到 DSH 窗口：在输入框按 Ctrl+V 再回车即可发送'
    }
  } catch (error) {
    return { ok: false, message: (error as Error).message }
  }
}
