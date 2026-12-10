import katex from 'katex'
import { Fragment, type ReactNode } from 'react'

type LeafToken =
  | { kind: 'code'; value: string }
  | { kind: 'math'; value: string; displayMode: boolean }

type TopLevelBlock =
  | { kind: 'code'; language: string; code: string }
  | { kind: 'math'; expr: string }
  | { kind: 'markdown'; text: string }

const TOKEN_PREFIX = '\u0000ATOK'
const TOKEN_SUFFIX = '\u0000'
const TOKEN_GLOBAL_RE = /\u0000ATOK(\d+)\u0000/g
const PURE_CURRENCY_RANGE_RE = /^\d+(?:[.,]\d+)?(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?$/

/**
 * Converte expressões LaTeX em MathML puro (W3C `<math>`) usando KaTeX,
 * funcionando 100% offline no PWA sem depender de fontes externas `.woff2`.
 */
export function renderLatexToMathMl(expr: string, displayMode: boolean): string | null {
  const cleaned = expr.trim()
  if (!cleaned) return null
  try {
    return katex.renderToString(cleaned, {
      displayMode,
      output: 'mathml',
      throwOnError: false,
      strict: 'ignore',
    })
  } catch {
    return null
  }
}

/**
 * Converte comandos e delimitadores LaTeX comuns em leitura natural em português
 * antes de enviar o texto para síntese de voz (TTS).
 */
export function humanizeLatexForSpeech(input: string): string {
  if (!/\\[\[\]()]|\$\$|\\[a-zA-Z]{2,}/.test(input)) return input
  return input
    .replace(/\\\[([\s\S]*?)\\\]/g, ' $1 ')
    .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
    .replace(/\$\$([\s\S]*?)\$\$/g, ' $1 ')
    .replace(/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '$1 sobre $2')
    .replace(/\\sqrt\s*\{([^{}]+)\}/g, 'raiz de $1')
    .replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\s*\{([^{}]+)\}/g, '$1')
    .replace(/\\int\b/g, ' integral ')
    .replace(/\\sum\b/g, ' somatório ')
    .replace(/\\prod\b/g, ' produtório ')
    .replace(/\\lim\b/g, ' limite ')
    .replace(/\\infty\b/g, ' infinito ')
    .replace(/\\approx\b/g, ' aproximadamente ')
    .replace(/\\neq\b/g, ' diferente de ')
    .replace(/\\(?:leq|le)\b/g, ' menor ou igual a ')
    .replace(/\\(?:geq|ge)\b/g, ' maior ou igual a ')
    .replace(/\\pm\b/g, ' mais ou menos ')
    .replace(/\\(?:times|cdot)\b/g, ' vezes ')
    .replace(/\\(?:to|rightarrow)\b/g, ' tende a ')
    .replace(/\\arctan\b/g, 'arco tangente ')
    .replace(/\\arcsin\b/g, 'arco seno ')
    .replace(/\\arccos\b/g, 'arco cosseno ')
    .replace(/\\sin\b/g, 'seno ')
    .replace(/\\cos\b/g, 'cosseno ')
    .replace(/\\tan\b/g, 'tangente ')
    .replace(/\\ln\b/g, 'l n ')
    .replace(/\\log\b/g, 'log ')
    .replace(/\\alpha\b/g, 'alfa')
    .replace(/\\beta\b/g, 'beta')
    .replace(/\\gamma\b/g, 'gama')
    .replace(/\\(?:delta|Delta)\b/g, 'delta')
    .replace(/\\theta\b/g, 'teta')
    .replace(/\\lambda\b/g, 'lambda')
    .replace(/\\pi\b/g, 'pi')
    .replace(/\\sigma\b/g, 'sigma')
    .replace(/\\omega\b/g, 'ômega')
    .replace(/\\[,;:!]/g, ' ')
    .replace(/\\(?:quad|qquad)\b/g, ' ')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[{}]/g, '')
}

