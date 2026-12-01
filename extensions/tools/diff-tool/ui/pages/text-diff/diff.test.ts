import { expect, test } from "nsh/test";
import {
  createUnifiedPatch,
  diffTexts,
  MAX_DIFF_CELLS,
  MAX_TOTAL_LINES,
  toSideBySideRows,
  type DiffOptions,
} from "./diff";

const DEFAULTS: DiffOptions = {
  ignoreWhitespace: false,
  ignoreBlankLines: false,
  ignoreCase: false,
};

function compare(left: string, right: string, options: Partial<DiffOptions> = {}) {
  return diffTexts(left, right, { ...DEFAULTS, ...options });
}

test("相同文本产生相同行与正确统计", () => {
  const result = compare("第一行\n第二行", "第一行\n第二行");
  expect(result.stats).toEqual({ added: 0, deleted: 0, same: 2 });
  expect(result.rows).toEqual([
    { kind: "same", left: "第一行", right: "第一行", leftNumber: 1, rightNumber: 1 },
    { kind: "same", left: "第二行", right: "第二行", leftNumber: 2, rightNumber: 2 },
  ]);
  expect(createUnifiedPatch(result.rows)).toBe("");
});

test("修改一行时保留公共前后文而不是整份删除新增", () => {
  const result = compare("开始\n旧值\n结束", "开始\n新值\n结束");
  expect(result.rows).toEqual([
    { kind: "same", left: "开始", right: "开始", leftNumber: 1, rightNumber: 1 },
    { kind: "delete", left: "旧值", right: null, leftNumber: 2, rightNumber: null },
    { kind: "add", left: null, right: "新值", leftNumber: null, rightNumber: 2 },
    { kind: "same", left: "结束", right: "结束", leftNumber: 3, rightNumber: 3 },
  ]);
  expect(result.stats).toEqual({ added: 1, deleted: 1, same: 2 });
});

test("插入行不会把后续相同行误报为变更", () => {
  const result = compare("a\nc", "a\nb\nc");
  expect(result.rows.map((row) => row.kind)).toEqual(["same", "add", "same"]);
  expect(result.rows[1]).toEqual({ kind: "add", left: null, right: "b", leftNumber: null, rightNumber: 2 });
  expect(result.stats).toEqual({ added: 1, deleted: 0, same: 2 });
});

test("LCS 并列时选择稳定且可重复", () => {
  const first = compare("A\nB", "B\nA");
  const second = compare("A\nB", "B\nA");
  expect(first.rows).toEqual(second.rows);
  expect(first.rows.map((row) => `${row.kind}:${row.left ?? row.right ?? ""}`)).toEqual([
    "delete:A",
    "same:B",
    "add:A",
  ]);
});

test("忽略首尾空白只影响匹配，输出仍保留双方原文", () => {
  const result = compare("  Hello \t\nkeep", "Hello\nkeep", { ignoreWhitespace: true });
  expect(result.stats).toEqual({ added: 0, deleted: 0, same: 2 });
  expect(result.rows[0]).toEqual({
    kind: "same",
    left: "  Hello \t",
    right: "Hello",
    leftNumber: 1,
    rightNumber: 1,
  });
  expect(compare("  Hello", "Hello").stats).toEqual({ added: 1, deleted: 1, same: 0 });
});

test("大小写不敏感只影响匹配", () => {
  const result = compare("Hello\nWORLD", "hello\nworld", { ignoreCase: true });
  expect(result.stats).toEqual({ added: 0, deleted: 0, same: 2 });
  expect(result.rows.map((row) => row.kind)).toEqual(["same", "same"]);
  expect(compare("Hello", "hello").stats).toEqual({ added: 1, deleted: 1, same: 0 });
});

test("忽略空行会从比较和统计中移除空行", () => {
  const left = "a\n   \nb";
  const right = "a\nb";
  const ignored = compare(left, right, { ignoreBlankLines: true });
  expect(ignored.rows.map((row) => row.kind)).toEqual(["same", "same"]);
  expect(ignored.stats).toEqual({ added: 0, deleted: 0, same: 2 });

  const kept = compare(left, right);
  expect(kept.rows.map((row) => row.kind)).toEqual(["same", "delete", "same"]);
  expect(kept.stats).toEqual({ added: 0, deleted: 1, same: 2 });
});

test("CRLF 与末尾换行按行规范化，不制造伪空行", () => {
  const result = compare("a\r\nb\r\n", "a\nb");
  expect(result.stats).toEqual({ added: 0, deleted: 0, same: 2 });
});

test("并排行把相邻删除和新增配成替换块", () => {
  const rows = compare("旧一\n旧二\n保留", "新一\n新二\n新增\n保留").rows;
  expect(toSideBySideRows(rows).map(({ highlight: _highlight, ...row }) => row)).toEqual([
    {
      left: { kind: "delete", text: "旧一", number: 1 },
      right: { kind: "add", text: "新一", number: 1 },
    },
    {
      left: { kind: "delete", text: "旧二", number: 2 },
      right: { kind: "add", text: "新二", number: 2 },
    },
    {
      left: null,
      right: { kind: "add", text: "新增", number: 3 },
    },
    {
      left: { kind: "same", text: "保留", number: 3 },
      right: { kind: "same", text: "保留", number: 4 },
    },
  ]);
});

test("unified patch 包含标准头、hunk 与三行上下文", () => {
  const result = compare(
    "zero\none\ntwo\nthree\nfour\nfive\nsix",
    "zero\none\nTWO\nthree\nfour\nfive\nsix",
  );
  expect(createUnifiedPatch(result.rows)).toBe(
    "--- 左侧文本\n" +
      "+++ 右侧文本\n" +
      "@@ -1,6 +1,6 @@\n" +
      " zero\n" +
      " one\n" +
      "-two\n" +
      "+TWO\n" +
      " three\n" +
      " four\n" +
      " five\n",
  );
});

test("unified patch 可设置上下文行数并为远离的变更生成独立 hunk", () => {
  const result = compare(
    "一\n二\n三\n四\n五\n六\n七\n八\n九",
    "一\n贰\n三\n四\n五\n六\n七\n捌\n九",
  );
  const patch = createUnifiedPatch(result.rows, 1);
  expect(patch).toBe(
    "--- 左侧文本\n" +
      "+++ 右侧文本\n" +
      "@@ -1,3 +1,3 @@\n" +
      " 一\n" +
      "-二\n" +
      "+贰\n" +
      " 三\n" +
      "@@ -7,3 +7,3 @@\n" +
      " 七\n" +
      "-八\n" +
      "+捌\n" +
      " 九\n",
  );
});

test("总行数超过上限时在分配矩阵前给出友好错误", () => {
  const source = Array(MAX_TOTAL_LINES + 1).fill("x").join("\n");
  expect(() => compare(source, "")).toThrow(`总行数 ${MAX_TOTAL_LINES + 1} 超过上限 ${MAX_TOTAL_LINES}`);
});

test("动态规划单元数超过上限时给出友好错误", () => {
  const source = Array(2000).fill("x").join("\n");
  expect(() => compare(source, source)).toThrow(`比较单元数 4004001 超过上限 ${MAX_DIFF_CELLS}`);
});
