package dm

import (
	"strings"
	"testing"
)

// 回归：类型列必须拼上精度，否则 VARCHAR2(255)/DECIMAL(10,4) 被设计器读成裸类型。
func TestColumnsSQLProjectsPrecision(t *testing.T) {
	cfg := ConfigFromWireNoError(t, map[string]any{
		"host":     "127.0.0.1",
		"username": "SYSDBA",
	})
	sql := Spec().SchemaSQL.Columns(cfg, "AI_M_TEST", "ai-manager-330-dev", "t")
	for _, want := range []string{
		"c.CHAR_LENGTH",
		"c.DATA_PRECISION",
		"c.DATA_SCALE",
	} {
		if !strings.Contains(sql, want) {
			t.Fatalf("columns SQL %q does not contain %q", sql, want)
		}
	}
}

// 回归：达梦 ALL_COL_COMMENTS 的 OWNER 列不可用（视图 SCH→UR 关联给出别的用户名），
// 按 OWNER 关联列注释永远读成空，表设计器里改完注释就“不生效”。
func TestColumnsSQLReadsColumnCommentsBySchemaName(t *testing.T) {
	cfg := ConfigFromWireNoError(t, map[string]any{
		"host":     "127.0.0.1",
		"username": "SYSDBA",
	})
	sql := Spec().SchemaSQL.Columns(cfg, "AI_M_TEST", "ai-manager-330-dev", "ai_skill_ability_sync_record")

	if !strings.Contains(sql, "cc.SCHEMA_NAME = c.OWNER") {
		t.Fatalf("columns SQL must match comments by SCHEMA_NAME, got %q", sql)
	}
	if strings.Contains(sql, "cc.OWNER = c.OWNER") {
		t.Fatalf("columns SQL regressed to the broken ALL_COL_COMMENTS.OWNER join: %q", sql)
	}
	for _, want := range []string{
		"FROM ALL_TAB_COLUMNS c",
		"ALL_COL_COMMENTS",
		"c.TABLE_NAME = 'ai_skill_ability_sync_record'",
		"c.OWNER = 'ai-manager-330-dev'",
	} {
		if !strings.Contains(sql, want) {
			t.Fatalf("columns SQL %q does not contain %q", sql, want)
		}
	}
}

// 回归：这两条 SQL 都曾在真实达梦实例（DM8）上把树节点拖到 20s+ 或直接报错。
// 细节见 2026-09-29 的排查：单表索引 23.7s（撞上 navop 30s 请求超时 →
// “加载失败”）、函数节点 -2207。
func TestSpecAvoidsSlowAndUnsupportedDamengCatalogQueries(t *testing.T) {
	cfg := ConfigFromWireNoError(t, map[string]any{
		"host":     "127.0.0.1",
		"username": "SYSDBA",
	})
	spec := Spec()

	indexesSQL := spec.SchemaSQL.Indexes(cfg, "AI_M_TEST", "ai-manager-330-dev", "ai_skill_ability_sync_record")

	// ALL_IND_COLUMNS 上带 TABLE_OWNER/TABLE_NAME，字典层可以直接过滤；
	// ALL_INDEXES 上的同名谓词在达梦上无法下推，必须避免让它驱动连接。
	driver := strings.Index(indexesSQL, "FROM ALL_IND_COLUMNS c JOIN ALL_INDEXES i")
	joined := strings.Index(indexesSQL, "FROM ALL_INDEXES i JOIN ALL_IND_COLUMNS")
	if driver < 0 || joined >= 0 {
		t.Fatalf("indexes SQL must drive from ALL_IND_COLUMNS, got %q", indexesSQL)
	}
	// 过滤条件必须落在驱动表（c = ALL_IND_COLUMNS）上。
	for _, want := range []string{
		"c.TABLE_NAME = 'ai_skill_ability_sync_record'",
		"c.TABLE_OWNER = 'ai-manager-330-dev'",
		"pk.OWNER = 'ai-manager-330-dev'",
		"pk.CONSTRAINT_TYPE = 'P'",
	} {
		if !strings.Contains(indexesSQL, want) {
			t.Fatalf("indexes SQL %q does not contain %q", indexesSQL, want)
		}
	}
	if got := strings.Count(indexesSQL, "LISTAGG"); got != 1 {
		t.Fatalf("indexes SQL should aggregate index columns once, found %d LISTAGG in %q", got, indexesSQL)
	}
	if !strings.Contains(indexesSQL, "ORDER BY i.INDEX_NAME") {
		t.Fatalf("indexes SQL %q is missing the index name ordering", indexesSQL)
	}

	// ALL_PROCEDURES 在达梦没有 DATA_TYPE 列：引用它会抛 -2207，整个“函数”节点加载失败。
	functionsSQL := spec.SchemaSQL.Functions(cfg, "AI_M_TEST", "ai-manager-330-dev")
	if strings.Contains(functionsSQL, "ALL_PROCEDURES") || strings.Contains(functionsSQL, "p.DATA_TYPE") {
		t.Fatalf("functions SQL must not touch ALL_PROCEDURES, got %q", functionsSQL)
	}
	if !strings.Contains(functionsSQL, "LEFT JOIN ALL_ARGUMENTS a") {
		t.Fatalf("functions SQL should read the return type from ALL_ARGUMENTS, got %q", functionsSQL)
	}
}

