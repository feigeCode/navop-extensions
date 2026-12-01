import { append, bindProp, component, cond, element, insert, prop, setup, text } from "nsh:rt";
import { effect, mount, signal, token, untracked } from "nsh";
import process, { run } from "process";
import { Grid, Line, Plot } from "nsh/base/plot";

//#region \0nsh-app
setup(null, null, null, null, "{\"id\":\"com.navop.tools.system-monitor\",\"name\":\"活动监视器\",\"version\":\"0.1.0\",\"build\":1,\"development\":true}");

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
/** 卡片容器样式（描边 + 圆角 + 内边距）。 */
const panel = (padding = 14) => ({
	backgroundColor: c.panel(),
	borderWidth: 1,
	borderColor: c.line(),
	borderRadius: r.card,
	padding
});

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
/** 0..1 → 百分比宽度（Meter 用）。返回类型要写成模板字面量，否则 ViewStyle 的
* `width` 不接受宽化后的 `string`。 */
const meterWidth = (ratio) => `${Math.max(0, Math.round(Math.max(0, Math.min(1, ratio)) * 1e3) / 10)}%`;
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
/** 卡片：标题 + 右上角操作 + 内容。 */
function Card(props) {
	return (() => {
		const __nsh_hv4 = element("view");
		bindProp(__nsh_hv4, "style", () => ({
			...panel(props.padding ?? 14),
			...props.grow ? {
				flex: 1,
				minWidth: 0
			} : {}
		}));
		const __nsh_hv5 = element("view");
		prop(__nsh_hv5, "style", {
			display: "flex",
			flexDirection: "column",
			gap: 10
		});
		insert(__nsh_hv5, [() => props.title === void 0 ? null : component(Row, {
			style: { justifyContent: "space-between" },
			get children() {
				return [(() => {
					const __nsh_hv6 = element("view");
					prop(__nsh_hv6, "style", {
						display: "flex",
						flexDirection: "column",
						gap: 2
					});
					const __nsh_hv7 = element("text");
					bindProp(__nsh_hv7, "style", () => t.h2);
					insert(__nsh_hv7, () => props.title);
					append(__nsh_hv6, __nsh_hv7);
					insert(__nsh_hv6, () => props.hint === void 0 ? null : (() => {
						const __nsh_hv8 = element("text");
						bindProp(__nsh_hv8, "style", () => t.meta);
						insert(__nsh_hv8, () => props.hint);
						return __nsh_hv8;
					})());
					return __nsh_hv6;
				})(), () => props.right];
			}
		}), () => props.children]);
		append(__nsh_hv4, __nsh_hv5);
		return __nsh_hv4;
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
function SearchField(props) {
	return (() => {
		const __nsh_hv14 = element("view");
		bindProp(__nsh_hv14, "style", () => ({
			flexDirection: "row",
			alignItems: "center",
			gap: 5,
			height: 26,
			width: props.width ?? 180,
			paddingHorizontal: 8,
			borderRadius: r.control,
			backgroundColor: c.hover()
		}));
		const __nsh_hv15 = element("text");
		bindProp(__nsh_hv15, "style", () => ({
			fontSize: 11,
			color: c.muted()
		}));
		const __nsh_hv16 = text("⌕");
		append(__nsh_hv15, __nsh_hv16);
		const __nsh_hv17 = element("input");
		bindProp(__nsh_hv17, "value", () => props.value);
		bindProp(__nsh_hv17, "placeholder", () => props.placeholder ?? "Filter…");
		prop(__nsh_hv17, "onChange", (event) => props.onChange(typeof event === "string" ? event : event.value));
		prop(__nsh_hv17, "style", {
			flex: 1,
			fontSize: 11.5,
			paddingHorizontal: 0,
			borderWidth: 0,
			backgroundColor: "transparent"
		});
		append(__nsh_hv14, __nsh_hv15);
		append(__nsh_hv14, __nsh_hv17);
		return __nsh_hv14;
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
/** 加载中：一行说明（列表为空时占满可用高度）。 */
function Loading(props) {
	return (() => {
		const __nsh_hv28 = element("view");
		prop(__nsh_hv28, "style", {
			flex: 1,
			display: "flex",
			flexDirection: "row",
			alignItems: "center",
			justifyContent: "center",
			gap: 8,
			padding: 24
		});
		const __nsh_hv29 = element("text");
		bindProp(__nsh_hv29, "style", () => ({
			fontSize: 11.5,
			color: c.muted()
		}));
		insert(__nsh_hv29, () => props.label ?? "Loading…");
		append(__nsh_hv28, __nsh_hv29);
		return __nsh_hv28;
	})();
}
/** 失败态：原因 + 重试。错误文案保留原文，便于用户搜索。 */
function LoadError(props) {
	return (() => {
		const __nsh_hv30 = element("view");
		prop(__nsh_hv30, "style", {
			display: "flex",
			flexDirection: "column",
			gap: 8,
			padding: 16
		});
		const __nsh_hv31 = element("text");
		bindProp(__nsh_hv31, "style", () => ({
			fontSize: 12.5,
			color: c.danger()
		}));
		insert(__nsh_hv31, () => `加载失败：${props.message}`);
		append(__nsh_hv30, __nsh_hv31);
		insert(__nsh_hv30, () => props.onRetry === void 0 ? null : component(Row, { get children() {
			return component(Button, {
				label: "重试",
				get onPress() {
					return props.onRetry;
				}
			});
		} }));
		return __nsh_hv30;
	})();
}
/** 占用条：0..1 的比例 + 两端说明。 */
function Meter(props) {
	return (() => {
		const __nsh_hv36 = element("view");
		prop(__nsh_hv36, "style", {
			display: "flex",
			flexDirection: "column",
			gap: 6
		});
		const __nsh_hv39 = element("view");
		bindProp(__nsh_hv39, "style", () => ({
			height: 4,
			borderRadius: r.pill,
			backgroundColor: c.hover(),
			overflow: "hidden"
		}));
		const __nsh_hv40 = element("view");
		bindProp(__nsh_hv40, "style", () => ({
			width: meterWidth(pick(props.ratio)),
			height: 4,
			borderRadius: r.pill,
			backgroundColor: props.tone === void 0 ? c.accent() : toneColor(pick(props.tone))
		}));
		append(__nsh_hv39, __nsh_hv40);
		append(__nsh_hv36, __nsh_hv39);
		insert(__nsh_hv36, cond(() => props.label !== void 0 || props.caption !== void 0, () => component(Row, {
			style: { justifyContent: "space-between" },
			get children() {
				return [(() => {
					const __nsh_hv37 = element("text");
					bindProp(__nsh_hv37, "style", () => t.meta);
					insert(__nsh_hv37, () => props.label ?? "");
					return __nsh_hv37;
				})(), (() => {
					const __nsh_hv38 = element("text");
					bindProp(__nsh_hv38, "style", () => ({
						...t.meta,
						fontVariant: ["tabular-nums"]
					}));
					insert(__nsh_hv38, () => props.caption ?? "");
					return __nsh_hv38;
				})()];
			}
		})), __nsh_hv39);
		return __nsh_hv36;
	})();
}
/** 键值对表：inspect 类页面的主体。 */
function KeyValue(props) {
	return (() => {
		const __nsh_hv41 = element("view");
		bindProp(__nsh_hv41, "style", () => ({
			display: "flex",
			flexDirection: pick(props.columns ?? 1) === 2 ? "row" : "column",
			flexWrap: "wrap",
			gap: pick(props.columns ?? 1) === 2 ? 12 : 0
		}));
		insert(__nsh_hv41, () => pick(props.rows).map(([key, value]) => component(Row, {
			get style() {
				return {
					justifyContent: "space-between",
					paddingVertical: 5,
					width: pick(props.columns ?? 1) === 2 ? "48%" : "100%",
					gap: 12
				};
			},
			get children() {
				return [(() => {
					const __nsh_hv42 = element("text");
					bindProp(__nsh_hv42, "style", () => ({
						fontSize: 12,
						color: c.muted()
					}));
					insert(__nsh_hv42, key);
					return __nsh_hv42;
				})(), (() => {
					const __nsh_hv43 = element("text");
					bindProp(__nsh_hv43, "style", () => ({
						fontSize: 12,
						color: c.text(),
						fontVariant: ["tabular-nums"]
					}));
					insert(__nsh_hv43, value);
					return __nsh_hv43;
				})()];
			}
		})));
		return __nsh_hv41;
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
					const __nsh_hv71 = element("text");
					bindProp(__nsh_hv71, "style", () => ({
						flex: 1,
						minWidth: 0,
						fontSize: 12,
						color: c.text()
					}));
					insert(__nsh_hv71, () => props.message);
					return __nsh_hv71;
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
//#region lib/model.ts
const number = (value) => Number(value ?? 0) || 0;
const clampPercent = (value) => Math.max(0, Math.min(100, value));
/** top 会输出两个采样块；第二块才是本时间窗口内的 CPU 使用率。 */
function parseCpu(output) {
	const last = [...output.matchAll(/CPU usage:\s*([\d.]+)%\s*user,\s*([\d.]+)%\s*sys,\s*([\d.]+)%\s*idle/gi)].at(-1);
	if (!last) throw new Error("top 输出中没有 CPU usage");
	return {
		user: number(last[1]),
		system: number(last[2]),
		total: clampPercent(100 - number(last[3]))
	};
}
function parseMemory(vmStat, totalText) {
	const pageSize = number(vmStat.match(/page size of\s+(\d+)\s+bytes/i)?.[1]) || 16384;
	const page = (name) => number(vmStat.match(new RegExp(`^${name}:\\s*(\\d+)`, "mi"))?.[1]);
	const active = page("Pages active") * pageSize;
	const wired = page("Pages wired down") * pageSize;
	const compressed = page("Pages occupied by compressor") * pageSize;
	const free = (page("Pages free") + page("Pages speculative")) * pageSize;
	const total = Number(totalText.trim());
	if (!Number.isFinite(total) || total <= 0) throw new Error("sysctl 未返回有效的物理内存大小");
	return {
		total,
		used: Math.max(0, Math.min(total, active + wired + compressed)),
		active,
		wired,
		compressed,
		free
	};
}
/** ps 的最后字段是 comm，可能含空格；RSS 由 KiB 转为字节。 */
function parseProcesses(output) {
	return output.split(/\r?\n/).flatMap((line) => {
		const match = line.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.+)$/);
		if (!match) return [];
		return [{
			pid: number(match[1]),
			ppid: number(match[2]),
			user: match[3],
			cpu: number(match[4]),
			memory: number(match[5]),
			rss: number(match[6]) * 1024,
			state: match[7],
			elapsed: match[8],
			command: match[9]
		}];
	});
}
function filterProcesses(rows, query) {
	const needle = query.trim().toLocaleLowerCase();
	if (!needle) return rows;
	return rows.filter((row) => `${row.pid} ${row.ppid} ${row.user} ${row.command}`.toLocaleLowerCase().includes(needle));
}
function sortProcesses(rows, key) {
	return [...rows].sort((a, b) => key === "command" ? a.command.localeCompare(b.command) || a.pid - b.pid : b[key] - a[key] || a.pid - b.pid);
}
function processName(command) {
	return command.split("/").at(-1) || command;
}
/** 仅累加物理链路口，跳过回环、未激活和虚拟/隧道口，避免重复计算。 */
function parseNetworkCounters(output) {
	let received = 0;
	let sent = 0;
	for (const line of output.split(/\r?\n/)) {
		const fields = line.trim().split(/\s+/);
		if (fields.length < 10 || !fields[2]?.startsWith("<Link#")) continue;
		const name = fields[0] ?? "";
		if (name.endsWith("*") || /^(lo|gif|stf|anpi|ap|awdl|llw|utun|ipsec)/.test(name)) continue;
		received += number(fields[6]);
		sent += number(fields[9]);
	}
	return {
		received,
		sent
	};
}
function networkRate(current, previous, elapsedSeconds) {
	if (!previous || elapsedSeconds <= 0) return {
		received: 0,
		sent: 0
	};
	const rate = (key) => current[key] >= previous[key] ? (current[key] - previous[key]) / elapsedSeconds : 0;
	return {
		received: rate("received"),
		sent: rate("sent")
	};
}
/** iostat 两次采样的第二行才是实时值，MB/s 转为字节/秒。 */
function parseDiskRate(output) {
	const row = output.split(/\r?\n/).map((line) => line.trim().split(/\s+/)).filter((fields) => fields.length >= 3 && /^[\d.]+$/.test(fields[0] ?? "") && /^[\d.]+$/.test(fields[2] ?? "")).at(-1);
	if (!row) throw new Error("iostat 输出中没有磁盘采样");
	return number(row[2]) * 1024 * 1024;
}
function parseDisk(output) {
	const match = (output.trim().split(/\r?\n/).at(-1) ?? "").match(/^(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)%\s+(.+)$/);
	if (!match) throw new Error("df 输出格式无法识别");
	return {
		total: number(match[2]) * 1024,
		used: number(match[3]) * 1024,
		available: number(match[4]) * 1024,
		mount: match[6] ?? "/"
	};
}
function appendHistory(history, sample, limit = 60) {
	const point = {
		index: (history.at(-1)?.index ?? -1) + 1,
		cpu: sample.cpu.total,
		user: sample.cpu.user,
		system: sample.cpu.system,
		memory: sample.memory.total ? sample.memory.used / sample.memory.total * 100 : 0,
		disk: sample.diskRate,
		received: sample.networkRate.received,
		sent: sample.networkRate.sent
	};
	return [...history, point].slice(-limit);
}
function formatBytes(bytes) {
	if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
	const units = [
		"B",
		"KB",
		"MB",
		"GB",
		"TB"
	];
	const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
	const value = bytes / 1024 ** index;
	return `${value >= 100 || index === 0 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[index]}`;
}
const formatRate = (bytes) => `${formatBytes(bytes)}/s`;
const formatPercent = (value) => `${value.toFixed(1)}%`;

//#endregion
//#region components/resources.tsx
function ChartCard(props) {
	return component(Card, {
		grow: true,
		get title() {
			return props.title;
		},
		get hint() {
			return props.subtitle();
		},
		get right() {
			return (() => {
				const __nsh_hv0 = element("text");
				bindProp(__nsh_hv0, "style", () => ({
					fontSize: 20,
					fontWeight: "600",
					color: c.chart(props.color ?? 0),
					fontVariant: ["tabular-nums"]
				}));
				insert(__nsh_hv0, () => props.value());
				return __nsh_hv0;
			})();
		},
		get children() {
			return [(() => {
				const __nsh_hv1 = element("view");
				bindProp(__nsh_hv1, "style", () => ({
					height: props.large ? 230 : 112,
					minHeight: props.large ? 230 : 112,
					marginTop: 4
				}));
				insert(__nsh_hv1, component(Plot, {
					get data() {
						return props.data();
					},
					x: "index",
					get y() {
						return props.field;
					},
					get yScale() {
						return props.percent ? {
							type: "linear",
							domain: [0, 100]
						} : {
							type: "linear",
							domain: [0, Math.max(1, ...props.data().map((point) => point[props.field])) * 1.15]
						};
					},
					interactive: false,
					get accessibilityLabel() {
						return `${props.title}历史曲线`;
					},
					get children() {
						return [component(Grid, {
							ticks: 4,
							get style() {
								return {
									stroke: c.line(),
									strokeWidth: 1
								};
							}
						}), component(Line, {
							curve: "linear",
							get style() {
								return {
									stroke: c.chart(props.color ?? 0),
									strokeWidth: 2
								};
							}
						})];
					}
				}));
				return __nsh_hv1;
			})(), component(Row, {
				style: { justifyContent: "space-between" },
				get children() {
					return [(() => {
						const __nsh_hv2 = element("text");
						bindProp(__nsh_hv2, "style", () => t.meta);
						const __nsh_hv3 = text("较早");
						append(__nsh_hv2, __nsh_hv3);
						return __nsh_hv2;
					})(), (() => {
						const __nsh_hv4 = element("text");
						bindProp(__nsh_hv4, "style", () => t.meta);
						const __nsh_hv5 = text("最近 ");
						const __nsh_hv6 = text(" 个采样点");
						append(__nsh_hv4, __nsh_hv5);
						append(__nsh_hv4, __nsh_hv6);
						insert(__nsh_hv4, () => props.data().length, __nsh_hv6);
						return __nsh_hv4;
					})()];
				}
			})];
		}
	});
}
function ResourceDetails(props) {
	return component(Card, {
		title: "当前采样",
		get children() {
			return props.kind === "cpu" ? (() => {
				const __nsh_hv7 = element("view");
				prop(__nsh_hv7, "style", { gap: 12 });
				insert(__nsh_hv7, [component(Row, {
					wrap: true,
					gap: 24,
					get children() {
						return [
							(() => {
								const __nsh_hv8 = element("text");
								bindProp(__nsh_hv8, "style", () => t.body);
								insert(__nsh_hv8, () => `用户 ${formatPercent(props.sample()?.cpu.user ?? 0)}`);
								return __nsh_hv8;
							})(),
							(() => {
								const __nsh_hv9 = element("text");
								bindProp(__nsh_hv9, "style", () => t.body);
								insert(__nsh_hv9, () => `系统 ${formatPercent(props.sample()?.cpu.system ?? 0)}`);
								return __nsh_hv9;
							})(),
							(() => {
								const __nsh_hv10 = element("text");
								bindProp(__nsh_hv10, "style", () => t.body);
								insert(__nsh_hv10, () => `空闲 ${formatPercent(100 - (props.sample()?.cpu.total ?? 0))}`);
								return __nsh_hv10;
							})()
						];
					}
				}), component(Meter, {
					get ratio() {
						return (props.sample()?.cpu.total ?? 0) / 100;
					},
					label: "CPU 总负载",
					tone: "info"
				})]);
				return __nsh_hv7;
			})() : props.kind === "memory" ? (() => {
				const __nsh_hv11 = element("view");
				prop(__nsh_hv11, "style", { gap: 12 });
				insert(__nsh_hv11, [component(Row, {
					wrap: true,
					gap: 20,
					get children() {
						return [
							(() => {
								const __nsh_hv12 = element("text");
								bindProp(__nsh_hv12, "style", () => t.body);
								insert(__nsh_hv12, () => `物理内存 ${formatBytes(props.sample()?.memory.total ?? 0)}`);
								return __nsh_hv12;
							})(),
							(() => {
								const __nsh_hv13 = element("text");
								bindProp(__nsh_hv13, "style", () => t.body);
								insert(__nsh_hv13, () => `已使用 ${formatBytes(props.sample()?.memory.used ?? 0)}`);
								return __nsh_hv13;
							})(),
							(() => {
								const __nsh_hv14 = element("text");
								bindProp(__nsh_hv14, "style", () => t.body);
								insert(__nsh_hv14, () => `空闲 ${formatBytes(props.sample()?.memory.free ?? 0)}`);
								return __nsh_hv14;
							})()
						];
					}
				}), component(Row, {
					wrap: true,
					gap: 20,
					get children() {
						return [
							(() => {
								const __nsh_hv15 = element("text");
								bindProp(__nsh_hv15, "style", () => t.meta);
								insert(__nsh_hv15, () => `活跃 ${formatBytes(props.sample()?.memory.active ?? 0)}`);
								return __nsh_hv15;
							})(),
							(() => {
								const __nsh_hv16 = element("text");
								bindProp(__nsh_hv16, "style", () => t.meta);
								insert(__nsh_hv16, () => `联动 ${formatBytes(props.sample()?.memory.wired ?? 0)}`);
								return __nsh_hv16;
							})(),
							(() => {
								const __nsh_hv17 = element("text");
								bindProp(__nsh_hv17, "style", () => t.meta);
								insert(__nsh_hv17, () => `压缩 ${formatBytes(props.sample()?.memory.compressed ?? 0)}`);
								return __nsh_hv17;
							})()
						];
					}
				})]);
				return __nsh_hv11;
			})() : props.kind === "disk" ? (() => {
				const __nsh_hv18 = element("view");
				prop(__nsh_hv18, "style", { gap: 12 });
				const __nsh_hv19 = element("text");
				bindProp(__nsh_hv19, "style", () => t.body);
				insert(__nsh_hv19, () => `挂载点 ${props.sample()?.disk.mount ?? "/"}`);
				const __nsh_hv20 = element("text");
				bindProp(__nsh_hv20, "style", () => t.meta);
				const __nsh_hv21 = text("吞吐量来自 disk0；容量来自根卷。");
				append(__nsh_hv20, __nsh_hv21);
				append(__nsh_hv18, __nsh_hv19);
				append(__nsh_hv18, __nsh_hv20);
				insert(__nsh_hv18, component(Meter, {
					get ratio() {
						return props.sample()?.disk.total ? (props.sample()?.disk.used ?? 0) / (props.sample()?.disk.total ?? 1) : 0;
					},
					get label() {
						return `${formatBytes(props.sample()?.disk.used ?? 0)} / ${formatBytes(props.sample()?.disk.total ?? 0)}`;
					},
					get caption() {
						return `可用 ${formatBytes(props.sample()?.disk.available ?? 0)}`;
					},
					tone: "warn"
				}), __nsh_hv20);
				return __nsh_hv18;
			})() : component(Row, {
				wrap: true,
				gap: 24,
				get children() {
					return [
						(() => {
							const __nsh_hv22 = element("text");
							bindProp(__nsh_hv22, "style", () => t.body);
							insert(__nsh_hv22, () => `接收 ${formatRate(props.sample()?.networkRate.received ?? 0)}`);
							return __nsh_hv22;
						})(),
						(() => {
							const __nsh_hv23 = element("text");
							bindProp(__nsh_hv23, "style", () => t.body);
							insert(__nsh_hv23, () => `发送 ${formatRate(props.sample()?.networkRate.sent ?? 0)}`);
							return __nsh_hv23;
						})(),
						(() => {
							const __nsh_hv24 = element("text");
							bindProp(__nsh_hv24, "style", () => t.meta);
							insert(__nsh_hv24, () => `累计接收 ${formatBytes(props.sample()?.networkTotal.received ?? 0)}`);
							return __nsh_hv24;
						})(),
						(() => {
							const __nsh_hv25 = element("text");
							bindProp(__nsh_hv25, "style", () => t.meta);
							insert(__nsh_hv25, () => `累计发送 ${formatBytes(props.sample()?.networkTotal.sent ?? 0)}`);
							return __nsh_hv25;
						})()
					];
				}
			});
		}
	});
}

//#endregion
//#region components/processes.tsx
function ProcessRow(props) {
	const cell = {
		...t.mono,
		textAlign: "right",
		fontVariant: ["tabular-nums"]
	};
	return component(Row, {
		gap: 10,
		get style() {
			return {
				minWidth: 810,
				paddingHorizontal: 10,
				paddingVertical: 7,
				borderRadius: r.control,
				backgroundColor: props.selected() ? c.hover() : "transparent",
				cursor: "default"
			};
		},
		get children() {
			return (() => {
				const __nsh_hv0 = element("view");
				prop(__nsh_hv0, "role", "button");
				bindProp(__nsh_hv0, "accessibilityLabel", () => `进程 ${props.row.pid} ${processName(props.row.command)}`);
				bindProp(__nsh_hv0, "accessibilityState", () => ({ selected: props.selected() }));
				bindProp(__nsh_hv0, "onPress", () => props.onSelect);
				bindProp(__nsh_hv0, "hoverStyle", () => ({ backgroundColor: c.hover() }));
				prop(__nsh_hv0, "style", {
					flex: 1,
					minWidth: 0,
					flexDirection: "row",
					gap: 10,
					alignItems: "center"
				});
				const __nsh_hv1 = element("text");
				bindProp(__nsh_hv1, "style", () => ({
					...t.row,
					flex: 1,
					minWidth: 0
				}));
				insert(__nsh_hv1, () => processName(props.row.command));
				const __nsh_hv2 = element("text");
				bindProp(__nsh_hv2, "style", () => ({
					...t.monoDim,
					width: 65,
					textAlign: "right"
				}));
				insert(__nsh_hv2, () => props.row.pid);
				const __nsh_hv3 = element("text");
				bindProp(__nsh_hv3, "style", () => ({
					...t.meta,
					width: 100
				}));
				insert(__nsh_hv3, () => props.row.user);
				const __nsh_hv4 = element("text");
				prop(__nsh_hv4, "style", {
					...cell,
					width: 68
				});
				insert(__nsh_hv4, () => formatPercent(props.row.cpu));
				const __nsh_hv5 = element("text");
				prop(__nsh_hv5, "style", {
					...cell,
					width: 68
				});
				insert(__nsh_hv5, () => formatPercent(props.row.memory));
				const __nsh_hv6 = element("text");
				prop(__nsh_hv6, "style", {
					...cell,
					width: 82
				});
				insert(__nsh_hv6, () => formatBytes(props.row.rss));
				const __nsh_hv7 = element("text");
				bindProp(__nsh_hv7, "style", () => ({
					...t.monoDim,
					width: 85,
					textAlign: "right"
				}));
				insert(__nsh_hv7, () => props.row.elapsed);
				append(__nsh_hv0, __nsh_hv1);
				append(__nsh_hv0, __nsh_hv2);
				append(__nsh_hv0, __nsh_hv3);
				append(__nsh_hv0, __nsh_hv4);
				append(__nsh_hv0, __nsh_hv5);
				append(__nsh_hv0, __nsh_hv6);
				append(__nsh_hv0, __nsh_hv7);
				return __nsh_hv0;
			})();
		}
	});
}
function ProcessesPage(props) {
	const query = signal("");
	const sort = signal("cpu");
	return (() => {
		const __nsh_hv8 = element("view");
		prop(__nsh_hv8, "style", {
			flex: 1,
			minHeight: 0,
			flexDirection: "column",
			gap: 10,
			padding: 14
		});
		const __nsh_hv9 = element("view");
		bindProp(__nsh_hv9, "style", () => ({
			flex: 1,
			minHeight: 180,
			borderWidth: 1,
			borderColor: c.line(),
			borderRadius: r.card,
			overflow: "hidden"
		}));
		const __nsh_hv10 = element("scroll");
		prop(__nsh_hv10, "horizontal", true);
		prop(__nsh_hv10, "style", {
			flex: 1,
			minHeight: 0
		});
		const __nsh_hv11 = element("view");
		prop(__nsh_hv11, "style", {
			minWidth: 830,
			flex: 1,
			minHeight: 0,
			flexDirection: "column"
		});
		const __nsh_hv26 = element("scroll");
		prop(__nsh_hv26, "style", {
			flex: 1,
			minHeight: 0
		});
		const __nsh_hv27 = element("view");
		prop(__nsh_hv27, "style", { padding: 4 });
		insert(__nsh_hv27, () => {
			const rows = sortProcesses(filterProcesses(props.rows(), query()), sort());
			if (rows.length === 0) return component(Empty, {
				title: "没有匹配的进程",
				get hint() {
					return query() ? "换一个搜索词试试。" : "等待下一次采样。";
				}
			});
			return rows.slice(0, 200).map((row) => component(ProcessRow, {
				row,
				selected: () => props.selected() === row.pid,
				onSelect: () => props.onSelect(row.pid)
			}));
		});
		append(__nsh_hv26, __nsh_hv27);
		append(__nsh_hv11, __nsh_hv26);
		insert(__nsh_hv11, component(Row, {
			gap: 10,
			get style() {
				return {
					minWidth: 810,
					paddingHorizontal: 10,
					paddingVertical: 8,
					borderBottomWidth: 1,
					borderBottomColor: c.line(),
					backgroundColor: c.panel()
				};
			},
			get children() {
				return [
					(() => {
						const __nsh_hv12 = element("text");
						bindProp(__nsh_hv12, "style", () => ({
							...t.label,
							flex: 1
						}));
						const __nsh_hv13 = text("进程名称");
						append(__nsh_hv12, __nsh_hv13);
						return __nsh_hv12;
					})(),
					(() => {
						const __nsh_hv14 = element("text");
						bindProp(__nsh_hv14, "style", () => ({
							...t.label,
							width: 65,
							textAlign: "right"
						}));
						const __nsh_hv15 = text("PID");
						append(__nsh_hv14, __nsh_hv15);
						return __nsh_hv14;
					})(),
					(() => {
						const __nsh_hv16 = element("text");
						bindProp(__nsh_hv16, "style", () => ({
							...t.label,
							width: 100
						}));
						const __nsh_hv17 = text("用户");
						append(__nsh_hv16, __nsh_hv17);
						return __nsh_hv16;
					})(),
					(() => {
						const __nsh_hv18 = element("text");
						bindProp(__nsh_hv18, "style", () => ({
							...t.label,
							width: 68,
							textAlign: "right"
						}));
						const __nsh_hv19 = text("CPU");
						append(__nsh_hv18, __nsh_hv19);
						return __nsh_hv18;
					})(),
					(() => {
						const __nsh_hv20 = element("text");
						bindProp(__nsh_hv20, "style", () => ({
							...t.label,
							width: 68,
							textAlign: "right"
						}));
						const __nsh_hv21 = text("内存");
						append(__nsh_hv20, __nsh_hv21);
						return __nsh_hv20;
					})(),
					(() => {
						const __nsh_hv22 = element("text");
						bindProp(__nsh_hv22, "style", () => ({
							...t.label,
							width: 82,
							textAlign: "right"
						}));
						const __nsh_hv23 = text("RSS");
						append(__nsh_hv22, __nsh_hv23);
						return __nsh_hv22;
					})(),
					(() => {
						const __nsh_hv24 = element("text");
						bindProp(__nsh_hv24, "style", () => ({
							...t.label,
							width: 85,
							textAlign: "right"
						}));
						const __nsh_hv25 = text("运行时间");
						append(__nsh_hv24, __nsh_hv25);
						return __nsh_hv24;
					})()
				];
			}
		}), __nsh_hv26);
		append(__nsh_hv10, __nsh_hv11);
		append(__nsh_hv9, __nsh_hv10);
		append(__nsh_hv8, __nsh_hv9);
		insert(__nsh_hv8, [component(Row, {
			wrap: true,
			style: { justifyContent: "space-between" },
			get children() {
				return [component(SearchField, {
					get value() {
						return query();
					},
					get onChange() {
						return query.set;
					},
					placeholder: "搜索 PID、用户或命令",
					width: 280
				}), component(Segmented, {
					get value() {
						return sort();
					},
					get onChange() {
						return sort.set;
					},
					size: "small",
					options: [
						{
							value: "cpu",
							label: "CPU"
						},
						{
							value: "memory",
							label: "内存"
						},
						{
							value: "pid",
							label: "PID"
						},
						{
							value: "command",
							label: "名称"
						}
					]
				})];
			}
		}), () => props.message() ? component(Notice, {
			get message() {
				return props.message();
			},
			get tone() {
				return props.message().startsWith("已") ? "ok" : "danger";
			}
		}) : null], __nsh_hv9);
		insert(__nsh_hv8, () => {
			const selected = props.rows().find((row) => row.pid === props.selected());
			if (!selected) return (() => {
				const __nsh_hv28 = element("text");
				bindProp(__nsh_hv28, "style", () => t.meta);
				const __nsh_hv29 = text("选择一行查看详情。最多显示排序后的前 200 个进程。");
				append(__nsh_hv28, __nsh_hv29);
				return __nsh_hv28;
			})();
			return (() => {
				const __nsh_hv30 = element("view");
				bindProp(__nsh_hv30, "style", () => ({
					gap: 8,
					padding: 12,
					borderWidth: 1,
					borderColor: c.line(),
					borderRadius: r.card,
					backgroundColor: c.panel()
				}));
				insert(__nsh_hv30, [
					component(Row, {
						style: { justifyContent: "space-between" },
						get children() {
							return [(() => {
								const __nsh_hv31 = element("view");
								prop(__nsh_hv31, "style", {
									flex: 1,
									minWidth: 0
								});
								const __nsh_hv32 = element("text");
								bindProp(__nsh_hv32, "style", () => t.h2);
								insert(__nsh_hv32, () => processName(selected.command));
								const __nsh_hv33 = element("text");
								bindProp(__nsh_hv33, "style", () => t.monoDim);
								insert(__nsh_hv33, () => selected.command);
								append(__nsh_hv31, __nsh_hv32);
								append(__nsh_hv31, __nsh_hv33);
								return __nsh_hv31;
							})(), component(Button, {
								label: "结束进程…",
								tone: "danger",
								small: true,
								get disabled() {
									return props.killing();
								},
								onPress: () => props.onConfirmChange(true)
							})];
						}
					}),
					component(KeyValue, {
						columns: 2,
						get rows() {
							return [
								["PID / PPID", `${selected.pid} / ${selected.ppid}`],
								["用户 / 状态", `${selected.user} / ${selected.state}`],
								["CPU / 内存", `${formatPercent(selected.cpu)} / ${formatPercent(selected.memory)}`],
								["RSS / 运行时间", `${formatBytes(selected.rss)} / ${selected.elapsed}`]
							];
						}
					}),
					() => props.confirming() ? component(ConfirmBar, {
						get message() {
							return `确定向 ${processName(selected.command)}（PID ${selected.pid}）发送 SIGTERM？未保存的数据可能丢失。`;
						},
						confirmLabel: "确认结束",
						get busy() {
							return props.killing();
						},
						onCancel: () => props.onConfirmChange(false),
						onConfirm: () => props.onTerminate(selected.pid)
					}) : null
				]);
				return __nsh_hv30;
			})();
		});
		return __nsh_hv8;
	})();
}

//#endregion
//#region lib/io.ts
async function output(runner, command, args, timeoutMs = 15e3) {
	const result = await runner(command, args, { timeoutMs });
	if ((result.code ?? 0) !== 0) throw new Error(`${command} 失败${result.code == null ? "" : `（${result.code}）`}：${result.stderr.trim() || "未知错误"}`);
	return result.stdout;
}
/** 所有命令直接执行、不经 shell，也不进入 SSH 会话。 */
async function collectSample(runner = run, previous = null, at = Date.now()) {
	const [top, vmStat, totalMemory, iostat, netstat, df] = await Promise.all([
		output(runner, "top", [
			"-l",
			"2",
			"-n",
			"0",
			"-s",
			"1",
			"-stats",
			"cpu,mem"
		]),
		output(runner, "vm_stat", []),
		output(runner, "sysctl", ["-n", "hw.memsize"]),
		output(runner, "iostat", [
			"-c",
			"2",
			"-w",
			"1",
			"disk0"
		]),
		output(runner, "netstat", ["-ibn"]),
		output(runner, "df", ["-k", "/"])
	]);
	const networkTotal = parseNetworkCounters(netstat);
	return {
		at,
		cpu: parseCpu(top),
		memory: parseMemory(vmStat, totalMemory),
		diskRate: parseDiskRate(iostat),
		networkTotal,
		networkRate: networkRate(networkTotal, previous?.networkTotal ?? null, previous ? (at - previous.at) / 1e3 : 0),
		disk: parseDisk(df)
	};
}
async function collectProcesses(runner = run) {
	const text = await output(runner, "ps", ["-axo", "pid=,ppid=,user=,%cpu=,%mem=,rss=,state=,etime=,comm="]);
	return parseProcesses(text);
}
async function terminateProcess(pid, runner = run) {
	if (!Number.isSafeInteger(pid) || pid <= 1) throw new Error("只能结束有效的用户进程");
	await output(runner, "kill", ["-TERM", String(pid)], 5e3);
}
function errorMessage(error) {
	return error instanceof Error ? error.message : String(error);
}

//#endregion
//#region App.tsx
const PAGES = [
	{
		id: "overview",
		label: "概览"
	},
	{
		id: "cpu",
		label: "CPU"
	},
	{
		id: "memory",
		label: "内存"
	},
	{
		id: "disk",
		label: "磁盘"
	},
	{
		id: "network",
		label: "网络"
	},
	{
		id: "processes",
		label: "进程"
	}
];
const clock = (time) => new Date(time).toLocaleTimeString("zh-CN", { hour12: false });
function ActivityMonitor() {
	const active = signal("overview");
	const autoRefresh = signal(true);
	const refreshing = signal(false);
	const loading = signal(true);
	const sample = signal(null);
	const history = signal([]);
	const processes = signal([]);
	const error = signal("");
	const selected = signal(null);
	const confirming = signal(false);
	const killing = signal(false);
	const actionMessage = signal("");
	let disposed = false;
	async function refresh() {
		if (refreshing() || disposed) return;
		refreshing.set(true);
		const [resources, list] = await Promise.allSettled([collectSample(process.run, untracked(sample)), collectProcesses(process.run)]);
		if (disposed) return;
		const failures = [];
		if (resources.status === "fulfilled") {
			sample.set(resources.value);
			history.update((rows) => appendHistory(rows, resources.value));
		} else failures.push(`资源采样：${errorMessage(resources.reason)}`);
		if (list.status === "fulfilled") processes.set(list.value);
		else failures.push(`进程列表：${errorMessage(list.reason)}`);
		error.set(failures.join("；"));
		loading.set(false);
		refreshing.set(false);
	}
	async function terminate(pid) {
		if (killing()) return;
		killing.set(true);
		actionMessage.set("");
		try {
			await terminateProcess(pid, process.run);
			actionMessage.set(`已向 PID ${pid} 发送 SIGTERM`);
			confirming.set(false);
			selected.set(null);
			await refresh();
		} catch (failure) {
			actionMessage.set(`结束失败：${errorMessage(failure)}`);
		} finally {
			if (!disposed) killing.set(false);
		}
	}
	if (process.platform !== "macos") return (() => {
		const __nsh_hv0 = element("view");
		bindProp(__nsh_hv0, "style", () => ({
			flex: 1,
			backgroundColor: c.bg(),
			padding: 20
		}));
		insert(__nsh_hv0, component(Notice, {
			message: "当前版本仅支持 macOS。",
			tone: "warn"
		}));
		return __nsh_hv0;
	})();
	effect(() => {
		untracked(refresh);
		const timer = setInterval(() => {
			if (untracked(autoRefresh)) untracked(refresh);
		}, 2500);
		return () => {
			disposed = true;
			clearInterval(timer);
		};
	});
	const memoryPercent = () => sample()?.memory.total ? (sample()?.memory.used ?? 0) / (sample()?.memory.total ?? 1) * 100 : 0;
	const sampleTime = () => sample() ? `更新于 ${clock(sample()?.at ?? 0)}` : "正在建立采样基线";
	return (() => {
		const __nsh_hv1 = element("view");
		bindProp(__nsh_hv1, "style", () => ({
			flex: 1,
			minHeight: 0,
			flexDirection: "column",
			backgroundColor: c.bg()
		}));
		const __nsh_hv2 = element("view");
		bindProp(__nsh_hv2, "style", () => ({
			flexShrink: 0,
			paddingHorizontal: 14,
			paddingTop: 12,
			paddingBottom: 9,
			borderBottomWidth: 1,
			borderBottomColor: c.line(),
			backgroundColor: c.panel(),
			gap: 10
		}));
		const __nsh_hv6 = element("scroll");
		prop(__nsh_hv6, "horizontal", true);
		prop(__nsh_hv6, "style", { flexShrink: 0 });
		insert(__nsh_hv6, component(Row, {
			gap: 4,
			get children() {
				return PAGES.map((page) => (() => {
					const __nsh_hv7 = element("view");
					prop(__nsh_hv7, "role", "button");
					bindProp(__nsh_hv7, "accessibilityLabel", () => `监视页 ${page.label}`);
					bindProp(__nsh_hv7, "accessibilityState", () => ({ selected: active() === page.id }));
					prop(__nsh_hv7, "onPress", () => active.set(page.id));
					bindProp(__nsh_hv7, "hoverStyle", () => ({ backgroundColor: c.hover() }));
					bindProp(__nsh_hv7, "style", () => ({
						height: 28,
						paddingHorizontal: 12,
						justifyContent: "center",
						borderRadius: r.control,
						backgroundColor: active() === page.id ? c.hover() : "transparent",
						borderBottomWidth: active() === page.id ? 2 : 0,
						borderBottomColor: c.accent()
					}));
					const __nsh_hv8 = element("text");
					bindProp(__nsh_hv8, "style", () => ({
						fontSize: 12,
						fontWeight: active() === page.id ? "600" : "400",
						color: active() === page.id ? c.text() : c.muted()
					}));
					insert(__nsh_hv8, () => page.label);
					append(__nsh_hv7, __nsh_hv8);
					return __nsh_hv7;
				})());
			}
		}));
		append(__nsh_hv2, __nsh_hv6);
		insert(__nsh_hv2, component(Row, {
			wrap: true,
			style: { justifyContent: "space-between" },
			get children() {
				return [component(Row, {
					gap: 8,
					get children() {
						return [(() => {
							const __nsh_hv3 = element("text");
							bindProp(__nsh_hv3, "style", () => ({
								...t.h1,
								fontSize: 16
							}));
							const __nsh_hv4 = text("活动监视器");
							append(__nsh_hv3, __nsh_hv4);
							return __nsh_hv3;
						})(), component(Badge, {
							text: "本机 · macOS",
							tone: "info",
							dot: true
						})];
					}
				}), component(Row, {
					gap: 6,
					get children() {
						return [
							(() => {
								const __nsh_hv5 = element("text");
								bindProp(__nsh_hv5, "style", () => t.meta);
								insert(__nsh_hv5, () => sampleTime());
								return __nsh_hv5;
							})(),
							component(Button, {
								get label() {
									return autoRefresh() ? "暂停" : "继续";
								},
								small: true,
								onPress: () => autoRefresh.update((value) => !value)
							}),
							component(Button, {
								get label() {
									return refreshing() ? "采样中…" : "立即刷新";
								},
								small: true,
								get disabled() {
									return refreshing();
								},
								onPress: () => void refresh()
							})
						];
					}
				})];
			}
		}), __nsh_hv6);
		append(__nsh_hv1, __nsh_hv2);
		insert(__nsh_hv1, [() => error() ? (() => {
			const __nsh_hv9 = element("view");
			prop(__nsh_hv9, "style", {
				paddingHorizontal: 14,
				paddingTop: 8
			});
			insert(__nsh_hv9, component(LoadError, {
				get message() {
					return error();
				},
				onRetry: () => void refresh()
			}));
			return __nsh_hv9;
		})() : null, () => loading() && active() !== "processes" ? component(Loading, { label: "正在采集本机资源，首次采样约需 1 秒…" }) : active() === "processes" ? component(ProcessesPage, {
			rows: processes,
			selected,
			onSelect: (pid) => {
				selected.set(pid);
				confirming.set(false);
				actionMessage.set("");
			},
			confirming,
			get onConfirmChange() {
				return confirming.set;
			},
			killing,
			onTerminate: (pid) => void terminate(pid),
			message: actionMessage
		}) : (() => {
			const __nsh_hv10 = element("scroll");
			prop(__nsh_hv10, "style", {
				flex: 1,
				minHeight: 0
			});
			const __nsh_hv11 = element("view");
			prop(__nsh_hv11, "style", {
				padding: 14,
				gap: 12,
				flexDirection: "column"
			});
			const __nsh_hv12 = element("text");
			bindProp(__nsh_hv12, "style", () => t.meta);
			const __nsh_hv13 = text("每 2.5 秒采样，保留最近 60 点（约 2 分钟）。所有数据只留在本机。");
			append(__nsh_hv12, __nsh_hv13);
			append(__nsh_hv11, __nsh_hv12);
			insert(__nsh_hv11, () => active() === "overview" ? [component(Row, {
				gap: 12,
				align: "stretch",
				get children() {
					return [component(ChartCard, {
						title: "CPU",
						subtitle: () => "总使用率 · 用户 + 系统",
						value: () => formatPercent(sample()?.cpu.total ?? 0),
						data: history,
						field: "cpu",
						percent: true
					}), component(ChartCard, {
						title: "内存",
						subtitle: () => `${formatBytes(sample()?.memory.used ?? 0)} / ${formatBytes(sample()?.memory.total ?? 0)}`,
						value: () => formatPercent(memoryPercent()),
						data: history,
						field: "memory",
						color: 1,
						percent: true
					})];
				}
			}), component(Row, {
				gap: 12,
				align: "stretch",
				get children() {
					return [component(ChartCard, {
						title: "磁盘",
						subtitle: () => "disk0 吞吐量",
						value: () => formatRate(sample()?.diskRate ?? 0),
						data: history,
						field: "disk",
						color: 3
					}), component(ChartCard, {
						title: "网络",
						subtitle: () => "接收速率 · 物理链路口",
						value: () => formatRate(sample()?.networkRate.received ?? 0),
						data: history,
						field: "received",
						color: 2
					})];
				}
			})] : active() === "cpu" ? [component(ChartCard, {
				large: true,
				title: "CPU 使用率",
				subtitle: () => "总使用率 · 0—100%",
				value: () => formatPercent(sample()?.cpu.total ?? 0),
				data: history,
				field: "cpu",
				percent: true
			}), component(ResourceDetails, {
				kind: "cpu",
				sample
			})] : active() === "memory" ? [component(ChartCard, {
				large: true,
				title: "内存压力",
				subtitle: () => "已用物理内存占比，不等同于系统内存压力",
				value: () => formatPercent(memoryPercent()),
				data: history,
				field: "memory",
				color: 1,
				percent: true
			}), component(ResourceDetails, {
				kind: "memory",
				sample
			})] : active() === "disk" ? [component(ChartCard, {
				large: true,
				title: "磁盘吞吐量",
				subtitle: () => "disk0 · 读取与写入合计",
				value: () => formatRate(sample()?.diskRate ?? 0),
				data: history,
				field: "disk",
				color: 3
			}), component(ResourceDetails, {
				kind: "disk",
				sample
			})] : [
				component(ChartCard, {
					large: true,
					title: "网络接收",
					subtitle: () => "物理链路口合计，不含回环与隧道",
					value: () => formatRate(sample()?.networkRate.received ?? 0),
					data: history,
					field: "received",
					color: 2
				}),
				component(ChartCard, {
					large: true,
					title: "网络发送",
					subtitle: () => "物理链路口合计，不含回环与隧道",
					value: () => formatRate(sample()?.networkRate.sent ?? 0),
					data: history,
					field: "sent",
					color: 4
				}),
				component(ResourceDetails, {
					kind: "network",
					sample
				})
			], __nsh_hv12);
			append(__nsh_hv10, __nsh_hv11);
			return __nsh_hv10;
		})()]);
		return __nsh_hv1;
	})();
}
mount(ActivityMonitor);

//#endregion
export { ActivityMonitor as default };