/**
 * Pure, dependency-free parser for Telegram Bot API formatting modes:
 * - MarkdownV2 (full official Bot API spec: 18 reserved escapes, *bold*, _italic_,
 *   __underline__, ~strikethrough~, ||spoiler||, `code`, ```lang\npre```,
 *   [text](url), ![emoji](tg://emoji?id=...), >blockquote, **>expandable blockquote||)
 * - Legacy Markdown (*bold*, _italic_, `code`, ```pre```, [text](url))
 * - Telegram HTML (<b>, <strong>, <i>, <em>, <u>, <ins>, <s>, <del>, <strike>,
 *   <tg-spoiler>, <span class="tg-spoiler">, <code>, <pre>, <blockquote expandable>, <a>, <br>)
 */

export type TelegramParseMode = 'MarkdownV2' | 'Markdown' | 'HTML' | 'plain';

export type TelegramAstNode =
  | { type: 'text'; value: string }
  | { type: 'break' }
  | { type: 'bold'; children: TelegramAstNode[] }
  | { type: 'italic'; children: TelegramAstNode[] }
  | { type: 'underline'; children: TelegramAstNode[] }
  | { type: 'strike'; children: TelegramAstNode[] }
  | { type: 'spoiler'; children: TelegramAstNode[] }
  | { type: 'code'; value: string }
  | { type: 'pre'; language?: string; value: string }
  | { type: 'link'; href: string; children: TelegramAstNode[] }
  | { type: 'custom_emoji'; emojiId: string; fallback: string }
  | { type: 'blockquote'; expandable: boolean; children: TelegramAstNode[] };

const MDV2_ESCAPABLE = new Set([
  '_',
  '*',
  '[',
  ']',
  '(',
  ')',
  '~',
  '`',
  '>',
  '#',
  '+',
  '-',
  '=',
  '|',
  '{',
  '}',
  '.',
  '!',
  '\\',
]);

export function isSafeTelegramHref(rawUrl: string): boolean {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return false;
  return /^(https?:\/\/|tg:\/\/)/i.test(trimmed);
}

export function normalizeTelegramParseMode(
  parseMode?: string | null,
  rawText?: string
): TelegramParseMode {
  const lower = String(parseMode || '').trim().toLowerCase();
  if (lower === 'markdownv2' || lower === 'mdv2' || lower === 'markdown_v2') {
    return 'MarkdownV2';
  }
  if (lower === 'markdown' || lower === 'md') {
    return 'Markdown';
  }
  if (lower === 'html') {
    return 'HTML';
  }
  const text = String(rawText || '');
  if (!text) return 'plain';
  // Auto-detect for legacy simulated messages lacking explicit parseMode
  if (/<\/?(b|strong|i|em|u|ins|s|del|strike|code|pre|blockquote|tg-spoiler|a\s+href=)/i.test(text)) {
    return 'HTML';
  }
  if (
    /\\[_*[\]()~`>#+\-=|{}.!]/.test(text) ||
    /\|\|[^|\n]+\|\|/.test(text) ||
    /(?:^|\n)\*\*?>/.test(text) ||
    /__[^_\n]+__/.test(text) ||
    /~[^~\n]+~/.test(text)
  ) {
    return 'MarkdownV2';
  }
  if (/\*[^*\n]+\*|_[^_\n]+_|`[^`\n]+`|\[[^\]]+\]\((https?:\/\/|tg:\/\/)[^)]+\)/.test(text)) {
    return 'MarkdownV2';
  }
  return 'plain';
}

