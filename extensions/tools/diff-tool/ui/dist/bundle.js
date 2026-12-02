import { append, bindProp, component, cond, element, insert, prop, setup, text } from "nsh:rt";
import { Clipboard, mount, signal, token } from "nsh";

//#region \0nsh-app
setup(null, null, null, null, "{\"id\":\"com.navop.diff-tool\",\"name\":\"文本对比\",\"version\":\"0.1.0\",\"build\":1,\"development\":true}");

//#endregion
//#region ../../../../packages/extension-kit/src/format.ts
/** provider 抛出来的错误可能是 Error、字符串或 `{message}`；统一成一句话。 */
function errorMessage(error) {
	if (typeof error === "string") return error;
	if (error && typeof error === "object") {
		const message = error.message;
		if (typeof message === "string") return message;
	}
	return String(error);
}

//#endregion
//#region ../../../../packages/extension-kit/src/theme.ts
/** 语义色角色。取值是函数：token 是响应式的，每次重渲染取最新值。 */
const c = {
	/** 页面底色 */
	bg: () => token("background"),
	/** 卡片/面板底色 */
	panel: () => token("card"),
	/** 面板上的文字 */
	panelText: () => token("card-foreground"),
	/** 正文 */
	text: () => token("foreground"),
	/** 次要信息（版本号、时间、说明） */
	muted: () => token("muted-foreground"),
	/** 分割线、卡片描边 */
	line: () => token("border"),
	/** 强调色（选中的行、主按钮） */
	accent: () => token("primary"),
	accentText: () => token("primary-foreground"),
	/** 危险操作（删除、清理） */
	danger: () => token("destructive"),
	/** 行悬停/选中底色 */
	hover: () => token("muted"),
	/** 侧栏专用的一组（shadcn 的 sidebar token：侧栏底色比页面稍深一点） */
	sidebar: () => token("sidebar"),
	sidebarText: () => token("sidebar-foreground"),
	sidebarActive: () => token("sidebar-accent"),
	sidebarActiveText: () => token("sidebar-accent-foreground"),
	sidebarLine: () => token("sidebar-border"),
	/** 输入框描边（比分割线深一档） */
	field: () => token("input"),
	/** 图表色板，用于分类着色 */
	chart: (index) => token(`chart-${index % 5 + 1}`)
};
/** 圆角。 */
const r = {
	card: 10,
	control: 6,
	pill: 999,
	chip: 4
};
/** 排版。数字统一 tabular-nums，滚动时不抖。
*
* 用 getter 是必须的：对象字面量里的 `color: c.text()` 会在模块加载时
* 求值一次并冻住，用户切主题时页面不跟着变。写成 getter 之后每次读
* `t.meta` 都重新取 token，主题一变就重画。
*
* 尺子：桌面应用的正文比网页小一档（13 是上限），层级靠字重和灰度拉开，
* 不靠字号跳变 —— 一屏里同时出现 22 / 17 / 14 / 11 会像后台管理面板。
*/
const t = {
	/** 页面标题：14/600，和 macOS 侧栏标题一个量级 */
	get h1() {
		return {
			fontSize: 14,
			fontWeight: "600",
			color: c.text()
		};
	},
	/** 分区标题：12/600 */
	get h2() {
		return {
			fontSize: 12,
			fontWeight: "600",
			color: c.text()
		};
	},
	/** 正文 */
	get body() {
		return {
			fontSize: 12.5,
			color: c.text()
		};
	},
	/** 列表主行 */
	get row() {
		return {
			fontSize: 13,
			fontWeight: "500",
			color: c.text()
		};
	},
	/** 分区标签 / 指标名：10/600 宽字距，靠灰度退到背景里 */
	get label() {
		return {
			fontSize: 10,
			fontWeight: "600",
			color: c.muted(),
			letterSpacing: .6
		};
	},
	/** 次要信息（时间、说明、计数） */
	get meta() {
		return {
			fontSize: 11,
			color: c.muted()
		};
	},
	/** 等宽数字：ID、端口、路径。正文色，保证别的扩展里当主内容用时不吃亏 */
	get mono() {
		return {
			fontSize: 11.5,
			color: c.text(),
			fontVariant: ["tabular-nums"]
		};
	},
	/** 等宽 + 退一档灰度：只作辅助信息（短 ID、镜像、路径、IP） */
	get monoDim() {
		return {
			fontSize: 11,
			color: c.muted(),
			fontVariant: ["tabular-nums"]
		};
	}
};