function isOnlyIndentBefore(source: string, index: number): boolean {
  for (let i = index - 1; i >= 0; i--) {
    const ch = source[i]
    if (ch === '\n' || ch === '\r') return true
    if (ch !== ' ' && ch !== '\t') return false
  }
  return true
}

function isOnlyWhitespaceUntilLineEnd(source: string, index: number): boolean {
  for (let i = index; i < source.length; i++) {
    const ch = source[i]
    if (ch === '\n' || ch === '\r') return true
    if (ch !== ' ' && ch !== '\t') return false
  }
  return true
}

/**
 * Extrai blocos de código (```...```) e blocos de equação em destaque (`\[...\]` e `$$...$$`
 * quando em linha própria ou multilinha), preservando o restante como Markdown estruturado.
 */
function splitTopLevelBlocks(content: string): TopLevelBlock[] {
  const blocks: TopLevelBlock[] = []
  let cursor = 0
  let mdStart = 0

  const pushMarkdownUpTo = (endIdx: number) => {
    if (endIdx > mdStart) {
      blocks.push({ kind: 'markdown', text: content.slice(mdStart, endIdx) })
    }
  }

  while (cursor < content.length) {
    // 1. Cerca de código ```
    if (content.startsWith('```', cursor) && isOnlyIndentBefore(content, cursor)) {
      let lineStart = cursor
      while (lineStart > mdStart && (content[lineStart - 1] === ' ' || content[lineStart - 1] === '\t')) {
        lineStart--
      }
      pushMarkdownUpTo(lineStart)

      const afterOpen = cursor + 3
      const closeIdx = content.indexOf('```', afterOpen)
      const rawInner = closeIdx >= 0 ? content.slice(afterOpen, closeIdx) : content.slice(afterOpen)
      const firstBreak = rawInner.match(/^([a-zA-Z0-9_+-]*)[ \t]*\r?\n/)
      const language = firstBreak ? firstBreak[1] : ''
      const codeBody = (firstBreak ? rawInner.slice(firstBreak[0].length) : rawInner).replace(/\s+$/, '')

      blocks.push({ kind: 'code', language, code: codeBody })
      cursor = closeIdx >= 0 ? closeIdx + 3 : content.length
      mdStart = cursor
      continue
    }

    // 2. Display math `\[ ... \]`
    if (
      content.startsWith('\\[', cursor) &&
      (cursor === 0 || content[cursor - 1] !== '\\')
    ) {
      const afterOpen = cursor + 2
      const closeIdx = content.indexOf('\\]', afterOpen)
      const expr = closeIdx >= 0 ? content.slice(afterOpen, closeIdx) : content.slice(afterOpen)
      const endAfterClose = closeIdx >= 0 ? closeIdx + 2 : content.length
      const isMultiline = /[\r\n]/.test(expr)
      const isStandaloneLine =
        isOnlyIndentBefore(content, cursor) && isOnlyWhitespaceUntilLineEnd(content, endAfterClose)

      if (isMultiline || isStandaloneLine) {
        let blockStart = cursor
        if (isOnlyIndentBefore(content, cursor)) {
          while (blockStart > mdStart && (content[blockStart - 1] === ' ' || content[blockStart - 1] === '\t')) {
            blockStart--
          }
        }
        pushMarkdownUpTo(blockStart)
        blocks.push({ kind: 'math', expr })
        cursor = endAfterClose
        mdStart = cursor
        continue
      }
    }

    // 3. Display math `$$ ... $$`
    if (
      content.startsWith('$$', cursor) &&
      (cursor === 0 || content[cursor - 1] !== '\\')
    ) {
      const afterOpen = cursor + 2
      const closeIdx = content.indexOf('$$', afterOpen)
      if (closeIdx >= 0 || isOnlyIndentBefore(content, cursor)) {
        const expr = closeIdx >= 0 ? content.slice(afterOpen, closeIdx) : content.slice(afterOpen)
        const endAfterClose = closeIdx >= 0 ? closeIdx + 2 : content.length
        const isMultiline = /[\r\n]/.test(expr)
        const isStandaloneLine =
          isOnlyIndentBefore(content, cursor) && isOnlyWhitespaceUntilLineEnd(content, endAfterClose)

        if (isMultiline || isStandaloneLine) {
          let blockStart = cursor
          if (isOnlyIndentBefore(content, cursor)) {
            while (blockStart > mdStart && (content[blockStart - 1] === ' ' || content[blockStart - 1] === '\t')) {
              blockStart--
            }
          }
          pushMarkdownUpTo(blockStart)
          blocks.push({ kind: 'math', expr })
          cursor = endAfterClose
          mdStart = cursor
          continue
        }
      }
    }

    cursor++
  }

  pushMarkdownUpTo(content.length)
  return blocks
}

