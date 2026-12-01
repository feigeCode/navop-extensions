// 纯文本行 diff：矩阵有硬上限，匹配选项不改变展示用的原始文本。
export const MAX_TOTAL_LINES = 4000;
export const MAX_DIFF_CELLS = 4_000_000;

export type DiffOptions = {
  /** 仅用 trim 后的文本匹配，结果仍展示原始行。 */
  ignoreWhitespace: boolean;
  /** 从输入、结果与统计中移除空白行。 */
  ignoreBlankLines: boolean;
  /** 仅用 toLowerCase 后的文本匹配，结果仍展示原始行。 */
  ignoreCase: boolean;
};

export type DiffRow =
  | { kind: "same"; left: string; right: string; leftNumber: number; rightNumber: number }
  | { kind: "delete"; left: string; right: null; leftNumber: number; rightNumber: null }
  | { kind: "add"; left: null; right: string; leftNumber: null; rightNumber: number };

export type DiffStats = { added: number; deleted: number; same: number };
export type DiffResult = { rows: DiffRow[]; stats: DiffStats };

export type TextRange = { start: number; end: number };
export type LineHighlight = { removed: TextRange[]; added: TextRange[] };
export type SideBySideRow = {
  left: { kind: "same" | "delete"; text: string; number: number } | null;
  right: { kind: "same" | "add"; text: string; number: number } | null;
  /** 成对修改的行内差异；范围使用 JS 字符串下标，供嵌套 Text 渲染。 */
  highlight?: LineHighlight;
};

/** 去掉共享前后缀，让修改块逐对比较；不相邻的新旧行不会被误配。 */
export function highlightLinePair(before: string, after: string): LineHighlight {
  let prefix = 0;
  const max = Math.min(before.length, after.length);
  while (prefix < max && before[prefix] === after[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < max - prefix && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix += 1;
  return {
    removed: before.length > prefix + suffix ? [{ start: prefix, end: before.length - suffix }] : [],
    added: after.length > prefix + suffix ? [{ start: prefix, end: after.length - suffix }] : [],
  };
}

type SourceLine = { text: string; number: number };

/** 空字符串是零行；末尾换行是行终止符，不额外制造一条空行。 */
function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  const lines = text.split(/\r\n?|\n/);
  if (/(?:\r\n?|\n)$/.test(text)) lines.pop();
  return lines;
}

function sourceLines(text: string, ignoreBlankLines: boolean): SourceLine[] {
  const lines = splitLines(text);
  const result: SourceLine[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const value = lines[index]!;
    if (ignoreBlankLines && value.trim().length === 0) continue;
    result.push({ text: value, number: index + 1 });
  }
  return result;
}

function comparisonKey(text: string, options: DiffOptions): string {
  const trimmed = options.ignoreWhitespace ? text.trim() : text;
  return options.ignoreCase ? trimmed.toLowerCase() : trimmed;
}

/**
 * 稳定的逐行 LCS。矩阵使用 Uint32Array，且总单元数受限，不会随输入无界增长。
 * 两个方向的 LCS 等长时固定先删除左行，保证相同输入总得到相同结果。
 */
export function diffTexts(leftText: string, rightText: string, options: DiffOptions): DiffResult {
  const rawLeftCount = splitLines(leftText).length;
  const rawRightCount = splitLines(rightText).length;
  const totalLines = rawLeftCount + rawRightCount;
  if (totalLines > MAX_TOTAL_LINES) {
    throw new Error(`文本总行数 ${totalLines} 超过上限 ${MAX_TOTAL_LINES}，请减少输入或分批对比。`);
  }

  const left = sourceLines(leftText, options.ignoreBlankLines);
  const right = sourceLines(rightText, options.ignoreBlankLines);
  const leftKeys = left.map((line) => comparisonKey(line.text, options));
  const rightKeys = right.map((line) => comparisonKey(line.text, options));
  const stride = right.length + 1;
  const cells = (left.length + 1) * stride;
  if (cells > MAX_DIFF_CELLS) {
    throw new Error(`比较单元数 ${cells} 超过上限 ${MAX_DIFF_CELLS}，请减少输入行数或分批对比。`);
  }

  const table = new Uint32Array(cells);
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      const at = i * stride + j;
      table[at] = leftKeys[i] === rightKeys[j]
        ? table[(i + 1) * stride + j + 1]! + 1
        : Math.max(table[(i + 1) * stride + j]!, table[i * stride + j + 1]!);
    }
  }

  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (leftKeys[i] === rightKeys[j]) {
      rows.push({
        kind: "same",
        left: left[i]!.text,
        right: right[j]!.text,
        leftNumber: left[i]!.number,
        rightNumber: right[j]!.number,
      });
      i += 1;
      j += 1;
    } else if (table[(i + 1) * stride + j]! >= table[i * stride + j + 1]!) {
      rows.push({ kind: "delete", left: left[i]!.text, right: null, leftNumber: left[i]!.number, rightNumber: null });
      i += 1;
    } else {
      rows.push({ kind: "add", left: null, right: right[j]!.text, leftNumber: null, rightNumber: right[j]!.number });
      j += 1;
    }
  }
  while (i < left.length) {
    rows.push({ kind: "delete", left: left[i]!.text, right: null, leftNumber: left[i]!.number, rightNumber: null });
    i += 1;
  }
  while (j < right.length) {
    rows.push({ kind: "add", left: null, right: right[j]!.text, leftNumber: null, rightNumber: right[j]!.number });
    j += 1;
  }

  const stats: DiffStats = { added: 0, deleted: 0, same: 0 };
  for (const row of rows) {
    if (row.kind === "add") stats.added += 1;
    else if (row.kind === "delete") stats.deleted += 1;
    else stats.same += 1;
  }
  return { rows, stats };
}

