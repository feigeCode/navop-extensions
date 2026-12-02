import { append, bindProp, component, element, insert, prop, setup, text } from "nsh:rt";
import { effect, host, mount, signal, token, untracked } from "nsh";
import process from "process";
import { lstat, readFile, rename, unlink, writeFile } from "fs/promises";
import { randomUUID } from "crypto";

//#region \0nsh-app
setup(null, null, null, null, "{\"id\":\"com.navop.hosts-editor\",\"name\":\"Hosts 编辑器\",\"version\":\"0.1.0\",\"build\":1,\"development\":true}");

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
//#region pages/hosts-editor/model.ts
function hostPath(platform) {
	if (platform === "macos" || platform === "darwin" || platform === "linux") return "/etc/hosts";
	if (platform === "windows" || platform === "win32") return "%SYSTEMROOT%\\System32\\drivers\\etc\\hosts";
	throw new Error("Hosts 编辑器仅支持 macOS、Linux 和 Windows 桌面平台。");
}
function validIpv4(ip) {
	const parts = ip.split(".");
	return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}
function validIpv6(ip) {
	if (!/^[0-9a-fA-F:.]+$/.test(ip) || !ip.includes(":")) return false;
	if ((ip.match(/::/g) ?? []).length > 1) return false;
	const halves = ip.split("::");
	const left = halves[0] ? halves[0].split(":") : [];
	const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
	const groups = [...left, ...right];
	const last = groups.at(-1);
	let count = groups.length;
	if (last?.includes(".")) {
		if (!validIpv4(last)) return false;
		groups.pop();
		count += 1;
	}
	if (!groups.every((part) => /^[0-9a-fA-F]{1,4}$/.test(part))) return false;
	return halves.length === 2 ? count < 8 : count === 8;
}
function validIp(ip) {
	return validIpv4(ip) || validIpv6(ip);
}
function validHostname(name) {
	if (name.length === 0 || name.length > 253 || name.endsWith(".")) return false;
	return name.split(".").every((label) => {
		if (label.length === 0 || label.length > 63 || label.startsWith("-") || label.endsWith("-")) return false;
		return /^[A-Za-z0-9_-]+$/.test(label);
	});
}
function isValidHostEntry(ip, names) {
	return validIp(ip) && names.length > 0 && names.every(validHostname);
}
function parseEntry(candidate, raw, enabled) {
	const hash = candidate.indexOf("#");
	const body = (hash < 0 ? candidate : candidate.slice(0, hash)).trim();
	const comment = hash < 0 ? "" : candidate.slice(hash).trim();
	const parts = body.split(/\s+/).filter(Boolean);
	if (parts.length < 2 || !validIp(parts[0]) || !parts.slice(1).every(validHostname)) return null;
	return {
		kind: "entry",
		raw,
		enabled,
		ip: parts[0],
		names: parts.slice(1),
		comment
	};
}
function parseLine(raw) {
	const trimmed = raw.trim();
	if (trimmed.length === 0) return {
		kind: "blank",
		raw
	};
	if (trimmed.startsWith("#")) {
		const disabled = parseEntry(trimmed.replace(/^#+\s*/, ""), raw, false);
		if (disabled) return disabled;
		return {
			kind: "comment",
			raw
		};
	}
	return parseEntry(trimmed, raw, true) ?? {
		kind: "comment",
		raw
	};
}
function parseHosts(text) {
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const trailingNewline = text.endsWith("\n");
	const lines = text.split(/\r\n|\n/).map(parseLine);
	if (trailingNewline) lines.pop();
	return {
		lines,
		eol,
		trailingNewline
	};
}
function composeLine(line) {
	if (line.kind !== "entry") return line.raw;
	if (!line.touched) return line.raw;
	const body = [line.ip, ...line.names].join(" ");
	const comment = line.comment ? ` ${line.comment}` : "";
	return `${line.enabled ? "" : "# "}${body}${comment}`;
}
function composeHosts(document) {
	return document.lines.map(composeLine).join(document.eol) + (document.trailingNewline ? document.eol : "");
}
function toggleEntry(entry) {
	return {
		...entry,
		enabled: !entry.enabled,
		touched: true
	};
}
function newEntry(ip, names) {
	if (!isValidHostEntry(ip, names)) throw new Error("IP 地址或主机名无效。");
	return {
		kind: "entry",
		raw: `${ip} ${names.join(" ")}`,
		enabled: true,
		ip,
		names,
		comment: "",
		touched: true
	};
}

//#endregion
//#region pages/hosts-editor/io.ts
function parentPath(path) {
	const separator = path.includes("\\") ? "\\" : "/";
	const at = path.lastIndexOf(separator);
	return at < 0 ? "." : path.slice(0, at) || separator;
}
const realIo = {
	async assertRegular(path) {
		const stat = await lstat(path);
		if (stat.isSymbolicLink()) throw new Error("为避免写到其他文件，hosts 不能是符号链接；请备份后改用普通文件。");
		if (!stat.isFile()) throw new Error("hosts 路径不是普通文件，已停止保存。");
	},
	async readText(path) {
		return String(await readFile(path, "utf8"));
	},
	async writeAtomic(path, body) {
		await this.assertRegular(path);
		const temp = `${parentPath(path)}${path.includes("\\") ? "\\" : "/"}.navop-hosts-${randomUUID()}.tmp`;
		try {
			await writeFile(temp, body);
			await rename(temp, path);
		} catch (error) {
			try {
				await unlink(temp);
			} catch {}
			throw error;
		}
	}
};
/** 保存前复核外部改动，随后通过同目录临时文件原子替换。 */
async function saveHosts(path, expected, document, io = realIo) {
	if (await io.readText(path) !== expected) throw new Error("hosts 在本次读取后被其他程序修改；为避免覆盖，请重新读取后再应用修改。");
	await io.writeAtomic(path, composeHosts(document));
}

//#endregion
//#region pages/hosts-editor/App.tsx
let HOSTS_PATH = "/etc/hosts";
try {
	HOSTS_PATH = hostPath(process.platform);
} catch {}
function errorMessage(error) {
	return error instanceof Error ? error.message : String(error);
}
function shortTime(date) {
	return [
		date.getHours(),
		date.getMinutes(),
		date.getSeconds()
	].map((part) => String(part).padStart(2, "0")).join(":");
}
function Field(props) {
	return (() => {
		const __nsh_hv0 = element("view");
		prop(__nsh_hv0, "style", {
			display: "flex",
			flexDirection: "column",
			gap: 5
		});
		const __nsh_hv1 = element("text");
		bindProp(__nsh_hv1, "style", () => t.label);
		insert(__nsh_hv1, () => props.label);
		const __nsh_hv2 = element("view");
		bindProp(__nsh_hv2, "style", () => ({
			height: 32,
			paddingHorizontal: 10,
			borderRadius: r.control,
			borderWidth: 1,
			borderColor: c.field(),
			backgroundColor: c.bg(),
			justifyContent: "center"
		}));
		const __nsh_hv3 = element("input");
		bindProp(__nsh_hv3, "testID", () => props.label);
		bindProp(__nsh_hv3, "accessibilityLabel", () => props.label);
		bindProp(__nsh_hv3, "value", () => props.value);
		bindProp(__nsh_hv3, "placeholder", () => props.placeholder ?? "");
		prop(__nsh_hv3, "autoCapitalize", "none");
		prop(__nsh_hv3, "autoCorrect", false);
		prop(__nsh_hv3, "onChange", (event) => props.onChange(typeof event === "string" ? event : event.value));
		prop(__nsh_hv3, "onSubmit", () => props.onSubmit?.());
		prop(__nsh_hv3, "style", {
			flex: 1,
			fontSize: 12,
			paddingHorizontal: 0,
			borderWidth: 0,
			backgroundColor: "transparent"
		});
		append(__nsh_hv2, __nsh_hv3);
		append(__nsh_hv0, __nsh_hv1);
		append(__nsh_hv0, __nsh_hv2);
		return __nsh_hv0;
	})();
}
function nearestEntry(lines, preferred) {
	if (lines.length === 0) return null;
	const start = Math.max(0, Math.min(preferred, lines.length - 1));
	for (let index = start; index < lines.length; index += 1) if (lines[index].kind === "entry") return index;
	for (let index = start - 1; index >= 0; index -= 1) if (lines[index].kind === "entry") return index;
	return null;
}
function HostsEditor() {
	const document = signal({
		lines: [],
		eol: "\n",
		trailingNewline: true
	});
	const snapshot = signal("");
	const ready = signal(false);
	const loading = signal(true);
	const saving = signal(false);
	const error = signal(null);
	const message = signal(null);
	const loadedAt = signal("");
	const query = signal("");
	const selectedIndex = signal(null);
	const draft = signal(null);
	const draftError = signal(null);
	const pendingDelete = signal(null);
	const pendingSave = signal(false);
	const pendingReload = signal(false);
	let loadGeneration = 0;
	const entries = () => document().lines.filter((line) => line.kind === "entry");
	const visible = () => {
		const needle = query().trim().toLowerCase();
		return document().lines.flatMap((line, index) => {
			if (line.kind !== "entry") return [];
			if (needle && ![
				line.ip,
				...line.names,
				line.comment
			].join(" ").toLowerCase().includes(needle)) return [];
			return [{
				line,
				index
			}];
		});
	};
	const selected = () => {
		const index = selectedIndex();
		if (index === null) return null;
		const line = document().lines[index];
		return line?.kind === "entry" ? {
			line,
			index
		} : null;
	};
	const dirty = () => ready() && composeHosts(document()) !== snapshot();
	const preservedCount = () => document().lines.filter((line) => line.kind !== "entry").length;
	const activeCount = () => entries().filter((line) => line.enabled).length;
	function platformError() {
		try {
			hostPath(process.platform);
			return null;
		} catch (failure) {
			return errorMessage(failure);
		}
	}
	function log(level, text) {
		host.post("navop.log", {
			level,
			message: text
		});
	}
	function clearMessages() {
		message.set(null);
		error.set(null);
		draftError.set(null);
	}
	function select(index) {
		if (saving()) return;
		selectedIndex.set(index);
		draft.set(null);
		draftError.set(null);
		pendingDelete.set(null);
		pendingSave.set(false);
	}
	async function load() {
		if (loading() && ready()) return;
		const unsupported = platformError();
		const generation = ++loadGeneration;
		loading.set(true);
		error.set(null);
		message.set(null);
		pendingSave.set(false);
		pendingReload.set(false);
		pendingDelete.set(null);
		draft.set(null);
		if (unsupported !== null) {
			error.set(unsupported);
			loading.set(false);
			return;
		}
		try {
			const text = String(await readFile(HOSTS_PATH, "utf8"));
			if (generation !== loadGeneration) return;
			const parsed = parseHosts(text);
			document.set(parsed);
			snapshot.set(text);
			selectedIndex.set(nearestEntry(parsed.lines, 0));
			loadedAt.set(shortTime(/* @__PURE__ */ new Date()));
			ready.set(true);
			message.set({
				text: `已读取 ${HOSTS_PATH}，原始快照已更新。`,
				tone: "ok"
			});
		} catch (failure) {
			if (generation !== loadGeneration) return;
			const text = `读取 ${HOSTS_PATH} 失败：${errorMessage(failure)}`;
			error.set(text);
			log("error", text);
		} finally {
			if (generation === loadGeneration) loading.set(false);
		}
	}
	function beginAdd() {
		if (saving()) return;
		clearMessages();
		pendingSave.set(false);
		pendingDelete.set(null);
		draft.set({
			mode: "add",
			index: null,
			ip: "127.0.0.1",
			names: "",
			comment: ""
		});
	}
	function beginEdit() {
		const current = selected();
		if (current === null || saving()) return;
		clearMessages();
		pendingSave.set(false);
		pendingDelete.set(null);
		draft.set({
			mode: "edit",
			index: current.index,
			ip: current.line.ip,
			names: current.line.names.join(" "),
			comment: current.line.comment
		});
	}
	function updateDraft(patch) {
		const current = draft();
		if (current === null || saving()) return;
		draft.set({
			...current,
			...patch
		});
		draftError.set(null);
	}
	function applyDraft() {
		const current = draft();
		if (current === null || saving()) return;
		const ip = current.ip.trim();
		const names = current.names.trim().split(/\s+/).filter(Boolean);
		const rawComment = current.comment.trim();
		const comment = rawComment.length === 0 ? "" : rawComment.startsWith("#") ? rawComment : `# ${rawComment}`;
		if (!isValidHostEntry(ip, names)) {
			draftError.set("请输入有效 IP，以及至少一个有效主机名；多个主机名用空格分隔。");
			return;
		}
		const lines = [...document().lines];
		let index = current.index;
		if (current.mode === "add") {
			const created = {
				...newEntry(ip, names),
				comment
			};
			index = lines.length;
			lines.push(created);
			query.set("");
		} else {
			if (index === null || lines[index]?.kind !== "entry") {
				draftError.set("原条目已变化，请重新选择后再编辑。");
				return;
			}
			const original = lines[index];
			lines[index] = {
				...original,
				ip,
				names,
				comment,
				touched: true
			};
		}
		document.set({
			...document(),
			lines
		});
		selectedIndex.set(index);
		draft.set(null);
		draftError.set(null);
		pendingSave.set(false);
		message.set({
			text: current.mode === "add" ? "条目已加入，尚未写入文件。" : "修改已应用，尚未写入文件。",
			tone: "info"
		});
	}
	function toggle(index) {
		if (saving()) return;
		const lines = [...document().lines];
		const target = lines[index];
		if (target?.kind !== "entry") return;
		lines[index] = toggleEntry(target);
		document.set({
			...document(),
			lines
		});
		selectedIndex.set(index);
		draft.set(null);
		pendingDelete.set(null);
		pendingSave.set(false);
		clearMessages();
	}
	function remove(index) {
		if (saving() || pendingDelete() !== index) return;
		const target = document().lines[index];
		if (target?.kind !== "entry") return;
		const lines = document().lines.filter((_, lineIndex) => lineIndex !== index);
		document.set({
			...document(),
			lines
		});
		selectedIndex.set(nearestEntry(lines, index));
		draft.set(null);
		pendingDelete.set(null);
		pendingSave.set(false);
		message.set({
			text: `已移除 ${target.ip} ${target.names.join(" ")}，保存后生效。`,
			tone: "warn"
		});
	}
	async function save() {
		if (saving() || !dirty() || !pendingSave()) return;
		const next = {
			...document(),
			lines: [...document().lines]
		};
		const expected = snapshot();
		const output = composeHosts(next);
		saving.set(true);
		clearMessages();
		try {
			await saveHosts(HOSTS_PATH, expected, next);
			const saved = parseHosts(output);
			document.set(saved);
			snapshot.set(output);
			loadedAt.set(shortTime(/* @__PURE__ */ new Date()));
			pendingSave.set(false);
			message.set({
				text: `已原子保存 ${HOSTS_PATH}（${entries().length} 条记录）。`,
				tone: "ok"
			});
			log("info", "hosts saved");
		} catch (failure) {
			const text = `写入 ${HOSTS_PATH} 失败：${errorMessage(failure)}`;
			pendingSave.set(false);
			message.set({
				text,
				tone: "danger"
			});
			log("error", text);
		} finally {
			saving.set(false);
		}
	}
	function requestReload() {
		if (loading() || saving()) return;
		if (dirty()) pendingReload.set(true);
		else load();
	}
	function entryRow(item) {
		const { line, index } = item;
		return (() => {
			const __nsh_hv4 = element("view");
			bindProp(__nsh_hv4, "style", () => ({
				minHeight: 50,
				flexDirection: "row",
				alignItems: "center",
				gap: 9,
				paddingHorizontal: 12,
				paddingVertical: 7,
				borderBottomWidth: 1,
				borderBottomColor: c.line(),
				backgroundColor: selectedIndex() === index ? c.hover() : "transparent"
			}));
			const __nsh_hv5 = element("view");
			bindProp(__nsh_hv5, "style", () => ({
				width: 6,
				height: 6,
				borderRadius: 999,
				backgroundColor: line.enabled ? c.chart(1) : c.muted()
			}));
			const __nsh_hv6 = element("view");
			prop(__nsh_hv6, "role", "button");
			bindProp(__nsh_hv6, "accessibilityLabel", () => `选择 ${line.names.join(" ")}`);
			bindProp(__nsh_hv6, "accessibilityState", () => ({ selected: selectedIndex() === index }));
			prop(__nsh_hv6, "onPress", () => select(index));
			bindProp(__nsh_hv6, "hoverStyle", () => ({ backgroundColor: c.hover() }));
			prop(__nsh_hv6, "style", {
				flex: 1,
				minWidth: 0,
				flexDirection: "row",
				alignItems: "center",
				gap: 10,
				cursor: "default"
			});
			const __nsh_hv7 = element("view");
			prop(__nsh_hv7, "style", {
				width: 112,
				flexShrink: 0,
				gap: 2
			});
			const __nsh_hv8 = element("text");
			bindProp(__nsh_hv8, "style", () => ({
				...t.mono,
				numberOfLines: 1
			}));
			insert(__nsh_hv8, () => line.ip);
			const __nsh_hv9 = element("text");
			bindProp(__nsh_hv9, "style", () => ({
				...t.meta,
				fontSize: 10,
				numberOfLines: 1
			}));
			insert(__nsh_hv9, () => `第 ${index + 1} 行 · ${line.enabled ? "已启用" : "已禁用"}`);
			append(__nsh_hv7, __nsh_hv8);
			append(__nsh_hv7, __nsh_hv9);
			const __nsh_hv10 = element("view");
			prop(__nsh_hv10, "style", {
				flex: 1,
				minWidth: 0,
				gap: 2
			});
			const __nsh_hv11 = element("text");
			bindProp(__nsh_hv11, "style", () => ({
				...t.row,
				fontSize: 12,
				numberOfLines: 1,
				color: line.enabled ? c.text() : c.muted()
			}));
			insert(__nsh_hv11, () => line.names.join(" "));
			const __nsh_hv12 = element("text");
			bindProp(__nsh_hv12, "style", () => ({
				...t.meta,
				numberOfLines: 1
			}));
			insert(__nsh_hv12, () => line.comment || "无行内注释");
			append(__nsh_hv10, __nsh_hv11);
			append(__nsh_hv10, __nsh_hv12);
			append(__nsh_hv6, __nsh_hv7);
			append(__nsh_hv6, __nsh_hv10);
			append(__nsh_hv4, __nsh_hv5);
			append(__nsh_hv4, __nsh_hv6);
			insert(__nsh_hv4, component(Button, {
				get label() {
					return line.enabled ? "禁用" : "启用";
				},
				small: true,
				get disabled() {
					return saving();
				},
				onPress: () => toggle(index)
			}));
			return __nsh_hv4;
		})();
	}
	function editForm(current) {
		return (() => {
			const __nsh_hv13 = element("view");
			prop(__nsh_hv13, "style", {
				flex: 1,
				minHeight: 0,
				padding: 16,
				gap: 14
			});
			const __nsh_hv15 = element("view");
			prop(__nsh_hv15, "style", { flex: 1 });
			append(__nsh_hv13, __nsh_hv15);
			insert(__nsh_hv13, [
				component(Row, {
					style: { justifyContent: "space-between" },
					get children() {
						return [(() => {
							const __nsh_hv14 = element("text");
							bindProp(__nsh_hv14, "style", () => t.h1);
							insert(__nsh_hv14, () => current.mode === "add" ? "新增条目" : "编辑条目");
							return __nsh_hv14;
						})(), component(Button, {
							label: "取消",
							small: true,
							onPress: () => {
								draft.set(null);
								draftError.set(null);
							}
						})];
					}
				}),
				component(Field, {
					label: "IP 地址",
					get value() {
						return current.ip;
					},
					placeholder: "127.0.0.1 或 ::1",
					onChange: (ip) => updateDraft({ ip })
				}),
				component(Field, {
					label: "主机名",
					get value() {
						return current.names;
					},
					placeholder: "localhost api.local",
					onChange: (names) => updateDraft({ names }),
					onSubmit: applyDraft
				}),
				component(Field, {
					label: "行内注释",
					get value() {
						return current.comment;
					},
					placeholder: "# 可选说明",
					onChange: (comment) => updateDraft({ comment }),
					onSubmit: applyDraft
				}),
				() => draftError() === null ? null : component(Notice, {
					get message() {
						return draftError() ?? "";
					},
					tone: "danger"
				})
			], __nsh_hv15);
			insert(__nsh_hv13, component(Button, {
				get label() {
					return current.mode === "add" ? "添加到列表" : "应用修改";
				},
				tone: "primary",
				onPress: applyDraft
			}));
			return __nsh_hv13;
		})();
	}
	function detail() {
		const currentDraft = draft();
		if (currentDraft !== null) return editForm(currentDraft);
		const current = selected();
		if (current === null) return component(Empty, {
			title: "选择一条主机记录",
			hint: "在左侧选择后可编辑 IP、主机名与行内注释；也可直接新增。"
		});
		const { line, index } = current;
		return (() => {
			const __nsh_hv16 = element("view");
			prop(__nsh_hv16, "style", {
				flex: 1,
				minHeight: 0
			});
			const __nsh_hv17 = element("scroll");
			prop(__nsh_hv17, "style", {
				flex: 1,
				minHeight: 0
			});
			const __nsh_hv18 = element("view");
			prop(__nsh_hv18, "style", {
				padding: 16,
				gap: 16
			});
			const __nsh_hv23 = element("view");
			bindProp(__nsh_hv23, "style", () => ({
				height: 1,
				backgroundColor: c.line()
			}));
			const __nsh_hv24 = element("view");
			prop(__nsh_hv24, "style", { gap: 6 });
			const __nsh_hv25 = element("text");
			bindProp(__nsh_hv25, "style", () => t.label);
			const __nsh_hv26 = text("行内注释");
			append(__nsh_hv25, __nsh_hv26);
			const __nsh_hv27 = element("text");
			bindProp(__nsh_hv27, "style", () => ({
				...t.body,
				color: line.comment ? c.text() : c.muted(),
				userSelect: "text"
			}));
			insert(__nsh_hv27, () => line.comment || "无");
			append(__nsh_hv24, __nsh_hv25);
			append(__nsh_hv24, __nsh_hv27);
			const __nsh_hv28 = element("view");
			prop(__nsh_hv28, "style", { gap: 6 });
			const __nsh_hv29 = element("text");
			bindProp(__nsh_hv29, "style", () => t.label);
			const __nsh_hv30 = text("原始行");
			append(__nsh_hv29, __nsh_hv30);
			const __nsh_hv31 = element("view");
			bindProp(__nsh_hv31, "style", () => ({
				padding: 10,
				borderRadius: r.control,
				backgroundColor: c.hover()
			}));
			const __nsh_hv32 = element("text");
			bindProp(__nsh_hv32, "style", () => ({
				...t.mono,
				userSelect: "text"
			}));
			insert(__nsh_hv32, () => line.raw);
			append(__nsh_hv31, __nsh_hv32);
			const __nsh_hv33 = element("text");
			bindProp(__nsh_hv33, "style", () => t.meta);
			const __nsh_hv34 = text("未编辑的记录保持原始空白与注释；修改后会规范化这一条目。");
			append(__nsh_hv33, __nsh_hv34);
			append(__nsh_hv28, __nsh_hv29);
			append(__nsh_hv28, __nsh_hv31);
			append(__nsh_hv28, __nsh_hv33);
			append(__nsh_hv18, __nsh_hv23);
			append(__nsh_hv18, __nsh_hv24);
			append(__nsh_hv18, __nsh_hv28);
			insert(__nsh_hv18, [component(Row, {
				style: {
					justifyContent: "space-between",
					alignItems: "flex-start"
				},
				get children() {
					return [(() => {
						const __nsh_hv19 = element("view");
						prop(__nsh_hv19, "style", {
							flex: 1,
							minWidth: 0,
							gap: 5
						});
						const __nsh_hv21 = element("text");
						bindProp(__nsh_hv21, "style", () => ({
							...t.mono,
							fontSize: 13,
							userSelect: "text"
						}));
						insert(__nsh_hv21, () => line.ip);
						const __nsh_hv22 = element("text");
						bindProp(__nsh_hv22, "style", () => ({
							...t.body,
							userSelect: "text"
						}));
						insert(__nsh_hv22, () => line.names.join(" "));
						append(__nsh_hv19, __nsh_hv21);
						append(__nsh_hv19, __nsh_hv22);
						insert(__nsh_hv19, component(Row, {
							gap: 7,
							get children() {
								return [(() => {
									const __nsh_hv20 = element("text");
									bindProp(__nsh_hv20, "style", () => t.h1);
									insert(__nsh_hv20, `条目 · 第 ${index + 1} 行`);
									return __nsh_hv20;
								})(), component(Badge, {
									get text() {
										return line.enabled ? "已启用" : "已禁用";
									},
									get tone() {
										return line.enabled ? "ok" : "neutral";
									}
								})];
							}
						}), __nsh_hv21);
						return __nsh_hv19;
					})(), component(Row, {
						gap: 6,
						get children() {
							return [component(Button, {
								label: "编辑",
								small: true,
								tone: "primary",
								onPress: beginEdit
							}), component(Button, {
								label: "删除",
								small: true,
								tone: "danger",
								onPress: () => {
									pendingDelete.set(index);
									pendingSave.set(false);
								}
							})];
						}
					})];
				}
			}), () => pendingDelete() !== index ? null : component(ConfirmBar, {
				get message() {
					return `从待保存列表删除 ${line.ip} ${line.names.join(" ")}？`;
				},
				confirmLabel: "删除条目",
				onConfirm: () => remove(index),
				onCancel: () => pendingDelete.set(null)
			})], __nsh_hv23);
			append(__nsh_hv17, __nsh_hv18);
			append(__nsh_hv16, __nsh_hv17);
			return __nsh_hv16;
		})();
	}
	function body() {
		return (() => {
			const __nsh_hv35 = element("view");
			prop(__nsh_hv35, "style", {
				flex: 1,
				minHeight: 0,
				flexDirection: "row"
			});
			const __nsh_hv36 = element("view");
			bindProp(__nsh_hv36, "style", () => ({
				width: "56%",
				minWidth: 0,
				minHeight: 0,
				borderRightWidth: 1,
				borderRightColor: c.line(),
				flexDirection: "column"
			}));
			insert(__nsh_hv36, [component(Row, {
				get style() {
					return {
						paddingHorizontal: 12,
						paddingVertical: 8,
						justifyContent: "space-between",
						borderBottomWidth: 1,
						borderBottomColor: c.line()
					};
				},
				get children() {
					return [(() => {
						const __nsh_hv37 = element("text");
						bindProp(__nsh_hv37, "style", () => t.label);
						const __nsh_hv38 = text("主机记录");
						append(__nsh_hv37, __nsh_hv38);
						return __nsh_hv37;
					})(), (() => {
						const __nsh_hv39 = element("text");
						bindProp(__nsh_hv39, "style", () => ({
							...t.meta,
							numberOfLines: 1
						}));
						insert(__nsh_hv39, () => `${visible().length} / ${entries().length} 条`);
						return __nsh_hv39;
					})()];
				}
			}), () => visible().length === 0 ? component(Empty, {
				get title() {
					return query().trim() ? "没有匹配的记录" : "暂无主机记录";
				},
				get hint() {
					return query().trim() ? "试试其他 IP、主机名或注释关键字。" : "点击「新增」创建第一条记录。";
				}
			}) : (() => {
				const __nsh_hv40 = element("scroll");
				prop(__nsh_hv40, "style", {
					flex: 1,
					minHeight: 0
				});
				const __nsh_hv41 = element("view");
				prop(__nsh_hv41, "style", { flexDirection: "column" });
				insert(__nsh_hv41, () => visible().map(entryRow));
				append(__nsh_hv40, __nsh_hv41);
				return __nsh_hv40;
			})()]);
			const __nsh_hv42 = element("view");
			bindProp(__nsh_hv42, "style", () => ({
				flex: 1,
				minWidth: 0,
				minHeight: 0,
				backgroundColor: c.panel(),
				flexDirection: "column"
			}));
			insert(__nsh_hv42, () => detail());
			append(__nsh_hv35, __nsh_hv36);
			append(__nsh_hv35, __nsh_hv42);
			return __nsh_hv35;
		})();
	}
	effect(() => {
		untracked(() => load());
		return () => {
			loadGeneration += 1;
		};
	});
	return (() => {
		const __nsh_hv43 = element("view");
		bindProp(__nsh_hv43, "style", () => ({
			flex: 1,
			minWidth: 0,
			minHeight: 0,
			flexDirection: "column",
			backgroundColor: c.bg()
		}));
		const __nsh_hv44 = element("view");
		bindProp(__nsh_hv44, "style", () => ({
			flexShrink: 0,
			paddingHorizontal: 14,
			paddingVertical: 10,
			gap: 9,
			borderBottomWidth: 1,
			borderBottomColor: c.line()
		}));
		insert(__nsh_hv44, [component(Row, {
			wrap: true,
			gap: 8,
			style: { justifyContent: "space-between" },
			get children() {
				return [component(Row, {
					wrap: true,
					gap: 8,
					get children() {
						return [
							(() => {
								const __nsh_hv45 = element("text");
								bindProp(__nsh_hv45, "style", () => t.h1);
								const __nsh_hv46 = text("Hosts 编辑器");
								append(__nsh_hv45, __nsh_hv46);
								return __nsh_hv45;
							})(),
							(() => {
								const __nsh_hv47 = element("text");
								bindProp(__nsh_hv47, "style", () => ({
									...t.monoDim,
									userSelect: "text"
								}));
								insert(__nsh_hv47, HOSTS_PATH);
								return __nsh_hv47;
							})(),
							() => error() !== null && !ready() ? component(Badge, {
								text: "读取失败",
								tone: "danger"
							}) : ready() ? component(Badge, {
								text: "读取正常",
								tone: "ok",
								dot: true
							}) : component(Badge, { text: "正在检查" }),
							component(Badge, { text: "写入权限在保存时校验" })
						];
					}
				}), component(Row, {
					gap: 7,
					get children() {
						return [component(SearchField, {
							get value() {
								return query();
							},
							get onChange() {
								return query.set;
							},
							placeholder: "搜索 IP / 主机名 / 注释",
							width: 250
						}), component(Button, {
							label: "新增",
							small: true,
							tone: "primary",
							get disabled() {
								return !ready() || loading() || saving();
							},
							onPress: beginAdd
						})];
					}
				})];
			}
		}), component(Row, {
			gap: 8,
			get children() {
				return [
					(() => {
						const __nsh_hv48 = element("text");
						bindProp(__nsh_hv48, "style", () => t.meta);
						insert(__nsh_hv48, () => loadedAt() ? `读取于 ${loadedAt()}` : "尚未读取");
						return __nsh_hv48;
					})(),
					(() => {
						const __nsh_hv49 = element("text");
						bindProp(__nsh_hv49, "style", () => t.meta);
						const __nsh_hv50 = text("·");
						append(__nsh_hv49, __nsh_hv50);
						return __nsh_hv49;
					})(),
					(() => {
						const __nsh_hv51 = element("text");
						bindProp(__nsh_hv51, "style", () => t.meta);
						insert(__nsh_hv51, () => `${preservedCount()} 行注释、空行或无法识别内容原样保留`);
						return __nsh_hv51;
					})()
				];
			}
		})]);
		const __nsh_hv54 = element("view");
		bindProp(__nsh_hv54, "style", () => ({
			flexShrink: 0,
			borderTopWidth: 1,
			borderTopColor: c.line(),
			backgroundColor: c.panel()
		}));
		insert(__nsh_hv54, [() => pendingReload() ? (() => {
			const __nsh_hv55 = element("view");
			prop(__nsh_hv55, "style", { padding: 10 });
			insert(__nsh_hv55, component(ConfirmBar, {
				message: "重新读取会丢弃全部未保存修改，且不能恢复。继续？",
				confirmLabel: "丢弃并重读",
				get busy() {
					return loading();
				},
				onConfirm: () => void load(),
				onCancel: () => pendingReload.set(false)
			}));
			return __nsh_hv55;
		})() : pendingSave() ? (() => {
			const __nsh_hv56 = element("view");
			prop(__nsh_hv56, "style", { padding: 10 });
			insert(__nsh_hv56, component(ConfirmBar, {
				get message() {
					return `将 ${entries().length} 条记录写入 ${HOSTS_PATH}？保存前会复核外部变更；写错可能影响域名解析。`;
				},
				confirmLabel: "确认写入",
				get busy() {
					return saving();
				},
				onConfirm: () => void save(),
				onCancel: () => pendingSave.set(false)
			}));
			return __nsh_hv56;
		})() : null, component(Row, {
			wrap: true,
			gap: 10,
			style: {
				paddingHorizontal: 14,
				paddingVertical: 10,
				justifyContent: "space-between"
			},
			get children() {
				return [(() => {
					const __nsh_hv57 = element("view");
					prop(__nsh_hv57, "style", {
						flex: 1,
						minWidth: 180,
						gap: 2
					});
					const __nsh_hv58 = element("text");
					bindProp(__nsh_hv58, "style", () => ({
						...t.body,
						fontSize: 12,
						color: dirty() ? c.chart(4) : c.muted()
					}));
					insert(__nsh_hv58, () => dirty() ? "有未保存修改" : ready() ? "已与磁盘同步" : "尚未载入文件");
					const __nsh_hv59 = element("text");
					bindProp(__nsh_hv59, "style", () => ({
						...t.meta,
						numberOfLines: 1
					}));
					insert(__nsh_hv59, () => `${entries().length} 条 · ${activeCount()} 启用 / ${entries().length - activeCount()} 禁用 · ${document().eol === "\r\n" ? "CRLF" : "LF"}`);
					append(__nsh_hv57, __nsh_hv58);
					append(__nsh_hv57, __nsh_hv59);
					return __nsh_hv57;
				})(), component(Row, {
					gap: 7,
					get children() {
						return [component(Button, {
							get label() {
								return loading() ? "读取中…" : "重新读取";
							},
							small: true,
							get disabled() {
								return !ready() || loading() || saving();
							},
							onPress: requestReload
						}), component(Button, {
							get label() {
								return saving() ? "保存中…" : "保存更改";
							},
							small: true,
							tone: "primary",
							get disabled() {
								return !dirty() || saving() || loading();
							},
							onPress: () => {
								if (dirty() && !saving()) {
									pendingSave.set(true);
									pendingReload.set(false);
								}
							}
						})];
					}
				})];
			}
		})]);
		append(__nsh_hv43, __nsh_hv44);
		append(__nsh_hv43, __nsh_hv54);
		insert(__nsh_hv43, [
			() => message() === null ? null : (() => {
				const __nsh_hv52 = element("view");
				prop(__nsh_hv52, "style", {
					flexShrink: 0,
					paddingHorizontal: 14,
					paddingTop: 8
				});
				insert(__nsh_hv52, component(Notice, {
					get message() {
						return message()?.text ?? "";
					},
					get tone() {
						return message()?.tone ?? "neutral";
					}
				}));
				return __nsh_hv52;
			})(),
			() => error() !== null && ready() ? (() => {
				const __nsh_hv53 = element("view");
				prop(__nsh_hv53, "style", {
					flexShrink: 0,
					paddingHorizontal: 14,
					paddingTop: 8
				});
				insert(__nsh_hv53, component(Notice, {
					get message() {
						return error() ?? "";
					},
					tone: "danger"
				}));
				return __nsh_hv53;
			})() : null,
			() => loading() && !ready() ? component(Loading, { label: `正在读取 ${HOSTS_PATH}…` }) : null,
			() => !loading() && !ready() ? component(LoadError, {
				get message() {
					return error() ?? "无法打开 Hosts 文件。";
				},
				onRetry: () => void load()
			}) : null,
			() => ready() ? body() : null
		], __nsh_hv54);
		return __nsh_hv43;
	})();
}

//#endregion
//#region App.tsx
mount(HostsEditor);

//#endregion