/**
 * Substitui spans atômicos (`code`, `\(math\)`, `\[math\]`, `$$math$$` e `$math$` seguro para moedas)
 * por placeholders antes de processar negrito, itálico, links e colunas de tabelas.
 */
function protectLeafTokens(line: string, store: LeafToken[]): string {
  const pushToken = (token: LeafToken): string => {
    const id = store.length
    store.push(token)
    return `${TOKEN_PREFIX}${id}${TOKEN_SUFFIX}`
  }

  let out = ''
  let i = 0

  while (i < line.length) {
    // 1. Código inline `...`
    if (line[i] === '`') {
      const close = line.indexOf('`', i + 1)
      if (close > i + 1) {
        out += pushToken({ kind: 'code', value: line.slice(i + 1, close) })
        i = close + 1
        continue
      }
    }

    // 2. Matemática inline `\( ... \)`
    if (line.startsWith('\\(', i) && (i === 0 || line[i - 1] !== '\\')) {
      const close = line.indexOf('\\)', i + 2)
      if (close > i + 2) {
        out += pushToken({ kind: 'math', value: line.slice(i + 2, close), displayMode: false })
        i = close + 2
        continue
      }
    }

    // 3. Matemática `\[ ... \]` embutida na mesma linha (ex.: célula de tabela ou item curto)
    if (line.startsWith('\\[', i) && (i === 0 || line[i - 1] !== '\\')) {
      const close = line.indexOf('\\]', i + 2)
      if (close > i + 2) {
        out += pushToken({ kind: 'math', value: line.slice(i + 2, close), displayMode: false })
        i = close + 2
        continue
      }
    }

    // 4. Matemática `$$ ... $$` embutida na mesma linha
    if (line.startsWith('$$', i) && (i === 0 || line[i - 1] !== '\\')) {
      const close = line.indexOf('$$', i + 2)
      if (close > i + 2) {
        out += pushToken({ kind: 'math', value: line.slice(i + 2, close), displayMode: false })
        i = close + 2
        continue
      }
    }

    // 5. Dólar escapado `\$` -> literal `$`
    if (line.startsWith('\\$', i)) {
      out += '$'
      i += 2
      continue
    }

    // 6. Matemática `$ ... $` segura contra valores monetários (`R$ 5,10`, `US$ 20`, `$100 e $200`)
    if (
      line[i] === '$' &&
      line[i + 1] !== '$' &&
      (i === 0 || !/[\\$A-Za-z0-9]/.test(line[i - 1])) &&
      i + 2 < line.length &&
      !/\s/.test(line[i + 1])
    ) {
      let close = -1
      for (let j = i + 2; j < line.length; j++) {
        if (line[j] === '$' && line[j - 1] !== '\\') {
          close = j
          break
        }
      }
      if (close > i + 1) {
        const prevBeforeClose = line[close - 1]
        const nextAfterClose = line[close + 1] ?? ''
        const candidate = line.slice(i + 1, close)
        const validBoundaries =
          !/\s/.test(prevBeforeClose) && !/[A-Za-z0-9$]/.test(nextAfterClose)
        const looksLikeCurrency = PURE_CURRENCY_RANGE_RE.test(candidate)
        if (validBoundaries && !looksLikeCurrency) {
          out += pushToken({ kind: 'math', value: candidate, displayMode: false })
          i = close + 1
          continue
        }
      }
    }

    out += line[i]
    i++
  }

  return out
}

