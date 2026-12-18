import { signal, Scroll, Text, View } from "nsh";
import { describeTable, formatSql, getTableDdl, listDatabases, listTables, queryTable, withSession } from "@navop/extension-kit/db";
import { navopNative, onDidReceiveContext, params } from "../../lib/navop";
import { c, panel, t } from "../../lib/theme";

type DbContext = {
  kind?: "editor" | "result";
  handle?: string;
  connectionId?: number | string;
  databaseType?: string;
  database?: string | null;
  schema?: string | null;
  node?: { name?: string; type?: string };
};

function actionButton(label: string, onPress: () => void) {
  return (
    <View role="button" onPress={onPress} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6, backgroundColor: c.hover() }}>
      <Text style={t.label}>{label}</Text>
    </View>
  );
}

export default function TablePage() {
  const context = signal<DbContext>(params.context ?? {});
  const note = signal("请选择操作");
  const formatted = signal("");
  let version = 0;
  onDidReceiveContext<DbContext | null>((next) => {
    version++;
    context.set(next ?? {});
    formatted.set("");
    note.set("请选择操作");
  });

  async function run(call: (ctx: DbContext) => Promise<unknown>) {
    const current = ++version;
    note.set("正在读取…");
    try {
      const result = await call(context());
      if (current === version) note.set(typeof result === "string" ? result : JSON.stringify(result, null, 2));
    } catch (error) {
      if (current === version) note.set(String(error));
    }
  }

  const source = () => {
    const { connectionId, database, schema } = context();
    if (connectionId == null) throw new Error("请从数据库菜单打开");
    return { connectionId, database: database ?? undefined, schema: schema ?? undefined };
  };

  function actions(ctx: DbContext) {
    const handle = ctx.handle;
    if (ctx.kind === "editor" && handle) {
      return [
        actionButton("预览格式化 SQL", () => run(async () => {
          const text = await navopNative().Editor.getSelectedText({ handle });
          if (!text.trim()) throw new Error("请先选中 SQL");
          const sql = await formatSql({ connectionId: ctx.connectionId }, text);
          if (context() === ctx) formatted.set(sql);
          return sql;
        })),
        formatted() ? actionButton("替换原选区", () => run(async () => {
          await navopNative().Editor.replaceSelection({ handle, text: formatted() });
          if (context() === ctx) formatted.set("");
          return "已替换";
        })) : null,
      ];
    }
    if (ctx.kind === "result" && handle) {
      return [
        actionButton("预览前 20 行", () => run(() => navopNative().Results.getRows({ handle, limit: 20 }))),
        actionButton("预览选中行", () => run(() => navopNative().Results.getSelection({ handle, limit: 20 }))),
      ];
    }
    const table = ctx.node?.type !== "database" && ctx.node?.name;
    return [
      actionButton("列出数据库", () => run(() => listDatabases(source()))),
      actionButton("列出当前库的表", () => run(() => listTables(source()))),
      table ? actionButton("描述这张表", () => run(() => describeTable(source(), table))) : null,
      table ? actionButton("查看 DDL", () => run(() => getTableDdl(source(), table))) : null,
      table ? actionButton("预览 20 行", () => run(async () => {
        const scope = source();
        const database = scope.database;
        if (!database) throw new Error("请选择数据库后重试");
        return withSession(scope, (sessionId) => queryTable({ sessionId, database, schema: scope.schema, table, limit: 20 }));
      })) : null,
    ];
  }

  return (
    <Scroll style={{ flex: 1, minHeight: 0, padding: 16 }}>
      <View style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <Text style={t.h2}>{context().kind === "editor" ? "SQL 编辑器" : context().kind === "result" ? "查询结果" : "表详情"}</Text>
        <Text style={t.mono}>{`connectionId: ${context().connectionId ?? "—"}`}</Text>
        <Text style={t.mono}>{`database: ${context().database ?? "—"} / ${context().schema ?? "—"}`}</Text>
        <Text style={t.mono}>{`node: ${context().node?.type ?? "—"} / ${context().node?.name ?? "—"}`}</Text>
        <View style={{ display: "flex", flexDirection: "row", gap: 8, flexWrap: "wrap" }}>{actions(context())}</View>
        <View style={panel()}><Text style={t.mono}>{note()}</Text></View>
      </View>
    </Scroll>
  );
}
