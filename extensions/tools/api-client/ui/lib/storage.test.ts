import { expect, test } from "nsh/test";
import { createDraft, createId, type HistoryEntry } from "./model";
import {
  MAX_HISTORY,
  draftFromHistory,
  historyEntry,
  normalizeDraft,
  parseHistory,
  parseSavedRequests,
  prependHistory,
  requestDisplayName,
  serialize,
} from "./storage";

test("已保存请求往返保留完整草稿并规范化非法字段", () => {
  const draft = createDraft();
  draft.name = "创建用户";
  draft.method = "POST";
  draft.url = "https://api.example.com/users";
  draft.auth = { ...draft.auth, type: "bearer", token: "secret" };
  const json = serialize([{ id: createId(), updatedAt: 1, draft }]);
  const restored = parseSavedRequests(json);
  expect(restored).toHaveLength(1);
  expect(restored[0].draft).toEqual(draft);

  const normalized = normalizeDraft({ method: "INVALID", timeoutMs: -5, params: [null, { key: "a", value: "b" }] });
  expect(normalized.method).toBe("GET");
  expect(normalized.timeoutMs).toBe(1000);
  expect(normalized.params).toHaveLength(1);
  expect(normalized.params[0].enabled).toBe(true);
});

test("损坏或不匹配的存储安全回退为空", () => {
  expect(parseSavedRequests("{")).toEqual([]);
  expect(parseSavedRequests("{}")).toEqual([]);
  expect(parseHistory("null")).toEqual([]);
  expect(parseHistory('[{"id":"x"}]')).toEqual([]);
});

test("历史最多保留 50 条且恢复时只带方法和 URL", () => {
  const draft = createDraft();
  draft.url = "https://api.example.com/users";
  const entry = historyEntry(draft, null, "failed");
  const entries = Array.from({ length: MAX_HISTORY + 10 }, (_, index) => prependHistory([], {
    ...entry,
    id: String(index),
  })[0]);
  const limited = entries.reduce((all, item) => prependHistory(all, item), [] as HistoryEntry[]);
  expect(limited).toHaveLength(MAX_HISTORY);
  expect(limited[0].id).toBe(String(MAX_HISTORY + 9));
  const restored = draftFromHistory(entry);
  expect(restored.url).toBe(draft.url);
  expect(restored.auth.type).toBe("none");
  expect(restored.rawBody).toBe("");
});

test("请求名称优先使用用户命名", () => {
  const draft = createDraft();
  expect(requestDisplayName(draft)).toBe("未命名请求");
  draft.url = "https://example.com";
  expect(requestDisplayName(draft)).toBe("GET https://example.com");
  draft.name = " 示例 ";
  expect(requestDisplayName(draft)).toBe("示例");
});