function renderLeafToken(token: LeafToken, key: string): ReactNode {
  if (token.kind === 'code') {
    return (
      <code className="assistant-md-inline-code" key={key}>
        {token.value}
      </code>
    )
  }
  const mathMl = renderLatexToMathMl(token.value, token.displayMode)
  if (!mathMl) {
    return (
      <code className="assistant-md-inline-code" key={key}>
        {token.value}
      </code>
    )
  }
  return (
    <span
      className="assistant-math-inline"
      key={key}
      dangerouslySetInnerHTML={{ __html: mathMl }}
    />
  )
}

function expandLeafPlaceholders(segment: string, store: LeafToken[], keyPrefix: string): ReactNode[] {
  const result: ReactNode[] = []
  let lastIndex = 0
  TOKEN_GLOBAL_RE.lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = TOKEN_GLOBAL_RE.exec(segment)) !== null) {
    if (match.index > lastIndex) {
      result.push(segment.slice(lastIndex, match.index))
    }
    const token = store[Number(match[1])]
    if (token) {
      result.push(renderLeafToken(token, `${keyPrefix}-tok-${match.index}-${match[1]}`))
    }
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < segment.length) {
    result.push(segment.slice(lastIndex))
  }
  return result
}

const INLINE_WRAPPER_RE =
  /(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|~~([\s\S]+?)~~|\*([^*\n]+)\*)/g

function renderProtectedInline(
  protectedText: string,
  store: LeafToken[],
  keyPrefix: string,
  depth = 0,
): ReactNode[] {
  if (depth > 4) {
    return expandLeafPlaceholders(protectedText, store, keyPrefix)
  }

  const out: ReactNode[] = []
  let lastIndex = 0
  const regex = new RegExp(INLINE_WRAPPER_RE.source, 'g')
  let match: RegExpExecArray | null

  while ((match = regex.exec(protectedText)) !== null) {
    if (match.index > lastIndex) {
      out.push(
        ...expandLeafPlaceholders(
          protectedText.slice(lastIndex, match.index),
          store,
          `${keyPrefix}-txt-${match.index}`,
        ),
      )
    }

    const childKey = `${keyPrefix}-w-${match.index}`
    if (match[2] !== undefined && match[3] !== undefined) {
      out.push(
        <a
          key={childKey}
          href={match[3]}
          target="_blank"
          rel="noopener noreferrer"
          className="assistant-md-link"
        >
          {renderProtectedInline(match[2], store, childKey, depth + 1)}
        </a>,
      )
    } else if (match[4] !== undefined || match[5] !== undefined) {
      const inner = match[4] ?? match[5] ?? ''
      out.push(
        <strong key={childKey}>
          {renderProtectedInline(inner, store, childKey, depth + 1)}
        </strong>,
      )
    } else if (match[6] !== undefined) {
      out.push(
        <del key={childKey}>
          {renderProtectedInline(match[6], store, childKey, depth + 1)}
        </del>,
      )
    } else if (match[7] !== undefined) {
      out.push(
        <em key={childKey}>
          {renderProtectedInline(match[7], store, childKey, depth + 1)}
        </em>,
      )
    }

    lastIndex = match.index + match[0].length
  }

  if (lastIndex < protectedText.length) {
    out.push(
      ...expandLeafPlaceholders(
        protectedText.slice(lastIndex),
        store,
        `${keyPrefix}-tail`,
      ),
    )
  }

  return out
}

export function renderInlineMarkdown(text: string, keyPrefix = 'in'): ReactNode[] {
  const store: LeafToken[] = []
  const protectedText = protectLeafTokens(text, store)
  return renderProtectedInline(protectedText, store, keyPrefix)
}

const TABLE_DELIMITER_ROW_RE = /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/

