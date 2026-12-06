/**
 * 极简 Markdown 渲染：只为「结果预览」面板服务（不引三方库）。
 *
 * 安全：先转义 HTML，再按行生成标签——本地文件里的 <script> 只会当文字显示。
 * 支持：标题 / 段落 / 粗体 / 斜体 / 删除线 / 链接 / 图片 / 行内代码 / 代码块 /
 *       引用 / 有序无序列表 / 分割线 / 表格。
 */

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** 只放行 http(s) / mailto / 站内的链接，其它（javascript: 等）一律降级成纯文本 */
function safeUrl(url: string): string {
  const target = url.trim()
  if (/^(https?:\/\/|mailto:|#|\/|\.\/|\.\.\/)/i.test(target)) return target
  return ''
}

function renderInline(raw: string): string {
  let text = escapeHtml(raw)

  // 行内代码先占位，避免里面的 * / _ 被当成强调
  const codes: string[] = []
  text = text.replace(/`([^`]+)`/g, (_match, code: string) => {
    codes.push(`<code>${code}</code>`)
    return `\u0000${codes.length - 1}\u0000`
  })

  // 图片 → 链接 → 粗体 → 斜体 → 删除线
  text = text.replace(
    /!\[([^\]]*)\]\(([^)\s]+)\)/g,
    (match, alt: string, url: string) => {
      const href = safeUrl(url)
      return href ? `<img src="${href}" alt="${alt}" />` : match
    }
  )
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label: string, url: string) => {
    const href = safeUrl(url)
    return href ? `<a href="${href}" target="_blank" rel="noreferrer">${label}</a>` : match
  })
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  text = text.replace(/__([^_]+)__/g, '<strong>$1</strong>')
  text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
  text = text.replace(/(^|[^_])_([^_\n]+)_/g, '$1<em>$2</em>')
  text = text.replace(/~~([^~]+)~~/g, '<del>$1</del>')

  text = text.replace(/\u0000(\d+)\u0000/g, (_match, index: string) => codes[Number(index)] ?? '')
  return text
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim())
}

function renderTable(lines: string[], start: number): { html: string; next: number } {
  const header = splitTableRow(lines[start])
  let cursor = start + 2
  const rows: string[][] = []
  while (cursor < lines.length && lines[cursor].includes('|') && lines[cursor].trim()) {
    rows.push(splitTableRow(lines[cursor]))
    cursor += 1
  }
  const head = header.map((cell) => `<th>${renderInline(cell)}</th>`).join('')
  const body = rows
    .map((row) => `<tr>${row.map((cell) => `<td>${renderInline(cell)}</td>`).join('')}</tr>`)
    .join('')
  return { html: `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`, next: cursor }
}

/** Markdown → HTML（调用方用 v-html 挂载） */
export function renderMarkdown(source: string): string {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let paragraph: string[] = []
  let index = 0

  const flushParagraph = (): void => {
    if (!paragraph.length) return
    out.push(`<p>${paragraph.map((line) => renderInline(line)).join('<br />')}</p>`)
    paragraph = []
  }

  while (index < lines.length) {
    const line = lines[index]
    const trimmed = line.trim()

    // 代码块
    if (trimmed.startsWith('```')) {
      flushParagraph()
      const language = trimmed.slice(3).trim()
      const buffer: string[] = []
      index += 1
      while (index < lines.length && !lines[index].trim().startsWith('```')) {
        buffer.push(lines[index])
        index += 1
      }
      index += 1
      out.push(
        `<pre class="md-pre"><code${language ? ` data-lang="${escapeHtml(language)}"` : ''}>${escapeHtml(
          buffer.join('\n')
        )}</code></pre>`
      )
      continue
    }

    // 空行：结束段落
    if (!trimmed) {
      flushParagraph()
      index += 1
      continue
    }

    // 分割线
    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      flushParagraph()
      out.push('<hr />')
      index += 1
      continue
    }

    // 标题
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed)
    if (heading) {
      flushParagraph()
      const level = heading[1].length
      out.push(`<h${level}>${renderInline(heading[2])}</h${level}>`)
      index += 1
      continue
    }

    // 表格：本行有 |，且下一行是 |---| 分隔
    if (trimmed.includes('|') && index + 1 < lines.length && /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(lines[index + 1])) {
      flushParagraph()
      const table = renderTable(lines, index)
      out.push(table.html)
      index = table.next
      continue
    }

    // 引用
    if (trimmed.startsWith('>')) {
      flushParagraph()
      const buffer: string[] = []
      while (index < lines.length && lines[index].trim().startsWith('>')) {
        buffer.push(lines[index].trim().replace(/^>\s?/, ''))
        index += 1
      }
      out.push(`<blockquote>${buffer.map((item) => renderInline(item)).join('<br />')}</blockquote>`)
      continue
    }

    // 列表（有序 / 无序，按缩进嵌套一层）
    const item = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(line)
    if (item) {
      flushParagraph()
      const ordered = /\d+\./.test(item[2])
      const baseIndent = item[1].length
      const items: string[] = []
      while (index < lines.length) {
        const current = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(lines[index])
        if (!current) break
        const indent = current[1].length
        if (indent < baseIndent) break
        const text = renderInline(current[3])
        items.push(indent > baseIndent ? `<li class="md-nested">${text}</li>` : `<li>${text}</li>`)
        index += 1
      }
      const tag = ordered ? 'ol' : 'ul'
      out.push(`<${tag}>${items.join('')}</${tag}>`)
      continue
    }

    paragraph.push(trimmed)
    index += 1
  }

  flushParagraph()
  return out.join('\n')
}
