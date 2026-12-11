import * as rt from "nsh:rt";
import { append, bindProp, component, element, insert, prop, spread, text } from "nsh:rt";
import { PanResponder, cleanup, effect, host, mount, nativeModule, signal, token } from "nsh";
import { Editor } from "nsh/base";

//#region \0nsh-app
rt.target?.("0.8.0");
rt.setup(null, null, null, null, "{\"id\":\"com.navop.server-containers\",\"name\":\"服务器容器\",\"version\":\"0.3.20\",\"build\":23,\"development\":true}");

//#endregion
//#region ../../../../packages/extension-kit/src/navop.ts
/** 启动事实：模块顶层读一次即可。 */
const params = host.params;
/** 当前页面的 view 身份。 */
const extension = params.extension ?? {
	id: "",
	title: ""
};
/** 可用的 runtime alias。 */
const backends = params.backends ?? [];

//#endregion
//#region ../../../../packages/extension-kit/src/native.ts
/** UI set 的名字；宿主侧 `native_api::UI_SET` 与之对应。 */
const NATIVE_SPECIFIER = "navop";
let cached = null;
/**
* 取 navop 的能力面。首次调用时向 nsh 解析（未装 UI set 会抛
* `ReferenceError`）；之后复用同一个对象。
*/
function navopNative() {
	if (cached === null) cached = nativeModule(NATIVE_SPECIFIER);
	return cached;
}