// 回归（issue #696）：混合大小写的 schema 展开后取不到表，且没有任何报错。
// 达梦大小写敏感实例（默认）里，用双引号创建的 schema/表在 ALL_* 字典视图中
// 按书写原样存储；旧实现把所有 owner/表名过滤条件折成大写，SQL 合法但命中
// 0 行，于是混合大小写的 schema 点开永远是空的，而全大写的 schema 恰好正常。
// schema/表名都是宿主从字典里取到后原样透传的，这里必须精确匹配字典原值。
func TestIdentifierFiltersKeepCatalogCase(t *testing.T) {
	cfg := ConfigFromWireNoError(t, map[string]any{
		"host":     "127.0.0.1",
		"username": "SYSDBA",
	})
	const (
		schemaName = "aiManagerDev"
		tableName  = "tUserProfile"
		viewName   = "vUserProfile"
	)

	spec := Spec()
	cases := map[string]string{
		"objects":        spec.SchemaSQL.Objects(cfg, "AI_M_TEST", schemaName, nil),
		"columns":        spec.SchemaSQL.Columns(cfg, "AI_M_TEST", schemaName, tableName),
		"indexes":        spec.SchemaSQL.Indexes(cfg, "AI_M_TEST", schemaName, tableName),
		"foreignKeys":    spec.SchemaSQL.ForeignKeys(cfg, "AI_M_TEST", schemaName, tableName),
		"views":          spec.SchemaSQL.Views(cfg, "AI_M_TEST", schemaName),
		"functions":      spec.SchemaSQL.Functions(cfg, "AI_M_TEST", schemaName),
		"viewDefinition": spec.SchemaSQL.ViewDefinition(cfg, "AI_M_TEST", schemaName, viewName),
		"dumpDDL":        spec.SchemaSQL.DumpDDL(cfg, "AI_M_TEST", schemaName, tableName),
	}
	for name, sql := range cases {
		if !strings.Contains(sql, schemaName) {
			t.Fatalf("%s SQL must filter on the catalog spelling %q, got %q", name, schemaName, sql)
		}
		if strings.Contains(sql, strings.ToUpper(schemaName)) {
			t.Fatalf("%s SQL folded the schema name to upper case, so mixed-case schemas resolve to no rows: %q", name, sql)
		}
	}
	for _, name := range []string{"columns", "indexes", "foreignKeys", "viewDefinition", "dumpDDL"} {
		sql := cases[name]
		want := tableName
		if name == "viewDefinition" {
			want = viewName
		}
		if !strings.Contains(sql, want) {
			t.Fatalf("%s SQL must filter on the catalog spelling %q, got %q", name, want, sql)
		}
		if strings.Contains(sql, strings.ToUpper(want)) {
			t.Fatalf("%s SQL folded %q to upper case: %q", name, want, sql)
		}
	}
}

// 回归：按字符声明的 VARCHAR(50 CHAR) 在达梦字典里记成 SCALE=7，回读必须带上
// ' CHAR' 单位，否则文字节/字符语义的列读成同一种，改别的列时会静默改写列定义（#697）。
func TestColumnsSQLProjectsLengthUnit(t *testing.T) {
	cfg := ConfigFromWireNoError(t, map[string]any{
		"host":     "127.0.0.1",
		"username": "SYSDBA",
	})
	sql := Spec().SchemaSQL.Columns(cfg, "AI_M_TEST", "ai-manager-330-dev", "t")
	for _, want := range []string{"c.CHAR_LENGTH", "c.SCALE = 7", "' CHAR'"} {
		if !strings.Contains(sql, want) {
			t.Fatalf("columns SQL %q does not contain %q", sql, want)
		}
	}
}