function unescapeCodeContent(raw: string): string {
  return raw.replace(/\\([`\\])/g, '$1');
}

function unescapeUrlContent(raw: string): string {
  return raw.replace(/\\([)\\])/g, '$1');
}

function findUnescaped(text: string, needle: string, fromIndex: number): number {
  let i = fromIndex;
  while (i <= text.length - needle.length) {
    if (text[i] === '\\' && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (text.startsWith(needle, i)) {
      return i;
    }
    i++;
  }
  return -1;
}

function findUnescapedDelimiter(
  text: string,
  delim: string,
  fromIndex: number,
  disallowDouble?: boolean
): number {
  let i = fromIndex;
  while (i <= text.length - delim.length) {
    if (text[i] === '\\' && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (text.startsWith(delim, i)) {
      if (disallowDouble && delim.length === 1 && text[i + 1] === delim) {
        // e.g. looking for single '_' inside italic, skip '__' unless it is '___' (underline+italic end)
        if (text[i + 2] === delim) {
          return i;
        }
        i += 2;
        continue;
      }
      return i;
    }
    i++;
  }
  return -1;
}

function appendTextNode(nodes: TelegramAstNode[], value: string): void {
  if (!value) return;
  const last = nodes[nodes.length - 1];
  if (last && last.type === 'text') {
    last.value += value;
  } else {
    nodes.push({ type: 'text', value });
  }
}

function parseMarkdownV2Inline(text: string, depth = 0): TelegramAstNode[] {
  if (!text) return [];
  if (depth > 8) {
    return [{ type: 'text', value: text.replace(/\\([_*[\]()~`>#+\-=|{}.!\\])/g, '$1') }];
  }

  const nodes: TelegramAstNode[] = [];
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    // Newline -> explicit break node
    if (ch === '\n') {
      nodes.push({ type: 'break' });
      i++;
      continue;
    }

    // Backslash escape for the 18 Telegram MarkdownV2 reserved chars + backslash
    if (ch === '\\' && i + 1 < text.length) {
      const next = text[i + 1];
      if (MDV2_ESCAPABLE.has(next)) {
        appendTextNode(nodes, next);
        i += 2;
        continue;
      }
    }

    // Fenced code block ```[lang]\n...\n```
    if (text.startsWith('```', i)) {
      const endFence = findUnescaped(text, '```', i + 3);
      if (endFence !== -1) {
        let inner = text.slice(i + 3, endFence);
        let language: string | undefined;
        const nlIdx = inner.indexOf('\n');
        if (nlIdx !== -1) {
          const firstLine = inner.slice(0, nlIdx).trim();
          if (/^[a-zA-Z0-9_+#.-]{1,24}$/.test(firstLine)) {
            language = firstLine;
            inner = inner.slice(nlIdx + 1);
          } else if (firstLine === '') {
            inner = inner.slice(nlIdx + 1);
          }
        }
        if (inner.endsWith('\n')) {
          inner = inner.slice(0, -1);
        }
        nodes.push({ type: 'pre', language, value: unescapeCodeContent(inner) });
        i = endFence + 3;
        if (text[i] === '\n') i++;
        continue;
      }
    }

    // Inline code `...`
    if (ch === '`') {
      const endTick = findUnescaped(text, '`', i + 1);
      if (endTick !== -1 && endTick > i + 1) {
        const inner = text.slice(i + 1, endTick);
        nodes.push({ type: 'code', value: unescapeCodeContent(inner) });
        i = endTick + 1;
        continue;
      }
    }

    // Custom emoji ![👍](tg://emoji?id=...)
    if (ch === '!' && text[i + 1] === '[') {
      const closeBracket = findUnescaped(text, ']', i + 2);
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        const closeParen = findUnescaped(text, ')', closeBracket + 2);
        if (closeParen !== -1) {
          const fallback = text.slice(i + 2, closeBracket);
          const rawUrl = unescapeUrlContent(text.slice(closeBracket + 2, closeParen).trim());
          const emojiMatch = rawUrl.match(/^tg:\/\/emoji\?id=(\d+)$/i);
          if (emojiMatch) {
            nodes.push({
              type: 'custom_emoji',
              emojiId: emojiMatch[1],
              fallback: fallback || '✨',
            });
            i = closeParen + 1;
            continue;
          }
        }
      }
    }

    // Inline link [text](url)
    if (ch === '[') {
      const closeBracket = findUnescaped(text, ']', i + 1);
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        const closeParen = findUnescaped(text, ')', closeBracket + 2);
        if (closeParen !== -1) {
          const labelRaw = text.slice(i + 1, closeBracket);
          const urlRaw = unescapeUrlContent(text.slice(closeBracket + 2, closeParen).trim());
          const children = parseMarkdownV2Inline(labelRaw, depth + 1);
          if (isSafeTelegramHref(urlRaw)) {
            nodes.push({ type: 'link', href: urlRaw, children });
          } else {
            nodes.push(...children);
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Spoiler ||...||
    if (text.startsWith('||', i)) {
      const endSpoiler = findUnescaped(text, '||', i + 2);
      if (endSpoiler !== -1 && endSpoiler > i + 2) {
        nodes.push({
          type: 'spoiler',
          children: parseMarkdownV2Inline(text.slice(i + 2, endSpoiler), depth + 1),
        });
        i = endSpoiler + 2;
        continue;
      }
    }

    // Underline __...__ (including Telegram's __italic_underline_\r__ idiom)
    if (text.startsWith('__', i)) {
      const endUnder = findUnescaped(text, '__', i + 2);
      if (endUnder !== -1 && endUnder > i + 2) {
        const innerRaw = text.slice(i + 2, endUnder).replace(/\r/g, '');
        nodes.push({
          type: 'underline',
          children: parseMarkdownV2Inline(innerRaw, depth + 1),
        });
        i = endUnder + 2;
        continue;
      }
    }

    // Bold *...*
    if (ch === '*') {
      const endBold = findUnescapedDelimiter(text, '*', i + 1, false);
      if (endBold !== -1 && endBold > i + 1) {
        nodes.push({
          type: 'bold',
          children: parseMarkdownV2Inline(text.slice(i + 1, endBold), depth + 1),
        });
        i = endBold + 1;
        continue;
      }
    }

    // Italic _..._
    if (ch === '_') {
      const endItalic = findUnescapedDelimiter(text, '_', i + 1, true);
      if (endItalic !== -1 && endItalic > i + 1) {
        const innerRaw = text.slice(i + 1, endItalic).replace(/\r/g, '');
        nodes.push({
          type: 'italic',
          children: parseMarkdownV2Inline(innerRaw, depth + 1),
        });
        i = endItalic + 1;
        continue;
      }
    }

    // Strikethrough ~...~
    if (ch === '~') {
      const endStrike = findUnescapedDelimiter(text, '~', i + 1, false);
      if (endStrike !== -1 && endStrike > i + 1) {
        nodes.push({
          type: 'strike',
          children: parseMarkdownV2Inline(text.slice(i + 1, endStrike), depth + 1),
        });
        i = endStrike + 1;
        continue;
      }
    }

    appendTextNode(nodes, ch);
    i++;
  }

  return nodes;
}

function parseMarkdownV2Blocks(rawText: string): TelegramAstNode[] {
  const normalized = String(rawText || '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const out: TelegramAstNode[] = [];
  let idx = 0;
  let pendingLines: string[] = [];

  const flushPending = () => {
    if (pendingLines.length === 0) return;
    const chunk = pendingLines.join('\n');
    pendingLines = [];
    if (out.length > 0) {
      const last = out[out.length - 1];
      if (last.type !== 'blockquote' && last.type !== 'pre') {
        out.push({ type: 'break' });
      }
    }
    out.push(...parseMarkdownV2Inline(chunk));
  };

  let inCodeFence = false;

  while (idx < lines.length) {
    const line = lines[idx];
    const fenceCount = (line.match(/(^|[^\\])```/g) || []).length;
    if (inCodeFence) {
      pendingLines.push(line);
      if (fenceCount % 2 === 1) {
        inCodeFence = false;
      }
      idx++;
      continue;
    }

    if (fenceCount % 2 === 1) {
      inCodeFence = true;
      pendingLines.push(line);
      idx++;
      continue;
    }

    // Expandable blockquote: starts with **> and continues on lines starting with >, ends with ||
    if (line.startsWith('**>')) {
      flushPending();
      const quoteLines: string[] = [];
      let expandable = false;
      let firstLine = line.slice(3);
      if (firstLine.endsWith('||') && !firstLine.endsWith('\\||')) {
        firstLine = firstLine.slice(0, -2);
        expandable = true;
        quoteLines.push(firstLine);
        idx++;
      } else {
        quoteLines.push(firstLine);
        idx++;
        while (idx < lines.length && lines[idx].startsWith('>')) {
          let ql = lines[idx].slice(1);
          if (ql.endsWith('||') && !ql.endsWith('\\||')) {
            ql = ql.slice(0, -2);
            expandable = true;
            quoteLines.push(ql);
            idx++;
            break;
          }
          quoteLines.push(ql);
          idx++;
        }
      }
      out.push({
        type: 'blockquote',
        expandable,
        children: parseMarkdownV2Inline(quoteLines.join('\n')),
      });
      continue;
    }

    // Standard blockquote: lines starting with >
    if (line.startsWith('>')) {
      flushPending();
      const quoteLines: string[] = [];
      let expandable = false;
      while (idx < lines.length && lines[idx].startsWith('>')) {
        let ql = lines[idx].slice(1);
        if (ql.endsWith('||') && !ql.endsWith('\\||')) {
          ql = ql.slice(0, -2);
          expandable = true;
          quoteLines.push(ql);
          idx++;
          break;
        }
        quoteLines.push(ql);
        idx++;
      }
      out.push({
        type: 'blockquote',
        expandable,
        children: parseMarkdownV2Inline(quoteLines.join('\n')),
      });
      continue;
    }

    pendingLines.push(line);
    idx++;
  }

  flushPending();
  return out;
}

function parseLegacyMarkdown(rawText: string): TelegramAstNode[] {
  const text = String(rawText || '').replace(/\r\n/g, '\n');
  const nodes: TelegramAstNode[] = [];
  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    if (ch === '\n') {
      nodes.push({ type: 'break' });
      i++;
      continue;
    }
    if (text.startsWith('```', i)) {
      const end = text.indexOf('```', i + 3);
      if (end !== -1) {
        let inner = text.slice(i + 3, end);
        let language: string | undefined;
        const nl = inner.indexOf('\n');
        if (nl !== -1) {
          const first = inner.slice(0, nl).trim();
          if (/^[a-zA-Z0-9_+#.-]{1,24}$/.test(first)) {
            language = first;
            inner = inner.slice(nl + 1);
          }
        }
        nodes.push({ type: 'pre', language, value: inner.replace(/\n$/, '') });
        i = end + 3;
        continue;
      }
    }
    if (ch === '`') {
      const end = text.indexOf('`', i + 1);
      if (end !== -1 && end > i + 1) {
        nodes.push({ type: 'code', value: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if (ch === '[') {
      const closeBracket = text.indexOf(']', i + 1);
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        const closeParen = text.indexOf(')', closeBracket + 2);
        if (closeParen !== -1) {
          const label = text.slice(i + 1, closeBracket);
          const href = text.slice(closeBracket + 2, closeParen).trim();
          if (isSafeTelegramHref(href)) {
            nodes.push({ type: 'link', href, children: [{ type: 'text', value: label }] });
          } else {
            appendTextNode(nodes, label);
          }
          i = closeParen + 1;
          continue;
        }
      }
    }
    if (ch === '*') {
      const end = text.indexOf('*', i + 1);
      if (end !== -1 && end > i + 1) {
        nodes.push({ type: 'bold', children: [{ type: 'text', value: text.slice(i + 1, end) }] });
        i = end + 1;
        continue;
      }
    }
    if (ch === '_') {
      const end = text.indexOf('_', i + 1);
      if (end !== -1 && end > i + 1) {
        nodes.push({ type: 'italic', children: [{ type: 'text', value: text.slice(i + 1, end) }] });
        i = end + 1;
        continue;
      }
    }
    appendTextNode(nodes, ch);
    i++;
  }
  return nodes;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function parseTelegramHtml(rawHtml: string): TelegramAstNode[] {
  const src = String(rawHtml || '').replace(/\r\n/g, '\n');
  const root: TelegramAstNode[] = [];
  const stack: Array<{ tag: string; node?: TelegramAstNode; children: TelegramAstNode[] }> = [
    { tag: '__root__', children: root },
  ];

  const tokenRe = /(<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^<>]*)?\/?>|\n)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const pushText = (raw: string) => {
    if (!raw) return;
    const decoded = decodeHtmlEntities(raw);
    const top = stack[stack.length - 1];
    if (top.node && (top.node.type === 'code' || top.node.type === 'pre')) {
      top.node.value += decoded;
      return;
    }
    appendTextNode(top.children, decoded);
  };

  while ((match = tokenRe.exec(src)) !== null) {
    if (match.index > lastIndex) {
      pushText(src.slice(lastIndex, match.index));
    }
    const token = match[0];
    lastIndex = match.index + token.length;

    if (token === '\n') {
      const top = stack[stack.length - 1];
      if (top.node && (top.node.type === 'code' || top.node.type === 'pre')) {
        top.node.value += '\n';
      } else {
        top.children.push({ type: 'break' });
      }
      continue;
    }

    const closingMatch = token.match(/^<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>$/);
    if (closingMatch) {
      const closeTag = closingMatch[1].toLowerCase();
      for (let s = stack.length - 1; s >= 1; s--) {
        if (stack[s].tag === closeTag) {
          stack.length = s;
          break;
        }
      }
      continue;
    }

    const openMatch = token.match(/^<([a-zA-Z][a-zA-Z0-9-]*)(\s+[^<>]*)?\/?>$/);
    if (!openMatch) continue;
    const tag = openMatch[1].toLowerCase();
    const attrs = openMatch[2] || '';
    const selfClosing = token.endsWith('/>') || tag === 'br';

    if (tag === 'br') {
      stack[stack.length - 1].children.push({ type: 'break' });
      continue;
    }
    if (tag === 'script' || tag === 'style' || tag === 'iframe') {
      continue;
    }

    const parent = stack[stack.length - 1];
    let newNode: TelegramAstNode | null = null;
    let nodeChildren: TelegramAstNode[] = [];

    if (tag === 'b' || tag === 'strong') {
      newNode = { type: 'bold', children: nodeChildren };
    } else if (tag === 'i' || tag === 'em') {
      newNode = { type: 'italic', children: nodeChildren };
    } else if (tag === 'u' || tag === 'ins') {
      newNode = { type: 'underline', children: nodeChildren };
    } else if (tag === 's' || tag === 'del' || tag === 'strike') {
      newNode = { type: 'strike', children: nodeChildren };
    } else if (tag === 'tg-spoiler' || (tag === 'span' && /class=["'][^"']*tg-spoiler/i.test(attrs))) {
      newNode = { type: 'spoiler', children: nodeChildren };
    } else if (tag === 'code') {
      const langMatch = attrs.match(/class=["'][^"']*language-([a-zA-Z0-9_+#.-]+)/i);
      if (parent.node && parent.node.type === 'pre') {
        if (langMatch && !parent.node.language) {
          parent.node.language = langMatch[1];
        }
        if (!selfClosing) {
          stack.push({ tag, node: parent.node, children: parent.children });
        }
        continue;
      }
      newNode = { type: 'code', value: '' };
    } else if (tag === 'pre') {
      const langMatch = attrs.match(/language=["']([a-zA-Z0-9_+#.-]+)["']/i);
      newNode = { type: 'pre', language: langMatch?.[1], value: '' };
    } else if (tag === 'blockquote') {
      const expandable = /\bexpandable\b/i.test(attrs);
      newNode = { type: 'blockquote', expandable, children: nodeChildren };
    } else if (tag === 'a') {
      const hrefMatch = attrs.match(/href\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const href = decodeHtmlEntities(hrefMatch?.[1] ?? hrefMatch?.[2] ?? '').trim();
      if (isSafeTelegramHref(href)) {
        newNode = { type: 'link', href, children: nodeChildren };
      } else {
        // Strip unsafe link but keep its text
        if (!selfClosing) {
          stack.push({ tag, children: parent.children });
        }
        continue;
      }
    } else {
      if (!selfClosing) {
        stack.push({ tag, children: parent.children });
      }
      continue;
    }

    if (newNode) {
      parent.children.push(newNode);
      if (!selfClosing) {
        stack.push({ tag, node: newNode, children: nodeChildren });
      }
    }
  }

  if (lastIndex < src.length) {
    pushText(src.slice(lastIndex));
  }

  return root;
}

export function parseTelegramMessage(
  rawText: string,
  parseMode?: string | null
): { mode: TelegramParseMode; nodes: TelegramAstNode[] } {
  const mode = normalizeTelegramParseMode(parseMode, rawText);
  const text = String(rawText || '');
  if (!text) return { mode, nodes: [] };
  if (mode === 'MarkdownV2') {
    return { mode, nodes: parseMarkdownV2Blocks(text) };
  }
  if (mode === 'Markdown') {
    return { mode, nodes: parseLegacyMarkdown(text) };
  }
  if (mode === 'HTML') {
    return { mode, nodes: parseTelegramHtml(text) };
  }
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const nodes: TelegramAstNode[] = [];
  lines.forEach((line, idx) => {
    if (idx > 0) nodes.push({ type: 'break' });
    if (line) nodes.push({ type: 'text', value: line });
  });
  return { mode, nodes };
}

/**
 * Strips Telegram MarkdownV2 / Markdown / HTML markup into clean plain text (e.g. for player titles).
 */
export function telegramMessageToPlainText(rawText: string, parseMode?: string | null): string {
  const { nodes } = parseTelegramMessage(rawText, parseMode);
  const flatten = (list: TelegramAstNode[]): string =>
    list
      .map((node) => {
        switch (node.type) {
          case 'text':
            return node.value;
          case 'break':
            return '\n';
          case 'code':
          case 'pre':
            return node.value;
          case 'custom_emoji':
            return node.fallback;
          default:
            return flatten(node.children);
        }
      })
      .join('');
  return flatten(nodes);
}