//#endregion
//#region ../../../../packages/extension-kit/src/ui.tsx
/** 取值：accessor 就调用，普通值原样返回。只在 JSX 表达式里调用。 */
const pick = (value) => typeof value === "function" ? value() : value;
const toneColor = (tone) => {
	switch (tone) {
		case "ok": return c.chart(1);
		case "warn": return c.chart(4);
		case "danger": return c.danger();
		case "info": return c.chart(0);
		default: return c.muted();
	}
};
const buttonFill = (tone) => tone === "primary" ? c.accent() : "transparent";
const buttonBorder = (tone) => tone === "primary" ? c.accent() : tone === "danger" ? c.danger() : c.line();
const buttonLabel = (tone, disabled) => disabled ? c.muted() : tone === "primary" ? c.accentText() : tone === "danger" ? c.danger() : c.text();
/** 纵向堆叠；`scroll` 打开纵向滚动（页面根节点用）。 */
function Stack(props) {
	return cond(() => pick(props.scroll ?? false), () => (() => {
		const __nsh_hv1 = element("scroll");
		prop(__nsh_hv1, "style", {
			flex: 1,
			minHeight: 0
		});
		const __nsh_hv2 = element("view");
		bindProp(__nsh_hv2, "style", () => ({
			display: "flex",
			flexDirection: "column",
			gap: props.gap ?? 12,
			...props.padding === void 0 ? {} : { padding: props.padding },
			flex: 1,
			minHeight: 0,
			...props.style
		}));
		insert(__nsh_hv2, () => props.children);
		append(__nsh_hv1, __nsh_hv2);
		return __nsh_hv1;
	})(), () => (() => {
		const __nsh_hv0 = element("view");
		bindProp(__nsh_hv0, "style", () => ({
			display: "flex",
			flexDirection: "column",
			gap: props.gap ?? 12,
			...props.padding === void 0 ? {} : { padding: props.padding },
			...props.style
		}));
		insert(__nsh_hv0, () => props.children);
		return __nsh_hv0;
	})());
}
/** 横向排列，垂直居中。 */
function Row(props) {
	return (() => {
		const __nsh_hv3 = element("view");
		bindProp(__nsh_hv3, "style", () => ({
			display: "flex",
			flexDirection: "row",
			alignItems: props.align ?? "center",
			flexWrap: props.wrap ? "wrap" : "nowrap",
			gap: props.gap ?? 8,
			...props.grow ? {
				flex: 1,
				minWidth: 0
			} : {},
			...props.style
		}));
		insert(__nsh_hv3, () => props.children);
		return __nsh_hv3;
	})();
}
/** 状态胶囊：底色填充，不描边（描边胶囊一多就成"盒子汤"）。 */
function Badge(props) {
	return (() => {
		const __nsh_hv9 = element("view");
		bindProp(__nsh_hv9, "style", () => ({
			height: 18,
			paddingHorizontal: 7,
			borderRadius: r.pill,
			backgroundColor: c.hover(),
			display: "flex",
			flexDirection: "row",
			alignItems: "center",
			gap: 4
		}));
		const __nsh_hv10 = element("text");
		bindProp(__nsh_hv10, "style", () => ({
			fontSize: 10.5,
			fontWeight: "600",
			color: pick(props.tone ?? "neutral") === "neutral" ? c.muted() : toneColor(pick(props.tone ?? "neutral"))
		}));
		insert(__nsh_hv10, () => props.text);
		append(__nsh_hv9, __nsh_hv10);
		insert(__nsh_hv9, () => props.dot ? component(Dot, { get color() {
			return toneColor(pick(props.tone ?? "neutral"));
		} }) : null, __nsh_hv10);
		return __nsh_hv9;
	})();
}
/** 小圆点：状态色。 */
function Dot(props) {
	return (() => {
		const __nsh_hv11 = element("view");
		bindProp(__nsh_hv11, "style", () => ({
			width: props.size ?? 6,
			height: props.size ?? 6,
			flexShrink: 0,
			borderRadius: 999,
			backgroundColor: pick(props.color)
		}));
		return __nsh_hv11;
	})();
}
/** 按钮：三种语气，外观自己画（nsh/base 的 Button 只管无障碍语义）。 */
function Button(props) {
	return (() => {
		const __nsh_hv12 = element("view");
		bindProp(__nsh_hv12, "onPress", () => pick(props.disabled ?? false) ? void 0 : props.onPress);
		prop(__nsh_hv12, "role", "button");
		bindProp(__nsh_hv12, "accessibilityLabel", () => props.label);
		bindProp(__nsh_hv12, "hoverStyle", () => pick(props.tone ?? "ghost") === "primary" ? void 0 : { backgroundColor: pick(props.disabled ?? false) ? "transparent" : c.hover() });
		bindProp(__nsh_hv12, "style", () => ({
			height: props.small ? 22 : 26,
			paddingHorizontal: props.small ? 8 : 11,
			borderRadius: r.control,
			borderWidth: pick(props.tone ?? "ghost") === "ghost" ? 0 : 1,
			borderColor: buttonBorder(pick(props.tone ?? "ghost")),
			backgroundColor: buttonFill(pick(props.tone ?? "ghost")),
			opacity: pick(props.disabled ?? false) ? .45 : 1,
			display: "flex",
			flexDirection: "row",
			alignItems: "center",
			justifyContent: "center",
			cursor: "default"
		}));
		const __nsh_hv13 = element("text");
		bindProp(__nsh_hv13, "style", () => ({
			fontSize: 12,
			fontWeight: "500",
			color: buttonLabel(pick(props.tone ?? "ghost"), pick(props.disabled ?? false))
		}));
		insert(__nsh_hv13, () => props.label);
		append(__nsh_hv12, __nsh_hv13);
		return __nsh_hv12;
	})();
}
/** 空状态：一句解释 + 可选的下一步提示。 */
function Empty(props) {
	return (() => {
		const __nsh_hv25 = element("view");
		prop(__nsh_hv25, "style", {
			flex: 1,
			display: "flex",
			flexDirection: "column",
			alignItems: "center",
			justifyContent: "center",
			gap: 6,
			padding: 24
		});
		const __nsh_hv26 = element("text");
		bindProp(__nsh_hv26, "style", () => ({
			fontSize: 13,
			fontWeight: "500",
			color: c.text()
		}));
		insert(__nsh_hv26, () => props.title);
		append(__nsh_hv25, __nsh_hv26);
		insert(__nsh_hv25, [() => props.hint === void 0 ? null : (() => {
			const __nsh_hv27 = element("text");
			bindProp(__nsh_hv27, "style", () => ({
				fontSize: 11.5,
				color: c.muted(),
				textAlign: "center",
				maxWidth: 320
			}));
			insert(__nsh_hv27, () => props.hint);
			return __nsh_hv27;
		})(), () => props.action]);
		return __nsh_hv25;
	})();
}
/** 分段控件：一组互斥的小选项（全部/运行中/已停止）。 */
function Segmented(props) {
	const small = props.size === "small";
	return component(Row, {
		gap: 2,
		get style() {
			return {
				padding: 2,
				borderRadius: r.control,
				backgroundColor: c.hover(),
				flexShrink: 0,
				alignSelf: "flex-start"
			};
		},
		get children() {
			return props.options.map((option) => (() => {
				const __nsh_hv51 = element("view");
				prop(__nsh_hv51, "role", "button");
				prop(__nsh_hv51, "onPress", () => props.onChange(option.value));
				bindProp(__nsh_hv51, "accessibilityLabel", () => option.testLabel ?? option.label);
				bindProp(__nsh_hv51, "accessibilityState", () => ({ selected: pick(props.value) === option.value }));
				bindProp(__nsh_hv51, "hoverStyle", () => ({ backgroundColor: pick(props.value) === option.value ? c.panel() : c.field() }));
				bindProp(__nsh_hv51, "style", () => ({
					height: small ? 20 : 22,
					paddingHorizontal: small ? 7 : 9,
					alignItems: "center",
					justifyContent: "center",
					borderRadius: r.chip,
					cursor: "default",
					backgroundColor: pick(props.value) === option.value ? c.panel() : "transparent",
					boxShadow: pick(props.value) === option.value ? "0 1px 2px rgba(0,0,0,0.10), 0 0 0 1px rgba(0,0,0,0.06)" : void 0
				}));
				const __nsh_hv52 = element("text");
				bindProp(__nsh_hv52, "style", () => ({
					fontSize: small ? 10.5 : 11,
					fontWeight: pick(props.value) === option.value ? "600" : "400",
					color: pick(props.value) === option.value ? c.text() : c.muted()
				}));
				insert(__nsh_hv52, () => option.label);
				append(__nsh_hv51, __nsh_hv52);
				return __nsh_hv51;
			})());
		}
	});
}
/** 一行提示（操作结果/错误），`tone` 决定颜色。 */
function Notice(props) {
	return (() => {
		const __nsh_hv72 = element("text");
		bindProp(__nsh_hv72, "style", () => ({
			fontSize: 11.5,
			color: props.tone === void 0 ? c.muted() : toneColor(pick(props.tone))
		}));
		insert(__nsh_hv72, () => props.message);
		return __nsh_hv72;
	})();
}

