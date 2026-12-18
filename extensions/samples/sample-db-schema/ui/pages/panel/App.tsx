// 面板形态（数据库侧边栏）：`surface == "panel"` 时的入口。
//
// 宿主按 `contributes.panels[].anchor = "db-sidebar"` 在库侧栏挂一个按钮；
// 面板上下文（`host.params.context`）是当前连接：{ connectionId, connectionType, params }。
// 点表名 → 展开字段；点「在 tab 里打开」→ `openApp` 跳到本插件的详情页。
import { signal, Scroll, Text, View } from "nsh";
import { describeTable, listDatabases, listTables } from "@navop/extension-kit/db";
import type { DbColumnMetadata, DbTable } from "@navop/extension-kit/db";
import { openApp } from "@navop/extension-kit/api";
import { params } from "../../lib/navop";
import { c, hairline, panel, t } from "../../lib/theme";

type PanelContext = { connectionId?: number | string; connectionType?: string; database?: string };

function actionButton(label: string, onPress: () => void) {
  return (
    <View
      role="button"
      onPress={onPress}
      style={{
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 6,
        backgroundColor: c.hover(),
      }}
    >
      <Text style={{ fontSize: 12, color: c.text() }}>{label}</Text>
    </View>
  );
}

export default function Panel() {
  const context = (params.context ?? {}) as PanelContext;
  const connectionId = context.connectionId ?? null;
  const databases = signal<string[]>([]);
  const tables = signal<DbTable[]>([]);
  const columns = signal<DbColumnMetadata[]>([]);
  const current = signal<string | null>(null);
  const note = signal("点上面按钮加载");

  const load = () => {
    if (connectionId === null) {
      note.set("面板上下文里没有 connectionId");
      return;
    }
    listDatabases({ connectionId })
      .then((items) => {
        const database = context.database || (items.length === 1 ? items[0] : undefined);
        databases.set(database ? [database] : items);
        if (!database) {
          note.set(items.length ? "请选择数据库" : "连接下没有库");
          return;
        }
        return listTables({ connectionId, database }).then((rows) => {
          tables.set(rows);
          note.set(`${database}：${rows.length} 张表`);
        });
      })
      .catch((error: unknown) => note.set(`失败: ${String(error)}`));
  };

  const showColumns = (item: DbTable) => {
    if (connectionId === null) return;
    describeTable(
      { connectionId, database: databases()[0], schema: item.schema ?? undefined },
      item.name,
    )
      .then((detail) => {
        columns.set(detail.columns);
        current.set(item.name);
        note.set(`${item.name}：${detail.columns.length} 列`);
      })
      .catch((error: unknown) => note.set(`失败: ${String(error)}`));
  };

  const openInTab = () => {
    openApp({
      route: "schema",
      context: {
        connectionId,
        database: databases().length === 1 ? databases()[0] : context.database,
        databaseType: context.connectionType ?? "database",
      },
    }).catch((error: unknown) => note.set(`打开失败: ${String(error)}`));
  };

  return (
    <Scroll style={{ flex: 1, minHeight: 0, padding: 12 }}>
      <View style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <Text style={t.h2}>字段速览</Text>
        <Text style={t.meta}>
          {`surface: ${params.surface ?? "tab"} · panel: ${params.panel ?? "null"}`}
        </Text>
        <Text style={t.meta}>
          {`anchor: ${params.anchor ?? "null"} · connection: ${connectionId ?? "null"}`}
        </Text>

        <View style={{ display: "flex", flexDirection: "row", gap: 6 }}>
          {actionButton("加载库与表", load)}
          {actionButton("在 tab 里打开", openInTab)}
        </View>
        {databases().length > 1 ? databases().map((database) => actionButton(database, async () => {
          if (connectionId == null) return;
          try {
            const rows = await listTables({ connectionId, database });
            databases.set([database]);
            tables.set(rows);
            note.set(`${database}：${rows.length} 张表`);
          } catch (error) { note.set(String(error)); }
        })) : null}

        <View style={{ ...panel(), display: "flex", flexDirection: "column", gap: 4 }}>
          <Text style={t.label}>表</Text>
          <View style={hairline()} />
          {tables().length === 0 ? (
            <Text style={t.meta}>{note()}</Text>
          ) : (
            tables().slice(0, 40).map((item) => (
              <View
                role="button"
                onPress={() => showColumns(item)}
                style={{
                  display: "flex",
                  flexDirection: "row",
                  alignItems: "baseline",
                  gap: 8,
                  paddingVertical: 3,
                }}
              >
                <Text style={{ ...t.mono, flex: 1 }}>
                  {item.name}
                </Text>
                <Text style={t.meta}>{item.kind}</Text>
              </View>
            ))
          )}
        </View>

        {current() === null ? null : (
          <View style={{ ...panel(), display: "flex", flexDirection: "column", gap: 4 }}>
            <Text style={t.label}>{`${current()} 的字段`}</Text>
            <View style={hairline()} />
            {columns().map((column) => (
              <View
                style={{
                  display: "flex",
                  flexDirection: "row",
                  alignItems: "baseline",
                  gap: 8,
                  paddingVertical: 2,
                }}
              >
                <Text style={{ ...t.mono, width: 120 }}>
                  {column.name}
                </Text>
                <Text style={{ ...t.meta, flex: 1 }}>
                  {column.typeName}
                </Text>
              </View>
            ))}
          </View>
        )}
      </View>
    </Scroll>
  );
}