//#endregion
//#region ../../../../packages/extension-kit/src/api.ts
/**
* 打开一个扩展 app tab（跨 surface 导航）。目标 tab 按
* (extensionId, route) 复用：已有同键 tab 只激活，不重放 context。
*/
async function openApp(options = {}) {
	const payload = {};
	if (options.extensionId) payload.extensionId = options.extensionId;
	if (options.route) payload.route = options.route;
	if (options.context) payload.context = options.context;
	await navopNative().App.open(payload);
}
/**
* 原地放大当前面板：面板铺满终端内容区，复用同一个页面实例——
* 不重连、不新开页签；再调一次还原。
*
* 只有从侧栏打开的面板（`params.surface === "panel"`）有效，页签里的页面
* 没有“可放大的容器”，宿主返回 `{ ok: false }`（这里忽略返回值）。
*/
/** 面板原地放大 / 还原，返回**切换后**是否处于放大态（页面据此换图标）。
* 宿主标题栏上的那个按钮也能切同一个状态，但它不经过页面，页面自己
* 只在点击这里时同步。 */
async function maximizePanel() {
	return (await navopNative().App.maximize()).maximized;
}
/** 列出宿主里的终端会话。 */
async function listTerminals() {
	return (await navopNative().Terminal.list())?.sessions ?? [];
}
/**
* 在一个已经开着的终端里执行命令并等输出。
*
* 这条命令走用户的 shell（复用它的 cwd、环境、代理与别名），本地终端和
* SSH 终端都可以。`submit: false` 只写入不回车；`waitForOutput: false`
* 只提交不等输出。
*
* 要拿结构化 stdout/stderr、或要在远端跑后台任务，用 {@link sshExec}。
*/
async function execInTerminal(options) {
	return await navopNative().Terminal.exec(options);
}
/**
* 在 SSH 会话上执行一条命令（独立调用，stdout / stderr 分开）。
*
* `mode: "background"` 会立刻返回并带上 `commandId`，之后用
* {@link pollSshCommand} / {@link readSshCommand} / {@link cancelSshCommand}
* 跟进；`timeoutMs: 0` 表示不给后台命令设截止时间（长跑跟随用）。
*/
async function sshExec(options) {
	return await navopNative().Terminal.sshExec(options);
}
/**
* 轮询后台命令状态（配合 `sshExec({ mode: "background" })`）。
*/
async function pollSshCommand(options) {
	return await navopNative().Terminal.sshPoll(options);
}
/**
* 增量读取后台命令输出：回填上次返回的 `nextStdoutOffset` /
* `nextStderrOffset`，就只会拿到新增内容。
*/
async function readSshCommand(options) {
	return await navopNative().Terminal.sshRead(options);
}
/**
* 取消后台命令（默认 `sigint`）。
*/
async function cancelSshCommand(options) {
	return await navopNative().Terminal.sshCancel(options);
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
/** 搜索框。`onChange` 拿到的是整串新值。 */
/** 面板放大/还原图标的公共画法：两个角括号 + 一条斜线，形状对齐宿主
* 标题栏用的 lucide maximize-2 / minimize-2。用 View 拼，颜色跟随正文，
* 尺寸按 11px 画，和 ⟳、× 这些 13px 字形在同一个按钮里视觉大小一致。 */
function ScalingGlyph(props) {
	const size = props.size ?? 11;
	const thickness = 1.3;
	const arm = Math.round(size * .36);
	const color = pick(props.color ?? c.text());
	const bar = (style) => (() => {
		const __nsh_hv14 = element("view");
		prop(__nsh_hv14, "style", {
			position: "absolute",
			backgroundColor: color,
			borderRadius: thickness / 2,
			...style
		});
		return __nsh_hv14;
	})();
	const topSide = props.inward ? {
		top: 0,
		left: 0
	} : {
		top: 0,
		right: 0
	};
	const bottomSide = props.inward ? {
		bottom: 0,
		right: 0
	} : {
		bottom: 0,
		left: 0
	};
	return (() => {
		const __nsh_hv15 = element("view");
		prop(__nsh_hv15, "style", {
			width: size,
			height: size,
			position: "relative"
		});
		const __nsh_hv16 = element("view");
		bindProp(__nsh_hv16, "style", () => ({
			position: "absolute",
			left: size * .16,
			top: size * .5 - thickness / 2,
			width: size * .68,
			height: thickness,
			borderRadius: thickness / 2,
			backgroundColor: color,
			transform: props.inward ? "rotate(45deg)" : "rotate(-45deg)"
		}));
		append(__nsh_hv15, __nsh_hv16);
		insert(__nsh_hv15, [
			() => bar({
				...topSide,
				width: arm,
				height: thickness
			}),
			() => bar({
				...topSide,
				width: thickness,
				height: arm
			}),
			() => bar({
				...bottomSide,
				width: arm,
				height: thickness
			}),
			() => bar({
				...bottomSide,
				width: thickness,
				height: arm
			})
		], __nsh_hv16);
		return __nsh_hv15;
	})();
}
/** 「放大到整块区域」：向外展开的两个角括号。 */
function MaximizeGlyph(props) {
	return component(ScalingGlyph, {
		get color() {
			return props.color;
		},
		get size() {
			return props.size;
		},
		inward: false
	});
}
/** 「还原到停靠边」：向内收起的两个角括号。 */
function MinimizeGlyph(props) {
	return component(ScalingGlyph, {
		get color() {
			return props.color;
		},
		get size() {
			return props.size;
		},
		inward: true
	});
}
function SearchField(props) {
	return (() => {
		const __nsh_hv17 = element("view");
		bindProp(__nsh_hv17, "style", () => ({
			flexDirection: "row",
			alignItems: "center",
			gap: 5,
			height: 26,
			width: props.width ?? 180,
			paddingHorizontal: 8,
			borderRadius: r.control,
			backgroundColor: c.hover()
		}));
		const __nsh_hv18 = element("text");
		bindProp(__nsh_hv18, "style", () => ({
			fontSize: 11,
			color: c.muted()
		}));
		const __nsh_hv19 = text("⌕");
		append(__nsh_hv18, __nsh_hv19);
		const __nsh_hv20 = element("input");
		bindProp(__nsh_hv20, "value", () => props.value);
		bindProp(__nsh_hv20, "placeholder", () => props.placeholder ?? "Filter…");
		prop(__nsh_hv20, "onChange", (event) => props.onChange(typeof event === "string" ? event : event.value));
		bindProp(__nsh_hv20, "style", () => ({
			flex: 1,
			fontSize: 11.5,
			color: c.text(),
			placeholderColor: c.muted(),
			caretColor: c.text(),
			paddingHorizontal: 0,
			borderWidth: 0,
			backgroundColor: "transparent"
		}));
		append(__nsh_hv17, __nsh_hv18);
		append(__nsh_hv17, __nsh_hv20);
		return __nsh_hv17;
	})();
}
/** 列表里的两行一行式条目：主标题 + 次要信息 + 右侧自由内容。 */
function ListRow(props) {
	return component(Row, {
		gap: 9,
		style: {
			paddingVertical: 7,
			paddingHorizontal: 8,
			minHeight: 42,
			width: "100%"
		},
		get children() {
			return [
				() => props.leading,
				(() => {
					const __nsh_hv25 = element("view");
					prop(__nsh_hv25, "style", {
						display: "flex",
						flexDirection: "column",
						gap: 1,
						flex: 1,
						minWidth: 0
					});
					const __nsh_hv26 = element("text");
					bindProp(__nsh_hv26, "style", () => ({
						fontSize: 13,
						fontWeight: "500",
						color: c.text(),
						numberOfLines: 1
					}));
					insert(__nsh_hv26, () => props.title);
					append(__nsh_hv25, __nsh_hv26);
					insert(__nsh_hv25, () => props.subtitle === void 0 ? null : (() => {
						const __nsh_hv27 = element("text");
						bindProp(__nsh_hv27, "style", () => ({
							...t.meta,
							numberOfLines: 1
						}));
						insert(__nsh_hv27, () => props.subtitle);
						return __nsh_hv27;
					})());
					return __nsh_hv25;
				})(),
				() => props.trailing
			];
		}
	});
}
/** 空状态：一句解释 + 可选的下一步提示。 */
function Empty(props) {
	return (() => {
		const __nsh_hv28 = element("view");
		prop(__nsh_hv28, "style", {
			flex: 1,
			display: "flex",
			flexDirection: "column",
			alignItems: "center",
			justifyContent: "center",
			gap: 6,
			padding: 24
		});
		const __nsh_hv29 = element("text");
		bindProp(__nsh_hv29, "style", () => ({
			fontSize: 13,
			fontWeight: "500",
			color: c.text()
		}));
		insert(__nsh_hv29, () => props.title);
		append(__nsh_hv28, __nsh_hv29);
		insert(__nsh_hv28, [() => props.hint === void 0 ? null : (() => {
			const __nsh_hv30 = element("text");
			bindProp(__nsh_hv30, "style", () => ({
				fontSize: 11.5,
				color: c.muted(),
				textAlign: "center",
				maxWidth: 320
			}));
			insert(__nsh_hv30, () => props.hint);
			return __nsh_hv30;
		})(), () => props.action]);
		return __nsh_hv28;
	})();
}
/** 加载中：一行说明（列表为空时占满可用高度）。 */
function Loading(props) {
	return (() => {
		const __nsh_hv31 = element("view");
		prop(__nsh_hv31, "style", {
			flex: 1,
			display: "flex",
			flexDirection: "row",
			alignItems: "center",
			justifyContent: "center",
			gap: 8,
			padding: 24
		});
		const __nsh_hv32 = element("text");
		bindProp(__nsh_hv32, "style", () => ({
			fontSize: 11.5,
			color: c.muted()
		}));
		insert(__nsh_hv32, () => props.label ?? "Loading…");
		append(__nsh_hv31, __nsh_hv32);
		return __nsh_hv31;
	})();
}
/** 失败态：原因 + 重试。错误文案保留原文，便于用户搜索。 */
function LoadError(props) {
	return (() => {
		const __nsh_hv33 = element("view");
		prop(__nsh_hv33, "style", {
			display: "flex",
			flexDirection: "column",
			gap: 8,
			padding: 16
		});
		const __nsh_hv34 = element("text");
		bindProp(__nsh_hv34, "style", () => ({
			fontSize: 12.5,
			color: c.danger()
		}));
		insert(__nsh_hv34, () => `加载失败：${props.message}`);
		append(__nsh_hv33, __nsh_hv34);
		insert(__nsh_hv33, () => props.onRetry === void 0 ? null : component(Row, { get children() {
			return component(Button, {
				label: "重试",
				get onPress() {
					return props.onRetry;
				}
			});
		} }));
		return __nsh_hv33;
	})();
}
/** 图标按钮：单字形，无描边，hover 出底色。用于刷新/关闭这类高频小操作。 */
function IconButton(props) {
	const danger = props.tone === "danger";
	return (() => {
		const __nsh_hv52 = element("view");
		prop(__nsh_hv52, "role", "button");
		bindProp(__nsh_hv52, "onPress", () => pick(props.disabled ?? false) ? void 0 : props.onPress);
		bindProp(__nsh_hv52, "accessibilityLabel", () => props.label ?? props.glyph ?? "");
		bindProp(__nsh_hv52, "hoverStyle", () => ({ backgroundColor: c.hover() }));
		bindProp(__nsh_hv52, "activeStyle", () => ({ backgroundColor: c.sidebarActive() }));
		bindProp(__nsh_hv52, "style", () => ({
			width: props.size ?? 26,
			height: props.size ?? 26,
			flexShrink: 0,
			alignItems: "center",
			justifyContent: "center",
			borderRadius: r.control,
			backgroundColor: "transparent",
			cursor: "default",
			opacity: pick(props.disabled ?? false) ? .4 : 1
		}));
		insert(__nsh_hv52, () => props.children ?? (() => {
			const __nsh_hv53 = element("text");
			bindProp(__nsh_hv53, "style", () => ({
				fontSize: 13,
				fontWeight: "500",
				color: danger ? c.danger() : c.text()
			}));
			insert(__nsh_hv53, () => props.glyph);
			return __nsh_hv53;
		})());
		return __nsh_hv52;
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
				const __nsh_hv54 = element("view");
				prop(__nsh_hv54, "role", "button");
				prop(__nsh_hv54, "onPress", () => props.onChange(option.value));
				bindProp(__nsh_hv54, "accessibilityLabel", () => option.testLabel ?? option.label);
				bindProp(__nsh_hv54, "accessibilityState", () => ({ selected: pick(props.value) === option.value }));
				bindProp(__nsh_hv54, "hoverStyle", () => ({ backgroundColor: pick(props.value) === option.value ? c.panel() : c.field() }));
				bindProp(__nsh_hv54, "style", () => ({
					height: small ? 20 : 22,
					paddingHorizontal: small ? 7 : 9,
					alignItems: "center",
					justifyContent: "center",
					borderRadius: r.chip,
					cursor: "default",
					backgroundColor: pick(props.value) === option.value ? c.panel() : "transparent",
					boxShadow: pick(props.value) === option.value ? "0 1px 2px rgba(0,0,0,0.10), 0 0 0 1px rgba(0,0,0,0.06)" : void 0
				}));
				const __nsh_hv55 = element("text");
				bindProp(__nsh_hv55, "style", () => ({
					fontSize: small ? 10.5 : 11,
					fontWeight: pick(props.value) === option.value ? "600" : "400",
					color: pick(props.value) === option.value ? c.text() : c.muted()
				}));
				insert(__nsh_hv55, () => option.label);
				append(__nsh_hv54, __nsh_hv55);
				return __nsh_hv54;
			})());
		}
	});
}
/** 确认条：危险操作执行前的内联二次确认（不用弹出对话框）。 */
function ConfirmBar(props) {
	return component(Row, {
		gap: 8,
		get style() {
			return {
				paddingHorizontal: 10,
				paddingVertical: 8,
				borderWidth: 1,
				borderColor: c.danger(),
				borderRadius: r.control
			};
		},
		get children() {
			return [
				(() => {
					const __nsh_hv74 = element("text");
					bindProp(__nsh_hv74, "style", () => ({
						flex: 1,
						minWidth: 0,
						fontSize: 12,
						color: c.text()
					}));
					insert(__nsh_hv74, () => props.message);
					return __nsh_hv74;
				})(),
				component(Button, {
					label: "取消",
					get onPress() {
						return props.onCancel;
					},
					small: true
				}),
				component(Button, {
					get label() {
						return props.busy ? "执行中…" : props.confirmLabel;
					},
					tone: "danger",
					get onPress() {
						return props.onConfirm;
					},
					get disabled() {
						return props.busy;
					},
					small: true
				})
			];
		}
	});
}
/** 一行提示（操作结果/错误），`tone` 决定颜色。 */
function Notice(props) {
	return (() => {
		const __nsh_hv75 = element("text");
		bindProp(__nsh_hv75, "style", () => ({
			fontSize: 11.5,
			color: props.tone === void 0 ? c.muted() : toneColor(pick(props.tone))
		}));
		insert(__nsh_hv75, () => props.message);
		return __nsh_hv75;
	})();
}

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
//#region lib/server.ts
/** 一次远端命令的默认上限。宿主的 exec 通道在命令退出后 1.5s 内收尾，
* 所以这里主要防「命令真的卡住」；15s 的旧默认会把慢一点的 docker ps 误判成失败。 */
const COMMAND_TIMEOUT_MS = 3e4;
/** 日志增量读取的预算：超时保留已拿到的整行，下一轮接着读，不当作错误。 */
const LOG_COMMAND_TIMEOUT_MS = 15e3;
/** 面板上下文；只有从终端侧栏打开的面板才有（tab 入口没有“当前连接”）。 */
function panelConnection() {
	if (params.surface !== "panel") return null;
	return params.context ?? null;
}
/**
* 宿主给这个页面的连接事实（面板、以及面板用 `openApp` 打开的页签都算）。
*
* 页签的 `context` 是面板自己带过去的（`openApp({ context })`），所以这里只
* 校验「有没有连接字段」，不限制 surface——否则页签里的日志工作台认不出机器。
*/
function hostConnection() {
	const context = params.context;
	if (!context) return null;
	return Boolean(context.sessionId) || context.connectionId !== null && context.connectionId !== void 0 ? context : null;
}
/** 直接用上下文还原目标：页签拿不到会话列表也能定位到那台机器。 */
function contextTarget() {
	const connection = hostConnection();
	return connection ? targetFromContext(connection) : null;
}
/** 拿不到当前连接时的说明。 */
function noConnectionHint() {
	return params.surface === "panel" ? "当前终端还没有连上，连上后点重试即可。" : "请从服务器终端的侧栏打开这个面板。";
}
function toTarget(session) {
	return {
		sessionId: session.sessionId,
		label: session.host ?? session.title ?? session.sessionId,
		ssh: session.kind === "Ssh"
	};
}
/**
* 在会话列表里定位面板所属的那台终端。
*
* 会话 id 会随 SSH 重连变化（每次注册都是新 id），所以先按 sessionId 精确匹配，
* 再用 connectionId 找回重连后的同一台机器；本地终端只有 sessionId。
* 纯函数：宿主数据面不可达时也能单测这条绑定规则。
*/
function pickSession(sessions, connection) {
	if (!connection) return null;
	const live = sessions.filter((session) => session.connected);
	if (connection.sessionId) {
		const exact = live.find((session) => session.sessionId === connection.sessionId);
		if (exact) return exact;
	}
	if (connection.connectionId !== null && connection.connectionId !== void 0) return live.find((session) => session.connectionId !== void 0 && String(session.connectionId) === String(connection.connectionId)) ?? null;
	return null;
}
/**
* 只用宿主给的连接事实拼出目标：会话列表暂时查不到时的兜底。
*
* 面板自己就是“那台终端上的面板”，宿主已经把 sessionId/kind/label 写进上下文，
* 数据面短暂不可用不该让整个面板变成不可用。
*/
function targetFromContext(connection) {
	if (!connection.sessionId) return null;
	const ssh = connection.connectionKind !== "Local";
	return {
		sessionId: connection.sessionId,
		label: connection.label ?? (ssh ? "当前服务器" : "本地终端"),
		ssh
	};
}
/** 老宿主 / tab 入口拿不到上下文时的退路：第一个已连接的会话。 */
function firstConnected(sessions) {
	return sessions.find((session) => session.connected) ?? null;
}
/** 会话列表的等待上限：宿主数据面不通时不让页面永远卡在 loading。 */
const TERMINAL_LIST_TIMEOUT_MS = 3e3;
/** `Terminal.list` 偶尔长期不返回（面板/页签切 surface 时），加一道兜底。 */
async function listTerminalsWithDeadline() {
	let timer;
	try {
		return await Promise.race([listTerminals(), new Promise((_, reject) => {
			timer = setTimeout(() => reject(/* @__PURE__ */ new Error("Terminal.list timed out")), TERMINAL_LIST_TIMEOUT_MS);
		})]);
	} finally {
		if (timer !== void 0) clearTimeout(timer);
	}
}
/** 面板绑定的当前连接：宿主打开面板时所在的那台终端。 */
async function currentServerTarget() {
	const connection = panelConnection();
	let sessions;
	try {
		sessions = await listTerminalsWithDeadline();
	} catch {
		return connection ? targetFromContext(connection) : null;
	}
	const session = connection ? pickSession(sessions, connection) : firstConnected(sessions);
	return session ? toTarget(session) : null;
}
/** 单引号包裹 + 内部转义：路径/关键字不会被 shell 当成命令注入。 */
function shellQuote(value) {
	return `'${value.replace(/'/g, `'\\''`)}'`;
}
async function runServerCommand(target, command, options = {}) {
	const { timeoutMs = COMMAND_TIMEOUT_MS, allowPartial = false } = typeof options === "number" ? { timeoutMs: options } : options;
	if (target.ssh) {
		const result = await sshExec({
			sessionId: target.sessionId,
			command,
			timeoutMs
		});
		if (result.timedOut && !allowPartial) throw new Error(`命令超时（${timeoutMs}ms）：${command}`);
		return {
			stdout: result.stdout,
			stderr: result.stderr,
			exitCode: result.exitCode,
			status: result.timedOut ? "timed_out" : result.status
		};
	}
	const result = await execInTerminal({
		sessionId: target.sessionId,
		command,
		timeoutMs
	});
	if (result.completion === "timed_out" && !allowPartial) throw new Error(`命令超时（${timeoutMs}ms）：${command}`);
	return {
		stdout: result.output,
		stderr: "",
		exitCode: result.exitCode,
		status: result.completion === "timed_out" ? "timed_out" : void 0
	};
}
/** 命令失败时给出可读原因。宿主的 SSH 通道正常结束时 exitCode 也可能
* 是 null（远端未上报退出码），不能把 stdout 当成错误展示。 */
function commandFailure(result, fallback) {
	if (result.status === "failed" || result.status === "cancelled") return result.stderr.trim() || result.stdout.trim() || fallback;
	if (result.exitCode === null || result.exitCode === 0) return null;
	const detail = result.stderr.trim() || result.stdout.trim();
	return detail.length > 0 ? detail : `${fallback}（exit ${result.exitCode}）`;
}
function nowClock() {
	const now = /* @__PURE__ */ new Date();
	const two = (value) => String(value).padStart(2, "0");
	return `${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}`;
}

//#endregion
//#region lib/logs.ts
/** 首帧拉取的尾部行数。 */
const LOG_TAIL_LINES = 200;
/** 界面上保留的最大行数：长时间跟随也不吃满内存。 */
const LOG_BUFFER_LIMIT = 5e3;
/** 轮询跟随的间隔（兜底路径）。 */
const LOG_FOLLOW_MS = 1500;
/** 流式跟随时读取新输出的间隔。 */
const LOG_STREAM_POLL_MS = 600;
/** 一次时间段查询最多回填的行数。 */
const LOG_RANGE_LIMIT = 2e3;
/** 日志面板默认高度、拖拽下限与上限（像素）。 */
const LOG_PANEL_HEIGHT = 240;
const LOG_PANEL_MIN_HEIGHT = 140;
const LOG_PANEL_MAX_HEIGHT = 900;
/** 把拖拽出来的高度夹进可读区间：面板不塌成一条，也不把容器列表挤没。 */
function clampLogPanelHeight(height) {
	if (!Number.isFinite(height)) return 240;
	return Math.min(900, Math.max(140, Math.round(height)));
}
const TS_PREFIX = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s(.*)$/;
/** 把 `docker logs --timestamps` 的输出拆成「时间戳 + 正文」。 */
function parseLogLines(stdout) {
	const lines = [];
	for (const raw of stdout.split("\n")) {
		if (raw.length === 0) continue;
		const matched = TS_PREFIX.exec(raw);
		lines.push(matched ? {
			ts: matched[1] ?? "",
			text: matched[2] ?? "",
			raw
		} : {
			ts: "",
			text: raw,
			raw
		});
	}
	return lines;
}
/** 首帧：末尾 N 行，带时间戳（后续增量要用它当游标）。 */
function logTailCommand(containerId, tail = 200) {
	return `docker logs --timestamps --tail ${tail} ${shellQuote(containerId)} 2>&1`;
}
/** 增量：只要 `since` 之后的新行。 */
function logSinceCommand(containerId, since) {
	return `docker logs --timestamps --since ${shellQuote(since)} ${shellQuote(containerId)} 2>&1`;
}
/** 流式跟随：尾部 N 行之后继续跟。 */
function logFollowCommand(containerId, tail = 200) {
	return `docker logs --timestamps --follow --tail ${tail} ${shellQuote(containerId)} 2>&1`;
}
/** 时间段查询：只取 [since, until] 之间的行，末尾截断到可读行数。 */
function logRangeCommand(containerId, since, until, limit = LOG_RANGE_LIMIT) {
	return `docker logs --timestamps ${since.length > 0 ? `--since ${shellQuote(since)} ` : ""}${until.length > 0 ? `--until ${shellQuote(until)} ` : ""}${shellQuote(containerId)} 2>&1 | tail -n ${limit}`;
}
/**
* 把用户填的时间转成 docker 能接受的形式（`YYYY-MM-DD HH:mm[:ss]`）。
*
* docker 对不带时区的时间按守护进程所在时区解释，正好是用户看到服务器
* 时间的直觉。空串表示不设边界，返回 `""`；格式不对返回 `null`。
*/
function normalizeRangeInput(value) {
	const trimmed = value.trim();
	if (trimmed.length === 0) return "";
	const matched = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
	if (!matched) return null;
	return `${matched[1]}T${matched[2]}:${matched[3]}:${matched[4] ?? "00"}`;
}
/** 最后一行的时间戳，也就是下一次增量的游标。 */
function lastTimestamp(lines) {
	for (let index = lines.length - 1; index >= 0; index -= 1) {
		const line = lines[index];
		if (line && line.ts.length > 0) return line.ts;
	}
	return "";
}
/**
* 合并新批次：`--since` 会把游标那一行再吐一次，按原文去掉重复的首行；
* 超过上限时从头部丢弃最旧的行。
*/
function mergeLogLines(previous, incoming, limit = LOG_BUFFER_LIMIT) {
	const fresh = incoming.slice();
	const last = previous[previous.length - 1];
	const first = fresh[0];
	if (last && first && first.raw === last.raw && first.ts === last.ts) fresh.shift();
	const merged = previous.concat(fresh);
	return merged.length > limit ? merged.slice(merged.length - limit) : merged;
}
/**
* 本地终端会把命令本身回显进输出（`exec` 走用户 shell）；跟随轮询时这些回显
* 不该被当成日志行反复追加。带时间戳的行一定是容器真正的日志。
*/
function isCommandEcho(line) {
	return line.ts.length === 0 && line.raw.includes("docker logs --timestamps");
}
/** 关键字过滤（大小写不敏感），用于页签里的搜索。 */
function filterLogLines(lines, needle, options = {}) {
	const trimmed = needle.trim();
	if (trimmed.length === 0) return lines;
	if (options.regex) {
		const pattern = compileFilterPattern(trimmed, options.caseSensitive ?? false);
		if (pattern === null) return [];
		return lines.filter((line) => pattern.test(line.text));
	}
	const query = options.caseSensitive ? trimmed : trimmed.toLowerCase();
	return lines.filter((line) => options.caseSensitive ? line.text.includes(query) : line.text.toLowerCase().includes(query));
}
/** 正则过滤用的编译结果；非法时返回 `null`（调用方按「无匹配」处理）。 */
function compileFilterPattern(needle, caseSensitive) {
	try {
		return new RegExp(needle, caseSensitive ? "" : "i");
	} catch {
		return null;
	}
}
/**
* 跟随器：首帧 + 实时跟随 + 暂停/继续 + 时间段查询，面板和页签共用。
*
* SSH 会话优先用流式：`docker logs -f` 挂在宿主后台命令上，每 600ms 按绝对
* 偏移读新增输出——真正的实时，也不会因为一次读取慢就被判成「命令超时」。
* 本地终端、或宿主不支持后台命令时，退回「按时间戳游标轮询」。
* 流意外结束（容器停止/重启）时同样退回轮询，不打断用户。
*/
function createLogTail(options = {}) {
	const tail = options.tail ?? 200;
	const intervalMs = options.intervalMs ?? 1500;
	const lines = signal([]);
	const following = signal(true);
	const loading = signal(false);
	const error = signal(null);
	const pending = signal(0);
	/** 正在流式跟随；`false` 表示轮询兜底。 */
	const streaming = signal(false);
	/** 时间段查询的结果视图；`null` 表示实时视图。 */
	const range = signal(null);
	let cursor = "";
	let seq = 0;
	let busy = false;
	let timer = null;
	let stream = null;
	function stopPolling() {
		if (timer !== null) clearInterval(timer);
		timer = null;
	}
	function stopStream() {
		const current = stream;
		stream = null;
		streaming.set(false);
		if (current === null) return;
		if (current.timer !== null) clearTimeout(current.timer);
		cancelSshCommand({
			commandId: current.commandId,
			signal: "sigterm"
		}).catch(() => {});
	}
	function stop() {
		seq += 1;
		stopPolling();
		stopStream();
	}
	function reset() {
		stop();
		lines.set([]);
		error.set(null);
		pending.set(0);
		loading.set(false);
		range.set(null);
		cursor = "";
		seq += 1;
		busy = false;
	}
	/** 追加一批完整的行；界面暂停跟随时只累计 pending。 */
	function appendLines(incoming) {
		if (incoming.length === 0) return;
		const before = lines();
		const last = before[before.length - 1];
		const head = incoming[0];
		const fresh = last && head && head.raw === last.raw && head.ts === last.ts ? incoming.slice(1) : incoming;
		if (fresh.length === 0) return;
		const merged = mergeLogLines(before, fresh);
		const dropped = Math.max(0, before.length + fresh.length - merged.length);
		const added = fresh.length - dropped;
		lines.set(merged);
		cursor = lastTimestamp(merged) || cursor;
		if (!following() && added > 0) pending.set(pending() + added);
		error.set(null);
	}
	/** 流式读取到的字节可能停在半行：只有完整的行进缓冲。 */
	function consumeStreamChunk(chunk) {
		const current = stream;
		if (current === null) return;
		const text = current.carry + chunk;
		const cut = text.lastIndexOf("\n");
		if (cut < 0) {
			current.carry = text;
			return;
		}
		current.carry = text.slice(cut + 1);
		appendLines(parseLogLines(text.slice(0, cut + 1)).filter((line) => !isCommandEcho(line)));
	}
	function flushStreamCarry() {
		const current = stream;
		if (current === null) return;
		const rest = current.carry;
		current.carry = "";
		if (rest.length > 0) appendLines(parseLogLines(`${rest}\n`).filter((line) => !isCommandEcho(line)));
	}
	function startPolling(server, containerId) {
		stopPolling();
		timer = setInterval(() => {
			if (stream !== null) return;
			pull(server, containerId);
		}, intervalMs);
	}
	/** 流结束（容器停止/重启，或远端断开）：收尾后交给轮询继续跟。 */
	function finishStream(current, mine) {
		if (stream !== current) return;
		stopStream();
		if (mine === seq) startPolling(current.server, current.containerId);
	}
	async function pollStream(mine) {
		const current = stream;
		if (current === null || mine !== seq) return;
		try {
			const read = await readSshCommand({
				commandId: current.commandId,
				stdoutOffset: current.offset
			});
			if (stream !== current || mine !== seq) return;
			current.offset = read.nextStdoutOffset;
			consumeStreamChunk(read.stdout);
			if (read.stdoutDiscardedBytes > 0) error.set("日志刷新太快，宿主缓冲已丢弃部分旧行");
			const poll = await pollSshCommand({ commandId: current.commandId });
			if (stream !== current || mine !== seq) return;
			if (poll.status !== "running") {
				flushStreamCarry();
				finishStream(current, mine);
				return;
			}
		} catch {
			if (stream === current && mine === seq) {
				flushStreamCarry();
				finishStream(current, mine);
			}
			return;
		}
		current.timer = setTimeout(() => void pollStream(mine), 600);
	}
	async function beginStream(server, containerId) {
		stop();
		const mine = ++seq;
		streaming.set(true);
		if (lines().length === 0) loading.set(true);
		try {
			const started = await sshExec({
				sessionId: server.sessionId,
				command: logFollowCommand(containerId, tail),
				mode: "background",
				timeoutMs: 0
			});
			if (mine !== seq) {
				if (started.commandId) cancelSshCommand({ commandId: started.commandId }).catch(() => {});
				return;
			}
			if (!started.commandId) throw new Error("宿主没有返回后台日志命令的 commandId");
			stream = {
				server,
				containerId,
				commandId: started.commandId,
				offset: 0,
				carry: "",
				timer: null
			};
			loading.set(false);
			pollStream(mine);
		} catch {
			if (mine !== seq) return;
			stopStream();
			loading.set(false);
			startPolling(server, containerId);
		}
	}
	async function pull(server, containerId) {
		if (!server || !containerId) return;
		if (stream !== null) {
			await beginStream(server, containerId);
			return;
		}
		if (busy) return;
		busy = true;
		const mine = seq;
		if (lines().length === 0) loading.set(true);
		try {
			const command = cursor ? logSinceCommand(containerId, cursor) : logTailCommand(containerId, tail);
			const result = await runServerCommand(server, command, {
				timeoutMs: LOG_COMMAND_TIMEOUT_MS,
				allowPartial: true
			});
			if (mine !== seq) return;
			const failure = commandFailure(result, "docker logs 失败");
			if (failure !== null) {
				error.set(failure);
				return;
			}
			appendLines(parseLogLines(result.stdout).filter((line) => !isCommandEcho(line)));
		} catch (failure) {
			if (mine === seq) error.set(errorMessage(failure));
		} finally {
			if (mine === seq) {
				loading.set(false);
				busy = false;
			}
		}
	}
	function start(source) {
		stop();
		const now = source();
		if (!now.server || !now.containerId) return;
		if (now.server.ssh) {
			beginStream(now.server, now.containerId);
			return;
		}
		startPolling(now.server, now.containerId);
	}
	/** 暂停/继续：继续时把新行数清零并立刻补一次。 */
	function setFollowing(next, source) {
		following.set(next);
		pending.set(0);
		if (next && source) {
			const now = source();
			pull(now.server, now.containerId);
		}
	}
	/** 时间段查询：整段时间单独拉一次，结果当静态视图看（不跟随）。 */
	async function loadRange(server, containerId, since, until) {
		stop();
		const mine = ++seq;
		range.set({
			since,
			until
		});
		loading.set(true);
		error.set(null);
		try {
			const result = await runServerCommand(server, logRangeCommand(containerId, since, until), {
				timeoutMs: LOG_COMMAND_TIMEOUT_MS,
				allowPartial: true
			});
			if (mine !== seq) return;
			const failure = commandFailure(result, "docker logs 失败");
			if (failure !== null) {
				error.set(failure);
				return;
			}
			const parsed = parseLogLines(result.stdout).filter((line) => !isCommandEcho(line));
			lines.set(parsed.slice(-5e3));
			following.set(false);
			pending.set(0);
		} catch (failure) {
			if (mine === seq) error.set(errorMessage(failure));
		} finally {
			if (mine === seq) loading.set(false);
		}
	}
	/** 清空当前视图；实时跟随不停，新行照常进来。 */
	function clear() {
		lines.set([]);
		pending.set(0);
		error.set(null);
		cursor = "";
		if (stream !== null) stream.carry = "";
	}
	/** 从时间段视图回到实时跟随。 */
	function backToLive(server, containerId) {
		range.set(null);
		following.set(true);
		if (server && containerId) pull(server, containerId);
	}
	return {
		lines,
		following,
		loading,
		error,
		pending,
		streaming,
		range,
		pull,
		reset,
		start,
		stop,
		setFollowing,
		loadRange,
		clear,
		backToLive
	};
}
/** `2026-11-30T02:13:45.123456789Z` → `02:13:45`：秒级够了，日期只占宽。 */
function shortTime(timestamp) {
	return /T(\d{2}:\d{2}:\d{2})/.exec(timestamp)?.[1] ?? timestamp;
}
/** 日志正文的纯文本：时间戳按需拼在行首，编辑器（只读）直接吃这个字符串。 */
function renderLogText(lines, showTimestamps) {
	return lines.map((line) => showTimestamps && line.ts.length > 0 ? `${shortTime(line.ts)} ${line.text}` : line.text).join("\n");
}

//#endregion
//#region components/log-console.tsx
const TIME_PLACEHOLDER = "2026-12-08 10:00:00";
function LogConsole(props) {
	const query = signal("");
	const caseSensitive = signal(false);
	const regex = signal(false);
	const showTimestamps = signal(!props.compact);
	const sinceInput = signal("");
	const untilInput = signal("");
	const rangeError = signal("");
	const matchCount = signal(0);
	const matchCurrent = signal(null);
	const searchError = signal(null);
	let editor;
	const visible = () => filterLogLines(props.tail.lines(), query(), {
		regex: regex(),
		caseSensitive: caseSensitive()
	});
	const pinBottom = () => {
		if (!props.tail.following()) return;
		const count = visible().length;
		if (count > 0) editor?.scrollToLine(count - 1);
	};
	effect(() => {
		props.tail.lines();
		pinBottom();
	});
	function submitRange() {
		const since = normalizeRangeInput(sinceInput());
		const until = normalizeRangeInput(untilInput());
		if (since === null || until === null) {
			rangeError.set("时间格式应为 2026-12-08 10:00 或 2026-12-08 10:00:00");
			return;
		}
		rangeError.set("");
		if (since.length === 0 && until.length === 0) {
			props.onBackToLive?.();
			return;
		}
		if (since.length > 0 && until.length > 0 && since > until) {
			rangeError.set("起始时间不能晚于结束时间");
			return;
		}
		props.onLoadRange?.(since, until);
	}
	const header = () => component(Row, {
		gap: 6,
		get style() {
			return {
				paddingHorizontal: 12,
				paddingVertical: 6,
				flexShrink: 0,
				alignItems: "center",
				borderBottomWidth: 1,
				borderBottomColor: c.line()
			};
		},
		get children() {
			return [
				(() => {
					const __nsh_hv0 = element("text");
					bindProp(__nsh_hv0, "style", () => ({
						...t.label,
						flex: 1
					}));
					insert(__nsh_hv0, () => props.title ?? "容器日志");
					return __nsh_hv0;
				})(),
				(() => {
					const __nsh_hv1 = element("text");
					bindProp(__nsh_hv1, "style", () => t.meta);
					insert(__nsh_hv1, () => props.tail.streaming() ? "实时流式" : "轮询兜底");
					return __nsh_hv1;
				})(),
				() => props.tail.pending() > 0 ? component(Button, {
					get label() {
						return `${props.tail.pending()} 条新日志`;
					},
					small: true,
					tone: "primary",
					onPress: () => {
						props.tail.setFollowing(true);
						pinBottom();
						props.onPull();
					}
				}) : null,
				component(Button, {
					get label() {
						return props.tail.following() ? "暂停" : "继续";
					},
					small: true,
					get tone() {
						return props.tail.following() ? "ghost" : "primary";
					},
					onPress: () => {
						props.tail.setFollowing(!props.tail.following());
						if (props.tail.following()) pinBottom();
						props.onPull();
					}
				}),
				component(Button, {
					label: "清空",
					small: true,
					tone: "ghost",
					onPress: () => {
						props.tail.clear();
						matchCount.set(0);
						matchCurrent.set(null);
					}
				}),
				() => props.compact ? null : component(Button, {
					get label() {
						return showTimestamps() ? "时间戳开" : "时间戳关";
					},
					small: true,
					tone: "ghost",
					onPress: () => showTimestamps.set(!showTimestamps())
				}),
				component(IconButton, {
					glyph: "⟳",
					label: "刷新日志",
					get onPress() {
						return props.onPull;
					},
					get disabled() {
						return props.tail.loading();
					}
				}),
				() => props.onExpand ? component(IconButton, {
					get label() {
						return props.expanded ? "还原面板" : props.expandLabel ?? "在页签中打开";
					},
					get onPress() {
						return props.onExpand;
					},
					get children() {
						return props.expanded ? component(MinimizeGlyph, {}) : component(MaximizeGlyph, {});
					}
				}) : null,
				() => props.onClose ? component(IconButton, {
					glyph: "×",
					label: "关闭日志",
					get onPress() {
						return props.onClose;
					}
				}) : null
			];
		}
	});
	const timeField = (value, placeholder) => (() => {
		const __nsh_hv2 = element("view");
		bindProp(__nsh_hv2, "style", () => ({
			flexDirection: "row",
			alignItems: "center",
			height: 24,
			width: 148,
			paddingHorizontal: 7,
			borderRadius: r.control,
			backgroundColor: c.hover()
		}));
		const __nsh_hv3 = element("input");
		bindProp(__nsh_hv3, "value", () => value());
		prop(__nsh_hv3, "placeholder", placeholder);
		prop(__nsh_hv3, "onChange", (event) => value.set(typeof event === "string" ? event : event.value));
		bindProp(__nsh_hv3, "style", () => ({
			flex: 1,
			fontSize: 11,
			color: c.text(),
			placeholderColor: c.muted(),
			caretColor: c.text(),
			paddingHorizontal: 0,
			borderWidth: 0,
			backgroundColor: "transparent"
		}));
		append(__nsh_hv2, __nsh_hv3);
		return __nsh_hv2;
	})();
	const rangeBar = () => component(Row, {
		gap: 6,
		wrap: true,
		style: {
			paddingHorizontal: 12,
			paddingVertical: 5,
			flexShrink: 0,
			alignItems: "center"
		},
		get children() {
			return [
				(() => {
					const __nsh_hv4 = element("text");
					bindProp(__nsh_hv4, "style", () => t.meta);
					const __nsh_hv5 = text("从");
					append(__nsh_hv4, __nsh_hv5);
					return __nsh_hv4;
				})(),
				() => timeField(sinceInput, TIME_PLACEHOLDER),
				(() => {
					const __nsh_hv6 = element("text");
					bindProp(__nsh_hv6, "style", () => t.meta);
					const __nsh_hv7 = text("到");
					append(__nsh_hv6, __nsh_hv7);
					return __nsh_hv6;
				})(),
				() => timeField(untilInput, TIME_PLACEHOLDER),
				component(Button, {
					label: "查询时间段",
					small: true,
					tone: "ghost",
					onPress: submitRange
				}),
				() => props.tail.range() !== null ? component(Button, {
					label: "回到实时",
					small: true,
					tone: "primary",
					onPress: () => props.onBackToLive?.()
				}) : null,
				() => rangeError().length > 0 ? (() => {
					const __nsh_hv8 = element("text");
					bindProp(__nsh_hv8, "style", () => ({
						...t.meta,
						color: c.danger()
					}));
					insert(__nsh_hv8, () => rangeError());
					return __nsh_hv8;
				})() : null,
				() => props.tail.range() !== null ? (() => {
					const __nsh_hv9 = element("text");
					bindProp(__nsh_hv9, "style", () => ({
						...t.meta,
						color: c.muted()
					}));
					insert(__nsh_hv9, () => `时间段视图：${props.tail.range()?.since || "最早"} → ${props.tail.range()?.until || "最新"}`);
					return __nsh_hv9;
				})() : null,
				() => props.subtitle ? (() => {
					const __nsh_hv10 = element("text");
					bindProp(__nsh_hv10, "style", () => t.meta);
					insert(__nsh_hv10, () => props.subtitle);
					return __nsh_hv10;
				})() : null
			];
		}
	});
	const toolbar = () => component(Row, {
		gap: 8,
		style: {
			paddingHorizontal: 12,
			paddingVertical: 6,
			flexShrink: 0,
			alignItems: "center"
		},
		get children() {
			return [
				component(SearchField, {
					get value() {
						return query();
					},
					onChange: (value) => query.set(value),
					placeholder: "过滤日志行（支持正则）…"
				}),
				component(Button, {
					label: "Aa",
					small: true,
					get tone() {
						return caseSensitive() ? "primary" : "ghost";
					},
					onPress: () => caseSensitive.set(!caseSensitive())
				}),
				component(Button, {
					label: ".*",
					small: true,
					get tone() {
						return regex() ? "primary" : "ghost";
					},
					onPress: () => regex.set(!regex())
				}),
				() => query().trim().length > 0 ? component(Row, {
					gap: 6,
					style: {
						alignItems: "center",
						flexShrink: 0
					},
					get children() {
						return [
							(() => {
								const __nsh_hv11 = element("text");
								bindProp(__nsh_hv11, "style", () => t.meta);
								insert(__nsh_hv11, () => searchError() !== null ? `正则无效：${searchError() ?? ""}` : `${matchCount()} 处命中${matchCurrent() === null ? "" : `（第 ${(matchCurrent() ?? 0) + 1} 处）`}`);
								return __nsh_hv11;
							})(),
							component(IconButton, {
								glyph: "↑",
								label: "上一个命中",
								size: 22,
								onPress: () => editor?.run("findPrevious"),
								get disabled() {
									return matchCount() === 0;
								}
							}),
							component(IconButton, {
								glyph: "↓",
								label: "下一个命中",
								size: 22,
								onPress: () => editor?.run("findNext"),
								get disabled() {
									return matchCount() === 0;
								}
							})
						];
					}
				}) : null,
				(() => {
					const __nsh_hv12 = element("text");
					bindProp(__nsh_hv12, "style", () => t.meta);
					insert(__nsh_hv12, () => query().trim().length > 0 ? `${visible().length} / ${props.tail.lines().length} 行` : `${props.tail.lines().length} 行（最多保留 ${LOG_BUFFER_LIMIT} 行）`);
					return __nsh_hv12;
				})()
			];
		}
	});
	return (() => {
		const __nsh_hv13 = element("view");
		prop(__nsh_hv13, "style", {
			flex: 1,
			minHeight: 0,
			flexDirection: "column"
		});
		insert(__nsh_hv13, [
			() => header(),
			() => rangeBar(),
			() => toolbar(),
			() => props.tail.error() !== null ? component(Row, {
				gap: 8,
				style: {
					paddingHorizontal: 12,
					paddingVertical: 4
				},
				get children() {
					return [(() => {
						const __nsh_hv14 = element("text");
						bindProp(__nsh_hv14, "style", () => ({
							...t.meta,
							color: c.danger(),
							flex: 1
						}));
						insert(__nsh_hv14, () => props.tail.error() ?? "");
						return __nsh_hv14;
					})(), component(Button, {
						label: "重试",
						small: true,
						tone: "ghost",
						get onPress() {
							return props.onPull;
						}
					})];
				}
			}) : null,
			() => props.tail.loading() && props.tail.lines().length === 0 ? (() => {
				const __nsh_hv15 = element("text");
				bindProp(__nsh_hv15, "style", () => ({
					...t.meta,
					padding: 12
				}));
				const __nsh_hv16 = text("正在读取容器日志…");
				append(__nsh_hv15, __nsh_hv16);
				return __nsh_hv15;
			})() : props.tail.lines().length === 0 ? (() => {
				const __nsh_hv17 = element("text");
				bindProp(__nsh_hv17, "style", () => ({
					...t.meta,
					padding: 12
				}));
				const __nsh_hv18 = text("这个容器还没有日志输出（或时间段内没有日志）。");
				append(__nsh_hv17, __nsh_hv18);
				return __nsh_hv17;
			})() : component(Editor, {
				style: {
					flex: 1,
					minHeight: 0
				},
				ref: (ref) => editor = ref,
				get value() {
					return renderLogText(visible(), showTimestamps());
				},
				readOnly: true,
				lineNumbers: true,
				softWrap: false,
				folding: false,
				activeLine: false,
				completion: false,
				highlighting: false,
				fontSize: 11,
				lineHeight: 17,
				scrollBeyondLastLine: false,
				get search() {
					return query().trim().length > 0 ? {
						query: query(),
						caseSensitive: caseSensitive(),
						regex: regex()
					} : null;
				},
				onSearchChange: ({ result }) => {
					matchCount.set(result.count);
					matchCurrent.set(result.current ?? null);
					searchError.set(result.error ?? null);
				},
				accessibilityLabel: "容器日志正文编辑器",
				get styles() {
					return {
						content: {
							backgroundColor: c.bg(),
							padding: 6
						},
						line: { color: c.text() },
						gutter: {
							backgroundColor: c.bg(),
							paddingRight: 6
						},
						lineNumber: {
							color: c.muted(),
							fontSize: 10
						}
					};
				}
			})
		]);
		return __nsh_hv13;
	})();
}

//#endregion
//#region lib/panel.tsx
function NoTarget(props) {
	return component(Empty, {
		title: "当前连接不可用",
		get hint() {
			return props.hint;
		},
		get action() {
			return component(Button, {
				label: "重试",
				small: true,
				get onPress() {
					return props.onRetry;
				}
			});
		}
	});
}
function PanelFooter(props) {
	return component(Row, {
		get style() {
			return {
				paddingHorizontal: 12,
				paddingVertical: 6,
				flexShrink: 0,
				justifyContent: "space-between",
				borderTopWidth: 1,
				borderTopColor: c.line()
			};
		},
		get children() {
			return [(() => {
				const __nsh_hv0 = element("text");
				bindProp(__nsh_hv0, "style", () => t.meta);
				insert(__nsh_hv0, () => props.left);
				return __nsh_hv0;
			})(), (() => {
				const __nsh_hv1 = element("text");
				bindProp(__nsh_hv1, "style", () => t.meta);
				insert(__nsh_hv1, () => props.right);
				return __nsh_hv1;
			})()];
		}
	});
}
/** 面板根容器：统一背景与纵向布局边界。 */
function PanelBody(props) {
	return (() => {
		const __nsh_hv2 = element("view");
		bindProp(__nsh_hv2, "style", () => ({
			flex: 1,
			minHeight: 0,
			minWidth: 0,
			flexDirection: "column",
			backgroundColor: c.bg()
		}));
		insert(__nsh_hv2, () => props.children);
		return __nsh_hv2;
	})();
}

//#endregion
//#region pages/docker/App.tsx
const REFRESH_MS$1 = 5e3;
/** 日志区高度，点：固定高度让标题行下的 Scroll 有确定的可用空间。 */
const LOG_PANEL_INITIAL_HEIGHT$1 = 240;
/** `docker ps --format '{{json .}}'` 每行一个 JSON 对象；坏行跳过而不是整页失败。 */
function parseContainers(stdout) {
	const rows = [];
	for (const line of stdout.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed.startsWith("{")) continue;
		try {
			const value = JSON.parse(trimmed);
			const read = (key) => typeof value[key] === "string" ? value[key] : "";
			rows.push({
				id: read("ID"),
				name: read("Names") || read("Name") || read("ID"),
				image: read("Image"),
				state: read("State").toLowerCase(),
				status: read("Status"),
				ports: read("Ports")
			});
		} catch {}
	}
	return rows;
}
function containerStateTone(state) {
	if (state === "running") return "ok";
	if (state === "paused" || state === "restarting") return "warn";
	if (state === "exited" || state === "dead") return "danger";
	return "neutral";
}
function dockerListCommand(all) {
	return `docker ps${all ? " -a" : ""} --format '{{json .}}'`;
}
function dockerActionCommand(action, id) {
	return `docker ${action} ${shellQuote(id)}`;
}
function DockerPanel() {
	const current = signal(null);
	const rows = signal([]);
	const showAll = signal("all");
	const query = signal("");
	const loading = signal(true);
	const busy = signal(false);
	const error = signal(null);
	const updatedAt = signal("");
	const autoRefresh = signal(false);
	const selectedId = signal(null);
	const selectedName = signal("");
	const tail = createLogTail();
	const logHeight = signal(LOG_PANEL_INITIAL_HEIGHT$1);
	/** 面板里的日志是否已经原地放大（决定放大按钮的箭头方向）。 */
	const logExpanded = signal(false);
	const logDragOrigin = { current: LOG_PANEL_INITIAL_HEIGHT$1 };
	const logResize = PanResponder.create({
		onStartShouldSetPanResponder: () => true,
		onMoveShouldSetPanResponder: () => true,
		onPanResponderGrant: () => {
			logDragOrigin.current = logHeight();
		},
		onPanResponderMove: (_event, gesture) => {
			logHeight.set(clampLogPanelHeight(logDragOrigin.current - gesture.dy));
		}
	});
	const pendingAction = signal(null);
	const actionBusy = signal(false);
	let seq = 0;
	function visibleRows() {
		const needle = query().trim().toLowerCase();
		if (needle.length === 0) return rows();
		return rows().filter((row) => `${row.name} ${row.image} ${row.id}`.toLowerCase().includes(needle));
	}
	async function load(force = false) {
		const server = current();
		if (!server) return;
		if (busy() && !force) return;
		const mine = ++seq;
		busy.set(true);
		if (rows().length === 0) loading.set(true);
		try {
			const result = await runServerCommand(server, dockerListCommand(showAll() === "all"));
			if (mine !== seq) return;
			const failure = commandFailure(result, "docker ps 失败");
			if (failure !== null) error.set(failure);
			else {
				rows.set(parseContainers(result.stdout));
				error.set(null);
				updatedAt.set(nowClock());
			}
		} catch (failure) {
			if (mine !== seq) return;
			error.set(errorMessage(failure));
		} finally {
			if (mine === seq) {
				busy.set(false);
				loading.set(false);
			}
		}
	}
	async function resolveTarget() {
		loading.set(true);
		try {
			const resolved = await currentServerTarget();
			current.set(resolved);
			if (!resolved) {
				loading.set(false);
				return;
			}
			await load(true);
		} catch (failure) {
			error.set(errorMessage(failure));
			loading.set(false);
		}
	}
	async function openLogs(row) {
		tail.reset();
		selectedId.set(row.id);
		selectedName.set(row.name);
		await tail.pull(current(), row.id);
	}
	function closeLogs() {
		tail.stop();
		tail.reset();
		selectedId.set(null);
		selectedName.set("");
	}
	/**
	* 放大日志：面板里原地铺满终端内容区（宿主 `App.maximize()`，复用同一份
	* 页面实例，不重连、不新开页签）；没有面板容器时退回全宽页签。
	*/
	function expandLogs() {
		const id = selectedId();
		if (id === null) return;
		if (params.surface === "panel") {
			maximizePanel().then((maximized) => logExpanded.set(maximized));
			return;
		}
		openApp({
			route: `logs:${id}`,
			context: {
				...hostConnection() ?? {},
				containerId: id,
				containerName: selectedName()
			}
		});
	}
	async function runAction() {
		const pending = pendingAction();
		const server = current();
		if (!pending || !server) return;
		actionBusy.set(true);
		try {
			const result = await runServerCommand(server, dockerActionCommand(pending.action, pending.id));
			const failure = commandFailure(result, `docker ${pending.action} 失败`);
			if (failure !== null) error.set(failure);
			else {
				error.set(null);
				pendingAction.set(null);
			}
			await load(true);
		} catch (failure) {
			error.set(errorMessage(failure));
		} finally {
			actionBusy.set(false);
		}
	}
	effect(() => {
		if (selectedId() === null) return;
		tail.start(() => ({
			server: current(),
			containerId: selectedId()
		}));
		cleanup(() => tail.stop());
	});
	effect(() => {
		if (!autoRefresh()) return;
		const timer = setInterval(() => void load(), REFRESH_MS$1);
		cleanup(() => clearInterval(timer));
	});
	resolveTarget();
	return component(PanelBody, { get children() {
		return [
			component(Row, {
				gap: 8,
				get style() {
					return {
						paddingHorizontal: 12,
						paddingVertical: 8,
						borderBottomWidth: 1,
						borderBottomColor: c.line(),
						flexShrink: 0
					};
				},
				get children() {
					return [
						(() => {
							const __nsh_hv0 = element("text");
							bindProp(__nsh_hv0, "style", () => ({
								...t.h2,
								flex: 1
							}));
							insert(__nsh_hv0, () => `服务器容器${current() ? ` · ${current()?.label}` : ""}`);
							return __nsh_hv0;
						})(),
						component(Button, {
							get label() {
								return autoRefresh() ? "停止刷新" : "自动刷新";
							},
							small: true,
							get tone() {
								return autoRefresh() ? "primary" : "ghost";
							},
							onPress: () => autoRefresh.set(!autoRefresh())
						}),
						component(IconButton, {
							glyph: "⟳",
							label: "刷新容器",
							onPress: () => void load(true),
							get disabled() {
								return busy();
							}
						})
					];
				}
			}),
			component(Row, {
				gap: 8,
				style: {
					paddingHorizontal: 12,
					paddingVertical: 8,
					flexShrink: 0
				},
				get children() {
					return [component(Segmented, {
						options: [{
							value: "running",
							label: "运行中"
						}, {
							value: "all",
							label: "全部"
						}],
						get value() {
							return showAll();
						},
						size: "small",
						onChange: (value) => {
							showAll.set(value);
							load(true);
						}
					}), (() => {
						const __nsh_hv1 = element("view");
						bindProp(__nsh_hv1, "style", () => ({
							flex: 1,
							minWidth: 0,
							height: 26,
							paddingHorizontal: 8,
							borderRadius: 6,
							backgroundColor: c.hover(),
							justifyContent: "center"
						}));
						const __nsh_hv2 = element("input");
						bindProp(__nsh_hv2, "value", () => query());
						prop(__nsh_hv2, "placeholder", "按名称 / 镜像 / id 过滤");
						prop(__nsh_hv2, "accessibilityLabel", "过滤容器");
						prop(__nsh_hv2, "onChange", (event) => query.set(event.value));
						bindProp(__nsh_hv2, "style", () => ({
							fontSize: 11.5,
							color: c.text(),
							placeholderColor: c.muted(),
							caretColor: c.text(),
							borderWidth: 0,
							backgroundColor: "transparent"
						}));
						append(__nsh_hv1, __nsh_hv2);
						return __nsh_hv1;
					})()];
				}
			}),
			() => pendingAction() !== null ? (() => {
				const __nsh_hv3 = element("view");
				prop(__nsh_hv3, "style", {
					paddingHorizontal: 12,
					paddingBottom: 8
				});
				insert(__nsh_hv3, component(ConfirmBar, {
					get message() {
						return `确认在 ${current()?.label ?? "当前服务器"} 上 ${pendingAction()?.action} 容器 ${pendingAction()?.name}？`;
					},
					get confirmLabel() {
						return pendingAction()?.action ?? "";
					},
					get busy() {
						return actionBusy();
					},
					onConfirm: () => void runAction(),
					onCancel: () => pendingAction.set(null)
				}));
				return __nsh_hv3;
			})() : null,
			() => error() !== null ? (() => {
				const __nsh_hv4 = element("view");
				prop(__nsh_hv4, "style", {
					paddingHorizontal: 12,
					paddingBottom: 6
				});
				insert(__nsh_hv4, component(Notice, {
					get message() {
						return error() ?? "";
					},
					tone: "danger"
				}));
				return __nsh_hv4;
			})() : null,
			() => current() === null && !loading() ? component(NoTarget, {
				get hint() {
					return noConnectionHint();
				},
				onRetry: () => void resolveTarget()
			}) : loading() && rows().length === 0 ? component(Loading, { label: "正在执行 docker ps…" }) : error() !== null && rows().length === 0 ? component(LoadError, {
				get message() {
					return error() ?? "";
				},
				onRetry: () => void load(true)
			}) : (() => {
				const __nsh_hv5 = element("scroll");
				prop(__nsh_hv5, "style", {
					flex: 1,
					minHeight: 0
				});
				const __nsh_hv6 = element("view");
				prop(__nsh_hv6, "style", {
					flexDirection: "column",
					paddingHorizontal: 6,
					paddingVertical: 4
				});
				insert(__nsh_hv6, () => visibleRows().length === 0 ? (() => {
					const __nsh_hv7 = element("text");
					bindProp(__nsh_hv7, "style", () => ({
						...t.meta,
						padding: 12
					}));
					insert(__nsh_hv7, () => rows().length === 0 ? "这个服务器上没有匹配的容器。" : "没有匹配过滤条件的容器。");
					return __nsh_hv7;
				})() : visibleRows().map((row) => (() => {
					const __nsh_hv8 = element("view");
					bindProp(__nsh_hv8, "style", () => ({
						borderBottomWidth: 1,
						borderBottomColor: c.line()
					}));
					insert(__nsh_hv8, [
						component(ListRow, {
							get title() {
								return row.name;
							},
							get subtitle() {
								return `${row.image} · ${row.status || row.state} · ${row.id}`;
							},
							get leading() {
								return component(Badge, {
									get text() {
										return row.state || "unknown";
									},
									get tone() {
										return containerStateTone(row.state);
									},
									dot: true
								});
							}
						}),
						() => row.ports ? (() => {
							const __nsh_hv9 = element("text");
							bindProp(__nsh_hv9, "style", () => ({
								...t.mono,
								fontSize: 10.5,
								color: c.muted(),
								paddingHorizontal: 8,
								paddingBottom: 4
							}));
							insert(__nsh_hv9, () => `端口  ${row.ports}`);
							return __nsh_hv9;
						})() : null,
						component(Row, {
							gap: 6,
							style: {
								paddingHorizontal: 8,
								paddingBottom: 6
							},
							wrap: true,
							get children() {
								return [
									component(Button, {
										label: "日志",
										small: true,
										onPress: () => void openLogs(row)
									}),
									() => row.state === "running" ? component(Button, {
										label: "重启",
										small: true,
										onPress: () => pendingAction.set({
											action: "restart",
											id: row.id,
											name: row.name
										})
									}) : null,
									() => row.state === "running" ? component(Button, {
										label: "停止",
										small: true,
										tone: "danger",
										onPress: () => pendingAction.set({
											action: "stop",
											id: row.id,
											name: row.name
										})
									}) : component(Button, {
										label: "启动",
										small: true,
										onPress: () => pendingAction.set({
											action: "start",
											id: row.id,
											name: row.name
										})
									})
								];
							}
						})
					]);
					return __nsh_hv8;
				})()));
				append(__nsh_hv5, __nsh_hv6);
				return __nsh_hv5;
			})(),
			() => selectedId() !== null ? (() => {
				const __nsh_hv10 = element("view");
				bindProp(__nsh_hv10, "style", () => ({
					flexShrink: 1,
					height: logHeight(),
					borderTopWidth: 1,
					borderTopColor: c.line(),
					flexDirection: "column"
				}));
				const __nsh_hv11 = element("view");
				spread(__nsh_hv11, logResize.panHandlers);
				prop(__nsh_hv11, "style", {
					flexShrink: 0,
					height: 8,
					cursor: "row-resize",
					alignItems: "center",
					justifyContent: "center"
				});
				const __nsh_hv12 = element("view");
				bindProp(__nsh_hv12, "style", () => ({
					width: 36,
					height: 2,
					backgroundColor: c.line()
				}));
				append(__nsh_hv11, __nsh_hv12);
				append(__nsh_hv10, __nsh_hv11);
				insert(__nsh_hv10, component(LogConsole, {
					compact: true,
					tail,
					get title() {
						return `容器日志 · ${selectedName() || selectedId() || ""}`;
					},
					onPull: () => void tail.pull(current(), selectedId()),
					onLoadRange: (since, until) => {
						const server = current();
						const id = selectedId();
						if (server && id !== null) tail.loadRange(server, id, since, until);
					},
					onBackToLive: () => tail.backToLive(current(), selectedId()),
					onExpand: expandLogs,
					get expanded() {
						return logExpanded();
					},
					get expandLabel() {
						return params.surface === "panel" ? "放大面板" : "在页签中打开";
					},
					onClose: closeLogs
				}));
				return __nsh_hv10;
			})() : null,
			component(PanelFooter, {
				get left() {
					return `${visibleRows().length} / ${rows().length} 个容器`;
				},
				get right() {
					return updatedAt() ? `更新于 ${updatedAt()}` : "";
				}
			})
		];
	} });
}

//#endregion
//#region pages/docker/LogsPage.tsx
/** 页签首帧多拉一些：全宽视图就是用来翻历史的。 */
const PAGE_TAIL_LINES = 1e3;
function ContainerLogsPage(props) {
	const target = signal(null);
	const loading = signal(true);
	const tail = createLogTail({ tail: PAGE_TAIL_LINES });
	const name = params.context?.containerName ?? "";
	async function resolve() {
		loading.set(true);
		const resolved = contextTarget() ?? await currentServerTarget();
		target.set(resolved);
		loading.set(false);
		if (!resolved) return;
		tail.reset();
		await tail.pull(resolved, props.containerId);
		tail.start(() => ({
			server: resolved,
			containerId: props.containerId
		}));
	}
	effect(() => {
		cleanup(() => tail.stop());
	});
	resolve();
	if (target() === null) return loading() ? component(PanelBody, { get children() {
		return component(Loading, { label: "正在连接终端…" });
	} }) : component(PanelBody, { get children() {
		return component(NoTarget, {
			get hint() {
				return noConnectionHint();
			},
			onRetry: () => void resolve()
		});
	} });
	return (() => {
		const __nsh_hv0 = element("view");
		bindProp(__nsh_hv0, "style", () => ({
			flex: 1,
			minHeight: 0,
			minWidth: 0,
			flexDirection: "column",
			backgroundColor: c.bg()
		}));
		const __nsh_hv1 = element("view");
		bindProp(__nsh_hv1, "style", () => ({
			flexShrink: 0,
			paddingHorizontal: 12,
			paddingVertical: 6,
			borderTopWidth: 1,
			borderTopColor: c.line()
		}));
		const __nsh_hv2 = element("text");
		bindProp(__nsh_hv2, "style", () => t.meta);
		insert(__nsh_hv2, `实时跟随（流式优先，轮询兜底 ${LOG_FOLLOW_MS / 1e3}s）· 首帧 ${PAGE_TAIL_LINES} 行 · 暂停后不再自动滚动`);
		append(__nsh_hv1, __nsh_hv2);
		append(__nsh_hv0, __nsh_hv1);
		insert(__nsh_hv0, component(LogConsole, {
			tail,
			get title() {
				return `容器日志 · ${name || props.containerId}`;
			},
			get subtitle() {
				return target()?.label ? `来源 ${target()?.label}` : "";
			},
			onPull: () => void tail.pull(target(), props.containerId),
			onLoadRange: (since, until) => {
				const server = target();
				if (server) tail.loadRange(server, props.containerId, since, until);
			},
			onBackToLive: () => tail.backToLive(target(), props.containerId)
		}), __nsh_hv1);
		return __nsh_hv0;
	})();
}

//#endregion
//#region pages/kubernetes/App.tsx
const REFRESH_MS = 5e3;
const LOG_TAIL = 200;
/** 日志区高度，点：固定高度让标题行下的 Scroll 有确定的可用空间。 */
const LOG_PANEL_INITIAL_HEIGHT = 180;
function kubectlPodsCommand(namespace) {
	return `kubectl get pods ${namespace.trim().length === 0 ? "--all-namespaces" : `-n ${shellQuote(namespace.trim())}`} -o json`;
}
function kubectlLogsCommand(namespace, pod) {
	return `kubectl logs -n ${shellQuote(namespace)} ${shellQuote(pod)} --tail=${LOG_TAIL} 2>&1`;
}
function podPhaseTone(phase) {
	if (phase === "Running" || phase === "Succeeded") return "ok";
	if (phase === "Pending") return "warn";
	if (phase === "Failed") return "danger";
	return "neutral";
}
/** `kubectl get pods -o json` 的 items → 面板行；字段缺失给占位而不是抛错。 */
function parsePods(stdout) {
	const trimmed = stdout.trim();
	if (!trimmed.startsWith("{")) return [];
	const document = JSON.parse(trimmed);
	return (Array.isArray(document.items) ? document.items : []).map((item) => {
		const pod = item;
		const statuses = pod.status?.containerStatuses ?? [];
		const ready = statuses.filter((status) => status.ready === true).length;
		const restarts = statuses.reduce((total, status) => total + (status.restartCount ?? 0), 0);
		return {
			name: pod.metadata?.name ?? "<unknown>",
			namespace: pod.metadata?.namespace ?? "default",
			phase: pod.status?.phase ?? "Unknown",
			restarts: String(restarts),
			age: formatAge(pod.metadata?.creationTimestamp),
			node: pod.spec?.nodeName ?? "",
			ready: `${ready}/${statuses.length}`
		};
	});
}
/** kubectl 的 AGE 列是服务端算的；这里用创建时间换算成同形的短文案。 */
function formatAge(creationTimestamp, now = Date.now()) {
	if (!creationTimestamp) return "";
	const created = Date.parse(creationTimestamp);
	if (Number.isNaN(created)) return "";
	const seconds = Math.max(0, Math.floor((now - created) / 1e3));
	if (seconds < 60) return `${seconds}s`;
	if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
	if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
	return `${Math.floor(seconds / 86400)}d`;
}
function KubernetesPanel() {
	const current = signal(null);
	const pods = signal([]);
	const namespace = signal("");
	const scope = signal("pods");
	const query = signal("");
	const loading = signal(true);
	const busy = signal(false);
	const error = signal(null);
	const updatedAt = signal("");
	const autoRefresh = signal(false);
	const selected = signal(null);
	const logs = signal("");
	const logHeight = signal(LOG_PANEL_INITIAL_HEIGHT);
	const logDragOrigin = { current: LOG_PANEL_INITIAL_HEIGHT };
	const logResize = PanResponder.create({
		onStartShouldSetPanResponder: () => true,
		onMoveShouldSetPanResponder: () => true,
		onPanResponderGrant: () => {
			logDragOrigin.current = logHeight();
		},
		onPanResponderMove: (_event, gesture) => {
			logHeight.set(clampLogPanelHeight(logDragOrigin.current - gesture.dy));
		}
	});
	const logsLoading = signal(false);
	let seq = 0;
	function visiblePods() {
		const needle = query().trim().toLowerCase();
		if (needle.length === 0) return pods();
		return pods().filter((pod) => `${pod.namespace} ${pod.name} ${pod.node}`.toLowerCase().includes(needle));
	}
	async function load(force = false) {
		const server = current();
		if (!server) return;
		if (busy() && !force) return;
		const mine = ++seq;
		busy.set(true);
		if (pods().length === 0) loading.set(true);
		try {
			const result = await runServerCommand(server, kubectlPodsCommand(namespace()), 2e4);
			if (mine !== seq) return;
			const failure = commandFailure(result, "kubectl get pods 失败");
			if (failure !== null) error.set(failure);
			else {
				pods.set(parsePods(result.stdout));
				error.set(null);
				updatedAt.set(nowClock());
			}
		} catch (failure) {
			if (mine !== seq) return;
			error.set(errorMessage(failure));
		} finally {
			if (mine === seq) {
				busy.set(false);
				loading.set(false);
			}
		}
	}
	async function resolveTarget() {
		loading.set(true);
		try {
			const resolved = await currentServerTarget();
			current.set(resolved);
			if (!resolved) {
				loading.set(false);
				return;
			}
			await load(true);
		} catch (failure) {
			error.set(errorMessage(failure));
			loading.set(false);
		}
	}
	async function openLogs(pod) {
		const server = current();
		if (!server) return;
		selected.set(pod);
		logs.set("");
		logsLoading.set(true);
		try {
			const result = await runServerCommand(server, kubectlLogsCommand(pod.namespace, pod.name));
			logs.set(result.stdout || result.stderr || "（这个 Pod 还没有日志输出）");
		} catch (failure) {
			logs.set(errorMessage(failure));
		} finally {
			logsLoading.set(false);
		}
	}
	effect(() => {
		if (!autoRefresh()) return;
		const timer = setInterval(() => void load(), REFRESH_MS);
		cleanup(() => clearInterval(timer));
	});
	resolveTarget();
	return component(PanelBody, { get children() {
		return [
			component(Row, {
				gap: 8,
				get style() {
					return {
						paddingHorizontal: 12,
						paddingVertical: 8,
						borderBottomWidth: 1,
						borderBottomColor: c.line(),
						flexShrink: 0
					};
				},
				get children() {
					return [
						(() => {
							const __nsh_hv0 = element("text");
							bindProp(__nsh_hv0, "style", () => ({
								...t.h2,
								flex: 1
							}));
							insert(__nsh_hv0, () => `Kubernetes${current() ? ` · ${current()?.label}` : ""}`);
							return __nsh_hv0;
						})(),
						component(Button, {
							get label() {
								return autoRefresh() ? "停止刷新" : "自动刷新";
							},
							small: true,
							get tone() {
								return autoRefresh() ? "primary" : "ghost";
							},
							onPress: () => autoRefresh.set(!autoRefresh())
						}),
						component(IconButton, {
							glyph: "⟳",
							label: "刷新 Pod",
							onPress: () => void load(true),
							get disabled() {
								return busy();
							}
						})
					];
				}
			}),
			component(Row, {
				gap: 8,
				style: {
					paddingHorizontal: 12,
					paddingVertical: 8,
					flexShrink: 0
				},
				get children() {
					return [component(Segmented, {
						options: [{
							value: "pods",
							label: "Pods"
						}, {
							value: "errors",
							label: "只看异常"
						}],
						get value() {
							return scope();
						},
						size: "small",
						onChange: (value) => scope.set(value)
					}), (() => {
						const __nsh_hv1 = element("view");
						bindProp(__nsh_hv1, "style", () => ({
							flex: 1,
							minWidth: 0,
							height: 26,
							paddingHorizontal: 8,
							borderRadius: 6,
							backgroundColor: c.hover(),
							justifyContent: "center"
						}));
						const __nsh_hv2 = element("input");
						bindProp(__nsh_hv2, "value", () => namespace());
						prop(__nsh_hv2, "placeholder", "命名空间（空 = 全部）");
						prop(__nsh_hv2, "accessibilityLabel", "Kubernetes 命名空间");
						prop(__nsh_hv2, "onChange", (event) => namespace.set(event.value));
						prop(__nsh_hv2, "onSubmit", () => void load(true));
						bindProp(__nsh_hv2, "style", () => ({
							fontSize: 11.5,
							color: c.text(),
							placeholderColor: c.muted(),
							caretColor: c.text(),
							borderWidth: 0,
							backgroundColor: "transparent"
						}));
						append(__nsh_hv1, __nsh_hv2);
						return __nsh_hv1;
					})()];
				}
			}),
			component(Row, {
				gap: 8,
				style: {
					paddingHorizontal: 12,
					paddingBottom: 8,
					flexShrink: 0
				},
				get children() {
					return [(() => {
						const __nsh_hv3 = element("view");
						bindProp(__nsh_hv3, "style", () => ({
							flex: 1,
							minWidth: 0,
							height: 26,
							paddingHorizontal: 8,
							borderRadius: 6,
							backgroundColor: c.hover(),
							justifyContent: "center"
						}));
						const __nsh_hv4 = element("input");
						bindProp(__nsh_hv4, "value", () => query());
						prop(__nsh_hv4, "placeholder", "按名称 / 命名空间 / 节点过滤");
						prop(__nsh_hv4, "accessibilityLabel", "过滤 Pod");
						prop(__nsh_hv4, "onChange", (event) => query.set(event.value));
						bindProp(__nsh_hv4, "style", () => ({
							fontSize: 11.5,
							color: c.text(),
							placeholderColor: c.muted(),
							caretColor: c.text(),
							borderWidth: 0,
							backgroundColor: "transparent"
						}));
						append(__nsh_hv3, __nsh_hv4);
						return __nsh_hv3;
					})(), component(Button, {
						label: "应用",
						small: true,
						onPress: () => void load(true)
					})];
				}
			}),
			() => error() !== null ? (() => {
				const __nsh_hv5 = element("view");
				prop(__nsh_hv5, "style", {
					paddingHorizontal: 12,
					paddingBottom: 6
				});
				insert(__nsh_hv5, component(Notice, {
					get message() {
						return error() ?? "";
					},
					tone: "danger"
				}));
				return __nsh_hv5;
			})() : null,
			() => current() === null && !loading() ? component(NoTarget, {
				get hint() {
					return noConnectionHint();
				},
				onRetry: () => void resolveTarget()
			}) : loading() && pods().length === 0 ? component(Loading, { label: "正在执行 kubectl get pods…" }) : error() !== null && pods().length === 0 ? component(LoadError, {
				get message() {
					return error() ?? "";
				},
				onRetry: () => void load(true)
			}) : (() => {
				const __nsh_hv6 = element("scroll");
				prop(__nsh_hv6, "style", {
					flex: 1,
					minHeight: 0
				});
				const __nsh_hv7 = element("view");
				prop(__nsh_hv7, "style", {
					flexDirection: "column",
					paddingHorizontal: 6,
					paddingVertical: 4
				});
				insert(__nsh_hv7, [() => (scope() === "errors" ? visiblePods().filter((pod) => podPhaseTone(pod.phase) !== "ok") : visiblePods()).map((pod) => (() => {
					const __nsh_hv8 = element("view");
					bindProp(__nsh_hv8, "style", () => ({
						borderBottomWidth: 1,
						borderBottomColor: c.line()
					}));
					insert(__nsh_hv8, [component(ListRow, {
						get title() {
							return pod.name;
						},
						get subtitle() {
							return `${pod.namespace} · ready ${pod.ready} · 重启 ${pod.restarts} · ${pod.age}`;
						},
						get leading() {
							return component(Badge, {
								get text() {
									return pod.phase;
								},
								get tone() {
									return podPhaseTone(pod.phase);
								},
								dot: true
							});
						}
					}), component(Row, {
						gap: 6,
						style: {
							paddingHorizontal: 8,
							paddingBottom: 6
						},
						get children() {
							return component(Button, {
								label: "日志",
								small: true,
								onPress: () => void openLogs(pod)
							});
						}
					})]);
					return __nsh_hv8;
				})()), () => visiblePods().length === 0 ? (() => {
					const __nsh_hv9 = element("text");
					bindProp(__nsh_hv9, "style", () => ({
						...t.meta,
						padding: 12
					}));
					const __nsh_hv10 = text("当前命名空间下没有 Pod。");
					append(__nsh_hv9, __nsh_hv10);
					return __nsh_hv9;
				})() : null]);
				append(__nsh_hv6, __nsh_hv7);
				return __nsh_hv6;
			})(),
			() => selected() !== null ? (() => {
				const __nsh_hv11 = element("view");
				bindProp(__nsh_hv11, "style", () => ({
					flexShrink: 1,
					height: logHeight(),
					borderTopWidth: 1,
					borderTopColor: c.line(),
					flexDirection: "column"
				}));
				const __nsh_hv12 = element("view");
				spread(__nsh_hv12, logResize.panHandlers);
				prop(__nsh_hv12, "style", {
					flexShrink: 0,
					height: 8,
					cursor: "row-resize",
					alignItems: "center",
					justifyContent: "center"
				});
				const __nsh_hv13 = element("view");
				bindProp(__nsh_hv13, "style", () => ({
					width: 36,
					height: 2,
					backgroundColor: c.line()
				}));
				append(__nsh_hv12, __nsh_hv13);
				append(__nsh_hv11, __nsh_hv12);
				insert(__nsh_hv11, [component(Row, {
					style: {
						paddingHorizontal: 12,
						paddingTop: 6,
						justifyContent: "space-between"
					},
					get children() {
						return [(() => {
							const __nsh_hv14 = element("text");
							bindProp(__nsh_hv14, "style", () => t.label);
							insert(__nsh_hv14, () => `${selected()?.namespace}/${selected()?.name} 日志`);
							return __nsh_hv14;
						})(), component(IconButton, {
							glyph: "×",
							label: "关闭日志",
							onPress: () => selected.set(null)
						})];
					}
				}), () => logsLoading() ? component(Loading, { label: "正在读取 Pod 日志…" }) : (() => {
					const __nsh_hv15 = element("scroll");
					prop(__nsh_hv15, "style", {
						flex: 1,
						minHeight: 0
					});
					const __nsh_hv16 = element("text");
					bindProp(__nsh_hv16, "style", () => ({
						...t.mono,
						fontSize: 11,
						color: c.text(),
						paddingHorizontal: 12
					}));
					insert(__nsh_hv16, () => logs());
					append(__nsh_hv15, __nsh_hv16);
					return __nsh_hv15;
				})()]);
				return __nsh_hv11;
			})() : null,
			component(PanelFooter, {
				get left() {
					return `${visiblePods().length} 个 Pod${namespace().trim() ? ` · ${namespace().trim()}` : " · 全部命名空间"}`;
				},
				get right() {
					return updatedAt() ? `更新于 ${updatedAt()}` : "";
				}
			})
		];
	} });
}

//#endregion
//#region pages/resources/App.tsx
function resourceCommand(kind) {
	switch (kind) {
		case "processes": return "ps -eo pid=,user=,pcpu=,pmem=,etime=,args= --sort=-pcpu 2>&1 | head -n 61";
		case "images": return "docker images --format '{{json .}}' 2>&1";
		case "volumes": return "docker volume ls --format '{{json .}}' 2>&1";
		case "networks": return "docker network ls --format '{{json .}}' 2>&1";
		case "compose": return "docker compose ls --format json 2>&1";
	}
}
function resourceTitle(kind) {
	return {
		processes: "服务器进程",
		images: "镜像",
		volumes: "卷",
		networks: "网络",
		compose: "Compose 项目"
	}[kind];
}
function jsonLines(stdout) {
	return stdout.split("\n").flatMap((line) => {
		const trimmed = line.trim();
		if (!trimmed.startsWith("{")) return [];
		try {
			return [JSON.parse(trimmed)];
		} catch {
			return [];
		}
	});
}
function text$1(row, key) {
	return typeof row[key] === "string" ? row[key] : "";
}
function parseProcesses(stdout) {
	return stdout.split("\n").flatMap((line) => {
		const fields = line.trim().split(/\s+/);
		if (fields.length < 6 || !/^\d+$/.test(fields[0])) return [];
		const [pid, user, cpu, memory, elapsed, ...command] = fields;
		return [{
			id: pid,
			title: `${pid} · ${user}`,
			subtitle: `CPU ${cpu}% · 内存 ${memory}% · ${elapsed} · ${command.join(" ")}`,
			status: `${cpu}%`
		}];
	});
}
function parseResources(kind, stdout) {
	if (kind === "compose") try {
		const document = JSON.parse(stdout.trim());
		return (Array.isArray(document) ? document : [document]).flatMap((item) => {
			const row = item;
			const name = text$1(row, "Name");
			if (!name) return [];
			return [{
				id: name,
				title: name,
				subtitle: text$1(row, "ConfigFiles"),
				status: text$1(row, "Status")
			}];
		});
	} catch {
		return [];
	}
	return jsonLines(stdout).flatMap((row) => {
		if (kind === "images") {
			const name = `${text$1(row, "Repository")}:${text$1(row, "Tag")}`;
			return [{
				id: text$1(row, "ID") || name,
				title: name,
				subtitle: `${text$1(row, "ID")} · ${text$1(row, "CreatedSince")}`,
				status: text$1(row, "Size")
			}];
		}
		if (kind === "volumes") {
			const name = text$1(row, "Name");
			return [{
				id: name,
				title: name,
				subtitle: text$1(row, "Mountpoint"),
				status: text$1(row, "Driver")
			}];
		}
		const name = text$1(row, "Name");
		return [{
			id: text$1(row, "ID") || name,
			title: name,
			subtitle: text$1(row, "ID"),
			status: `${text$1(row, "Driver")} · ${text$1(row, "Scope")}`
		}];
	}).filter((row) => row.title.length > 0);
}
function ResourcePanel(props) {
	const current = signal(null);
	const rows = signal([]);
	const query = signal("");
	const loading = signal(true);
	const error = signal(null);
	const updatedAt = signal("");
	let seq = 0;
	function visibleRows() {
		const needle = query().trim().toLowerCase();
		if (!needle) return rows();
		return rows().filter((row) => `${row.title} ${row.subtitle} ${row.status}`.toLowerCase().includes(needle));
	}
	async function load() {
		const server = current();
		if (!server) return;
		const mine = ++seq;
		if (rows().length === 0) loading.set(true);
		try {
			const result = await runServerCommand(server, resourceCommand(props.kind), 2e4);
			if (mine !== seq) return;
			const failure = commandFailure(result, `${resourceTitle(props.kind)}读取失败`);
			if (failure !== null) error.set(failure);
			else {
				rows.set(props.kind === "processes" ? parseProcesses(result.stdout) : parseResources(props.kind, result.stdout));
				error.set(null);
				updatedAt.set(nowClock());
			}
		} catch (failure) {
			if (mine !== seq) return;
			error.set(errorMessage(failure));
		} finally {
			if (mine === seq) loading.set(false);
		}
	}
	async function init() {
		try {
			current.set(await currentServerTarget());
		} catch (failure) {
			error.set(errorMessage(failure));
		}
		if (current() === null) {
			loading.set(false);
			return;
		}
		await load();
	}
	init();
	return component(PanelBody, { get children() {
		return [
			component(Row, {
				gap: 8,
				get style() {
					return {
						paddingHorizontal: 12,
						paddingVertical: 8,
						borderBottomWidth: 1,
						borderBottomColor: c.line(),
						flexShrink: 0
					};
				},
				get children() {
					return [(() => {
						const __nsh_hv0 = element("text");
						bindProp(__nsh_hv0, "style", () => ({
							...t.h2,
							flex: 1
						}));
						insert(__nsh_hv0, () => resourceTitle(props.kind));
						return __nsh_hv0;
					})(), component(IconButton, {
						glyph: "⟳",
						get label() {
							return `刷新${resourceTitle(props.kind)}`;
						},
						onPress: () => void load()
					})];
				}
			}),
			component(Row, {
				gap: 8,
				style: {
					paddingHorizontal: 12,
					paddingVertical: 8,
					flexShrink: 0
				},
				get children() {
					return [(() => {
						const __nsh_hv1 = element("view");
						bindProp(__nsh_hv1, "style", () => ({
							flex: 1,
							height: 26,
							paddingHorizontal: 8,
							borderRadius: r.control,
							backgroundColor: c.hover(),
							justifyContent: "center"
						}));
						const __nsh_hv2 = element("input");
						bindProp(__nsh_hv2, "value", () => query());
						prop(__nsh_hv2, "placeholder", "过滤当前列表");
						bindProp(__nsh_hv2, "accessibilityLabel", () => `过滤${resourceTitle(props.kind)}`);
						prop(__nsh_hv2, "onChange", (event) => query.set(event.value));
						bindProp(__nsh_hv2, "style", () => ({
							fontSize: 11.5,
							color: c.text(),
							placeholderColor: c.muted(),
							caretColor: c.text(),
							borderWidth: 0,
							backgroundColor: "transparent"
						}));
						append(__nsh_hv1, __nsh_hv2);
						return __nsh_hv1;
					})(), component(Button, {
						label: "刷新",
						small: true,
						onPress: () => void load()
					})];
				}
			}),
			() => error() !== null ? (() => {
				const __nsh_hv3 = element("view");
				prop(__nsh_hv3, "style", {
					paddingHorizontal: 12,
					paddingBottom: 6
				});
				insert(__nsh_hv3, component(Notice, {
					get message() {
						return error() ?? "";
					},
					tone: "danger"
				}));
				return __nsh_hv3;
			})() : null,
			() => current() === null && !loading() ? component(NoTarget, {
				get hint() {
					return noConnectionHint();
				},
				onRetry: () => void init()
			}) : loading() && rows().length === 0 ? component(Loading, { get label() {
				return `正在读取${resourceTitle(props.kind)}…`;
			} }) : error() !== null && rows().length === 0 ? component(LoadError, {
				get message() {
					return error() ?? "";
				},
				onRetry: () => void load()
			}) : visibleRows().length === 0 ? component(Empty, { title: "没有匹配的记录" }) : (() => {
				const __nsh_hv4 = element("scroll");
				prop(__nsh_hv4, "style", {
					flex: 1,
					minHeight: 0
				});
				const __nsh_hv5 = element("view");
				prop(__nsh_hv5, "style", {
					flexDirection: "column",
					paddingHorizontal: 6,
					paddingVertical: 4
				});
				insert(__nsh_hv5, () => visibleRows().map((row) => component(ListRow, {
					get title() {
						return row.title;
					},
					get subtitle() {
						return row.subtitle;
					},
					get trailing() {
						return (() => {
							const __nsh_hv6 = element("text");
							bindProp(__nsh_hv6, "style", () => t.meta);
							insert(__nsh_hv6, () => row.status);
							return __nsh_hv6;
						})();
					}
				})));
				append(__nsh_hv4, __nsh_hv5);
				return __nsh_hv4;
			})(),
			component(PanelFooter, {
				get left() {
					return `${visibleRows().length} / ${rows().length} 条`;
				},
				get right() {
					return updatedAt() ? `更新于 ${updatedAt()}` : "";
				}
			})
		];
	} });
}

//#endregion
//#region App.tsx
const ROUTES = [
	{
		id: "processes",
		title: "进程"
	},
	{
		id: "containers",
		title: "容器"
	},
	{
		id: "images",
		title: "镜像"
	},
	{
		id: "volumes",
		title: "卷"
	},
	{
		id: "networks",
		title: "网络"
	},
	{
		id: "compose",
		title: "Compose"
	},
	{
		id: "kubernetes",
		title: "Kubernetes"
	}
];
function resolveRoute(value) {
	if (value === "docker") return "containers";
	return ROUTES.some((item) => item.id === value) ? value : "containers";
}
const ProcessesPage = () => component(ResourcePanel, { kind: "processes" });
const ImagesPage = () => component(ResourcePanel, { kind: "images" });
const VolumesPage = () => component(ResourcePanel, { kind: "volumes" });
const NetworksPage = () => component(ResourcePanel, { kind: "networks" });
const ComposePage = () => component(ResourcePanel, { kind: "compose" });
/**
* 日志页签的路由：`logs:<容器 id>`。
*
* 面板「放大」时用它开全宽页签——宿主的页签按 (extensionId, route) 复用，
* 把容器 id 放进路由里，每个容器才有自己的一份日志。
*/
function logsRouteOf(value) {
	if (!value || !value.startsWith("logs:")) return null;
	const containerId = value.slice(5).trim();
	return containerId.length > 0 ? containerId : null;
}
function App() {
	const surfaceRoute = params.surface === "panel" ? params.panel : params.route;
	const logsContainer = params.surface === "panel" ? null : logsRouteOf(params.route);
	const route = signal(resolveRoute(surfaceRoute));
	if (logsContainer !== null) return component(ContainerLogsPage, { containerId: logsContainer });
	return (() => {
		const __nsh_hv0 = element("view");
		bindProp(__nsh_hv0, "style", () => ({
			flex: 1,
			minWidth: 0,
			minHeight: 0,
			flexDirection: "column",
			backgroundColor: c.bg()
		}));
		const __nsh_hv1 = element("scroll");
		prop(__nsh_hv1, "horizontal", true);
		bindProp(__nsh_hv1, "style", () => ({
			flexShrink: 0,
			maxHeight: 46,
			borderBottomWidth: 1,
			borderBottomColor: c.line()
		}));
		insert(__nsh_hv1, component(Row, {
			gap: 4,
			style: { padding: 8 },
			get children() {
				return ROUTES.map((item) => (() => {
					const __nsh_hv2 = element("view");
					prop(__nsh_hv2, "role", "button");
					bindProp(__nsh_hv2, "accessibilityLabel", () => `页签 ${item.title}`);
					prop(__nsh_hv2, "onPress", () => route.set(item.id));
					bindProp(__nsh_hv2, "style", () => ({
						paddingHorizontal: 10,
						paddingVertical: 6,
						borderRadius: 6,
						backgroundColor: route() === item.id ? c.hover() : "transparent"
					}));
					const __nsh_hv3 = element("text");
					bindProp(__nsh_hv3, "style", () => ({
						...t.label,
						color: route() === item.id ? c.text() : c.muted()
					}));
					insert(__nsh_hv3, () => item.title);
					append(__nsh_hv2, __nsh_hv3);
					return __nsh_hv2;
				})());
			}
		}));
		const __nsh_hv4 = element("view");
		prop(__nsh_hv4, "style", {
			flex: 1,
			minHeight: 0,
			flexDirection: "column"
		});
		insert(__nsh_hv4, () => (() => {
			switch (route()) {
				case "processes": return component(ProcessesPage, {});
				case "images": return component(ImagesPage, {});
				case "volumes": return component(VolumesPage, {});
				case "networks": return component(NetworksPage, {});
				case "compose": return component(ComposePage, {});
				case "kubernetes": return component(KubernetesPanel, {});
				default: return component(DockerPanel, {});
			}
		})());
		append(__nsh_hv0, __nsh_hv1);
		append(__nsh_hv0, __nsh_hv4);
		return __nsh_hv0;
	})();
}
mount(App);

//#endregion
export { App as default };