//#endregion
//#region pages/text-diff/diff.ts
const MAX_TOTAL_LINES = 4e3;
const MAX_DIFF_CELLS = 4e6;
/** 去掉共享前后缀，让修改块逐对比较；不相邻的新旧行不会被误配。 */
function highlightLinePair(before, after) {
	let prefix = 0;
	const max = Math.min(before.length, after.length);
	while (prefix < max && before[prefix] === after[prefix]) prefix += 1;
	let suffix = 0;
	while (suffix < max - prefix && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix += 1;
	return {
		removed: before.length > prefix + suffix ? [{
			start: prefix,
			end: before.length - suffix
		}] : [],
		added: after.length > prefix + suffix ? [{
			start: prefix,
			end: after.length - suffix
		}] : []
	};
}
/** 空字符串是零行；末尾换行是行终止符，不额外制造一条空行。 */
function splitLines(text) {
	if (text.length === 0) return [];
	const lines = text.split(/\r\n?|\n/);
	if (/(?:\r\n?|\n)$/.test(text)) lines.pop();
	return lines;
}
function sourceLines(text, ignoreBlankLines) {
	const lines = splitLines(text);
	const result = [];
	for (let index = 0; index < lines.length; index += 1) {
		const value = lines[index];
		if (ignoreBlankLines && value.trim().length === 0) continue;
		result.push({
			text: value,
			number: index + 1
		});
	}
	return result;
}
function comparisonKey(text, options) {
	const trimmed = options.ignoreWhitespace ? text.trim() : text;
	return options.ignoreCase ? trimmed.toLowerCase() : trimmed;
}
/**
* 稳定的逐行 LCS。矩阵使用 Uint32Array，且总单元数受限，不会随输入无界增长。
* 两个方向的 LCS 等长时固定先删除左行，保证相同输入总得到相同结果。
*/
function diffTexts(leftText, rightText, options) {
	const totalLines = splitLines(leftText).length + splitLines(rightText).length;
	if (totalLines > 4e3) throw new Error(`文本总行数 ${totalLines} 超过上限 ${MAX_TOTAL_LINES}，请减少输入或分批对比。`);
	const left = sourceLines(leftText, options.ignoreBlankLines);
	const right = sourceLines(rightText, options.ignoreBlankLines);
	const leftKeys = left.map((line) => comparisonKey(line.text, options));
	const rightKeys = right.map((line) => comparisonKey(line.text, options));
	const stride = right.length + 1;
	const cells = (left.length + 1) * stride;
	if (cells > 4e6) throw new Error(`比较单元数 ${cells} 超过上限 ${MAX_DIFF_CELLS}，请减少输入行数或分批对比。`);
	const table = new Uint32Array(cells);
	for (let i = left.length - 1; i >= 0; i -= 1) for (let j = right.length - 1; j >= 0; j -= 1) {
		const at = i * stride + j;
		table[at] = leftKeys[i] === rightKeys[j] ? table[(i + 1) * stride + j + 1] + 1 : Math.max(table[(i + 1) * stride + j], table[i * stride + j + 1]);
	}
	const rows = [];
	let i = 0;
	let j = 0;
	while (i < left.length && j < right.length) if (leftKeys[i] === rightKeys[j]) {
		rows.push({
			kind: "same",
			left: left[i].text,
			right: right[j].text,
			leftNumber: left[i].number,
			rightNumber: right[j].number
		});
		i += 1;
		j += 1;
	} else if (table[(i + 1) * stride + j] >= table[i * stride + j + 1]) {
		rows.push({
			kind: "delete",
			left: left[i].text,
			right: null,
			leftNumber: left[i].number,
			rightNumber: null
		});
		i += 1;
	} else {
		rows.push({
			kind: "add",
			left: null,
			right: right[j].text,
			leftNumber: null,
			rightNumber: right[j].number
		});
		j += 1;
	}
	while (i < left.length) {
		rows.push({
			kind: "delete",
			left: left[i].text,
			right: null,
			leftNumber: left[i].number,
			rightNumber: null
		});
		i += 1;
	}
	while (j < right.length) {
		rows.push({
			kind: "add",
			left: null,
			right: right[j].text,
			leftNumber: null,
			rightNumber: right[j].number
		});
		j += 1;
	}
	const stats = {
		added: 0,
		deleted: 0,
		same: 0
	};
	for (const row of rows) if (row.kind === "add") stats.added += 1;
	else if (row.kind === "delete") stats.deleted += 1;
	else stats.same += 1;
	return {
		rows,
		stats
	};
}
/** 将没有相同行隔开的删除/新增组成一个变更块，再逐对放在同一视觉行。 */
function toSideBySideRows(rows) {
	const output = [];
	let deleted = [];
	let added = [];
	function flushChanges() {
		const count = Math.max(deleted.length, added.length);
		for (let index = 0; index < count; index += 1) {
			const left = deleted[index];
			const right = added[index];
			output.push({
				left: left === void 0 ? null : {
					kind: "delete",
					text: left.left,
					number: left.leftNumber
				},
				right: right === void 0 ? null : {
					kind: "add",
					text: right.right,
					number: right.rightNumber
				},
				...left !== void 0 && right !== void 0 ? { highlight: highlightLinePair(left.left, right.right) } : {}
			});
		}
		deleted = [];
		added = [];
	}
	for (const row of rows) if (row.kind === "delete") deleted.push(row);
	else if (row.kind === "add") added.push(row);
	else {
		flushChanges();
		output.push({
			left: {
				kind: "same",
				text: row.left,
				number: row.leftNumber
			},
			right: {
				kind: "same",
				text: row.right,
				number: row.rightNumber
			}
		});
	}
	flushChanges();
	return output;
}
/** 标准 unified diff；没有变更时返回空字符串。计数始终显式写出，便于复制与测试。 */
function createUnifiedPatch(rows, contextLines = 3) {
	const changes = [];
	const prefixLeft = new Uint32Array(rows.length + 1);
	const prefixRight = new Uint32Array(rows.length + 1);
	for (let index = 0; index < rows.length; index += 1) {
		const row = rows[index];
		prefixLeft[index + 1] = prefixLeft[index] + (row.kind === "add" ? 0 : 1);
		prefixRight[index + 1] = prefixRight[index] + (row.kind === "delete" ? 0 : 1);
		if (row.kind !== "same") changes.push(index);
	}
	if (changes.length === 0) return "";
	const context = Number.isFinite(contextLines) ? Math.max(0, Math.floor(contextLines)) : 3;
	const ranges = [];
	for (const change of changes) {
		const start = Math.max(0, change - context);
		const end = Math.min(rows.length, change + context + 1);
		const previous = ranges[ranges.length - 1];
		if (previous !== void 0 && start <= previous[1]) previous[1] = Math.max(previous[1], end);
		else ranges.push([start, end]);
	}
	let patch = "--- 左侧文本\n+++ 右侧文本\n";
	for (const [start, end] of ranges) {
		const leftBefore = prefixLeft[start];
		const rightBefore = prefixRight[start];
		const leftCount = prefixLeft[end] - leftBefore;
		const rightCount = prefixRight[end] - rightBefore;
		const leftStart = leftCount === 0 ? leftBefore : leftBefore + 1;
		const rightStart = rightCount === 0 ? rightBefore : rightBefore + 1;
		patch += `@@ -${leftStart},${leftCount} +${rightStart},${rightCount} @@\n`;
		for (let index = start; index < end; index += 1) {
			const row = rows[index];
			if (row.kind === "same") patch += ` ${row.left}\n`;
			else if (row.kind === "delete") patch += `-${row.left}\n`;
			else patch += `+${row.right}\n`;
		}
	}
	return patch;
}

//#endregion
//#region pages/text-diff/App.tsx
function lineCount(text) {
	return text.length === 0 ? 0 : text.split(/\r\n?|\n/).length;
}
/** 仅影响展示：相同行折叠成分隔条，不改变统计和复制的 Patch。 */
function collapseUnchanged(rows, isSame, changesOnly) {
	if (!changesOnly) return rows.map((row) => ({
		type: "row",
		row
	}));
	const output = [];
	let hidden = 0;
	for (const row of rows) {
		if (isSame(row)) {
			hidden += 1;
			continue;
		}
		if (hidden > 0) output.push({
			type: "gap",
			count: hidden
		});
		hidden = 0;
		output.push({
			type: "row",
			row
		});
	}
	if (hidden > 0) output.push({
		type: "gap",
		count: hidden
	});
	return output;
}
function Toggle(props) {
	return (() => {
		const __nsh_hv0 = element("view");
		prop(__nsh_hv0, "role", "switch");
		bindProp(__nsh_hv0, "accessibilityLabel", () => props.label);
		bindProp(__nsh_hv0, "accessibilityState", () => ({
			checked: props.value,
			disabled: props.disabled === true
		}));
		bindProp(__nsh_hv0, "onPress", () => props.disabled === true ? void 0 : props.onChange);
		bindProp(__nsh_hv0, "hoverStyle", () => ({ backgroundColor: props.disabled === true ? "transparent" : c.hover() }));
		bindProp(__nsh_hv0, "style", () => ({
			flexDirection: "row",
			alignItems: "center",
			gap: 6,
			paddingHorizontal: 6,
			paddingVertical: 4,
			borderRadius: r.control,
			opacity: props.disabled === true ? .45 : 1
		}));
		const __nsh_hv1 = element("view");
		bindProp(__nsh_hv1, "style", () => ({
			width: 28,
			height: 16,
			padding: 2,
			borderRadius: r.pill,
			backgroundColor: props.value ? c.accent() : c.hover(),
			borderWidth: props.value ? 0 : 1,
			borderColor: c.line(),
			justifyContent: "center"
		}));
		const __nsh_hv2 = element("view");
		bindProp(__nsh_hv2, "style", () => ({
			width: 10,
			height: 10,
			borderRadius: r.pill,
			alignSelf: props.value ? "flex-end" : "flex-start",
			backgroundColor: props.value ? c.accentText() : c.muted()
		}));
		append(__nsh_hv1, __nsh_hv2);
		const __nsh_hv3 = element("text");
		bindProp(__nsh_hv3, "style", () => ({
			fontSize: 11.5,
			color: props.value ? c.text() : c.muted(),
			numberOfLines: 1
		}));
		insert(__nsh_hv3, () => props.label);
		append(__nsh_hv0, __nsh_hv1);
		append(__nsh_hv0, __nsh_hv3);
		return __nsh_hv0;
	})();
}
function SourceEditor(props) {
	return (() => {
		const __nsh_hv4 = element("view");
		prop(__nsh_hv4, "style", {
			flex: 1,
			flexBasis: 320,
			minWidth: 280,
			minHeight: 320,
			display: "flex",
			flexDirection: "column",
			gap: 8
		});
		const __nsh_hv7 = element("view");
		bindProp(__nsh_hv7, "style", () => ({
			flex: 1,
			minHeight: 300,
			paddingHorizontal: 12,
			paddingVertical: 10,
			borderRadius: r.control,
			borderWidth: 1,
			borderColor: c.field(),
			backgroundColor: c.panel()
		}));
		const __nsh_hv8 = element("input");
		bindProp(__nsh_hv8, "testID", () => props.testID);
		bindProp(__nsh_hv8, "accessibilityLabel", () => `${props.title}输入`);
		bindProp(__nsh_hv8, "value", () => props.read());
		bindProp(__nsh_hv8, "placeholder", () => props.placeholder);
		prop(__nsh_hv8, "multiline", true);
		prop(__nsh_hv8, "onChange", (event) => props.write(typeof event === "string" ? event : event.value));
		prop(__nsh_hv8, "style", {
			flex: 1,
			minHeight: 278,
			fontSize: 12.5,
			lineHeight: 20,
			paddingHorizontal: 0,
			borderWidth: 0,
			backgroundColor: "transparent"
		});
		append(__nsh_hv7, __nsh_hv8);
		append(__nsh_hv4, __nsh_hv7);
		insert(__nsh_hv4, component(Row, {
			gap: 8,
			style: { minHeight: 22 },
			get children() {
				return [(() => {
					const __nsh_hv5 = element("text");
					bindProp(__nsh_hv5, "style", () => ({
						...t.h2,
						numberOfLines: 1
					}));
					insert(__nsh_hv5, () => props.title);
					return __nsh_hv5;
				})(), (() => {
					const __nsh_hv6 = element("text");
					bindProp(__nsh_hv6, "style", () => ({
						...t.meta,
						fontVariant: ["tabular-nums"],
						numberOfLines: 1
					}));
					insert(__nsh_hv6, () => `${lineCount(props.read())} 行 · ${props.read().length} 字符`);
					return __nsh_hv6;
				})()];
			}
		}), __nsh_hv7);
		return __nsh_hv4;
	})();
}
function changeColor(kind) {
	return kind === "delete" ? c.danger() : kind === "add" ? c.chart(1) : c.muted();
}
function CodeText(props) {
	const emphasized = props.kind === "add" || props.kind === "delete";
	const strong = props.kind === "add" ? "rgba(46, 160, 67, 0.38)" : "rgba(248, 81, 73, 0.38)";
	const ranges = [...props.ranges ?? []].sort((left, right) => left.start - right.start);
	const segments = [];
	let cursor = 0;
	for (const range of ranges) {
		const start = Math.max(cursor, Math.min(props.text.length, range.start));
		const end = Math.max(start, Math.min(props.text.length, range.end));
		if (start > cursor) segments.push({
			text: props.text.slice(cursor, start),
			changed: false
		});
		if (end > start) segments.push({
			text: props.text.slice(start, end),
			changed: true
		});
		cursor = end;
	}
	if (cursor < props.text.length || segments.length === 0) segments.push({
		text: props.text.slice(cursor),
		changed: false
	});
	return (() => {
		const __nsh_hv9 = element("text");
		bindProp(__nsh_hv9, "testID", () => props.testID);
		bindProp(__nsh_hv9, "style", () => ({
			...t.mono,
			flex: 1,
			minWidth: 0,
			lineHeight: 22,
			userSelect: "text",
			color: c.text()
		}));
		insert(__nsh_hv9, () => segments.map((segment) => (() => {
			const __nsh_hv10 = element("text");
			bindProp(__nsh_hv10, "style", () => ({
				color: props.kind === "hunk" ? c.accent() : emphasized ? changeColor(props.kind) : c.text(),
				backgroundColor: segment.changed ? strong : void 0,
				borderRadius: segment.changed ? 2 : 0
			}));
			insert(__nsh_hv10, () => segment.text || "（空行）");
			return __nsh_hv10;
		})()));
		return __nsh_hv9;
	})();
}
function SplitCell(props) {
	return component(Row, {
		gap: 5,
		align: "flex-start",
		get style() {
			return {
				flex: 1,
				minWidth: 0,
				minHeight: 28,
				paddingVertical: 4,
				paddingHorizontal: 7,
				borderLeftWidth: 0,
				borderLeftColor: "transparent",
				backgroundColor: props.cell === null || props.cell.kind === "same" ? "transparent" : props.cell.kind === "delete" ? "rgba(248, 81, 73, 0.14)" : "rgba(46, 160, 67, 0.14)"
			};
		},
		get children() {
			return [
				(() => {
					const __nsh_hv11 = element("text");
					bindProp(__nsh_hv11, "style", () => ({
						...t.monoDim,
						width: 34,
						flexShrink: 0,
						textAlign: "right",
						lineHeight: 19,
						color: props.cell === null ? c.muted() : changeColor(props.cell.kind),
						numberOfLines: 1
					}));
					insert(__nsh_hv11, () => props.cell === null ? "" : String(props.cell.number));
					return __nsh_hv11;
				})(),
				(() => {
					const __nsh_hv12 = element("text");
					bindProp(__nsh_hv12, "style", () => ({
						...t.mono,
						width: 12,
						flexShrink: 0,
						lineHeight: 19,
						color: props.cell === null ? c.muted() : changeColor(props.cell.kind),
						numberOfLines: 1
					}));
					insert(__nsh_hv12, () => props.cell?.kind === "delete" ? "−" : props.cell?.kind === "add" ? "+" : " ");
					return __nsh_hv12;
				})(),
				(() => {
					const __nsh_hv13 = element("text");
					bindProp(__nsh_hv13, "style", () => ({
						...t.mono,
						width: 12,
						flexShrink: 0,
						color: props.cell === null ? "transparent" : changeColor(props.cell.kind),
						fontWeight: "600"
					}));
					insert(__nsh_hv13, () => props.cell?.kind === "delete" ? "-" : props.cell?.kind === "add" ? "+" : " ");
					return __nsh_hv13;
				})(),
				() => props.cell === null ? (() => {
					const __nsh_hv14 = element("view");
					prop(__nsh_hv14, "style", { flex: 1 });
					return __nsh_hv14;
				})() : component(CodeText, {
					get text() {
						return props.cell.text;
					},
					get kind() {
						return props.cell.kind;
					},
					get ranges() {
						return props.ranges;
					},
					get testID() {
						return `diff-${props.side}-${props.cell.number}`;
					}
				})
			];
		}
	});
}
function SplitLine(props) {
	return component(Row, {
		gap: 0,
		align: "stretch",
		get style() {
			return {
				borderBottomWidth: 1,
				borderBottomColor: c.line()
			};
		},
		get children() {
			return [
				component(SplitCell, {
					get cell() {
						return props.row.left;
					},
					side: "left",
					get ranges() {
						return props.row.highlight?.removed;
					}
				}),
				(() => {
					const __nsh_hv15 = element("view");
					bindProp(__nsh_hv15, "style", () => ({
						width: 1,
						backgroundColor: c.line(),
						alignSelf: "stretch"
					}));
					return __nsh_hv15;
				})(),
				component(SplitCell, {
					get cell() {
						return props.row.right;
					},
					side: "right",
					get ranges() {
						return props.row.highlight?.added;
					}
				})
			];
		}
	});
}
function UnifiedLine(props) {
	const kind = props.row.kind;
	const text = kind === "add" ? props.row.right : props.row.left;
	return component(Row, {
		gap: 5,
		align: "flex-start",
		get style() {
			return {
				minHeight: 28,
				paddingVertical: 4,
				paddingHorizontal: 8,
				borderLeftWidth: 0,
				borderLeftColor: "transparent",
				borderBottomWidth: 1,
				borderBottomColor: c.line(),
				backgroundColor: kind === "same" ? "transparent" : kind === "delete" ? "rgba(248, 81, 73, 0.14)" : kind === "add" ? "rgba(46, 160, 67, 0.14)" : "rgba(59, 130, 246, 0.12)"
			};
		},
		get children() {
			return [
				(() => {
					const __nsh_hv16 = element("text");
					bindProp(__nsh_hv16, "style", () => ({
						...t.monoDim,
						width: 38,
						flexShrink: 0,
						textAlign: "right",
						lineHeight: 19,
						numberOfLines: 1
					}));
					insert(__nsh_hv16, () => props.row.leftNumber === null ? "" : String(props.row.leftNumber));
					return __nsh_hv16;
				})(),
				(() => {
					const __nsh_hv17 = element("text");
					bindProp(__nsh_hv17, "style", () => ({
						...t.monoDim,
						width: 38,
						flexShrink: 0,
						textAlign: "right",
						lineHeight: 19,
						numberOfLines: 1
					}));
					insert(__nsh_hv17, () => props.row.rightNumber === null ? "" : String(props.row.rightNumber));
					return __nsh_hv17;
				})(),
				(() => {
					const __nsh_hv18 = element("text");
					bindProp(__nsh_hv18, "style", () => ({
						...t.mono,
						width: 14,
						flexShrink: 0,
						lineHeight: 19,
						color: changeColor(kind),
						numberOfLines: 1
					}));
					insert(__nsh_hv18, kind === "delete" ? "-" : kind === "add" ? "+" : " ");
					return __nsh_hv18;
				})(),
				component(CodeText, {
					text: text ?? "",
					kind,
					get ranges() {
						return kind === "delete" ? props.paired?.removed : props.paired?.added;
					}
				})
			];
		}
	});
}
function HiddenLines(props) {
	return component(Row, {
		get style() {
			return {
				minHeight: 26,
				justifyContent: "center",
				paddingVertical: 5,
				borderBottomWidth: 1,
				borderBottomColor: c.line(),
				backgroundColor: c.panel()
			};
		},
		get children() {
			return (() => {
				const __nsh_hv19 = element("text");
				bindProp(__nsh_hv19, "style", () => ({
					...t.meta,
					fontSize: 10.5,
					numberOfLines: 1
				}));
				insert(__nsh_hv19, () => `⋯ 隐藏 ${props.count} 行相同内容 ⋯`);
				return __nsh_hv19;
			})();
		}
	});
}
function ResultHeader(props) {
	return component(Row, {
		gap: 0,
		get style() {
			return {
				minHeight: 32,
				paddingHorizontal: 8,
				borderBottomWidth: 1,
				borderBottomColor: c.line(),
				backgroundColor: c.hover()
			};
		},
		get children() {
			return props.mode === "split" ? [(() => {
				const __nsh_hv20 = element("text");
				bindProp(__nsh_hv20, "style", () => ({
					...t.label,
					flex: 1,
					numberOfLines: 1
				}));
				const __nsh_hv21 = text("原文 · 左侧");
				append(__nsh_hv20, __nsh_hv21);
				return __nsh_hv20;
			})(), (() => {
				const __nsh_hv22 = element("text");
				bindProp(__nsh_hv22, "style", () => ({
					...t.label,
					flex: 1,
					numberOfLines: 1
				}));
				const __nsh_hv23 = text("新文本 · 右侧");
				append(__nsh_hv22, __nsh_hv23);
				return __nsh_hv22;
			})()] : component(Row, {
				gap: 5,
				style: { flex: 1 },
				get children() {
					return [
						(() => {
							const __nsh_hv24 = element("text");
							bindProp(__nsh_hv24, "style", () => ({
								...t.label,
								width: 38,
								textAlign: "right",
								numberOfLines: 1
							}));
							const __nsh_hv25 = text("左");
							append(__nsh_hv24, __nsh_hv25);
							return __nsh_hv24;
						})(),
						(() => {
							const __nsh_hv26 = element("text");
							bindProp(__nsh_hv26, "style", () => ({
								...t.label,
								width: 38,
								textAlign: "right",
								numberOfLines: 1
							}));
							const __nsh_hv27 = text("右");
							append(__nsh_hv26, __nsh_hv27);
							return __nsh_hv26;
						})(),
						(() => {
							const __nsh_hv28 = element("text");
							bindProp(__nsh_hv28, "style", () => ({
								...t.label,
								marginLeft: 19,
								numberOfLines: 1
							}));
							const __nsh_hv29 = text("统一视图");
							append(__nsh_hv28, __nsh_hv29);
							return __nsh_hv28;
						})()
					];
				}
			});
		}
	});
}
function TextDiff() {
	const left = signal("");
	const right = signal("");
	const screen = signal("edit");
	const mode = signal("split");
	const changesOnly = signal(false);
	const ignoreWhitespace = signal(false);
	const ignoreBlankLines = signal(false);
	const ignoreCase = signal(false);
	const result = signal(null);
	const error = signal(null);
	const notice = signal(null);
	function options() {
		return {
			ignoreWhitespace: ignoreWhitespace(),
			ignoreBlankLines: ignoreBlankLines(),
			ignoreCase: ignoreCase()
		};
	}
	function clearMessages() {
		error.set(null);
		notice.set(null);
	}
	function writeSide(target, value) {
		target(value);
		result.set(null);
		clearMessages();
	}
	function compare() {
		try {
			result.set(diffTexts(left(), right(), options()));
			changesOnly.set(false);
			error.set(null);
			notice.set(null);
			screen.set("result");
		} catch (failure) {
			result.set(null);
			error.set(`无法对比：${errorMessage(failure)}`);
			notice.set(null);
			screen.set("edit");
		}
	}
	function swap() {
		const previousLeft = left();
		left.set(right());
		right.set(previousLeft);
		clearMessages();
		if (screen() === "result") compare();
		else result.set(null);
	}
	function clear() {
		left.set("");
		right.set("");
		result.set(null);
		changesOnly.set(false);
		clearMessages();
		screen.set("edit");
	}
	async function copyPatch() {
		const current = result();
		if (current === null) return;
		try {
			const patch = createUnifiedPatch(current.rows, 3);
			if (patch.length === 0) return;
			await Clipboard.writeText(patch);
			notice.set("已复制 Unified Patch（包含 3 行上下文）。");
			error.set(null);
		} catch (failure) {
			error.set(`复制失败：${errorMessage(failure)}`);
			notice.set(null);
		}
	}
	function splitRows(current) {
		return collapseUnchanged(toSideBySideRows(current.rows), (row) => row.left?.kind === "same", changesOnly());
	}
	function unifiedRows(current) {
		return collapseUnchanged(current.rows, (row) => row.kind === "same", changesOnly());
	}
	function resultBody() {
		const current = result();
		if (current === null) return component(Empty, {
			title: "结果已失效",
			hint: "返回编辑后重新对比。",
			get action() {
				return component(Button, {
					label: "返回编辑",
					onPress: () => screen.set("edit")
				});
			}
		});
		if (current.stats.added === 0 && current.stats.deleted === 0) return component(Empty, {
			title: "两份文本一致",
			hint: "当前匹配规则下没有逐行差异。可返回编辑，调整文本或忽略选项后重新对比。",
			get action() {
				return component(Button, {
					label: "返回编辑",
					onPress: () => screen.set("edit")
				});
			}
		});
		return (() => {
			const __nsh_hv30 = element("view");
			bindProp(__nsh_hv30, "style", () => ({
				flex: 1,
				minHeight: 240,
				borderWidth: 1,
				borderColor: c.line(),
				borderRadius: r.control,
				backgroundColor: c.panel(),
				overflow: "hidden"
			}));
			insert(__nsh_hv30, [component(ResultHeader, { get mode() {
				return mode();
			} }), component(Stack, {
				scroll: true,
				padding: 0,
				gap: 0,
				style: {
					flex: 1,
					minHeight: 0
				},
				get children() {
					return mode() === "split" ? splitRows(current).map((entry) => entry.type === "gap" ? component(HiddenLines, { get count() {
						return entry.count;
					} }) : component(SplitLine, { get row() {
						return entry.row;
					} })) : unifiedRows(current).map((entry) => entry.type === "gap" ? component(HiddenLines, { get count() {
						return entry.count;
					} }) : component(UnifiedLine, { get row() {
						return entry.row;
					} }));
				}
			})]);
			return __nsh_hv30;
		})();
	}
	return (() => {
		const __nsh_hv31 = element("view");
		bindProp(__nsh_hv31, "style", () => ({
			flex: 1,
			minWidth: 0,
			minHeight: 0,
			backgroundColor: c.bg()
		}));
		const __nsh_hv32 = element("view");
		bindProp(__nsh_hv32, "style", () => ({
			flexShrink: 0,
			paddingHorizontal: 16,
			paddingVertical: 12,
			gap: 10,
			borderBottomWidth: 1,
			borderBottomColor: c.line(),
			backgroundColor: c.panel()
		}));
		insert(__nsh_hv32, [component(Row, {
			wrap: true,
			gap: 10,
			style: { justifyContent: "space-between" },
			get children() {
				return [component(Row, {
					gap: 8,
					style: { minHeight: 26 },
					get children() {
						return [
							(() => {
								const __nsh_hv33 = element("text");
								bindProp(__nsh_hv33, "style", () => ({
									...t.h1,
									numberOfLines: 1
								}));
								const __nsh_hv34 = text("文本对比");
								append(__nsh_hv33, __nsh_hv34);
								return __nsh_hv33;
							})(),
							component(Badge, {
								text: "本地计算",
								tone: "ok"
							}),
							() => {
								const current = result();
								if (screen() !== "result" || current === null) return null;
								const changed = current.stats.added + current.stats.deleted;
								return component(Badge, {
									text: changed === 0 ? "无差异" : `${changed} 行变更`,
									tone: changed === 0 ? "ok" : "info"
								});
							}
						];
					}
				}), () => screen() === "edit" ? component(Row, {
					wrap: true,
					gap: 6,
					get children() {
						return [
							component(Button, {
								label: "交换左右",
								get disabled() {
									return left().length === 0 && right().length === 0;
								},
								onPress: swap
							}),
							component(Button, {
								label: "清空",
								get disabled() {
									return left().length === 0 && right().length === 0;
								},
								onPress: clear
							}),
							component(Button, {
								label: "开始对比",
								tone: "primary",
								get disabled() {
									return left().length === 0 && right().length === 0;
								},
								onPress: compare
							})
						];
					}
				}) : component(Row, {
					wrap: true,
					gap: 6,
					get children() {
						return [
							component(Button, {
								label: "← 返回编辑",
								onPress: () => {
									screen.set("edit");
									clearMessages();
								}
							}),
							component(Button, {
								label: "交换左右",
								onPress: swap
							}),
							component(Button, {
								label: "复制 Patch",
								tone: "primary",
								get disabled() {
									return result() === null || result().stats.added + result().stats.deleted === 0;
								},
								onPress: () => void copyPatch()
							})
						];
					}
				})];
			}
		}), () => screen() === "edit" ? component(Row, {
			wrap: true,
			gap: 5,
			align: "center",
			get children() {
				return [
					(() => {
						const __nsh_hv35 = element("text");
						bindProp(__nsh_hv35, "style", () => ({
							...t.label,
							marginRight: 4,
							numberOfLines: 1
						}));
						const __nsh_hv36 = text("匹配规则");
						append(__nsh_hv35, __nsh_hv36);
						return __nsh_hv35;
					})(),
					component(Toggle, {
						label: "忽略首尾空白",
						get value() {
							return ignoreWhitespace();
						},
						onChange: () => {
							ignoreWhitespace.set(!ignoreWhitespace());
							result.set(null);
							clearMessages();
						}
					}),
					component(Toggle, {
						label: "忽略空行",
						get value() {
							return ignoreBlankLines();
						},
						onChange: () => {
							ignoreBlankLines.set(!ignoreBlankLines());
							result.set(null);
							clearMessages();
						}
					}),
					component(Toggle, {
						label: "忽略大小写",
						get value() {
							return ignoreCase();
						},
						onChange: () => {
							ignoreCase.set(!ignoreCase());
							result.set(null);
							clearMessages();
						}
					})
				];
			}
		}) : component(Row, {
			wrap: true,
			gap: 10,
			style: { justifyContent: "space-between" },
			get children() {
				return [component(Row, {
					wrap: true,
					gap: 8,
					get children() {
						return [component(Segmented, {
							options: [{
								value: "split",
								label: "并排"
							}, {
								value: "unified",
								label: "Unified"
							}],
							get value() {
								return mode();
							},
							onChange: (value) => mode.set(value)
						}), component(Toggle, {
							label: "仅显示变更",
							get value() {
								return changesOnly();
							},
							get disabled() {
								return result() === null || result().stats.added + result().stats.deleted === 0;
							},
							onChange: () => changesOnly.set(!changesOnly())
						})];
					}
				}), () => {
					const current = result();
					if (current === null) return null;
					return component(Row, {
						wrap: true,
						gap: 12,
						style: { paddingHorizontal: 4 },
						get children() {
							return [
								(() => {
									const __nsh_hv37 = element("text");
									bindProp(__nsh_hv37, "style", () => ({
										...t.meta,
										color: c.chart(1),
										fontVariant: ["tabular-nums"],
										numberOfLines: 1
									}));
									insert(__nsh_hv37, () => `+ ${current.stats.added} 新增`);
									return __nsh_hv37;
								})(),
								(() => {
									const __nsh_hv38 = element("text");
									bindProp(__nsh_hv38, "style", () => ({
										...t.meta,
										color: c.danger(),
										fontVariant: ["tabular-nums"],
										numberOfLines: 1
									}));
									insert(__nsh_hv38, () => `− ${current.stats.deleted} 删除`);
									return __nsh_hv38;
								})(),
								(() => {
									const __nsh_hv39 = element("text");
									bindProp(__nsh_hv39, "style", () => ({
										...t.meta,
										fontVariant: ["tabular-nums"],
										numberOfLines: 1
									}));
									insert(__nsh_hv39, () => `${current.stats.same} 相同`);
									return __nsh_hv39;
								})()
							];
						}
					});
				}];
			}
		})]);
		append(__nsh_hv31, __nsh_hv32);
		insert(__nsh_hv31, [() => error() === null && notice() === null ? null : (() => {
			const __nsh_hv40 = element("view");
			prop(__nsh_hv40, "style", {
				flexShrink: 0,
				paddingHorizontal: 16,
				paddingTop: 8,
				gap: 3
			});
			insert(__nsh_hv40, [() => error() === null ? null : component(Notice, {
				get message() {
					return error() ?? "";
				},
				tone: "danger"
			}), () => notice() === null ? null : component(Notice, {
				get message() {
					return notice() ?? "";
				},
				tone: "ok"
			})]);
			return __nsh_hv40;
		})(), () => screen() === "edit" ? component(Stack, {
			scroll: true,
			padding: 16,
			gap: 12,
			style: {
				flex: 1,
				minHeight: 0
			},
			get children() {
				return [component(Row, {
					wrap: true,
					gap: 14,
					align: "stretch",
					style: {
						flex: 1,
						minHeight: 320
					},
					get children() {
						return [component(SourceEditor, {
							title: "原文 · 左侧",
							placeholder: "粘贴或输入原始文本…",
							testID: "left-input",
							read: left,
							write: (value) => writeSide(left.set, value)
						}), component(SourceEditor, {
							title: "新文本 · 右侧",
							placeholder: "粘贴或输入需要对比的新文本…",
							testID: "right-input",
							read: right,
							write: (value) => writeSide(right.set, value)
						})];
					}
				}), component(Row, {
					wrap: true,
					gap: 6,
					style: { justifyContent: "space-between" },
					get children() {
						return [(() => {
							const __nsh_hv41 = element("text");
							bindProp(__nsh_hv41, "style", () => ({
								...t.meta,
								numberOfLines: 1
							}));
							const __nsh_hv42 = text("逐行 LCS 对比；忽略规则仅影响匹配，结果始终展示原始文本。");
							append(__nsh_hv41, __nsh_hv42);
							return __nsh_hv41;
						})(), (() => {
							const __nsh_hv43 = element("text");
							bindProp(__nsh_hv43, "style", () => ({
								...t.meta,
								fontVariant: ["tabular-nums"],
								numberOfLines: 1
							}));
							insert(__nsh_hv43, `上限：共 ${MAX_TOTAL_LINES} 行 / ${MAX_DIFF_CELLS / 1e4} 万比较单元`);
							return __nsh_hv43;
						})()];
					}
				})];
			}
		}) : (() => {
			const __nsh_hv44 = element("view");
			prop(__nsh_hv44, "style", {
				flex: 1,
				minHeight: 0,
				padding: 16,
				display: "flex",
				flexDirection: "column"
			});
			insert(__nsh_hv44, () => resultBody());
			return __nsh_hv44;
		})()]);
		return __nsh_hv31;
	})();
}

//#endregion
//#region App.tsx
mount(TextDiff);

//#endregion