function splitProtectedTableCells(protectedLine: string): string[] {
  let trimmed = protectedLine.trim()
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1)

  const cells: string[] = []
  let current = ''
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      current += '|'
      i++
      continue
    }
    if (trimmed[i] === '|') {
      cells.push(current.trim())
      current = ''
      continue
    }
    current += trimmed[i]
  }
  cells.push(current.trim())
  return cells
}

export function AssistantMarkdown({ content }: { content: string }) {
  const topBlocks = splitTopLevelBlocks(content)
  const nodes: JSX.Element[] = []

  topBlocks.forEach((block, blockIndex) => {
    if (block.kind === 'code') {
      nodes.push(
        <pre className="assistant-md-code" key={`code-${blockIndex}`}>
          <code>{block.code}</code>
        </pre>,
      )
      return
    }

    if (block.kind === 'math') {
      const mathMl = renderLatexToMathMl(block.expr, true)
      if (mathMl) {
        nodes.push(
          <div
            className="assistant-math-block"
            key={`math-${blockIndex}`}
            dangerouslySetInnerHTML={{ __html: mathMl }}
          />,
        )
      } else if (block.expr.trim()) {
        nodes.push(
          <pre className="assistant-md-code" key={`math-fallback-${blockIndex}`}>
            <code>{block.expr.trim()}</code>
          </pre>,
        )
      }
      return
    }

    const lines = block.text.split(/\r?\n/)
    let paragraphLines: string[] = []
    let quoteLines: string[] = []
    let listItems: Array<{ marker: string; ordered: boolean; nested: boolean; text: string }> = []

    const flushParagraph = (keySuffix: string) => {
      if (paragraphLines.length === 0) return
      nodes.push(
        <p className="assistant-md-p" key={`p-${blockIndex}-${keySuffix}`}>
          {paragraphLines.map((line, i) => (
            <Fragment key={i}>
              {i > 0 && <br />}
              {renderInlineMarkdown(line, `p-${blockIndex}-${keySuffix}-${i}`)}
            </Fragment>
          ))}
        </p>,
      )
      paragraphLines = []
    }

    const flushQuote = (keySuffix: string) => {
      if (quoteLines.length === 0) return
      nodes.push(
        <blockquote className="assistant-md-quote" key={`q-${blockIndex}-${keySuffix}`}>
          {quoteLines.map((line, i) => (
            <Fragment key={i}>
              {i > 0 && <br />}
              {renderInlineMarkdown(line, `q-${blockIndex}-${keySuffix}-${i}`)}
            </Fragment>
          ))}
        </blockquote>,
      )
      quoteLines = []
    }

    const flushList = (keySuffix: string) => {
      if (listItems.length === 0) return
      nodes.push(
        <div className="assistant-md-list" key={`list-${blockIndex}-${keySuffix}`}>
          {listItems.map((item, i) => (
            <div
              className={`assistant-markdown-list${item.ordered ? ' is-ordered' : ''}${item.nested ? ' is-nested' : ''}`}
              key={i}
            >
              <span className="assistant-md-marker">{item.marker}</span>
              <span>{renderInlineMarkdown(item.text, `li-${blockIndex}-${keySuffix}-${i}`)}</span>
            </div>
          ))}
        </div>,
      )
      listItems = []
    }

    const flushAll = (keySuffix: string) => {
      flushParagraph(keySuffix)
      flushQuote(keySuffix)
      flushList(keySuffix)
    }

    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      const line = lines[lineIndex]
      const trimmed = line.trim()

      if (!trimmed) {
        flushAll(`gap-${lineIndex}`)
        continue
      }

      // Divisor horizontal (---, ***, ___)
      if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        flushAll(`hr-${lineIndex}`)
        nodes.push(<hr className="assistant-md-hr" key={`hr-${blockIndex}-${lineIndex}`} />)
        continue
      }

      // Títulos # até ######
      const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/)
      if (headingMatch) {
        flushAll(`h-${lineIndex}`)
        const level = headingMatch[1].length
        nodes.push(
          <div
            className={`assistant-md-heading level-${level}`}
            key={`h-${blockIndex}-${lineIndex}`}
          >
            {renderInlineMarkdown(headingMatch[2], `h-${blockIndex}-${lineIndex}`)}
          </div>,
        )
        continue
      }

      // Tabelas GFM (`| Col A | Col B |` seguido de `| --- | --- |`)
      if (
        trimmed.includes('|') &&
        lineIndex + 1 < lines.length &&
        TABLE_DELIMITER_ROW_RE.test(lines[lineIndex + 1])
      ) {
        flushAll(`tbl-${lineIndex}`)
        const tableStore: LeafToken[] = []
        const headerCells = splitProtectedTableCells(protectLeafTokens(line, tableStore))
        const bodyRows: string[][] = []
        lineIndex += 2 // pula linha de cabeçalho e linha delimitadora

        while (lineIndex < lines.length) {
          const rowCandidate = lines[lineIndex]
          if (!rowCandidate.trim() || !rowCandidate.includes('|')) {
            lineIndex--
            break
          }
          bodyRows.push(splitProtectedTableCells(protectLeafTokens(rowCandidate, tableStore)))
          lineIndex++
        }

        nodes.push(
          <div className="assistant-md-table-wrap" key={`tbl-${blockIndex}-${lineIndex}`}>
            <table className="assistant-md-table">
              <thead>
                <tr>
                  {headerCells.map((cell, ci) => (
                    <th key={ci}>
                      {renderProtectedInline(
                        cell,
                        tableStore,
                        `th-${blockIndex}-${lineIndex}-${ci}`,
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              {bodyRows.length > 0 && (
                <tbody>
                  {bodyRows.map((row, ri) => (
                    <tr key={ri}>
                      {headerCells.map((_, ci) => (
                        <td key={ci}>
                          {renderProtectedInline(
                            row[ci] ?? '',
                            tableStore,
                            `td-${blockIndex}-${lineIndex}-${ri}-${ci}`,
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              )}
            </table>
          </div>,
        )
        continue
      }

      // Citação (`> texto`)
      const quoteMatch = line.match(/^\s*>\s?(.*)$/)
      if (quoteMatch) {
        flushParagraph(`q-${lineIndex}`)
        flushList(`q-${lineIndex}`)
        if (quoteMatch[1].trim()) {
          quoteLines.push(quoteMatch[1])
        }
        continue
      }

      // Lista com marcadores (`-`, `*`, `•`, `+`)
      const bulletMatch = line.match(/^(\s*)[-*•+]\s+(.+)$/)
      if (bulletMatch) {
        flushParagraph(`ul-${lineIndex}`)
        flushQuote(`ul-${lineIndex}`)
        const nested = bulletMatch[1].replace(/\t/g, '  ').length >= 2
        if (listItems.length > 0 && listItems[0].ordered && !nested) {
          flushList(`ul-switch-${lineIndex}`)
        }
        listItems.push({
          marker: '•',
          ordered: false,
          nested,
          text: bulletMatch[2],
        })
        continue
      }

      // Lista ordenada (`1.` ou `1)`)
      const orderedMatch = line.match(/^(\s*)(\d+[.)])\s+(.+)$/)
      if (orderedMatch) {
        flushParagraph(`ol-${lineIndex}`)
        flushQuote(`ol-${lineIndex}`)
        const nested = orderedMatch[1].replace(/\t/g, '  ').length >= 2
        if (listItems.length > 0 && !listItems[0].ordered && !nested) {
          flushList(`ol-switch-${lineIndex}`)
        }
        listItems.push({
          marker: orderedMatch[2],
          ordered: true,
          nested,
          text: orderedMatch[3],
        })
        continue
      }

      flushQuote(`p-${lineIndex}`)
      flushList(`p-${lineIndex}`)
      paragraphLines.push(line)
    }

    flushAll('end')
  })

  return <div className="assistant-markdown">{nodes}</div>
}