/** 将没有相同行隔开的删除/新增组成一个变更块，再逐对放在同一视觉行。 */
export function toSideBySideRows(rows: DiffRow[]): SideBySideRow[] {
  const output: SideBySideRow[] = [];
  let deleted: Extract<DiffRow, { kind: "delete" }>[] = [];
  let added: Extract<DiffRow, { kind: "add" }>[] = [];

  function flushChanges(): void {
    const count = Math.max(deleted.length, added.length);
    for (let index = 0; index < count; index += 1) {
      const left = deleted[index];
      const right = added[index];
      output.push({
        left: left === undefined ? null : { kind: "delete", text: left.left, number: left.leftNumber },
        right: right === undefined ? null : { kind: "add", text: right.right, number: right.rightNumber },
        ...(left !== undefined && right !== undefined ? { highlight: highlightLinePair(left.left, right.right) } : {}),
      });
    }
    deleted = [];
    added = [];
  }

  for (const row of rows) {
    if (row.kind === "delete") deleted.push(row);
    else if (row.kind === "add") added.push(row);
    else {
      flushChanges();
      output.push({
        left: { kind: "same", text: row.left, number: row.leftNumber },
        right: { kind: "same", text: row.right, number: row.rightNumber },
      });
    }
  }
  flushChanges();
  return output;
}

/** 标准 unified diff；没有变更时返回空字符串。计数始终显式写出，便于复制与测试。 */
export function createUnifiedPatch(rows: DiffRow[], contextLines = 3): string {
  const changes: number[] = [];
  const prefixLeft = new Uint32Array(rows.length + 1);
  const prefixRight = new Uint32Array(rows.length + 1);
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!;
    prefixLeft[index + 1] = prefixLeft[index]! + (row.kind === "add" ? 0 : 1);
    prefixRight[index + 1] = prefixRight[index]! + (row.kind === "delete" ? 0 : 1);
    if (row.kind !== "same") changes.push(index);
  }
  if (changes.length === 0) return "";

  const context = Number.isFinite(contextLines) ? Math.max(0, Math.floor(contextLines)) : 3;
  const ranges: Array<[number, number]> = [];
  for (const change of changes) {
    const start = Math.max(0, change - context);
    const end = Math.min(rows.length, change + context + 1);
    const previous = ranges[ranges.length - 1];
    if (previous !== undefined && start <= previous[1]) previous[1] = Math.max(previous[1], end);
    else ranges.push([start, end]);
  }

  let patch = "--- 左侧文本\n+++ 右侧文本\n";
  for (const [start, end] of ranges) {
    const leftBefore = prefixLeft[start]!;
    const rightBefore = prefixRight[start]!;
    const leftCount = prefixLeft[end]! - leftBefore;
    const rightCount = prefixRight[end]! - rightBefore;
    const leftStart = leftCount === 0 ? leftBefore : leftBefore + 1;
    const rightStart = rightCount === 0 ? rightBefore : rightBefore + 1;
    patch += `@@ -${leftStart},${leftCount} +${rightStart},${rightCount} @@\n`;
    for (let index = start; index < end; index += 1) {
      const row = rows[index]!;
      if (row.kind === "same") patch += ` ${row.left}\n`;
      else if (row.kind === "delete") patch += `-${row.left}\n`;
      else patch += `+${row.right}\n`;
    }
  }
  return patch;
}
