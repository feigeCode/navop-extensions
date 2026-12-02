import { append, bindProp, component, cond, element, insert, prop, setup, text } from "nsh:rt";
import { Clipboard, host, mount, signal, token } from "nsh";
import { createHash, createHmac, randomBytes, randomUUID } from "crypto";
import { Buffer } from "buffer";

//#region \0nsh-app
setup(null, null, null, null, "{\"id\":\"com.navop.tools.developer-toolbox\",\"name\":\"加解密\",\"version\":\"0.4.2\",\"build\":1,\"development\":true}");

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
/** 页头工具栏：左侧标题/计数，右侧控件。高度固定 44，去掉描边盒子堆叠。 */
function Toolbar(props) {
	return component(Row, {
		gap: 10,
		get style() {
			return {
				height: 44,
				flexShrink: 0,
				paddingHorizontal: 14,
				borderBottomWidth: 1,
				borderBottomColor: c.line(),
				justifyContent: "space-between"
			};
		},
		get children() {
			return [component(Row, {
				gap: 8,
				style: {
					minWidth: 0,
					flex: 1
				},
				get children() {
					return [
						cond(() => props.title !== void 0, () => (() => {
							const __nsh_hv47 = element("text");
							bindProp(__nsh_hv47, "style", () => ({
								...t.h2,
								numberOfLines: 1
							}));
							insert(__nsh_hv47, () => props.title ?? "");
							return __nsh_hv47;
						})()),
						cond(() => props.hint !== void 0, () => (() => {
							const __nsh_hv48 = element("text");
							bindProp(__nsh_hv48, "style", () => ({
								...t.meta,
								numberOfLines: 1
							}));
							insert(__nsh_hv48, () => props.hint ?? "");
							return __nsh_hv48;
						})()),
						() => props.children
					];
				}
			}), component(Row, {
				gap: 6,
				style: { flexShrink: 0 },
				get children() {
					return cond(() => props.right !== void 0, () => () => props.right);
				}
			})];
		}
	});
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
//#region pages/text-codec/App.tsx
const encoder$1 = new TextEncoder();
const decoder$1 = new TextDecoder("utf-8", { fatal: true });
function Field(props) {
	return (() => {
		const __nsh_hv0 = element("view");
		bindProp(__nsh_hv0, "style", () => ({
			height: 32,
			paddingHorizontal: 10,
			borderRadius: r.control,
			borderWidth: 1,
			borderColor: c.field(),
			backgroundColor: c.bg()
		}));
		const __nsh_hv1 = element("input");
		bindProp(__nsh_hv1, "value", () => props.value);
		bindProp(__nsh_hv1, "placeholder", () => props.placeholder);
		bindProp(__nsh_hv1, "masked", () => props.masked);
		prop(__nsh_hv1, "autoCapitalize", "none");
		prop(__nsh_hv1, "autoCorrect", false);
		prop(__nsh_hv1, "onChange", (event) => props.onChange(typeof event === "string" ? event : event.value));
		prop(__nsh_hv1, "style", {
			flex: 1,
			fontSize: 12,
			paddingHorizontal: 0,
			borderWidth: 0,
			backgroundColor: "transparent"
		});
		append(__nsh_hv0, __nsh_hv1);
		return __nsh_hv0;
	})();
}
function Editor$1(props) {
	return (() => {
		const __nsh_hv2 = element("view");
		bindProp(__nsh_hv2, "style", () => ({
			flex: 1,
			minHeight: 220,
			borderWidth: 1,
			borderColor: c.field(),
			borderRadius: r.control,
			backgroundColor: c.bg(),
			padding: 12
		}));
		const __nsh_hv3 = element("input");
		bindProp(__nsh_hv3, "accessibilityLabel", () => props.label);
		bindProp(__nsh_hv3, "testID", () => props.label);
		bindProp(__nsh_hv3, "value", () => props.value);
		bindProp(__nsh_hv3, "placeholder", () => props.placeholder);
		prop(__nsh_hv3, "multiline", true);
		bindProp(__nsh_hv3, "readonly", () => props.readonly === true);
		prop(__nsh_hv3, "onChange", (event) => props.onChange(typeof event === "string" ? event : event.value));
		prop(__nsh_hv3, "style", {
			flex: 1,
			fontSize: 12.5,
			lineHeight: 20,
			fontVariant: ["tabular-nums"],
			paddingHorizontal: 0,
			borderWidth: 0,
			backgroundColor: "transparent"
		});
		append(__nsh_hv2, __nsh_hv3);
		return __nsh_hv2;
	})();
}
function encode(source, codec) {
	if (codec === "url") return encodeURIComponent(source);
	const bytes = Buffer.from(source, "utf8");
	if (codec === "hex") return bytes.toString("hex");
	const result = bytes.toString("base64");
	return codec === "base64url" ? result.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : result;
}
function decode(source, codec) {
	if (codec === "url") return decodeURIComponent(source);
	const compact = source.replace(/\s+/g, "");
	if (codec === "hex") {
		if (!/^(?:[0-9a-fA-F]{2})*$/.test(compact)) throw new Error("Hex 必须是偶数长度的十六进制字符。");
		return decoder$1.decode(Buffer.from(compact, "hex"));
	}
	const url = codec === "base64url";
	if (!(url ? /^[A-Za-z0-9_-]+={0,2}$/ : /^[A-Za-z0-9+/]+={0,2}$/).test(compact)) throw new Error("输入包含此编码不允许的字符或补位。");
	const normalized = (url ? compact.replace(/-/g, "+").replace(/_/g, "/") : compact).replace(/=+$/, "");
	if (normalized.length % 4 === 1) throw new Error("Base64 长度无效。");
	const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
	const text = decoder$1.decode(Buffer.from(padded, "base64"));
	if (encode(text, codec) !== (url ? compact.replace(/=+$/, "") : padded)) throw new Error("编码包含非规范内容。");
	return text;
}
function App$2() {
	const mode = signal("codec");
	const codec = signal("base64");
	const direction = signal("encode");
	const input = signal("");
	const output = signal("");
	const algorithm = signal("sha256");
	const key = signal("");
	const useHmac = signal(false);
	const error = signal(null);
	const notice = signal(null);
	function transform() {
		try {
			if (mode() === "codec") output.set(direction() === "encode" ? encode(input(), codec()) : decode(input(), codec()));
			else if (useHmac()) {
				if (!key()) throw new Error("HMAC 需要非空密钥。");
				output.set(createHmac(algorithm(), encoder$1.encode(key())).update(encoder$1.encode(input())).digest("hex"));
			} else output.set(createHash(algorithm()).update(input(), "utf8").digest("hex"));
			error.set(null);
			notice.set(null);
		} catch (failure) {
			output.set("");
			error.set(failure instanceof Error ? failure.message : String(failure));
		}
	}
	async function copy() {
		if (!output()) return;
		await Clipboard.writeText(output());
		notice.set("已复制结果。");
	}
	function swap() {
		if (!output()) return;
		input.set(output());
		output.set("");
		direction.set(direction() === "encode" ? "decode" : "encode");
		error.set(null);
	}
	const title = () => mode() === "codec" ? {
		base64: "Base64",
		base64url: "Base64URL",
		hex: "Hex",
		url: "URL"
	}[codec()] : `${useHmac() ? "HMAC-" : ""}${algorithm().toUpperCase()}`;
	return (() => {
		const __nsh_hv4 = element("view");
		bindProp(__nsh_hv4, "style", () => ({
			flex: 1,
			minHeight: 0,
			backgroundColor: c.bg()
		}));
		const __nsh_hv5 = element("view");
		bindProp(__nsh_hv5, "style", () => ({
			paddingHorizontal: 16,
			paddingVertical: 10,
			borderBottomWidth: 1,
			borderBottomColor: c.line()
		}));
		insert(__nsh_hv5, [component(Row, {
			wrap: true,
			gap: 8,
			style: { justifyContent: "space-between" },
			get children() {
				return [component(Segmented, {
					options: [{
						value: "codec",
						label: "文本编码"
					}, {
						value: "digest",
						label: "摘要 / HMAC"
					}],
					get value() {
						return mode();
					},
					onChange: (value) => {
						mode.set(value);
						output.set("");
						error.set(null);
					}
				}), () => mode() === "codec" ? component(Row, {
					gap: 8,
					wrap: true,
					get children() {
						return [component(Segmented, {
							options: [
								{
									value: "base64",
									label: "Base64"
								},
								{
									value: "base64url",
									label: "Base64URL"
								},
								{
									value: "hex",
									label: "Hex"
								},
								{
									value: "url",
									label: "URL"
								}
							],
							get value() {
								return codec();
							},
							get onChange() {
								return codec.set;
							}
						}), component(Segmented, {
							options: [{
								value: "encode",
								label: "编码"
							}, {
								value: "decode",
								label: "解码"
							}],
							get value() {
								return direction();
							},
							get onChange() {
								return direction.set;
							}
						})];
					}
				}) : component(Row, {
					gap: 8,
					wrap: true,
					get children() {
						return [component(Segmented, {
							options: [
								{
									value: "sha1",
									label: "SHA-1"
								},
								{
									value: "sha256",
									label: "SHA-256"
								},
								{
									value: "sha512",
									label: "SHA-512"
								}
							],
							get value() {
								return algorithm();
							},
							get onChange() {
								return algorithm.set;
							}
						}), component(Button, {
							get label() {
								return useHmac() ? "使用 HMAC" : "普通摘要";
							},
							small: true,
							get tone() {
								return useHmac() ? "primary" : "ghost";
							},
							onPress: () => {
								useHmac.set(!useHmac());
								output.set("");
							}
						})];
					}
				})];
			}
		}), () => mode() === "digest" && useHmac() ? (() => {
			const __nsh_hv6 = element("view");
			prop(__nsh_hv6, "style", { paddingTop: 8 });
			insert(__nsh_hv6, component(Field, {
				get value() {
					return key();
				},
				get onChange() {
					return key.set;
				},
				placeholder: "HMAC 密钥（仅在本机使用，不保存）",
				masked: true
			}));
			return __nsh_hv6;
		})() : null]);
		const __nsh_hv7 = element("view");
		prop(__nsh_hv7, "style", {
			flex: 1,
			minHeight: 0,
			padding: 16
		});
		insert(__nsh_hv7, component(Row, {
			wrap: true,
			gap: 14,
			align: "stretch",
			style: { flex: 1 },
			get children() {
				return [(() => {
					const __nsh_hv8 = element("view");
					prop(__nsh_hv8, "style", {
						flex: 1,
						flexBasis: 300,
						minWidth: 280,
						minHeight: 0,
						gap: 7
					});
					insert(__nsh_hv8, [component(Row, { get children() {
						return [(() => {
							const __nsh_hv9 = element("text");
							bindProp(__nsh_hv9, "style", () => t.h2);
							const __nsh_hv10 = text("输入");
							append(__nsh_hv9, __nsh_hv10);
							return __nsh_hv9;
						})(), (() => {
							const __nsh_hv11 = element("text");
							bindProp(__nsh_hv11, "style", () => t.meta);
							insert(__nsh_hv11, () => `${input().length} 字符`);
							return __nsh_hv11;
						})()];
					} }), component(Editor$1, {
						label: "编码输入",
						get value() {
							return input();
						},
						onChange: (value) => {
							input.set(value);
							error.set(null);
						},
						placeholder: "粘贴文本；选择编码或摘要类型后执行"
					})]);
					return __nsh_hv8;
				})(), (() => {
					const __nsh_hv12 = element("view");
					prop(__nsh_hv12, "style", {
						flex: 1,
						flexBasis: 300,
						minWidth: 280,
						minHeight: 0,
						gap: 7
					});
					insert(__nsh_hv12, [component(Row, { get children() {
						return [(() => {
							const __nsh_hv13 = element("text");
							bindProp(__nsh_hv13, "style", () => t.h2);
							const __nsh_hv14 = text("结果");
							append(__nsh_hv13, __nsh_hv14);
							return __nsh_hv13;
						})(), (() => {
							const __nsh_hv15 = element("text");
							bindProp(__nsh_hv15, "style", () => t.meta);
							insert(__nsh_hv15, () => title());
							return __nsh_hv15;
						})()];
					} }), () => output() ? (() => {
						const __nsh_hv16 = element("view");
						prop(__nsh_hv16, "selectable", true);
						prop(__nsh_hv16, "style", {
							flex: 1,
							minHeight: 220
						});
						insert(__nsh_hv16, component(Editor$1, {
							label: "编码结果",
							get value() {
								return output();
							},
							onChange: () => {},
							placeholder: "",
							readonly: true
						}));
						return __nsh_hv16;
					})() : component(Empty, {
						title: "等待处理",
						hint: "输入内容后点击执行，结果可编辑回填或复制。"
					})]);
					return __nsh_hv12;
				})()];
			}
		}));
		const __nsh_hv17 = element("view");
		bindProp(__nsh_hv17, "style", () => ({
			paddingHorizontal: 16,
			paddingVertical: 10,
			borderTopWidth: 1,
			borderTopColor: c.line()
		}));
		insert(__nsh_hv17, component(Row, {
			wrap: true,
			gap: 8,
			style: { justifyContent: "space-between" },
			get children() {
				return [(() => {
					const __nsh_hv18 = element("view");
					prop(__nsh_hv18, "style", {
						flex: 1,
						minWidth: 240
					});
					insert(__nsh_hv18, () => error() ? component(Notice, {
						get message() {
							return error() ?? "";
						},
						tone: "danger"
					}) : component(Notice, { get message() {
						return notice() ?? (mode() === "digest" ? "MD5/SHA-1 不应用于安全校验；摘要与编码都不是加密。" : "编码不是加密；解码要求结果为有效 UTF-8 文本。");
					} }));
					return __nsh_hv18;
				})(), component(Row, {
					gap: 6,
					get children() {
						return [
							component(Button, {
								label: "生成 UUID",
								small: true,
								onPress: () => {
									mode.set("digest");
									output.set(randomUUID());
								}
							}),
							component(Button, {
								label: "结果回填并反向",
								small: true,
								get disabled() {
									return mode() !== "codec" || output().length === 0;
								},
								onPress: swap
							}),
							component(Button, {
								get label() {
									return mode() === "codec" ? direction() === "encode" ? "执行编码" : "执行解码" : "计算摘要";
								},
								tone: "primary",
								onPress: transform
							})
						];
					}
				})];
			}
		}));
		append(__nsh_hv4, __nsh_hv5);
		append(__nsh_hv4, __nsh_hv7);
		append(__nsh_hv4, __nsh_hv17);
		insert(__nsh_hv4, component(Toolbar, {
			title: "文本编码与摘要",
			hint: "UTF-8 · 全程本机处理",
			get right() {
				return component(Row, {
					gap: 6,
					get children() {
						return [component(Button, {
							label: "清空",
							small: true,
							onPress: () => {
								input.set("");
								output.set("");
								key.set("");
								error.set(null);
							}
						}), component(Button, {
							label: "复制结果",
							small: true,
							get disabled() {
								return output().length === 0;
							},
							onPress: () => void copy()
						})];
					}
				});
			}
		}), __nsh_hv5);
		return __nsh_hv4;
	})();
}

//#endregion
//#region pages/password-crypto/crypto.ts
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const PREFIX = "NAVOP1.";
const ITERATIONS = 31e4;
const subtle = crypto.subtle;
function validBase64(value, bytes, minimumBytes) {
	if (typeof value !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
	try {
		const decoded = Buffer.from(value, "base64");
		if (decoded.length !== bytes && (minimumBytes === void 0 || decoded.length < minimumBytes)) return false;
		return decoded.toString("base64") === value;
	} catch {
		return false;
	}
}
function parseEnvelope(source) {
	const compact = source.replace(/\s+/g, "");
	if (!compact.startsWith(PREFIX)) throw new Error(`密文格式无效：需要 ${PREFIX} 前缀。`);
	let value;
	try {
		value = JSON.parse(Buffer.from(compact.slice(7), "base64").toString("utf8"));
	} catch {
		throw new Error("密文格式无效：无法读取加密参数。");
	}
	if (typeof value !== "object" || value === null) throw new Error("密文格式无效：加密参数不是对象。");
	const candidate = value;
	if (candidate.v !== 1) throw new Error("不支持的密文版本，仅支持 NAVOP1。");
	if (candidate.alg !== "AES-GCM" || candidate.keyLength !== 256 || candidate.kdf !== "PBKDF2" || candidate.hash !== "SHA-256" || candidate.iterations !== ITERATIONS || !validBase64(candidate.salt, 16) || !validBase64(candidate.iv, 12) || !validBase64(candidate.data, 16, 16)) throw new Error("密文格式无效：算法、参数或 Base64 数据不完整。");
	return candidate;
}
async function deriveKey(password, salt, usage) {
	if (password.length === 0) throw new Error("请输入非空口令。");
	const material = await subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveKey"]);
	return subtle.deriveKey({
		name: "PBKDF2",
		hash: "SHA-256",
		salt,
		iterations: ITERATIONS
	}, material, {
		name: "AES-GCM",
		length: 256
	}, false, [usage]);
}
/** 自描述信封让密文可以跨设备解密；随机盐和 IV 保证同口令同明文不重复。 */
async function encryptText(plaintext, password) {
	const salt = randomBytes(16);
	const iv = randomBytes(12);
	const key = await deriveKey(password, salt, "encrypt");
	const encrypted = await subtle.encrypt({
		name: "AES-GCM",
		iv
	}, key, encoder.encode(plaintext));
	const envelope = {
		v: 1,
		alg: "AES-GCM",
		keyLength: 256,
		kdf: "PBKDF2",
		hash: "SHA-256",
		iterations: ITERATIONS,
		salt: Buffer.from(salt).toString("base64"),
		iv: Buffer.from(iv).toString("base64"),
		data: Buffer.from(new Uint8Array(encrypted)).toString("base64")
	};
	return `${PREFIX}${Buffer.from(JSON.stringify(envelope), "utf8").toString("base64")}`;
}
async function decryptText(ciphertext, password) {
	const envelope = parseEnvelope(ciphertext);
	if (password.length === 0) throw new Error("请输入非空口令。");
	const key = await deriveKey(password, Buffer.from(envelope.salt, "base64"), "decrypt");
	try {
		const decrypted = await subtle.decrypt({
			name: "AES-GCM",
			iv: Buffer.from(envelope.iv, "base64")
		}, key, Buffer.from(envelope.data, "base64"));
		return decoder.decode(decrypted);
	} catch {
		throw new Error("解密失败：口令错误，或密文已被篡改。");
	}
}

//#endregion
//#region pages/password-crypto/App.tsx
function PasswordField(props) {
	return (() => {
		const __nsh_hv0 = element("view");
		bindProp(__nsh_hv0, "style", () => ({
			height: 34,
			paddingHorizontal: 10,
			borderRadius: r.control,
			borderWidth: 1,
			borderColor: c.field(),
			backgroundColor: c.bg()
		}));
		const __nsh_hv1 = element("input");
		prop(__nsh_hv1, "testID", "加密口令");
		prop(__nsh_hv1, "accessibilityLabel", "加密口令");
		bindProp(__nsh_hv1, "value", () => props.value);
		prop(__nsh_hv1, "onChange", (event) => props.onChange(typeof event === "string" ? event : event.value));
		prop(__nsh_hv1, "placeholder", "输入口令；口令不会写入文件或发送到网络");
		bindProp(__nsh_hv1, "masked", () => props.masked);
		prop(__nsh_hv1, "autoCapitalize", "none");
		prop(__nsh_hv1, "autoCorrect", false);
		prop(__nsh_hv1, "style", {
			flex: 1,
			fontSize: 12.5,
			paddingHorizontal: 0,
			borderWidth: 0,
			backgroundColor: "transparent"
		});
		append(__nsh_hv0, __nsh_hv1);
		return __nsh_hv0;
	})();
}
function Editor(props) {
	return (() => {
		const __nsh_hv2 = element("view");
		bindProp(__nsh_hv2, "style", () => ({
			flex: 1,
			minHeight: 230,
			borderRadius: r.control,
			borderWidth: 1,
			borderColor: c.field(),
			backgroundColor: c.bg(),
			padding: 12
		}));
		const __nsh_hv3 = element("input");
		bindProp(__nsh_hv3, "accessibilityLabel", () => props.label);
		bindProp(__nsh_hv3, "testID", () => props.label);
		bindProp(__nsh_hv3, "value", () => props.value);
		prop(__nsh_hv3, "onChange", (event) => props.onChange(typeof event === "string" ? event : event.value));
		bindProp(__nsh_hv3, "placeholder", () => props.placeholder);
		prop(__nsh_hv3, "multiline", true);
		bindProp(__nsh_hv3, "readonly", () => props.readonly === true);
		prop(__nsh_hv3, "autoCapitalize", "none");
		prop(__nsh_hv3, "autoCorrect", false);
		prop(__nsh_hv3, "style", {
			flex: 1,
			fontSize: 12.5,
			lineHeight: 20,
			fontVariant: ["tabular-nums"],
			paddingHorizontal: 0,
			borderWidth: 0,
			backgroundColor: "transparent"
		});
		append(__nsh_hv2, __nsh_hv3);
		return __nsh_hv2;
	})();
}
function App$1() {
	const mode = signal("encrypt");
	const password = signal("");
	const masked = signal(true);
	const input = signal("");
	const output = signal("");
	const error = signal(null);
	const notice = signal(null);
	const busy = signal(false);
	function changeMode(value) {
		mode.set(value);
		input.set("");
		output.set("");
		error.set(null);
		notice.set(null);
	}
	async function execute() {
		if (busy()) return;
		if (!input()) {
			error.set("请先输入要处理的内容。");
			return;
		}
		if (!password()) {
			error.set("请输入非空口令。");
			return;
		}
		busy.set(true);
		error.set(null);
		notice.set(null);
		try {
			output.set(mode() === "encrypt" ? await encryptText(input(), password()) : await decryptText(input(), password()));
		} catch (failure) {
			output.set("");
			error.set(failure instanceof Error ? failure.message : String(failure));
		} finally {
			busy.set(false);
		}
	}
	function swap() {
		if (!output()) return;
		const previous = input();
		input.set(output());
		output.set("");
		mode.set(mode() === "encrypt" ? "decrypt" : "encrypt");
		error.set(null);
		notice.set(previous.length > 0 ? "已交换输入与输出，可继续验证往返结果。" : null);
	}
	return (() => {
		const __nsh_hv4 = element("view");
		bindProp(__nsh_hv4, "style", () => ({
			flex: 1,
			minHeight: 0,
			backgroundColor: c.bg()
		}));
		const __nsh_hv5 = element("view");
		bindProp(__nsh_hv5, "style", () => ({
			padding: 16,
			borderBottomWidth: 1,
			borderBottomColor: c.line(),
			gap: 10
		}));
		const __nsh_hv13 = element("text");
		bindProp(__nsh_hv13, "style", () => t.meta);
		const __nsh_hv14 = text("每次加密生成随机盐和 IV；跨设备解密需保留完整 `NAVOP1.` 密文并使用相同口令。");
		append(__nsh_hv13, __nsh_hv14);
		append(__nsh_hv5, __nsh_hv13);
		insert(__nsh_hv5, component(Row, {
			wrap: true,
			gap: 10,
			align: "stretch",
			get children() {
				return [(() => {
					const __nsh_hv6 = element("view");
					prop(__nsh_hv6, "style", {
						flex: 1,
						flexBasis: 280,
						minWidth: 260,
						gap: 6
					});
					const __nsh_hv7 = element("text");
					bindProp(__nsh_hv7, "style", () => t.label);
					const __nsh_hv8 = text("1. 选择操作");
					append(__nsh_hv7, __nsh_hv8);
					append(__nsh_hv6, __nsh_hv7);
					insert(__nsh_hv6, component(Segmented, {
						options: [{
							value: "encrypt",
							label: "加密文本"
						}, {
							value: "decrypt",
							label: "解密密文"
						}],
						get value() {
							return mode();
						},
						onChange: changeMode
					}));
					return __nsh_hv6;
				})(), (() => {
					const __nsh_hv9 = element("view");
					prop(__nsh_hv9, "style", {
						flex: 2,
						flexBasis: 320,
						minWidth: 300,
						gap: 6
					});
					const __nsh_hv10 = element("text");
					bindProp(__nsh_hv10, "style", () => t.label);
					const __nsh_hv11 = text("2. 设置口令");
					append(__nsh_hv10, __nsh_hv11);
					append(__nsh_hv9, __nsh_hv10);
					insert(__nsh_hv9, component(Row, {
						gap: 6,
						get children() {
							return [(() => {
								const __nsh_hv12 = element("view");
								prop(__nsh_hv12, "style", { flex: 1 });
								insert(__nsh_hv12, component(PasswordField, {
									get value() {
										return password();
									},
									onChange: (value) => {
										password.set(value);
										error.set(null);
									},
									get masked() {
										return masked();
									}
								}));
								return __nsh_hv12;
							})(), component(Button, {
								get label() {
									return masked() ? "显示" : "隐藏";
								},
								small: true,
								onPress: () => masked.set(!masked())
							})];
						}
					}));
					return __nsh_hv9;
				})()];
			}
		}), __nsh_hv13);
		const __nsh_hv15 = element("view");
		prop(__nsh_hv15, "style", {
			flex: 1,
			minHeight: 0,
			padding: 16
		});
		insert(__nsh_hv15, component(Row, {
			wrap: true,
			gap: 14,
			align: "stretch",
			style: { flex: 1 },
			get children() {
				return [(() => {
					const __nsh_hv16 = element("view");
					prop(__nsh_hv16, "style", {
						flex: 1,
						flexBasis: 300,
						minWidth: 280,
						minHeight: 0,
						gap: 7
					});
					insert(__nsh_hv16, [component(Row, { get children() {
						return [(() => {
							const __nsh_hv17 = element("text");
							bindProp(__nsh_hv17, "style", () => t.h2);
							insert(__nsh_hv17, () => mode() === "encrypt" ? "明文" : "密文");
							return __nsh_hv17;
						})(), (() => {
							const __nsh_hv18 = element("text");
							bindProp(__nsh_hv18, "style", () => t.meta);
							insert(__nsh_hv18, () => `${input().length} 字符`);
							return __nsh_hv18;
						})()];
					} }), component(Editor, {
						get label() {
							return mode() === "encrypt" ? "待加密明文" : "待解密密文";
						},
						get value() {
							return input();
						},
						onChange: (value) => {
							input.set(value);
							error.set(null);
						},
						get placeholder() {
							return mode() === "encrypt" ? "输入需要保护的文本、配置或密钥材料" : "粘贴完整的 NAVOP1. 密文";
						}
					})]);
					return __nsh_hv16;
				})(), (() => {
					const __nsh_hv19 = element("view");
					prop(__nsh_hv19, "style", {
						flex: 1,
						flexBasis: 300,
						minWidth: 280,
						minHeight: 0,
						gap: 7
					});
					const __nsh_hv21 = element("view");
					prop(__nsh_hv21, "selectable", true);
					prop(__nsh_hv21, "style", { flex: 1 });
					insert(__nsh_hv21, component(Editor, {
						label: "加密输出",
						get value() {
							return output();
						},
						onChange: () => {},
						placeholder: "执行后在这里查看结果",
						readonly: true
					}));
					append(__nsh_hv19, __nsh_hv21);
					insert(__nsh_hv19, component(Row, { get children() {
						return [(() => {
							const __nsh_hv20 = element("text");
							bindProp(__nsh_hv20, "style", () => t.h2);
							insert(__nsh_hv20, () => mode() === "encrypt" ? "加密结果" : "解密结果");
							return __nsh_hv20;
						})(), component(Button, {
							label: "复制",
							small: true,
							get disabled() {
								return !output();
							},
							onPress: () => {
								Clipboard.writeText(output());
								notice.set("已复制结果。");
							}
						})];
					} }), __nsh_hv21);
					return __nsh_hv19;
				})()];
			}
		}));
		const __nsh_hv22 = element("view");
		bindProp(__nsh_hv22, "style", () => ({
			paddingHorizontal: 16,
			paddingVertical: 10,
			borderTopWidth: 1,
			borderTopColor: c.line()
		}));
		insert(__nsh_hv22, component(Row, {
			wrap: true,
			gap: 8,
			style: { justifyContent: "space-between" },
			get children() {
				return [(() => {
					const __nsh_hv23 = element("view");
					prop(__nsh_hv23, "style", {
						flex: 1,
						minWidth: 250
					});
					insert(__nsh_hv23, () => component(Notice, {
						get message() {
							return error() ?? notice() ?? "口令丢失后无法恢复；密文被篡改或口令错误时，AES-GCM 会拒绝解密。";
						},
						get tone() {
							return error() ? "danger" : "neutral";
						}
					}));
					return __nsh_hv23;
				})(), component(Row, {
					gap: 6,
					get children() {
						return [component(Button, {
							label: "结果回填并反向",
							small: true,
							get disabled() {
								return !output();
							},
							onPress: swap
						}), component(Button, {
							get label() {
								return busy() ? "计算中…" : mode() === "encrypt" ? "加密文本" : "解密密文";
							},
							tone: "primary",
							get disabled() {
								return busy();
							},
							onPress: () => void execute()
						})];
					}
				})];
			}
		}));
		append(__nsh_hv4, __nsh_hv5);
		append(__nsh_hv4, __nsh_hv15);
		append(__nsh_hv4, __nsh_hv22);
		insert(__nsh_hv4, component(Toolbar, {
			title: "AES 文本加密",
			hint: "AES-256-GCM · PBKDF2-SHA256 · 本机计算",
			get right() {
				return component(Row, {
					gap: 6,
					get children() {
						return [component(Badge, {
							get text() {
								return mode() === "encrypt" ? "加密模式" : "解密模式";
							},
							tone: "info"
						}), component(Button, {
							label: "清空",
							small: true,
							onPress: () => {
								input.set("");
								output.set("");
								password.set("");
								error.set(null);
							}
						})];
					}
				});
			}
		}), __nsh_hv5);
		return __nsh_hv4;
	})();
}

//#endregion
//#region App.tsx
const PAGES = [{
	id: "text-codec",
	title: "编码 / 摘要",
	subtitle: "Base64 · Hex · URL · SHA · HMAC",
	render: App$2
}, {
	id: "password-crypto",
	title: "AES 加密",
	subtitle: "AES-256-GCM · PBKDF2",
	render: App$1
}];
const route = host.params.route;
const initial = PAGES.find((page) => page.id === route)?.id ?? "text-codec";
let activePageSetter = () => {};
function App() {
	const active = signal(initial);
	const index = () => Math.max(0, PAGES.findIndex((page) => page.id === active()));
	const current = () => PAGES[index()];
	const select = (id) => active.set(id);
	activePageSetter = select;
	return (() => {
		const __nsh_hv0 = element("view");
		bindProp(__nsh_hv0, "style", () => ({
			flex: 1,
			minHeight: 0,
			backgroundColor: c.bg()
		}));
		const __nsh_hv1 = element("view");
		bindProp(__nsh_hv1, "style", () => ({
			paddingHorizontal: 14,
			paddingTop: 12,
			paddingBottom: 10,
			borderBottomWidth: 1,
			borderBottomColor: c.line(),
			gap: 9
		}));
		const __nsh_hv2 = element("view");
		prop(__nsh_hv2, "style", { gap: 2 });
		const __nsh_hv3 = element("text");
		bindProp(__nsh_hv3, "style", () => ({
			...t.h1,
			fontSize: 16
		}));
		const __nsh_hv4 = text("加解密");
		append(__nsh_hv3, __nsh_hv4);
		const __nsh_hv5 = element("text");
		bindProp(__nsh_hv5, "style", () => t.meta);
		const __nsh_hv6 = text("编码摘要与 AES · 全部本机计算 · ⌘1 … ⌘2 切换");
		append(__nsh_hv5, __nsh_hv6);
		append(__nsh_hv2, __nsh_hv3);
		append(__nsh_hv2, __nsh_hv5);
		const __nsh_hv7 = element("view");
		prop(__nsh_hv7, "style", {
			display: "flex",
			flexDirection: "row",
			flexWrap: "wrap",
			gap: 4
		});
		insert(__nsh_hv7, () => PAGES.map((page, number) => (() => {
			const __nsh_hv8 = element("view");
			bindProp(__nsh_hv8, "accessibilityLabel", () => `工具页 ${page.title}`);
			prop(__nsh_hv8, "role", "button");
			bindProp(__nsh_hv8, "accessibilityState", () => ({ selected: active() === page.id }));
			bindProp(__nsh_hv8, "style", () => ({
				paddingHorizontal: 10,
				paddingVertical: 7,
				gap: 1,
				borderRadius: 7,
				borderWidth: 1,
				borderColor: active() === page.id ? c.accent() : c.line(),
				backgroundColor: active() === page.id ? c.hover() : c.bg()
			}));
			prop(__nsh_hv8, "onPress", () => select(page.id));
			const __nsh_hv9 = element("text");
			bindProp(__nsh_hv9, "style", () => ({
				...t.label,
				fontWeight: 600,
				color: active() === page.id ? c.accent() : c.text()
			}));
			insert(__nsh_hv9, () => `${number + 1}. ${page.title}`);
			const __nsh_hv10 = element("text");
			bindProp(__nsh_hv10, "style", () => ({
				...t.meta,
				fontSize: 10
			}));
			insert(__nsh_hv10, () => page.subtitle);
			append(__nsh_hv8, __nsh_hv9);
			append(__nsh_hv8, __nsh_hv10);
			return __nsh_hv8;
		})()));
		append(__nsh_hv1, __nsh_hv2);
		append(__nsh_hv1, __nsh_hv7);
		const __nsh_hv11 = element("view");
		prop(__nsh_hv11, "style", {
			flex: 1,
			minHeight: 0
		});
		insert(__nsh_hv11, () => current().render());
		append(__nsh_hv0, __nsh_hv1);
		append(__nsh_hv0, __nsh_hv11);
		return __nsh_hv0;
	})();
}
host.on("navop.event", (payload) => {
	if (!payload || typeof payload !== "object") return;
	const event = payload;
	if (event.type !== "key_down") return;
	const key = event.payload?.key?.toLowerCase();
	const mods = event.payload?.modifiers ?? [];
	if (!key || !(mods.includes("command") || mods.includes("ctrl")) || !/^(?:digit|numpad)?[1-9]$/.test(key)) return;
	const number = Number(key.slice(-1));
	if (number > PAGES.length) return;
	const page = PAGES[number - 1];
	if (page) activePageSetter(page.id);
});
mount(App);

//#endregion