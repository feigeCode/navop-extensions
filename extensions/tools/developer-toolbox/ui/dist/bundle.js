import * as rt from "nsh:rt";
import { append, bindProp, component, cond, element, insert, prop, text } from "nsh:rt";
import { Clipboard, host, mount, signal, token } from "nsh";
import { createHash, createHmac, randomBytes, randomUUID } from "crypto";
import { Buffer } from "buffer";

//#region \0nsh-app
rt.target?.("0.8.1");
rt.setup(null, null, null, null, "{\"id\":\"com.navop.tools.developer-toolbox\",\"name\":\"加解密\",\"version\":\"0.7.0\",\"build\":1,\"development\":true}");

//#endregion
//#region ../../../../../../navop-extensions/packages/extension-kit/src/theme.ts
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
//#region ../../../../../../navop-extensions/packages/extension-kit/src/ui.tsx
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
							const __nsh_hv50 = element("text");
							bindProp(__nsh_hv50, "style", () => ({
								...t.h2,
								numberOfLines: 1
							}));
							insert(__nsh_hv50, () => props.title ?? "");
							return __nsh_hv50;
						})()),
						cond(() => props.hint !== void 0, () => (() => {
							const __nsh_hv51 = element("text");
							bindProp(__nsh_hv51, "style", () => ({
								...t.meta,
								numberOfLines: 1
							}));
							insert(__nsh_hv51, () => props.hint ?? "");
							return __nsh_hv51;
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
//#region pages/text-codec/App.tsx
const encoder$2 = new TextEncoder();
const decoder$3 = new TextDecoder("utf-8", { fatal: true });
function Field$2(props) {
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
function Editor$3(props) {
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
		return decoder$3.decode(Buffer.from(compact, "hex"));
	}
	const url = codec === "base64url";
	if (!(url ? /^[A-Za-z0-9_-]+={0,2}$/ : /^[A-Za-z0-9+/]+={0,2}$/).test(compact)) throw new Error("输入包含此编码不允许的字符或补位。");
	const normalized = (url ? compact.replace(/-/g, "+").replace(/_/g, "/") : compact).replace(/=+$/, "");
	if (normalized.length % 4 === 1) throw new Error("Base64 长度无效。");
	const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
	const text = decoder$3.decode(Buffer.from(padded, "base64"));
	if (encode(text, codec) !== (url ? compact.replace(/=+$/, "") : padded)) throw new Error("编码包含非规范内容。");
	return text;
}
function App$4() {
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
				output.set(createHmac(algorithm(), encoder$2.encode(key())).update(encoder$2.encode(input())).digest("hex"));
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
			insert(__nsh_hv6, component(Field$2, {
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
					} }), component(Editor$3, {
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
						insert(__nsh_hv16, component(Editor$3, {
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
const encoder$1 = new TextEncoder();
const decoder$2 = new TextDecoder("utf-8", { fatal: true });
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
	const material = await subtle.importKey("raw", encoder$1.encode(password), "PBKDF2", false, ["deriveKey"]);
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
async function encryptText$1(plaintext, password) {
	const salt = randomBytes(16);
	const iv = randomBytes(12);
	const key = await deriveKey(password, salt, "encrypt");
	const encrypted = await subtle.encrypt({
		name: "AES-GCM",
		iv
	}, key, encoder$1.encode(plaintext));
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
async function decryptText$1(ciphertext, password) {
	const envelope = parseEnvelope(ciphertext);
	if (password.length === 0) throw new Error("请输入非空口令。");
	const key = await deriveKey(password, Buffer.from(envelope.salt, "base64"), "decrypt");
	try {
		const decrypted = await subtle.decrypt({
			name: "AES-GCM",
			iv: Buffer.from(envelope.iv, "base64")
		}, key, Buffer.from(envelope.data, "base64"));
		return decoder$2.decode(decrypted);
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
function Editor$2(props) {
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
function App$3() {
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
			output.set(mode() === "encrypt" ? await encryptText$1(input(), password()) : await decryptText$1(input(), password()));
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
					} }), component(Editor$2, {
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
					insert(__nsh_hv21, component(Editor$2, {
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
//#region ../../../../../../navop-extensions/node_modules/@noble/hashes/esm/crypto.js
const crypto$1 = typeof globalThis === "object" && "crypto" in globalThis ? globalThis.crypto : void 0;

//#endregion
//#region ../../../../../../navop-extensions/node_modules/@noble/hashes/esm/utils.js
/**
* Utilities for hex, bytes, CSPRNG.
* @module
*/
/*! noble-hashes - MIT License (c) 2022 Paul Miller (paulmillr.com) */
/** Checks if something is Uint8Array. Be careful: nodejs Buffer will return true. */
function isBytes$1(a) {
	return a instanceof Uint8Array || ArrayBuffer.isView(a) && a.constructor.name === "Uint8Array";
}
/** Asserts something is positive integer. */
function anumber(n) {
	if (!Number.isSafeInteger(n) || n < 0) throw new Error("positive integer expected, got " + n);
}
/** Asserts something is Uint8Array. */
function abytes$1(b, ...lengths) {
	if (!isBytes$1(b)) throw new Error("Uint8Array expected");
	if (lengths.length > 0 && !lengths.includes(b.length)) throw new Error("Uint8Array expected of length " + lengths + ", got length=" + b.length);
}
/** Asserts something is hash */
function ahash(h) {
	if (typeof h !== "function" || typeof h.create !== "function") throw new Error("Hash should be wrapped by utils.createHasher");
	anumber(h.outputLen);
	anumber(h.blockLen);
}
/** Asserts a hash instance has not been destroyed / finished */
function aexists$1(instance, checkFinished = true) {
	if (instance.destroyed) throw new Error("Hash instance has been destroyed");
	if (checkFinished && instance.finished) throw new Error("Hash#digest() has already been called");
}
/** Zeroize a byte array. Warning: JS provides no guarantees. */
function clean$1(...arrays) {
	for (let i = 0; i < arrays.length; i++) arrays[i].fill(0);
}
const hasHexBuiltin$1 = /* @__PURE__ */ (() => typeof Uint8Array.from([]).toHex === "function" && typeof Uint8Array.fromHex === "function")();
const hexes$1 = /* @__PURE__ */ Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));
/**
* Convert byte array to hex string. Uses built-in function, when available.
* @example bytesToHex(Uint8Array.from([0xca, 0xfe, 0x01, 0x23])) // 'cafe0123'
*/
function bytesToHex$3(bytes) {
	abytes$1(bytes);
	if (hasHexBuiltin$1) return bytes.toHex();
	let hex = "";
	for (let i = 0; i < bytes.length; i++) hex += hexes$1[bytes[i]];
	return hex;
}
const asciis$1 = {
	_0: 48,
	_9: 57,
	A: 65,
	F: 70,
	a: 97,
	f: 102
};
function asciiToBase16$1(ch) {
	if (ch >= asciis$1._0 && ch <= asciis$1._9) return ch - asciis$1._0;
	if (ch >= asciis$1.A && ch <= asciis$1.F) return ch - (asciis$1.A - 10);
	if (ch >= asciis$1.a && ch <= asciis$1.f) return ch - (asciis$1.a - 10);
}
/**
* Convert hex string to byte array. Uses built-in function, when available.
* @example hexToBytes('cafe0123') // Uint8Array.from([0xca, 0xfe, 0x01, 0x23])
*/
function hexToBytes$2(hex) {
	if (typeof hex !== "string") throw new Error("hex string expected, got " + typeof hex);
	if (hasHexBuiltin$1) return Uint8Array.fromHex(hex);
	const hl = hex.length;
	const al = hl / 2;
	if (hl % 2) throw new Error("hex string expected, got unpadded hex of length " + hl);
	const array = new Uint8Array(al);
	for (let ai = 0, hi = 0; ai < al; ai++, hi += 2) {
		const n1 = asciiToBase16$1(hex.charCodeAt(hi));
		const n2 = asciiToBase16$1(hex.charCodeAt(hi + 1));
		if (n1 === void 0 || n2 === void 0) {
			const char = hex[hi] + hex[hi + 1];
			throw new Error("hex string expected, got non-hex character \"" + char + "\" at index " + hi);
		}
		array[ai] = n1 * 16 + n2;
	}
	return array;
}
/**
* Converts string to bytes using UTF8 encoding.
* @example utf8ToBytes('abc') // Uint8Array.from([97, 98, 99])
*/
function utf8ToBytes$1(str) {
	if (typeof str !== "string") throw new Error("string expected");
	return new Uint8Array(new TextEncoder().encode(str));
}
/**
* Normalizes (non-hex) string or Uint8Array to Uint8Array.
* Warning: when Uint8Array is passed, it would NOT get copied.
* Keep in mind for future mutable operations.
*/
function toBytes$2(data) {
	if (typeof data === "string") data = utf8ToBytes$1(data);
	abytes$1(data);
	return data;
}
/** Copies several Uint8Arrays into one. */
function concatBytes$1(...arrays) {
	let sum = 0;
	for (let i = 0; i < arrays.length; i++) {
		const a = arrays[i];
		abytes$1(a);
		sum += a.length;
	}
	const res = new Uint8Array(sum);
	for (let i = 0, pad = 0; i < arrays.length; i++) {
		const a = arrays[i];
		res.set(a, pad);
		pad += a.length;
	}
	return res;
}
/** For runtime check if class implements interface */
var Hash$1 = class {};
/** Cryptographically secure PRNG. Uses internal OS-level `crypto.getRandomValues`. */
function randomBytes$2(bytesLength = 32) {
	if (crypto$1 && typeof crypto$1.getRandomValues === "function") return crypto$1.getRandomValues(new Uint8Array(bytesLength));
	if (crypto$1 && typeof crypto$1.randomBytes === "function") return Uint8Array.from(crypto$1.randomBytes(bytesLength));
	throw new Error("crypto.getRandomValues must be defined");
}

//#endregion
//#region ../../../../../../navop-extensions/node_modules/@noble/curves/esm/utils.js
/**
* Hex, bytes and number utilities.
* @module
*/
/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */
const _0n$3 = /* @__PURE__ */ BigInt(0);
const _1n$3 = /* @__PURE__ */ BigInt(1);
function _abool2(value, title = "") {
	if (typeof value !== "boolean") {
		const prefix = title && `"${title}"`;
		throw new Error(prefix + "expected boolean, got type=" + typeof value);
	}
	return value;
}
/** Asserts something is Uint8Array. */
function _abytes2(value, length, title = "") {
	const bytes = isBytes$1(value);
	const len = value?.length;
	const needsLen = length !== void 0;
	if (!bytes || needsLen && len !== length) {
		const prefix = title && `"${title}" `;
		const ofLen = needsLen ? ` of length ${length}` : "";
		const got = bytes ? `length=${len}` : `type=${typeof value}`;
		throw new Error(prefix + "expected Uint8Array" + ofLen + ", got " + got);
	}
	return value;
}
function numberToHexUnpadded$1(num) {
	const hex = num.toString(16);
	return hex.length & 1 ? "0" + hex : hex;
}
function hexToNumber$1(hex) {
	if (typeof hex !== "string") throw new Error("hex string expected, got " + typeof hex);
	return hex === "" ? _0n$3 : BigInt("0x" + hex);
}
function bytesToNumberBE(bytes) {
	return hexToNumber$1(bytesToHex$3(bytes));
}
function bytesToNumberLE(bytes) {
	abytes$1(bytes);
	return hexToNumber$1(bytesToHex$3(Uint8Array.from(bytes).reverse()));
}
function numberToBytesBE$1(n, len) {
	return hexToBytes$2(n.toString(16).padStart(len * 2, "0"));
}
function numberToBytesLE(n, len) {
	return numberToBytesBE$1(n, len).reverse();
}
/**
* Takes hex string or Uint8Array, converts to Uint8Array.
* Validates output length.
* Will throw error for other types.
* @param title descriptive title for an error e.g. 'secret key'
* @param hex hex string or Uint8Array
* @param expectedLength optional, will compare to result array's length
* @returns
*/
function ensureBytes(title, hex, expectedLength) {
	let res;
	if (typeof hex === "string") try {
		res = hexToBytes$2(hex);
	} catch (e) {
		throw new Error(title + " must be hex string or Uint8Array, cause: " + e);
	}
	else if (isBytes$1(hex)) res = Uint8Array.from(hex);
	else throw new Error(title + " must be hex string or Uint8Array");
	const len = res.length;
	if (typeof expectedLength === "number" && len !== expectedLength) throw new Error(title + " of length " + expectedLength + " expected, got " + len);
	return res;
}
/**
* @example utf8ToBytes('abc') // new Uint8Array([97, 98, 99])
*/
/**
* Converts bytes to string using UTF8 encoding.
* @example bytesToUtf8(Uint8Array.from([97, 98, 99])) // 'abc'
*/
const isPosBig = (n) => typeof n === "bigint" && _0n$3 <= n;
function inRange(n, min, max) {
	return isPosBig(n) && isPosBig(min) && isPosBig(max) && min <= n && n < max;
}
/**
* Asserts min <= n < max. NOTE: It's < max and not <= max.
* @example
* aInRange('x', x, 1n, 256n); // would assume x is in (1n..255n)
*/
function aInRange(title, n, min, max) {
	if (!inRange(n, min, max)) throw new Error("expected valid " + title + ": " + min + " <= n < " + max + ", got " + n);
}
/**
* Calculates amount of bits in a bigint.
* Same as `n.toString(2).length`
* TODO: merge with nLength in modular
*/
function bitLen(n) {
	let len = 0;
	for (; n > _0n$3; n >>= _1n$3, len += 1);
	return len;
}
/**
* Calculate mask for N bits. Not using ** operator with bigints because of old engines.
* Same as BigInt(`0b${Array(i).fill('1').join('')}`)
*/
const bitMask = (n) => (_1n$3 << BigInt(n)) - _1n$3;
/**
* Minimal HMAC-DRBG from NIST 800-90 for RFC6979 sigs.
* @returns function that will call DRBG until 2nd arg returns something meaningful
* @example
*   const drbg = createHmacDRBG<Key>(32, 32, hmac);
*   drbg(seed, bytesToKey); // bytesToKey must return Key or undefined
*/
function createHmacDrbg(hashLen, qByteLen, hmacFn) {
	if (typeof hashLen !== "number" || hashLen < 2) throw new Error("hashLen must be a number");
	if (typeof qByteLen !== "number" || qByteLen < 2) throw new Error("qByteLen must be a number");
	if (typeof hmacFn !== "function") throw new Error("hmacFn must be a function");
	const u8n = (len) => new Uint8Array(len);
	const u8of = (byte) => Uint8Array.of(byte);
	let v = u8n(hashLen);
	let k = u8n(hashLen);
	let i = 0;
	const reset = () => {
		v.fill(1);
		k.fill(0);
		i = 0;
	};
	const h = (...b) => hmacFn(k, v, ...b);
	const reseed = (seed = u8n(0)) => {
		k = h(u8of(0), seed);
		v = h();
		if (seed.length === 0) return;
		k = h(u8of(1), seed);
		v = h();
	};
	const gen = () => {
		if (i++ >= 1e3) throw new Error("drbg: tried 1000 values");
		let len = 0;
		const out = [];
		while (len < qByteLen) {
			v = h();
			const sl = v.slice();
			out.push(sl);
			len += v.length;
		}
		return concatBytes$1(...out);
	};
	const genUntil = (seed, pred) => {
		reset();
		reseed(seed);
		let res = void 0;
		while (!(res = pred(gen()))) reseed();
		reset();
		return res;
	};
	return genUntil;
}
function _validateObject(object, fields, optFields = {}) {
	if (!object || typeof object !== "object") throw new Error("expected valid options object");
	function checkField(fieldName, expectedType, isOpt) {
		const val = object[fieldName];
		if (isOpt && val === void 0) return;
		const current = typeof val;
		if (current !== expectedType || val === null) throw new Error(`param "${fieldName}" is invalid: expected ${expectedType}, got ${current}`);
	}
	Object.entries(fields).forEach(([k, v]) => checkField(k, v, false));
	Object.entries(optFields).forEach(([k, v]) => checkField(k, v, true));
}
/**
* Memoizes (caches) computation result.
* Uses WeakMap: the value is going auto-cleaned by GC after last reference is removed.
*/
function memoized(fn) {
	const map = /* @__PURE__ */ new WeakMap();
	return (arg, ...args) => {
		const val = map.get(arg);
		if (val !== void 0) return val;
		const computed = fn(arg, ...args);
		map.set(arg, computed);
		return computed;
	};
}

//#endregion
//#region ../../../../../../navop-extensions/node_modules/@noble/curves/esm/abstract/utils.js
/**
* Deprecated module: moved from curves/abstract/utils.js to curves/utils.js
* @module
*/
/** @deprecated moved to `@noble/curves/utils.js` */
const bytesToHex$2 = bytesToHex$3;
/** @deprecated moved to `@noble/curves/utils.js` */
const concatBytes = concatBytes$1;
/** @deprecated moved to `@noble/curves/utils.js` */
const numberToHexUnpadded = numberToHexUnpadded$1;
/** @deprecated moved to `@noble/curves/utils.js` */
const hexToNumber = hexToNumber$1;
/** @deprecated moved to `@noble/curves/utils.js` */
const numberToBytesBE = numberToBytesBE$1;

//#endregion
//#region ../../../../../../navop-extensions/node_modules/@noble/hashes/esm/hmac.js
/**
* HMAC: RFC2104 message authentication code.
* @module
*/
var HMAC$1 = class extends Hash$1 {
	constructor(hash, _key) {
		super();
		this.finished = false;
		this.destroyed = false;
		ahash(hash);
		const key = toBytes$2(_key);
		this.iHash = hash.create();
		if (typeof this.iHash.update !== "function") throw new Error("Expected instance of class which extends utils.Hash");
		this.blockLen = this.iHash.blockLen;
		this.outputLen = this.iHash.outputLen;
		const blockLen = this.blockLen;
		const pad = new Uint8Array(blockLen);
		pad.set(key.length > blockLen ? hash.create().update(key).digest() : key);
		for (let i = 0; i < pad.length; i++) pad[i] ^= 54;
		this.iHash.update(pad);
		this.oHash = hash.create();
		for (let i = 0; i < pad.length; i++) pad[i] ^= 106;
		this.oHash.update(pad);
		clean$1(pad);
	}
	update(buf) {
		aexists$1(this);
		this.iHash.update(buf);
		return this;
	}
	digestInto(out) {
		aexists$1(this);
		abytes$1(out, this.outputLen);
		this.finished = true;
		this.iHash.digestInto(out);
		this.oHash.update(out);
		this.oHash.digestInto(out);
		this.destroy();
	}
	digest() {
		const out = new Uint8Array(this.oHash.outputLen);
		this.digestInto(out);
		return out;
	}
	_cloneInto(to) {
		to || (to = Object.create(Object.getPrototypeOf(this), {}));
		const { oHash, iHash, finished, destroyed, blockLen, outputLen } = this;
		to = to;
		to.finished = finished;
		to.destroyed = destroyed;
		to.blockLen = blockLen;
		to.outputLen = outputLen;
		to.oHash = oHash._cloneInto(to.oHash);
		to.iHash = iHash._cloneInto(to.iHash);
		return to;
	}
	clone() {
		return this._cloneInto();
	}
	destroy() {
		this.destroyed = true;
		this.oHash.destroy();
		this.iHash.destroy();
	}
};
/**
* HMAC: RFC2104 message authentication code.
* @param hash - function that would be used e.g. sha256
* @param key - message key
* @param message - message data
* @example
* import { hmac } from '@noble/hashes/hmac';
* import { sha256 } from '@noble/hashes/sha2';
* const mac1 = hmac(sha256, 'key', 'message');
*/
const hmac$1 = (hash, key, message) => new HMAC$1(hash, key).update(message).digest();
hmac$1.create = (hash, key) => new HMAC$1(hash, key);

//#endregion
//#region ../../../../../../navop-extensions/node_modules/@noble/curves/esm/abstract/modular.js
/**
* Utils for modular division and fields.
* Field over 11 is a finite (Galois) field is integer number operations `mod 11`.
* There is no division: it is replaced by modular multiplicative inverse.
* @module
*/
/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */
const _0n$2 = BigInt(0);
const _1n$2 = BigInt(1);
const _2n$1 = /* @__PURE__ */ BigInt(2);
const _3n$1 = /* @__PURE__ */ BigInt(3);
const _4n$1 = /* @__PURE__ */ BigInt(4);
const _5n = /* @__PURE__ */ BigInt(5);
const _7n = /* @__PURE__ */ BigInt(7);
const _8n = /* @__PURE__ */ BigInt(8);
const _9n = /* @__PURE__ */ BigInt(9);
const _16n = /* @__PURE__ */ BigInt(16);
function mod(a, b) {
	const result = a % b;
	return result >= _0n$2 ? result : b + result;
}
/**
* Inverses number over modulo.
* Implemented using [Euclidean GCD](https://brilliant.org/wiki/extended-euclidean-algorithm/).
*/
function invert(number, modulo) {
	if (number === _0n$2) throw new Error("invert: expected non-zero number");
	if (modulo <= _0n$2) throw new Error("invert: expected positive modulus, got " + modulo);
	let a = mod(number, modulo);
	let b = modulo;
	let x = _0n$2, y = _1n$2, u = _1n$2, v = _0n$2;
	while (a !== _0n$2) {
		const q = b / a;
		const r = b % a;
		const m = x - u * q;
		const n = y - v * q;
		b = a, a = r, x = u, y = v, u = m, v = n;
	}
	if (b !== _1n$2) throw new Error("invert: does not exist");
	return mod(x, modulo);
}
function assertIsSquare(Fp, root, n) {
	if (!Fp.eql(Fp.sqr(root), n)) throw new Error("Cannot find square root");
}
function sqrt3mod4(Fp, n) {
	const p1div4 = (Fp.ORDER + _1n$2) / _4n$1;
	const root = Fp.pow(n, p1div4);
	assertIsSquare(Fp, root, n);
	return root;
}
function sqrt5mod8(Fp, n) {
	const p5div8 = (Fp.ORDER - _5n) / _8n;
	const n2 = Fp.mul(n, _2n$1);
	const v = Fp.pow(n2, p5div8);
	const nv = Fp.mul(n, v);
	const i = Fp.mul(Fp.mul(nv, _2n$1), v);
	const root = Fp.mul(nv, Fp.sub(i, Fp.ONE));
	assertIsSquare(Fp, root, n);
	return root;
}
function sqrt9mod16(P) {
	const Fp_ = Field$1(P);
	const tn = tonelliShanks(P);
	const c1 = tn(Fp_, Fp_.neg(Fp_.ONE));
	const c2 = tn(Fp_, c1);
	const c3 = tn(Fp_, Fp_.neg(c1));
	const c4 = (P + _7n) / _16n;
	return (Fp, n) => {
		let tv1 = Fp.pow(n, c4);
		let tv2 = Fp.mul(tv1, c1);
		const tv3 = Fp.mul(tv1, c2);
		const tv4 = Fp.mul(tv1, c3);
		const e1 = Fp.eql(Fp.sqr(tv2), n);
		const e2 = Fp.eql(Fp.sqr(tv3), n);
		tv1 = Fp.cmov(tv1, tv2, e1);
		tv2 = Fp.cmov(tv4, tv3, e2);
		const e3 = Fp.eql(Fp.sqr(tv2), n);
		const root = Fp.cmov(tv1, tv2, e3);
		assertIsSquare(Fp, root, n);
		return root;
	};
}
/**
* Tonelli-Shanks square root search algorithm.
* 1. https://eprint.iacr.org/2012/685.pdf (page 12)
* 2. Square Roots from 1; 24, 51, 10 to Dan Shanks
* @param P field order
* @returns function that takes field Fp (created from P) and number n
*/
function tonelliShanks(P) {
	if (P < _3n$1) throw new Error("sqrt is not defined for small field");
	let Q = P - _1n$2;
	let S = 0;
	while (Q % _2n$1 === _0n$2) {
		Q /= _2n$1;
		S++;
	}
	let Z = _2n$1;
	const _Fp = Field$1(P);
	while (FpLegendre(_Fp, Z) === 1) if (Z++ > 1e3) throw new Error("Cannot find square root: probably non-prime P");
	if (S === 1) return sqrt3mod4;
	let cc = _Fp.pow(Z, Q);
	const Q1div2 = (Q + _1n$2) / _2n$1;
	return function tonelliSlow(Fp, n) {
		if (Fp.is0(n)) return n;
		if (FpLegendre(Fp, n) !== 1) throw new Error("Cannot find square root");
		let M = S;
		let c = Fp.mul(Fp.ONE, cc);
		let t = Fp.pow(n, Q);
		let R = Fp.pow(n, Q1div2);
		while (!Fp.eql(t, Fp.ONE)) {
			if (Fp.is0(t)) return Fp.ZERO;
			let i = 1;
			let t_tmp = Fp.sqr(t);
			while (!Fp.eql(t_tmp, Fp.ONE)) {
				i++;
				t_tmp = Fp.sqr(t_tmp);
				if (i === M) throw new Error("Cannot find square root");
			}
			const exponent = _1n$2 << BigInt(M - i - 1);
			const b = Fp.pow(c, exponent);
			M = i;
			c = Fp.sqr(b);
			t = Fp.mul(t, c);
			R = Fp.mul(R, b);
		}
		return R;
	};
}
/**
* Square root for a finite field. Will try optimized versions first:
*
* 1. P ≡ 3 (mod 4)
* 2. P ≡ 5 (mod 8)
* 3. P ≡ 9 (mod 16)
* 4. Tonelli-Shanks algorithm
*
* Different algorithms can give different roots, it is up to user to decide which one they want.
* For example there is FpSqrtOdd/FpSqrtEven to choice root based on oddness (used for hash-to-curve).
*/
function FpSqrt(P) {
	if (P % _4n$1 === _3n$1) return sqrt3mod4;
	if (P % _8n === _5n) return sqrt5mod8;
	if (P % _16n === _9n) return sqrt9mod16(P);
	return tonelliShanks(P);
}
const FIELD_FIELDS = [
	"create",
	"isValid",
	"is0",
	"neg",
	"inv",
	"sqrt",
	"sqr",
	"eql",
	"add",
	"sub",
	"mul",
	"pow",
	"div",
	"addN",
	"subN",
	"mulN",
	"sqrN"
];
function validateField(field) {
	const opts = FIELD_FIELDS.reduce((map, val) => {
		map[val] = "function";
		return map;
	}, {
		ORDER: "bigint",
		MASK: "bigint",
		BYTES: "number",
		BITS: "number"
	});
	_validateObject(field, opts);
	return field;
}
/**
* Same as `pow` but for Fp: non-constant-time.
* Unsafe in some contexts: uses ladder, so can expose bigint bits.
*/
function FpPow(Fp, num, power) {
	if (power < _0n$2) throw new Error("invalid exponent, negatives unsupported");
	if (power === _0n$2) return Fp.ONE;
	if (power === _1n$2) return num;
	let p = Fp.ONE;
	let d = num;
	while (power > _0n$2) {
		if (power & _1n$2) p = Fp.mul(p, d);
		d = Fp.sqr(d);
		power >>= _1n$2;
	}
	return p;
}
/**
* Efficiently invert an array of Field elements.
* Exception-free. Will return `undefined` for 0 elements.
* @param passZero map 0 to 0 (instead of undefined)
*/
function FpInvertBatch(Fp, nums, passZero = false) {
	const inverted = new Array(nums.length).fill(passZero ? Fp.ZERO : void 0);
	const multipliedAcc = nums.reduce((acc, num, i) => {
		if (Fp.is0(num)) return acc;
		inverted[i] = acc;
		return Fp.mul(acc, num);
	}, Fp.ONE);
	const invertedAcc = Fp.inv(multipliedAcc);
	nums.reduceRight((acc, num, i) => {
		if (Fp.is0(num)) return acc;
		inverted[i] = Fp.mul(acc, inverted[i]);
		return Fp.mul(acc, num);
	}, invertedAcc);
	return inverted;
}
/**
* Legendre symbol.
* Legendre constant is used to calculate Legendre symbol (a | p)
* which denotes the value of a^((p-1)/2) (mod p).
*
* * (a | p) ≡ 1    if a is a square (mod p), quadratic residue
* * (a | p) ≡ -1   if a is not a square (mod p), quadratic non residue
* * (a | p) ≡ 0    if a ≡ 0 (mod p)
*/
function FpLegendre(Fp, n) {
	const p1mod2 = (Fp.ORDER - _1n$2) / _2n$1;
	const powered = Fp.pow(n, p1mod2);
	const yes = Fp.eql(powered, Fp.ONE);
	const zero = Fp.eql(powered, Fp.ZERO);
	const no = Fp.eql(powered, Fp.neg(Fp.ONE));
	if (!yes && !zero && !no) throw new Error("invalid Legendre symbol result");
	return yes ? 1 : zero ? 0 : -1;
}
function nLength(n, nBitLength) {
	if (nBitLength !== void 0) anumber(nBitLength);
	const _nBitLength = nBitLength !== void 0 ? nBitLength : n.toString(2).length;
	return {
		nBitLength: _nBitLength,
		nByteLength: Math.ceil(_nBitLength / 8)
	};
}
/**
* Creates a finite field. Major performance optimizations:
* * 1. Denormalized operations like mulN instead of mul.
* * 2. Identical object shape: never add or remove keys.
* * 3. `Object.freeze`.
* Fragile: always run a benchmark on a change.
* Security note: operations don't check 'isValid' for all elements for performance reasons,
* it is caller responsibility to check this.
* This is low-level code, please make sure you know what you're doing.
*
* Note about field properties:
* * CHARACTERISTIC p = prime number, number of elements in main subgroup.
* * ORDER q = similar to cofactor in curves, may be composite `q = p^m`.
*
* @param ORDER field order, probably prime, or could be composite
* @param bitLen how many bits the field consumes
* @param isLE (default: false) if encoding / decoding should be in little-endian
* @param redef optional faster redefinitions of sqrt and other methods
*/
function Field$1(ORDER, bitLenOrOpts, isLE = false, opts = {}) {
	if (ORDER <= _0n$2) throw new Error("invalid field: expected ORDER > 0, got " + ORDER);
	let _nbitLength = void 0;
	let _sqrt = void 0;
	let modFromBytes = false;
	let allowedLengths = void 0;
	if (typeof bitLenOrOpts === "object" && bitLenOrOpts != null) {
		if (opts.sqrt || isLE) throw new Error("cannot specify opts in two arguments");
		const _opts = bitLenOrOpts;
		if (_opts.BITS) _nbitLength = _opts.BITS;
		if (_opts.sqrt) _sqrt = _opts.sqrt;
		if (typeof _opts.isLE === "boolean") isLE = _opts.isLE;
		if (typeof _opts.modFromBytes === "boolean") modFromBytes = _opts.modFromBytes;
		allowedLengths = _opts.allowedLengths;
	} else {
		if (typeof bitLenOrOpts === "number") _nbitLength = bitLenOrOpts;
		if (opts.sqrt) _sqrt = opts.sqrt;
	}
	const { nBitLength: BITS, nByteLength: BYTES } = nLength(ORDER, _nbitLength);
	if (BYTES > 2048) throw new Error("invalid field: expected ORDER of <= 2048 bytes");
	let sqrtP;
	const f = Object.freeze({
		ORDER,
		isLE,
		BITS,
		BYTES,
		MASK: bitMask(BITS),
		ZERO: _0n$2,
		ONE: _1n$2,
		allowedLengths,
		create: (num) => mod(num, ORDER),
		isValid: (num) => {
			if (typeof num !== "bigint") throw new Error("invalid field element: expected bigint, got " + typeof num);
			return _0n$2 <= num && num < ORDER;
		},
		is0: (num) => num === _0n$2,
		isValidNot0: (num) => !f.is0(num) && f.isValid(num),
		isOdd: (num) => (num & _1n$2) === _1n$2,
		neg: (num) => mod(-num, ORDER),
		eql: (lhs, rhs) => lhs === rhs,
		sqr: (num) => mod(num * num, ORDER),
		add: (lhs, rhs) => mod(lhs + rhs, ORDER),
		sub: (lhs, rhs) => mod(lhs - rhs, ORDER),
		mul: (lhs, rhs) => mod(lhs * rhs, ORDER),
		pow: (num, power) => FpPow(f, num, power),
		div: (lhs, rhs) => mod(lhs * invert(rhs, ORDER), ORDER),
		sqrN: (num) => num * num,
		addN: (lhs, rhs) => lhs + rhs,
		subN: (lhs, rhs) => lhs - rhs,
		mulN: (lhs, rhs) => lhs * rhs,
		inv: (num) => invert(num, ORDER),
		sqrt: _sqrt || ((n) => {
			if (!sqrtP) sqrtP = FpSqrt(ORDER);
			return sqrtP(f, n);
		}),
		toBytes: (num) => isLE ? numberToBytesLE(num, BYTES) : numberToBytesBE$1(num, BYTES),
		fromBytes: (bytes, skipValidation = true) => {
			if (allowedLengths) {
				if (!allowedLengths.includes(bytes.length) || bytes.length > BYTES) throw new Error("Field.fromBytes: expected " + allowedLengths + " bytes, got " + bytes.length);
				const padded = new Uint8Array(BYTES);
				padded.set(bytes, isLE ? 0 : padded.length - bytes.length);
				bytes = padded;
			}
			if (bytes.length !== BYTES) throw new Error("Field.fromBytes: expected " + BYTES + " bytes, got " + bytes.length);
			let scalar = isLE ? bytesToNumberLE(bytes) : bytesToNumberBE(bytes);
			if (modFromBytes) scalar = mod(scalar, ORDER);
			if (!skipValidation) {
				if (!f.isValid(scalar)) throw new Error("invalid field element: outside of range 0..ORDER");
			}
			return scalar;
		},
		invertBatch: (lst) => FpInvertBatch(f, lst),
		cmov: (a, b, c) => c ? b : a
	});
	return Object.freeze(f);
}
/**
* Returns total number of bytes consumed by the field element.
* For example, 32 bytes for usual 256-bit weierstrass curve.
* @param fieldOrder number of field elements, usually CURVE.n
* @returns byte length of field
*/
function getFieldBytesLength(fieldOrder) {
	if (typeof fieldOrder !== "bigint") throw new Error("field order must be bigint");
	const bitLength = fieldOrder.toString(2).length;
	return Math.ceil(bitLength / 8);
}
/**
* Returns minimal amount of bytes that can be safely reduced
* by field order.
* Should be 2^-128 for 128-bit curve such as P256.
* @param fieldOrder number of field elements, usually CURVE.n
* @returns byte length of target hash
*/
function getMinHashLength(fieldOrder) {
	const length = getFieldBytesLength(fieldOrder);
	return length + Math.ceil(length / 2);
}
/**
* "Constant-time" private key generation utility.
* Can take (n + n/2) or more bytes of uniform input e.g. from CSPRNG or KDF
* and convert them into private scalar, with the modulo bias being negligible.
* Needs at least 48 bytes of input for 32-byte private key.
* https://research.kudelskisecurity.com/2020/07/28/the-definitive-guide-to-modulo-bias-and-how-to-avoid-it/
* FIPS 186-5, A.2 https://csrc.nist.gov/publications/detail/fips/186/5/final
* RFC 9380, https://www.rfc-editor.org/rfc/rfc9380#section-5
* @param hash hash output from SHA3 or a similar function
* @param groupOrder size of subgroup - (e.g. secp256k1.CURVE.n)
* @param isLE interpret hash bytes as LE num
* @returns valid private scalar
*/
function mapHashToField(key, fieldOrder, isLE = false) {
	const len = key.length;
	const fieldLen = getFieldBytesLength(fieldOrder);
	const minLen = getMinHashLength(fieldOrder);
	if (len < 16 || len < minLen || len > 1024) throw new Error("expected " + minLen + "-1024 bytes of input, got " + len);
	const reduced = mod(isLE ? bytesToNumberLE(key) : bytesToNumberBE(key), fieldOrder - _1n$2) + _1n$2;
	return isLE ? numberToBytesLE(reduced, fieldLen) : numberToBytesBE$1(reduced, fieldLen);
}

//#endregion
//#region ../../../../../../navop-extensions/node_modules/@noble/curves/esm/abstract/curve.js
/**
* Methods for elliptic curve multiplication by scalars.
* Contains wNAF, pippenger.
* @module
*/
/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */
const _0n$1 = BigInt(0);
const _1n$1 = BigInt(1);
function negateCt(condition, item) {
	const neg = item.negate();
	return condition ? neg : item;
}
/**
* Takes a bunch of Projective Points but executes only one
* inversion on all of them. Inversion is very slow operation,
* so this improves performance massively.
* Optimization: converts a list of projective points to a list of identical points with Z=1.
*/
function normalizeZ(c, points) {
	const invertedZs = FpInvertBatch(c.Fp, points.map((p) => p.Z));
	return points.map((p, i) => c.fromAffine(p.toAffine(invertedZs[i])));
}
function validateW(W, bits) {
	if (!Number.isSafeInteger(W) || W <= 0 || W > bits) throw new Error("invalid window size, expected [1.." + bits + "], got W=" + W);
}
function calcWOpts(W, scalarBits) {
	validateW(W, scalarBits);
	const windows = Math.ceil(scalarBits / W) + 1;
	const windowSize = 2 ** (W - 1);
	const maxNumber = 2 ** W;
	return {
		windows,
		windowSize,
		mask: bitMask(W),
		maxNumber,
		shiftBy: BigInt(W)
	};
}
function calcOffsets(n, window, wOpts) {
	const { windowSize, mask, maxNumber, shiftBy } = wOpts;
	let wbits = Number(n & mask);
	let nextN = n >> shiftBy;
	if (wbits > windowSize) {
		wbits -= maxNumber;
		nextN += _1n$1;
	}
	const offsetStart = window * windowSize;
	const offset = offsetStart + Math.abs(wbits) - 1;
	const isZero = wbits === 0;
	const isNeg = wbits < 0;
	const isNegF = window % 2 !== 0;
	return {
		nextN,
		offset,
		isZero,
		isNeg,
		isNegF,
		offsetF: offsetStart
	};
}
function validateMSMPoints(points, c) {
	if (!Array.isArray(points)) throw new Error("array expected");
	points.forEach((p, i) => {
		if (!(p instanceof c)) throw new Error("invalid point at index " + i);
	});
}
function validateMSMScalars(scalars, field) {
	if (!Array.isArray(scalars)) throw new Error("array of scalars expected");
	scalars.forEach((s, i) => {
		if (!field.isValid(s)) throw new Error("invalid scalar at index " + i);
	});
}
const pointPrecomputes = /* @__PURE__ */ new WeakMap();
const pointWindowSizes = /* @__PURE__ */ new WeakMap();
function getW(P) {
	return pointWindowSizes.get(P) || 1;
}
function assert0(n) {
	if (n !== _0n$1) throw new Error("invalid wNAF");
}
/**
* Elliptic curve multiplication of Point by scalar. Fragile.
* Table generation takes **30MB of ram and 10ms on high-end CPU**,
* but may take much longer on slow devices. Actual generation will happen on
* first call of `multiply()`. By default, `BASE` point is precomputed.
*
* Scalars should always be less than curve order: this should be checked inside of a curve itself.
* Creates precomputation tables for fast multiplication:
* - private scalar is split by fixed size windows of W bits
* - every window point is collected from window's table & added to accumulator
* - since windows are different, same point inside tables won't be accessed more than once per calc
* - each multiplication is 'Math.ceil(CURVE_ORDER / 𝑊) + 1' point additions (fixed for any scalar)
* - +1 window is neccessary for wNAF
* - wNAF reduces table size: 2x less memory + 2x faster generation, but 10% slower multiplication
*
* @todo Research returning 2d JS array of windows, instead of a single window.
* This would allow windows to be in different memory locations
*/
var wNAF = class {
	constructor(Point, bits) {
		this.BASE = Point.BASE;
		this.ZERO = Point.ZERO;
		this.Fn = Point.Fn;
		this.bits = bits;
	}
	_unsafeLadder(elm, n, p = this.ZERO) {
		let d = elm;
		while (n > _0n$1) {
			if (n & _1n$1) p = p.add(d);
			d = d.double();
			n >>= _1n$1;
		}
		return p;
	}
	/**
	* Creates a wNAF precomputation window. Used for caching.
	* Default window size is set by `utils.precompute()` and is equal to 8.
	* Number of precomputed points depends on the curve size:
	* 2^(𝑊−1) * (Math.ceil(𝑛 / 𝑊) + 1), where:
	* - 𝑊 is the window size
	* - 𝑛 is the bitlength of the curve order.
	* For a 256-bit curve and window size 8, the number of precomputed points is 128 * 33 = 4224.
	* @param point Point instance
	* @param W window size
	* @returns precomputed point tables flattened to a single array
	*/
	precomputeWindow(point, W) {
		const { windows, windowSize } = calcWOpts(W, this.bits);
		const points = [];
		let p = point;
		let base = p;
		for (let window = 0; window < windows; window++) {
			base = p;
			points.push(base);
			for (let i = 1; i < windowSize; i++) {
				base = base.add(p);
				points.push(base);
			}
			p = base.double();
		}
		return points;
	}
	/**
	* Implements ec multiplication using precomputed tables and w-ary non-adjacent form.
	* More compact implementation:
	* https://github.com/paulmillr/noble-secp256k1/blob/47cb1669b6e506ad66b35fe7d76132ae97465da2/index.ts#L502-L541
	* @returns real and fake (for const-time) points
	*/
	wNAF(W, precomputes, n) {
		if (!this.Fn.isValid(n)) throw new Error("invalid scalar");
		let p = this.ZERO;
		let f = this.BASE;
		const wo = calcWOpts(W, this.bits);
		for (let window = 0; window < wo.windows; window++) {
			const { nextN, offset, isZero, isNeg, isNegF, offsetF } = calcOffsets(n, window, wo);
			n = nextN;
			if (isZero) f = f.add(negateCt(isNegF, precomputes[offsetF]));
			else p = p.add(negateCt(isNeg, precomputes[offset]));
		}
		assert0(n);
		return {
			p,
			f
		};
	}
	/**
	* Implements ec unsafe (non const-time) multiplication using precomputed tables and w-ary non-adjacent form.
	* @param acc accumulator point to add result of multiplication
	* @returns point
	*/
	wNAFUnsafe(W, precomputes, n, acc = this.ZERO) {
		const wo = calcWOpts(W, this.bits);
		for (let window = 0; window < wo.windows; window++) {
			if (n === _0n$1) break;
			const { nextN, offset, isZero, isNeg } = calcOffsets(n, window, wo);
			n = nextN;
			if (isZero) continue;
			else {
				const item = precomputes[offset];
				acc = acc.add(isNeg ? item.negate() : item);
			}
		}
		assert0(n);
		return acc;
	}
	getPrecomputes(W, point, transform) {
		let comp = pointPrecomputes.get(point);
		if (!comp) {
			comp = this.precomputeWindow(point, W);
			if (W !== 1) {
				if (typeof transform === "function") comp = transform(comp);
				pointPrecomputes.set(point, comp);
			}
		}
		return comp;
	}
	cached(point, scalar, transform) {
		const W = getW(point);
		return this.wNAF(W, this.getPrecomputes(W, point, transform), scalar);
	}
	unsafe(point, scalar, transform, prev) {
		const W = getW(point);
		if (W === 1) return this._unsafeLadder(point, scalar, prev);
		return this.wNAFUnsafe(W, this.getPrecomputes(W, point, transform), scalar, prev);
	}
	createCache(P, W) {
		validateW(W, this.bits);
		pointWindowSizes.set(P, W);
		pointPrecomputes.delete(P);
	}
	hasCache(elm) {
		return getW(elm) !== 1;
	}
};
/**
* Endomorphism-specific multiplication for Koblitz curves.
* Cost: 128 dbl, 0-256 adds.
*/
function mulEndoUnsafe(Point, point, k1, k2) {
	let acc = point;
	let p1 = Point.ZERO;
	let p2 = Point.ZERO;
	while (k1 > _0n$1 || k2 > _0n$1) {
		if (k1 & _1n$1) p1 = p1.add(acc);
		if (k2 & _1n$1) p2 = p2.add(acc);
		acc = acc.double();
		k1 >>= _1n$1;
		k2 >>= _1n$1;
	}
	return {
		p1,
		p2
	};
}
/**
* Pippenger algorithm for multi-scalar multiplication (MSM, Pa + Qb + Rc + ...).
* 30x faster vs naive addition on L=4096, 10x faster than precomputes.
* For N=254bit, L=1, it does: 1024 ADD + 254 DBL. For L=5: 1536 ADD + 254 DBL.
* Algorithmically constant-time (for same L), even when 1 point + scalar, or when scalar = 0.
* @param c Curve Point constructor
* @param fieldN field over CURVE.N - important that it's not over CURVE.P
* @param points array of L curve points
* @param scalars array of L scalars (aka secret keys / bigints)
*/
function pippenger(c, fieldN, points, scalars) {
	validateMSMPoints(points, c);
	validateMSMScalars(scalars, fieldN);
	const plength = points.length;
	const slength = scalars.length;
	if (plength !== slength) throw new Error("arrays of points and scalars must have equal length");
	const zero = c.ZERO;
	const wbits = bitLen(BigInt(plength));
	let windowSize = 1;
	if (wbits > 12) windowSize = wbits - 3;
	else if (wbits > 4) windowSize = wbits - 2;
	else if (wbits > 0) windowSize = 2;
	const MASK = bitMask(windowSize);
	const buckets = new Array(Number(MASK) + 1).fill(zero);
	const lastBits = Math.floor((fieldN.BITS - 1) / windowSize) * windowSize;
	let sum = zero;
	for (let i = lastBits; i >= 0; i -= windowSize) {
		buckets.fill(zero);
		for (let j = 0; j < slength; j++) {
			const scalar = scalars[j];
			const wbits = Number(scalar >> BigInt(i) & MASK);
			buckets[wbits] = buckets[wbits].add(points[j]);
		}
		let resI = zero;
		for (let j = buckets.length - 1, sumI = zero; j > 0; j--) {
			sumI = sumI.add(buckets[j]);
			resI = resI.add(sumI);
		}
		sum = sum.add(resI);
		if (i !== 0) for (let j = 0; j < windowSize; j++) sum = sum.double();
	}
	return sum;
}
function createField(order, field, isLE) {
	if (field) {
		if (field.ORDER !== order) throw new Error("Field.ORDER must match order: Fp == p, Fn == n");
		validateField(field);
		return field;
	} else return Field$1(order, { isLE });
}
/** Validates CURVE opts and creates fields */
function _createCurveFields(type, CURVE, curveOpts = {}, FpFnLE) {
	if (FpFnLE === void 0) FpFnLE = type === "edwards";
	if (!CURVE || typeof CURVE !== "object") throw new Error(`expected valid ${type} CURVE object`);
	for (const p of [
		"p",
		"n",
		"h"
	]) {
		const val = CURVE[p];
		if (!(typeof val === "bigint" && val > _0n$1)) throw new Error(`CURVE.${p} must be positive bigint`);
	}
	const Fp = createField(CURVE.p, curveOpts.Fp, FpFnLE);
	const Fn = createField(CURVE.n, curveOpts.Fn, FpFnLE);
	const params = [
		"Gx",
		"Gy",
		"a",
		type === "weierstrass" ? "b" : "d"
	];
	for (const p of params) if (!Fp.isValid(CURVE[p])) throw new Error(`CURVE.${p} must be valid field element of CURVE.Fp`);
	CURVE = Object.freeze(Object.assign({}, CURVE));
	return {
		CURVE,
		Fp,
		Fn
	};
}

//#endregion
//#region ../../../../../../navop-extensions/node_modules/@noble/curves/esm/abstract/weierstrass.js
/**
* Short Weierstrass curve methods. The formula is: y² = x³ + ax + b.
*
* ### Design rationale for types
*
* * Interaction between classes from different curves should fail:
*   `k256.Point.BASE.add(p256.Point.BASE)`
* * For this purpose we want to use `instanceof` operator, which is fast and works during runtime
* * Different calls of `curve()` would return different classes -
*   `curve(params) !== curve(params)`: if somebody decided to monkey-patch their curve,
*   it won't affect others
*
* TypeScript can't infer types for classes created inside a function. Classes is one instance
* of nominative types in TypeScript and interfaces only check for shape, so it's hard to create
* unique type for every function call.
*
* We can use generic types via some param, like curve opts, but that would:
*     1. Enable interaction between `curve(params)` and `curve(params)` (curves of same params)
*     which is hard to debug.
*     2. Params can be generic and we can't enforce them to be constant value:
*     if somebody creates curve from non-constant params,
*     it would be allowed to interact with other curves with non-constant params
*
* @todo https://www.typescriptlang.org/docs/handbook/release-notes/typescript-2-7.html#unique-symbol
* @module
*/
/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */
const divNearest = (num, den) => (num + (num >= 0 ? den : -den) / _2n) / den;
/**
* Splits scalar for GLV endomorphism.
*/
function _splitEndoScalar(k, basis, n) {
	const [[a1, b1], [a2, b2]] = basis;
	const c1 = divNearest(b2 * k, n);
	const c2 = divNearest(-b1 * k, n);
	let k1 = k - c1 * a1 - c2 * a2;
	let k2 = -c1 * b1 - c2 * b2;
	const k1neg = k1 < _0n;
	const k2neg = k2 < _0n;
	if (k1neg) k1 = -k1;
	if (k2neg) k2 = -k2;
	const MAX_NUM = bitMask(Math.ceil(bitLen(n) / 2)) + _1n;
	if (k1 < _0n || k1 >= MAX_NUM || k2 < _0n || k2 >= MAX_NUM) throw new Error("splitScalar (endomorphism): failed, k=" + k);
	return {
		k1neg,
		k1,
		k2neg,
		k2
	};
}
function validateSigFormat(format) {
	if (![
		"compact",
		"recovered",
		"der"
	].includes(format)) throw new Error("Signature format must be \"compact\", \"recovered\", or \"der\"");
	return format;
}
function validateSigOpts(opts, def) {
	const optsn = {};
	for (let optName of Object.keys(def)) optsn[optName] = opts[optName] === void 0 ? def[optName] : opts[optName];
	_abool2(optsn.lowS, "lowS");
	_abool2(optsn.prehash, "prehash");
	if (optsn.format !== void 0) validateSigFormat(optsn.format);
	return optsn;
}
var DERErr = class extends Error {
	constructor(m = "") {
		super(m);
	}
};
/**
* ASN.1 DER encoding utilities. ASN is very complex & fragile. Format:
*
*     [0x30 (SEQUENCE), bytelength, 0x02 (INTEGER), intLength, R, 0x02 (INTEGER), intLength, S]
*
* Docs: https://letsencrypt.org/docs/a-warm-welcome-to-asn1-and-der/, https://luca.ntop.org/Teaching/Appunti/asn1.html
*/
const DER = {
	Err: DERErr,
	_tlv: {
		encode: (tag, data) => {
			const { Err: E } = DER;
			if (tag < 0 || tag > 256) throw new E("tlv.encode: wrong tag");
			if (data.length & 1) throw new E("tlv.encode: unpadded data");
			const dataLen = data.length / 2;
			const len = numberToHexUnpadded$1(dataLen);
			if (len.length / 2 & 128) throw new E("tlv.encode: long form length too big");
			const lenLen = dataLen > 127 ? numberToHexUnpadded$1(len.length / 2 | 128) : "";
			return numberToHexUnpadded$1(tag) + lenLen + len + data;
		},
		decode(tag, data) {
			const { Err: E } = DER;
			let pos = 0;
			if (tag < 0 || tag > 256) throw new E("tlv.encode: wrong tag");
			if (data.length < 2 || data[pos++] !== tag) throw new E("tlv.decode: wrong tlv");
			const first = data[pos++];
			const isLong = !!(first & 128);
			let length = 0;
			if (!isLong) length = first;
			else {
				const lenLen = first & 127;
				if (!lenLen) throw new E("tlv.decode(long): indefinite length not supported");
				if (lenLen > 4) throw new E("tlv.decode(long): byte length is too big");
				const lengthBytes = data.subarray(pos, pos + lenLen);
				if (lengthBytes.length !== lenLen) throw new E("tlv.decode: length bytes not complete");
				if (lengthBytes[0] === 0) throw new E("tlv.decode(long): zero leftmost byte");
				for (const b of lengthBytes) length = length << 8 | b;
				pos += lenLen;
				if (length < 128) throw new E("tlv.decode(long): not minimal encoding");
			}
			const v = data.subarray(pos, pos + length);
			if (v.length !== length) throw new E("tlv.decode: wrong value length");
			return {
				v,
				l: data.subarray(pos + length)
			};
		}
	},
	_int: {
		encode(num) {
			const { Err: E } = DER;
			if (num < _0n) throw new E("integer: negative integers are not allowed");
			let hex = numberToHexUnpadded$1(num);
			if (Number.parseInt(hex[0], 16) & 8) hex = "00" + hex;
			if (hex.length & 1) throw new E("unexpected DER parsing assertion: unpadded hex");
			return hex;
		},
		decode(data) {
			const { Err: E } = DER;
			if (data[0] & 128) throw new E("invalid signature integer: negative");
			if (data[0] === 0 && !(data[1] & 128)) throw new E("invalid signature integer: unnecessary leading zero");
			return bytesToNumberBE(data);
		}
	},
	toSig(hex) {
		const { Err: E, _int: int, _tlv: tlv } = DER;
		const data = ensureBytes("signature", hex);
		const { v: seqBytes, l: seqLeftBytes } = tlv.decode(48, data);
		if (seqLeftBytes.length) throw new E("invalid signature: left bytes after parsing");
		const { v: rBytes, l: rLeftBytes } = tlv.decode(2, seqBytes);
		const { v: sBytes, l: sLeftBytes } = tlv.decode(2, rLeftBytes);
		if (sLeftBytes.length) throw new E("invalid signature: left bytes after parsing");
		return {
			r: int.decode(rBytes),
			s: int.decode(sBytes)
		};
	},
	hexFromSig(sig) {
		const { _tlv: tlv, _int: int } = DER;
		const seq = tlv.encode(2, int.encode(sig.r)) + tlv.encode(2, int.encode(sig.s));
		return tlv.encode(48, seq);
	}
};
const _0n = BigInt(0);
const _1n = BigInt(1);
const _2n = BigInt(2);
const _3n = BigInt(3);
const _4n = BigInt(4);
function _normFnElement(Fn, key) {
	const { BYTES: expected } = Fn;
	let num;
	if (typeof key === "bigint") num = key;
	else {
		let bytes = ensureBytes("private key", key);
		try {
			num = Fn.fromBytes(bytes);
		} catch (error) {
			throw new Error(`invalid private key: expected ui8a of size ${expected}, got ${typeof key}`);
		}
	}
	if (!Fn.isValidNot0(num)) throw new Error("invalid private key: out of range [1..N-1]");
	return num;
}
/**
* Creates weierstrass Point constructor, based on specified curve options.
*
* @example
```js
const opts = {
p: BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff'),
n: BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551'),
h: BigInt(1),
a: BigInt('0xffffffff00000001000000000000000000000000fffffffffffffffffffffffc'),
b: BigInt('0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b'),
Gx: BigInt('0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'),
Gy: BigInt('0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5'),
};
const p256_Point = weierstrass(opts);
```
*/
function weierstrassN(params, extraOpts = {}) {
	const validated = _createCurveFields("weierstrass", params, extraOpts);
	const { Fp, Fn } = validated;
	let CURVE = validated.CURVE;
	const { h: cofactor, n: CURVE_ORDER } = CURVE;
	_validateObject(extraOpts, {}, {
		allowInfinityPoint: "boolean",
		clearCofactor: "function",
		isTorsionFree: "function",
		fromBytes: "function",
		toBytes: "function",
		endo: "object",
		wrapPrivateKey: "boolean"
	});
	const { endo } = extraOpts;
	if (endo) {
		if (!Fp.is0(CURVE.a) || typeof endo.beta !== "bigint" || !Array.isArray(endo.basises)) throw new Error("invalid endo: expected \"beta\": bigint and \"basises\": array");
	}
	const lengths = getWLengths(Fp, Fn);
	function assertCompressionIsSupported() {
		if (!Fp.isOdd) throw new Error("compression is not supported: Field does not have .isOdd()");
	}
	function pointToBytes(_c, point, isCompressed) {
		const { x, y } = point.toAffine();
		const bx = Fp.toBytes(x);
		_abool2(isCompressed, "isCompressed");
		if (isCompressed) {
			assertCompressionIsSupported();
			const hasEvenY = !Fp.isOdd(y);
			return concatBytes$1(pprefix(hasEvenY), bx);
		} else return concatBytes$1(Uint8Array.of(4), bx, Fp.toBytes(y));
	}
	function pointFromBytes(bytes) {
		_abytes2(bytes, void 0, "Point");
		const { publicKey: comp, publicKeyUncompressed: uncomp } = lengths;
		const length = bytes.length;
		const head = bytes[0];
		const tail = bytes.subarray(1);
		if (length === comp && (head === 2 || head === 3)) {
			const x = Fp.fromBytes(tail);
			if (!Fp.isValid(x)) throw new Error("bad point: is not on curve, wrong x");
			const y2 = weierstrassEquation(x);
			let y;
			try {
				y = Fp.sqrt(y2);
			} catch (sqrtError) {
				const err = sqrtError instanceof Error ? ": " + sqrtError.message : "";
				throw new Error("bad point: is not on curve, sqrt error" + err);
			}
			assertCompressionIsSupported();
			const isYOdd = Fp.isOdd(y);
			if ((head & 1) === 1 !== isYOdd) y = Fp.neg(y);
			return {
				x,
				y
			};
		} else if (length === uncomp && head === 4) {
			const L = Fp.BYTES;
			const x = Fp.fromBytes(tail.subarray(0, L));
			const y = Fp.fromBytes(tail.subarray(L, L * 2));
			if (!isValidXY(x, y)) throw new Error("bad point: is not on curve");
			return {
				x,
				y
			};
		} else throw new Error(`bad point: got length ${length}, expected compressed=${comp} or uncompressed=${uncomp}`);
	}
	const encodePoint = extraOpts.toBytes || pointToBytes;
	const decodePoint = extraOpts.fromBytes || pointFromBytes;
	function weierstrassEquation(x) {
		const x2 = Fp.sqr(x);
		const x3 = Fp.mul(x2, x);
		return Fp.add(Fp.add(x3, Fp.mul(x, CURVE.a)), CURVE.b);
	}
	/** Checks whether equation holds for given x, y: y² == x³ + ax + b */
	function isValidXY(x, y) {
		const left = Fp.sqr(y);
		const right = weierstrassEquation(x);
		return Fp.eql(left, right);
	}
	if (!isValidXY(CURVE.Gx, CURVE.Gy)) throw new Error("bad curve params: generator point");
	const _4a3 = Fp.mul(Fp.pow(CURVE.a, _3n), _4n);
	const _27b2 = Fp.mul(Fp.sqr(CURVE.b), BigInt(27));
	if (Fp.is0(Fp.add(_4a3, _27b2))) throw new Error("bad curve params: a or b");
	/** Asserts coordinate is valid: 0 <= n < Fp.ORDER. */
	function acoord(title, n, banZero = false) {
		if (!Fp.isValid(n) || banZero && Fp.is0(n)) throw new Error(`bad point coordinate ${title}`);
		return n;
	}
	function aprjpoint(other) {
		if (!(other instanceof Point)) throw new Error("ProjectivePoint expected");
	}
	function splitEndoScalarN(k) {
		if (!endo || !endo.basises) throw new Error("no endo");
		return _splitEndoScalar(k, endo.basises, Fn.ORDER);
	}
	const toAffineMemo = memoized((p, iz) => {
		const { X, Y, Z } = p;
		if (Fp.eql(Z, Fp.ONE)) return {
			x: X,
			y: Y
		};
		const is0 = p.is0();
		if (iz == null) iz = is0 ? Fp.ONE : Fp.inv(Z);
		const x = Fp.mul(X, iz);
		const y = Fp.mul(Y, iz);
		const zz = Fp.mul(Z, iz);
		if (is0) return {
			x: Fp.ZERO,
			y: Fp.ZERO
		};
		if (!Fp.eql(zz, Fp.ONE)) throw new Error("invZ was invalid");
		return {
			x,
			y
		};
	});
	const assertValidMemo = memoized((p) => {
		if (p.is0()) {
			if (extraOpts.allowInfinityPoint && !Fp.is0(p.Y)) return;
			throw new Error("bad point: ZERO");
		}
		const { x, y } = p.toAffine();
		if (!Fp.isValid(x) || !Fp.isValid(y)) throw new Error("bad point: x or y not field elements");
		if (!isValidXY(x, y)) throw new Error("bad point: equation left != right");
		if (!p.isTorsionFree()) throw new Error("bad point: not in prime-order subgroup");
		return true;
	});
	function finishEndo(endoBeta, k1p, k2p, k1neg, k2neg) {
		k2p = new Point(Fp.mul(k2p.X, endoBeta), k2p.Y, k2p.Z);
		k1p = negateCt(k1neg, k1p);
		k2p = negateCt(k2neg, k2p);
		return k1p.add(k2p);
	}
	/**
	* Projective Point works in 3d / projective (homogeneous) coordinates:(X, Y, Z) ∋ (x=X/Z, y=Y/Z).
	* Default Point works in 2d / affine coordinates: (x, y).
	* We're doing calculations in projective, because its operations don't require costly inversion.
	*/
	class Point {
		/** Does NOT validate if the point is valid. Use `.assertValidity()`. */
		constructor(X, Y, Z) {
			this.X = acoord("x", X);
			this.Y = acoord("y", Y, true);
			this.Z = acoord("z", Z);
			Object.freeze(this);
		}
		static CURVE() {
			return CURVE;
		}
		/** Does NOT validate if the point is valid. Use `.assertValidity()`. */
		static fromAffine(p) {
			const { x, y } = p || {};
			if (!p || !Fp.isValid(x) || !Fp.isValid(y)) throw new Error("invalid affine point");
			if (p instanceof Point) throw new Error("projective point not allowed");
			if (Fp.is0(x) && Fp.is0(y)) return Point.ZERO;
			return new Point(x, y, Fp.ONE);
		}
		static fromBytes(bytes) {
			const P = Point.fromAffine(decodePoint(_abytes2(bytes, void 0, "point")));
			P.assertValidity();
			return P;
		}
		static fromHex(hex) {
			return Point.fromBytes(ensureBytes("pointHex", hex));
		}
		get x() {
			return this.toAffine().x;
		}
		get y() {
			return this.toAffine().y;
		}
		/**
		*
		* @param windowSize
		* @param isLazy true will defer table computation until the first multiplication
		* @returns
		*/
		precompute(windowSize = 8, isLazy = true) {
			wnaf.createCache(this, windowSize);
			if (!isLazy) this.multiply(_3n);
			return this;
		}
		/** A point on curve is valid if it conforms to equation. */
		assertValidity() {
			assertValidMemo(this);
		}
		hasEvenY() {
			const { y } = this.toAffine();
			if (!Fp.isOdd) throw new Error("Field doesn't support isOdd");
			return !Fp.isOdd(y);
		}
		/** Compare one point to another. */
		equals(other) {
			aprjpoint(other);
			const { X: X1, Y: Y1, Z: Z1 } = this;
			const { X: X2, Y: Y2, Z: Z2 } = other;
			const U1 = Fp.eql(Fp.mul(X1, Z2), Fp.mul(X2, Z1));
			const U2 = Fp.eql(Fp.mul(Y1, Z2), Fp.mul(Y2, Z1));
			return U1 && U2;
		}
		/** Flips point to one corresponding to (x, -y) in Affine coordinates. */
		negate() {
			return new Point(this.X, Fp.neg(this.Y), this.Z);
		}
		double() {
			const { a, b } = CURVE;
			const b3 = Fp.mul(b, _3n);
			const { X: X1, Y: Y1, Z: Z1 } = this;
			let X3 = Fp.ZERO, Y3 = Fp.ZERO, Z3 = Fp.ZERO;
			let t0 = Fp.mul(X1, X1);
			let t1 = Fp.mul(Y1, Y1);
			let t2 = Fp.mul(Z1, Z1);
			let t3 = Fp.mul(X1, Y1);
			t3 = Fp.add(t3, t3);
			Z3 = Fp.mul(X1, Z1);
			Z3 = Fp.add(Z3, Z3);
			X3 = Fp.mul(a, Z3);
			Y3 = Fp.mul(b3, t2);
			Y3 = Fp.add(X3, Y3);
			X3 = Fp.sub(t1, Y3);
			Y3 = Fp.add(t1, Y3);
			Y3 = Fp.mul(X3, Y3);
			X3 = Fp.mul(t3, X3);
			Z3 = Fp.mul(b3, Z3);
			t2 = Fp.mul(a, t2);
			t3 = Fp.sub(t0, t2);
			t3 = Fp.mul(a, t3);
			t3 = Fp.add(t3, Z3);
			Z3 = Fp.add(t0, t0);
			t0 = Fp.add(Z3, t0);
			t0 = Fp.add(t0, t2);
			t0 = Fp.mul(t0, t3);
			Y3 = Fp.add(Y3, t0);
			t2 = Fp.mul(Y1, Z1);
			t2 = Fp.add(t2, t2);
			t0 = Fp.mul(t2, t3);
			X3 = Fp.sub(X3, t0);
			Z3 = Fp.mul(t2, t1);
			Z3 = Fp.add(Z3, Z3);
			Z3 = Fp.add(Z3, Z3);
			return new Point(X3, Y3, Z3);
		}
		add(other) {
			aprjpoint(other);
			const { X: X1, Y: Y1, Z: Z1 } = this;
			const { X: X2, Y: Y2, Z: Z2 } = other;
			let X3 = Fp.ZERO, Y3 = Fp.ZERO, Z3 = Fp.ZERO;
			const a = CURVE.a;
			const b3 = Fp.mul(CURVE.b, _3n);
			let t0 = Fp.mul(X1, X2);
			let t1 = Fp.mul(Y1, Y2);
			let t2 = Fp.mul(Z1, Z2);
			let t3 = Fp.add(X1, Y1);
			let t4 = Fp.add(X2, Y2);
			t3 = Fp.mul(t3, t4);
			t4 = Fp.add(t0, t1);
			t3 = Fp.sub(t3, t4);
			t4 = Fp.add(X1, Z1);
			let t5 = Fp.add(X2, Z2);
			t4 = Fp.mul(t4, t5);
			t5 = Fp.add(t0, t2);
			t4 = Fp.sub(t4, t5);
			t5 = Fp.add(Y1, Z1);
			X3 = Fp.add(Y2, Z2);
			t5 = Fp.mul(t5, X3);
			X3 = Fp.add(t1, t2);
			t5 = Fp.sub(t5, X3);
			Z3 = Fp.mul(a, t4);
			X3 = Fp.mul(b3, t2);
			Z3 = Fp.add(X3, Z3);
			X3 = Fp.sub(t1, Z3);
			Z3 = Fp.add(t1, Z3);
			Y3 = Fp.mul(X3, Z3);
			t1 = Fp.add(t0, t0);
			t1 = Fp.add(t1, t0);
			t2 = Fp.mul(a, t2);
			t4 = Fp.mul(b3, t4);
			t1 = Fp.add(t1, t2);
			t2 = Fp.sub(t0, t2);
			t2 = Fp.mul(a, t2);
			t4 = Fp.add(t4, t2);
			t0 = Fp.mul(t1, t4);
			Y3 = Fp.add(Y3, t0);
			t0 = Fp.mul(t5, t4);
			X3 = Fp.mul(t3, X3);
			X3 = Fp.sub(X3, t0);
			t0 = Fp.mul(t3, t1);
			Z3 = Fp.mul(t5, Z3);
			Z3 = Fp.add(Z3, t0);
			return new Point(X3, Y3, Z3);
		}
		subtract(other) {
			return this.add(other.negate());
		}
		is0() {
			return this.equals(Point.ZERO);
		}
		/**
		* Constant time multiplication.
		* Uses wNAF method. Windowed method may be 10% faster,
		* but takes 2x longer to generate and consumes 2x memory.
		* Uses precomputes when available.
		* Uses endomorphism for Koblitz curves.
		* @param scalar by which the point would be multiplied
		* @returns New point
		*/
		multiply(scalar) {
			const { endo } = extraOpts;
			if (!Fn.isValidNot0(scalar)) throw new Error("invalid scalar: out of range");
			let point, fake;
			const mul = (n) => wnaf.cached(this, n, (p) => normalizeZ(Point, p));
			/** See docs for {@link EndomorphismOpts} */
			if (endo) {
				const { k1neg, k1, k2neg, k2 } = splitEndoScalarN(scalar);
				const { p: k1p, f: k1f } = mul(k1);
				const { p: k2p, f: k2f } = mul(k2);
				fake = k1f.add(k2f);
				point = finishEndo(endo.beta, k1p, k2p, k1neg, k2neg);
			} else {
				const { p, f } = mul(scalar);
				point = p;
				fake = f;
			}
			return normalizeZ(Point, [point, fake])[0];
		}
		/**
		* Non-constant-time multiplication. Uses double-and-add algorithm.
		* It's faster, but should only be used when you don't care about
		* an exposed secret key e.g. sig verification, which works over *public* keys.
		*/
		multiplyUnsafe(sc) {
			const { endo } = extraOpts;
			const p = this;
			if (!Fn.isValid(sc)) throw new Error("invalid scalar: out of range");
			if (sc === _0n || p.is0()) return Point.ZERO;
			if (sc === _1n) return p;
			if (wnaf.hasCache(this)) return this.multiply(sc);
			if (endo) {
				const { k1neg, k1, k2neg, k2 } = splitEndoScalarN(sc);
				const { p1, p2 } = mulEndoUnsafe(Point, p, k1, k2);
				return finishEndo(endo.beta, p1, p2, k1neg, k2neg);
			} else return wnaf.unsafe(p, sc);
		}
		multiplyAndAddUnsafe(Q, a, b) {
			const sum = this.multiplyUnsafe(a).add(Q.multiplyUnsafe(b));
			return sum.is0() ? void 0 : sum;
		}
		/**
		* Converts Projective point to affine (x, y) coordinates.
		* @param invertedZ Z^-1 (inverted zero) - optional, precomputation is useful for invertBatch
		*/
		toAffine(invertedZ) {
			return toAffineMemo(this, invertedZ);
		}
		/**
		* Checks whether Point is free of torsion elements (is in prime subgroup).
		* Always torsion-free for cofactor=1 curves.
		*/
		isTorsionFree() {
			const { isTorsionFree } = extraOpts;
			if (cofactor === _1n) return true;
			if (isTorsionFree) return isTorsionFree(Point, this);
			return wnaf.unsafe(this, CURVE_ORDER).is0();
		}
		clearCofactor() {
			const { clearCofactor } = extraOpts;
			if (cofactor === _1n) return this;
			if (clearCofactor) return clearCofactor(Point, this);
			return this.multiplyUnsafe(cofactor);
		}
		isSmallOrder() {
			return this.multiplyUnsafe(cofactor).is0();
		}
		toBytes(isCompressed = true) {
			_abool2(isCompressed, "isCompressed");
			this.assertValidity();
			return encodePoint(Point, this, isCompressed);
		}
		toHex(isCompressed = true) {
			return bytesToHex$3(this.toBytes(isCompressed));
		}
		toString() {
			return `<Point ${this.is0() ? "ZERO" : this.toHex()}>`;
		}
		get px() {
			return this.X;
		}
		get py() {
			return this.X;
		}
		get pz() {
			return this.Z;
		}
		toRawBytes(isCompressed = true) {
			return this.toBytes(isCompressed);
		}
		_setWindowSize(windowSize) {
			this.precompute(windowSize);
		}
		static normalizeZ(points) {
			return normalizeZ(Point, points);
		}
		static msm(points, scalars) {
			return pippenger(Point, Fn, points, scalars);
		}
		static fromPrivateKey(privateKey) {
			return Point.BASE.multiply(_normFnElement(Fn, privateKey));
		}
	}
	Point.BASE = new Point(CURVE.Gx, CURVE.Gy, Fp.ONE);
	Point.ZERO = new Point(Fp.ZERO, Fp.ONE, Fp.ZERO);
	Point.Fp = Fp;
	Point.Fn = Fn;
	const bits = Fn.BITS;
	const wnaf = new wNAF(Point, extraOpts.endo ? Math.ceil(bits / 2) : bits);
	Point.BASE.precompute(8);
	return Point;
}
function pprefix(hasEvenY) {
	return Uint8Array.of(hasEvenY ? 2 : 3);
}
function getWLengths(Fp, Fn) {
	return {
		secretKey: Fn.BYTES,
		publicKey: 1 + Fp.BYTES,
		publicKeyUncompressed: 1 + 2 * Fp.BYTES,
		publicKeyHasPrefix: true,
		signature: 2 * Fn.BYTES
	};
}
/**
* Sometimes users only need getPublicKey, getSharedSecret, and secret key handling.
* This helper ensures no signature functionality is present. Less code, smaller bundle size.
*/
function ecdh(Point, ecdhOpts = {}) {
	const { Fn } = Point;
	const randomBytes_ = ecdhOpts.randomBytes || randomBytes$2;
	const lengths = Object.assign(getWLengths(Point.Fp, Fn), { seed: getMinHashLength(Fn.ORDER) });
	function isValidSecretKey(secretKey) {
		try {
			return !!_normFnElement(Fn, secretKey);
		} catch (error) {
			return false;
		}
	}
	function isValidPublicKey(publicKey, isCompressed) {
		const { publicKey: comp, publicKeyUncompressed } = lengths;
		try {
			const l = publicKey.length;
			if (isCompressed === true && l !== comp) return false;
			if (isCompressed === false && l !== publicKeyUncompressed) return false;
			return !!Point.fromBytes(publicKey);
		} catch (error) {
			return false;
		}
	}
	/**
	* Produces cryptographically secure secret key from random of size
	* (groupLen + ceil(groupLen / 2)) with modulo bias being negligible.
	*/
	function randomSecretKey(seed = randomBytes_(lengths.seed)) {
		return mapHashToField(_abytes2(seed, lengths.seed, "seed"), Fn.ORDER);
	}
	/**
	* Computes public key for a secret key. Checks for validity of the secret key.
	* @param isCompressed whether to return compact (default), or full key
	* @returns Public key, full when isCompressed=false; short when isCompressed=true
	*/
	function getPublicKey(secretKey, isCompressed = true) {
		return Point.BASE.multiply(_normFnElement(Fn, secretKey)).toBytes(isCompressed);
	}
	function keygen(seed) {
		const secretKey = randomSecretKey(seed);
		return {
			secretKey,
			publicKey: getPublicKey(secretKey)
		};
	}
	/**
	* Quick and dirty check for item being public key. Does not validate hex, or being on-curve.
	*/
	function isProbPub(item) {
		if (typeof item === "bigint") return false;
		if (item instanceof Point) return true;
		const { secretKey, publicKey, publicKeyUncompressed } = lengths;
		if (Fn.allowedLengths || secretKey === publicKey) return void 0;
		const l = ensureBytes("key", item).length;
		return l === publicKey || l === publicKeyUncompressed;
	}
	/**
	* ECDH (Elliptic Curve Diffie Hellman).
	* Computes shared public key from secret key A and public key B.
	* Checks: 1) secret key validity 2) shared key is on-curve.
	* Does NOT hash the result.
	* @param isCompressed whether to return compact (default), or full key
	* @returns shared public key
	*/
	function getSharedSecret(secretKeyA, publicKeyB, isCompressed = true) {
		if (isProbPub(secretKeyA) === true) throw new Error("first arg must be private key");
		if (isProbPub(publicKeyB) === false) throw new Error("second arg must be public key");
		const s = _normFnElement(Fn, secretKeyA);
		return Point.fromHex(publicKeyB).multiply(s).toBytes(isCompressed);
	}
	return Object.freeze({
		getPublicKey,
		getSharedSecret,
		keygen,
		Point,
		utils: {
			isValidSecretKey,
			isValidPublicKey,
			randomSecretKey,
			isValidPrivateKey: isValidSecretKey,
			randomPrivateKey: randomSecretKey,
			normPrivateKeyToScalar: (key) => _normFnElement(Fn, key),
			precompute(windowSize = 8, point = Point.BASE) {
				return point.precompute(windowSize, false);
			}
		},
		lengths
	});
}
/**
* Creates ECDSA signing interface for given elliptic curve `Point` and `hash` function.
* We need `hash` for 2 features:
* 1. Message prehash-ing. NOT used if `sign` / `verify` are called with `prehash: false`
* 2. k generation in `sign`, using HMAC-drbg(hash)
*
* ECDSAOpts are only rarely needed.
*
* @example
* ```js
* const p256_Point = weierstrass(...);
* const p256_sha256 = ecdsa(p256_Point, sha256);
* const p256_sha224 = ecdsa(p256_Point, sha224);
* const p256_sha224_r = ecdsa(p256_Point, sha224, { randomBytes: (length) => { ... } });
* ```
*/
function ecdsa(Point, hash, ecdsaOpts = {}) {
	ahash(hash);
	_validateObject(ecdsaOpts, {}, {
		hmac: "function",
		lowS: "boolean",
		randomBytes: "function",
		bits2int: "function",
		bits2int_modN: "function"
	});
	const randomBytes = ecdsaOpts.randomBytes || randomBytes$2;
	const hmac = ecdsaOpts.hmac || ((key, ...msgs) => hmac$1(hash, key, concatBytes$1(...msgs)));
	const { Fp, Fn } = Point;
	const { ORDER: CURVE_ORDER, BITS: fnBits } = Fn;
	const { keygen, getPublicKey, getSharedSecret, utils, lengths } = ecdh(Point, ecdsaOpts);
	const defaultSigOpts = {
		prehash: false,
		lowS: typeof ecdsaOpts.lowS === "boolean" ? ecdsaOpts.lowS : false,
		format: void 0,
		extraEntropy: false
	};
	const defaultSigOpts_format = "compact";
	function isBiggerThanHalfOrder(number) {
		return number > CURVE_ORDER >> _1n;
	}
	function validateRS(title, num) {
		if (!Fn.isValidNot0(num)) throw new Error(`invalid signature ${title}: out of range 1..Point.Fn.ORDER`);
		return num;
	}
	function validateSigLength(bytes, format) {
		validateSigFormat(format);
		const size = lengths.signature;
		const sizer = format === "compact" ? size : format === "recovered" ? size + 1 : void 0;
		return _abytes2(bytes, sizer, `${format} signature`);
	}
	/**
	* ECDSA signature with its (r, s) properties. Supports compact, recovered & DER representations.
	*/
	class Signature {
		constructor(r, s, recovery) {
			this.r = validateRS("r", r);
			this.s = validateRS("s", s);
			if (recovery != null) this.recovery = recovery;
			Object.freeze(this);
		}
		static fromBytes(bytes, format = defaultSigOpts_format) {
			validateSigLength(bytes, format);
			let recid;
			if (format === "der") {
				const { r, s } = DER.toSig(_abytes2(bytes));
				return new Signature(r, s);
			}
			if (format === "recovered") {
				recid = bytes[0];
				format = "compact";
				bytes = bytes.subarray(1);
			}
			const L = Fn.BYTES;
			const r = bytes.subarray(0, L);
			const s = bytes.subarray(L, L * 2);
			return new Signature(Fn.fromBytes(r), Fn.fromBytes(s), recid);
		}
		static fromHex(hex, format) {
			return this.fromBytes(hexToBytes$2(hex), format);
		}
		addRecoveryBit(recovery) {
			return new Signature(this.r, this.s, recovery);
		}
		recoverPublicKey(messageHash) {
			const FIELD_ORDER = Fp.ORDER;
			const { r, s, recovery: rec } = this;
			if (rec == null || ![
				0,
				1,
				2,
				3
			].includes(rec)) throw new Error("recovery id invalid");
			if (CURVE_ORDER * _2n < FIELD_ORDER && rec > 1) throw new Error("recovery id is ambiguous for h>1 curve");
			const radj = rec === 2 || rec === 3 ? r + CURVE_ORDER : r;
			if (!Fp.isValid(radj)) throw new Error("recovery id 2 or 3 invalid");
			const x = Fp.toBytes(radj);
			const R = Point.fromBytes(concatBytes$1(pprefix((rec & 1) === 0), x));
			const ir = Fn.inv(radj);
			const h = bits2int_modN(ensureBytes("msgHash", messageHash));
			const u1 = Fn.create(-h * ir);
			const u2 = Fn.create(s * ir);
			const Q = Point.BASE.multiplyUnsafe(u1).add(R.multiplyUnsafe(u2));
			if (Q.is0()) throw new Error("point at infinify");
			Q.assertValidity();
			return Q;
		}
		hasHighS() {
			return isBiggerThanHalfOrder(this.s);
		}
		toBytes(format = defaultSigOpts_format) {
			validateSigFormat(format);
			if (format === "der") return hexToBytes$2(DER.hexFromSig(this));
			const r = Fn.toBytes(this.r);
			const s = Fn.toBytes(this.s);
			if (format === "recovered") {
				if (this.recovery == null) throw new Error("recovery bit must be present");
				return concatBytes$1(Uint8Array.of(this.recovery), r, s);
			}
			return concatBytes$1(r, s);
		}
		toHex(format) {
			return bytesToHex$3(this.toBytes(format));
		}
		assertValidity() {}
		static fromCompact(hex) {
			return Signature.fromBytes(ensureBytes("sig", hex), "compact");
		}
		static fromDER(hex) {
			return Signature.fromBytes(ensureBytes("sig", hex), "der");
		}
		normalizeS() {
			return this.hasHighS() ? new Signature(this.r, Fn.neg(this.s), this.recovery) : this;
		}
		toDERRawBytes() {
			return this.toBytes("der");
		}
		toDERHex() {
			return bytesToHex$3(this.toBytes("der"));
		}
		toCompactRawBytes() {
			return this.toBytes("compact");
		}
		toCompactHex() {
			return bytesToHex$3(this.toBytes("compact"));
		}
	}
	const bits2int = ecdsaOpts.bits2int || function bits2int_def(bytes) {
		if (bytes.length > 8192) throw new Error("input is too large");
		const num = bytesToNumberBE(bytes);
		const delta = bytes.length * 8 - fnBits;
		return delta > 0 ? num >> BigInt(delta) : num;
	};
	const bits2int_modN = ecdsaOpts.bits2int_modN || function bits2int_modN_def(bytes) {
		return Fn.create(bits2int(bytes));
	};
	const ORDER_MASK = bitMask(fnBits);
	/** Converts to bytes. Checks if num in `[0..ORDER_MASK-1]` e.g.: `[0..2^256-1]`. */
	function int2octets(num) {
		aInRange("num < 2^" + fnBits, num, _0n, ORDER_MASK);
		return Fn.toBytes(num);
	}
	function validateMsgAndHash(message, prehash) {
		_abytes2(message, void 0, "message");
		return prehash ? _abytes2(hash(message), void 0, "prehashed message") : message;
	}
	/**
	* Steps A, D of RFC6979 3.2.
	* Creates RFC6979 seed; converts msg/privKey to numbers.
	* Used only in sign, not in verify.
	*
	* Warning: we cannot assume here that message has same amount of bytes as curve order,
	* this will be invalid at least for P521. Also it can be bigger for P224 + SHA256.
	*/
	function prepSig(message, privateKey, opts) {
		if (["recovered", "canonical"].some((k) => k in opts)) throw new Error("sign() legacy options not supported");
		const { lowS, prehash, extraEntropy } = validateSigOpts(opts, defaultSigOpts);
		message = validateMsgAndHash(message, prehash);
		const h1int = bits2int_modN(message);
		const d = _normFnElement(Fn, privateKey);
		const seedArgs = [int2octets(d), int2octets(h1int)];
		if (extraEntropy != null && extraEntropy !== false) {
			const e = extraEntropy === true ? randomBytes(lengths.secretKey) : extraEntropy;
			seedArgs.push(ensureBytes("extraEntropy", e));
		}
		const seed = concatBytes$1(...seedArgs);
		const m = h1int;
		function k2sig(kBytes) {
			const k = bits2int(kBytes);
			if (!Fn.isValidNot0(k)) return;
			const ik = Fn.inv(k);
			const q = Point.BASE.multiply(k).toAffine();
			const r = Fn.create(q.x);
			if (r === _0n) return;
			const s = Fn.create(ik * Fn.create(m + r * d));
			if (s === _0n) return;
			let recovery = (q.x === r ? 0 : 2) | Number(q.y & _1n);
			let normS = s;
			if (lowS && isBiggerThanHalfOrder(s)) {
				normS = Fn.neg(s);
				recovery ^= 1;
			}
			return new Signature(r, normS, recovery);
		}
		return {
			seed,
			k2sig
		};
	}
	/**
	* Signs message hash with a secret key.
	*
	* ```
	* sign(m, d) where
	*   k = rfc6979_hmac_drbg(m, d)
	*   (x, y) = G × k
	*   r = x mod n
	*   s = (m + dr) / k mod n
	* ```
	*/
	function sign(message, secretKey, opts = {}) {
		message = ensureBytes("message", message);
		const { seed, k2sig } = prepSig(message, secretKey, opts);
		return createHmacDrbg(hash.outputLen, Fn.BYTES, hmac)(seed, k2sig);
	}
	function tryParsingSig(sg) {
		let sig = void 0;
		const isHex = typeof sg === "string" || isBytes$1(sg);
		const isObj = !isHex && sg !== null && typeof sg === "object" && typeof sg.r === "bigint" && typeof sg.s === "bigint";
		if (!isHex && !isObj) throw new Error("invalid signature, expected Uint8Array, hex string or Signature instance");
		if (isObj) sig = new Signature(sg.r, sg.s);
		else if (isHex) {
			try {
				sig = Signature.fromBytes(ensureBytes("sig", sg), "der");
			} catch (derError) {
				if (!(derError instanceof DER.Err)) throw derError;
			}
			if (!sig) try {
				sig = Signature.fromBytes(ensureBytes("sig", sg), "compact");
			} catch (error) {
				return false;
			}
		}
		if (!sig) return false;
		return sig;
	}
	/**
	* Verifies a signature against message and public key.
	* Rejects lowS signatures by default: see {@link ECDSAVerifyOpts}.
	* Implements section 4.1.4 from https://www.secg.org/sec1-v2.pdf:
	*
	* ```
	* verify(r, s, h, P) where
	*   u1 = hs^-1 mod n
	*   u2 = rs^-1 mod n
	*   R = u1⋅G + u2⋅P
	*   mod(R.x, n) == r
	* ```
	*/
	function verify(signature, message, publicKey, opts = {}) {
		const { lowS, prehash, format } = validateSigOpts(opts, defaultSigOpts);
		publicKey = ensureBytes("publicKey", publicKey);
		message = validateMsgAndHash(ensureBytes("message", message), prehash);
		if ("strict" in opts) throw new Error("options.strict was renamed to lowS");
		const sig = format === void 0 ? tryParsingSig(signature) : Signature.fromBytes(ensureBytes("sig", signature), format);
		if (sig === false) return false;
		try {
			const P = Point.fromBytes(publicKey);
			if (lowS && sig.hasHighS()) return false;
			const { r, s } = sig;
			const h = bits2int_modN(message);
			const is = Fn.inv(s);
			const u1 = Fn.create(h * is);
			const u2 = Fn.create(r * is);
			const R = Point.BASE.multiplyUnsafe(u1).add(P.multiplyUnsafe(u2));
			if (R.is0()) return false;
			return Fn.create(R.x) === r;
		} catch (e) {
			return false;
		}
	}
	function recoverPublicKey(signature, message, opts = {}) {
		const { prehash } = validateSigOpts(opts, defaultSigOpts);
		message = validateMsgAndHash(message, prehash);
		return Signature.fromBytes(signature, "recovered").recoverPublicKey(message).toBytes();
	}
	return Object.freeze({
		keygen,
		getPublicKey,
		getSharedSecret,
		utils,
		lengths,
		Point,
		sign,
		verify,
		recoverPublicKey,
		Signature,
		hash
	});
}
function _weierstrass_legacy_opts_to_new(c) {
	const CURVE = {
		a: c.a,
		b: c.b,
		p: c.Fp.ORDER,
		n: c.n,
		h: c.h,
		Gx: c.Gx,
		Gy: c.Gy
	};
	const Fp = c.Fp;
	let allowedLengths = c.allowedPrivateKeyLengths ? Array.from(new Set(c.allowedPrivateKeyLengths.map((l) => Math.ceil(l / 2)))) : void 0;
	return {
		CURVE,
		curveOpts: {
			Fp,
			Fn: Field$1(CURVE.n, {
				BITS: c.nBitLength,
				allowedLengths,
				modFromBytes: c.wrapPrivateKey
			}),
			allowInfinityPoint: c.allowInfinityPoint,
			endo: c.endo,
			isTorsionFree: c.isTorsionFree,
			clearCofactor: c.clearCofactor,
			fromBytes: c.fromBytes,
			toBytes: c.toBytes
		}
	};
}
function _ecdsa_legacy_opts_to_new(c) {
	const { CURVE, curveOpts } = _weierstrass_legacy_opts_to_new(c);
	const ecdsaOpts = {
		hmac: c.hmac,
		randomBytes: c.randomBytes,
		lowS: c.lowS,
		bits2int: c.bits2int,
		bits2int_modN: c.bits2int_modN
	};
	return {
		CURVE,
		curveOpts,
		hash: c.hash,
		ecdsaOpts
	};
}
function _ecdsa_new_output_to_legacy(c, _ecdsa) {
	const Point = _ecdsa.Point;
	return Object.assign({}, _ecdsa, {
		ProjectivePoint: Point,
		CURVE: Object.assign({}, c, nLength(Point.Fn.ORDER, Point.Fn.BITS))
	});
}
function weierstrass(c) {
	const { CURVE, curveOpts, hash, ecdsaOpts } = _ecdsa_legacy_opts_to_new(c);
	return _ecdsa_new_output_to_legacy(c, ecdsa(weierstrassN(CURVE, curveOpts), hash, ecdsaOpts));
}

//#endregion
//#region ../../../../../../navop-extensions/node_modules/@noble/ciphers/esm/utils.js
/**
* Utilities for hex, bytes, CSPRNG.
* @module
*/
/*! noble-ciphers - MIT License (c) 2023 Paul Miller (paulmillr.com) */
/** Checks if something is Uint8Array. Be careful: nodejs Buffer will return true. */
function isBytes(a) {
	return a instanceof Uint8Array || ArrayBuffer.isView(a) && a.constructor.name === "Uint8Array";
}
/** Asserts something is Uint8Array. */
function abytes(b, ...lengths) {
	if (!isBytes(b)) throw new Error("Uint8Array expected");
	if (lengths.length > 0 && !lengths.includes(b.length)) throw new Error("Uint8Array expected of length " + lengths + ", got length=" + b.length);
}
/** Asserts a hash instance has not been destroyed / finished */
function aexists(instance, checkFinished = true) {
	if (instance.destroyed) throw new Error("Hash instance has been destroyed");
	if (checkFinished && instance.finished) throw new Error("Hash#digest() has already been called");
}
/** Asserts output is properly-sized byte array */
function aoutput(out, instance) {
	abytes(out);
	const min = instance.outputLen;
	if (out.length < min) throw new Error("digestInto() expects output buffer of length at least " + min);
}
/** Cast u8 / u16 / u32 to u32. */
function u32(arr) {
	return new Uint32Array(arr.buffer, arr.byteOffset, Math.floor(arr.byteLength / 4));
}
/** Zeroize a byte array. Warning: JS provides no guarantees. */
function clean(...arrays) {
	for (let i = 0; i < arrays.length; i++) arrays[i].fill(0);
}
/** Create DataView of an array for easy byte-level manipulation. */
function createView$1(arr) {
	return new DataView(arr.buffer, arr.byteOffset, arr.byteLength);
}
const hasHexBuiltin = /* @__PURE__ */ (() => typeof Uint8Array.from([]).toHex === "function" && typeof Uint8Array.fromHex === "function")();
const asciis = {
	_0: 48,
	_9: 57,
	A: 65,
	F: 70,
	a: 97,
	f: 102
};
function asciiToBase16(ch) {
	if (ch >= asciis._0 && ch <= asciis._9) return ch - asciis._0;
	if (ch >= asciis.A && ch <= asciis.F) return ch - (asciis.A - 10);
	if (ch >= asciis.a && ch <= asciis.f) return ch - (asciis.a - 10);
}
/**
* Convert hex string to byte array. Uses built-in function, when available.
* @example hexToBytes('cafe0123') // Uint8Array.from([0xca, 0xfe, 0x01, 0x23])
*/
function hexToBytes$1(hex) {
	if (typeof hex !== "string") throw new Error("hex string expected, got " + typeof hex);
	if (hasHexBuiltin) return Uint8Array.fromHex(hex);
	const hl = hex.length;
	const al = hl / 2;
	if (hl % 2) throw new Error("hex string expected, got unpadded hex of length " + hl);
	const array = new Uint8Array(al);
	for (let ai = 0, hi = 0; ai < al; ai++, hi += 2) {
		const n1 = asciiToBase16(hex.charCodeAt(hi));
		const n2 = asciiToBase16(hex.charCodeAt(hi + 1));
		if (n1 === void 0 || n2 === void 0) {
			const char = hex[hi] + hex[hi + 1];
			throw new Error("hex string expected, got non-hex character \"" + char + "\" at index " + hi);
		}
		array[ai] = n1 * 16 + n2;
	}
	return array;
}
/**
* Converts string to bytes using UTF8 encoding.
* @example utf8ToBytes('abc') // new Uint8Array([97, 98, 99])
*/
function utf8ToBytes(str) {
	if (typeof str !== "string") throw new Error("string expected");
	return new Uint8Array(new TextEncoder().encode(str));
}
/**
* Normalizes (non-hex) string or Uint8Array to Uint8Array.
* Warning: when Uint8Array is passed, it would NOT get copied.
* Keep in mind for future mutable operations.
*/
function toBytes$1(data) {
	if (typeof data === "string") data = utf8ToBytes(data);
	else if (isBytes(data)) data = copyBytes(data);
	else throw new Error("Uint8Array expected, got " + typeof data);
	return data;
}
/** Polyfill for Safari 14. */
function setBigUint64$1(view, byteOffset, value, isLE) {
	if (typeof view.setBigUint64 === "function") return view.setBigUint64(byteOffset, value, isLE);
	const _32n = BigInt(32);
	const _u32_max = BigInt(4294967295);
	const wh = Number(value >> _32n & _u32_max);
	const wl = Number(value & _u32_max);
	const h = isLE ? 4 : 0;
	const l = isLE ? 0 : 4;
	view.setUint32(byteOffset + h, wh, isLE);
	view.setUint32(byteOffset + l, wl, isLE);
}
function copyBytes(bytes) {
	return Uint8Array.from(bytes);
}

//#endregion
//#region ../../../../../../navop-extensions/node_modules/@noble/ciphers/esm/_polyval.js
/**
* GHash from AES-GCM and its little-endian "mirror image" Polyval from AES-SIV.
*
* Implemented in terms of GHash with conversion function for keys
* GCM GHASH from
* [NIST SP800-38d](https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-38d.pdf),
* SIV from
* [RFC 8452](https://datatracker.ietf.org/doc/html/rfc8452).
*
* GHASH   modulo: x^128 + x^7   + x^2   + x     + 1
* POLYVAL modulo: x^128 + x^127 + x^126 + x^121 + 1
*
* @module
*/
const BLOCK_SIZE = 16;
const ZEROS16 = /* @__PURE__ */ new Uint8Array(16);
const ZEROS32 = u32(ZEROS16);
const POLY = 225;
const mul2 = (s0, s1, s2, s3) => {
	const hiBit = s3 & 1;
	return {
		s3: s2 << 31 | s3 >>> 1,
		s2: s1 << 31 | s2 >>> 1,
		s1: s0 << 31 | s1 >>> 1,
		s0: s0 >>> 1 ^ POLY << 24 & -(hiBit & 1)
	};
};
const swapLE = (n) => (n >>> 0 & 255) << 24 | (n >>> 8 & 255) << 16 | (n >>> 16 & 255) << 8 | n >>> 24 & 255 | 0;
/**
* `mulX_POLYVAL(ByteReverse(H))` from spec
* @param k mutated in place
*/
function _toGHASHKey(k) {
	k.reverse();
	const hiBit = k[15] & 1;
	let carry = 0;
	for (let i = 0; i < k.length; i++) {
		const t = k[i];
		k[i] = t >>> 1 | carry;
		carry = (t & 1) << 7;
	}
	k[0] ^= -hiBit & 225;
	return k;
}
const estimateWindow = (bytes) => {
	if (bytes > 65536) return 8;
	if (bytes > 1024) return 4;
	return 2;
};
var GHASH = class {
	constructor(key, expectedLength) {
		this.blockLen = BLOCK_SIZE;
		this.outputLen = BLOCK_SIZE;
		this.s0 = 0;
		this.s1 = 0;
		this.s2 = 0;
		this.s3 = 0;
		this.finished = false;
		key = toBytes$1(key);
		abytes(key, 16);
		const kView = createView$1(key);
		let k0 = kView.getUint32(0, false);
		let k1 = kView.getUint32(4, false);
		let k2 = kView.getUint32(8, false);
		let k3 = kView.getUint32(12, false);
		const doubles = [];
		for (let i = 0; i < 128; i++) {
			doubles.push({
				s0: swapLE(k0),
				s1: swapLE(k1),
				s2: swapLE(k2),
				s3: swapLE(k3)
			});
			({s0: k0, s1: k1, s2: k2, s3: k3} = mul2(k0, k1, k2, k3));
		}
		const W = estimateWindow(expectedLength || 1024);
		if (![
			1,
			2,
			4,
			8
		].includes(W)) throw new Error("ghash: invalid window size, expected 2, 4 or 8");
		this.W = W;
		const windows = 128 / W;
		const windowSize = this.windowSize = 2 ** W;
		const items = [];
		for (let w = 0; w < windows; w++) for (let byte = 0; byte < windowSize; byte++) {
			let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
			for (let j = 0; j < W; j++) {
				if (!(byte >>> W - j - 1 & 1)) continue;
				const { s0: d0, s1: d1, s2: d2, s3: d3 } = doubles[W * w + j];
				s0 ^= d0, s1 ^= d1, s2 ^= d2, s3 ^= d3;
			}
			items.push({
				s0,
				s1,
				s2,
				s3
			});
		}
		this.t = items;
	}
	_updateBlock(s0, s1, s2, s3) {
		s0 ^= this.s0, s1 ^= this.s1, s2 ^= this.s2, s3 ^= this.s3;
		const { W, t, windowSize } = this;
		let o0 = 0, o1 = 0, o2 = 0, o3 = 0;
		const mask = (1 << W) - 1;
		let w = 0;
		for (const num of [
			s0,
			s1,
			s2,
			s3
		]) for (let bytePos = 0; bytePos < 4; bytePos++) {
			const byte = num >>> 8 * bytePos & 255;
			for (let bitPos = 8 / W - 1; bitPos >= 0; bitPos--) {
				const bit = byte >>> W * bitPos & mask;
				const { s0: e0, s1: e1, s2: e2, s3: e3 } = t[w * windowSize + bit];
				o0 ^= e0, o1 ^= e1, o2 ^= e2, o3 ^= e3;
				w += 1;
			}
		}
		this.s0 = o0;
		this.s1 = o1;
		this.s2 = o2;
		this.s3 = o3;
	}
	update(data) {
		aexists(this);
		data = toBytes$1(data);
		abytes(data);
		const b32 = u32(data);
		const blocks = Math.floor(data.length / BLOCK_SIZE);
		const left = data.length % BLOCK_SIZE;
		for (let i = 0; i < blocks; i++) this._updateBlock(b32[i * 4 + 0], b32[i * 4 + 1], b32[i * 4 + 2], b32[i * 4 + 3]);
		if (left) {
			ZEROS16.set(data.subarray(blocks * BLOCK_SIZE));
			this._updateBlock(ZEROS32[0], ZEROS32[1], ZEROS32[2], ZEROS32[3]);
			clean(ZEROS32);
		}
		return this;
	}
	destroy() {
		const { t } = this;
		for (const elm of t) elm.s0 = 0, elm.s1 = 0, elm.s2 = 0, elm.s3 = 0;
	}
	digestInto(out) {
		aexists(this);
		aoutput(out, this);
		this.finished = true;
		const { s0, s1, s2, s3 } = this;
		const o32 = u32(out);
		o32[0] = s0;
		o32[1] = s1;
		o32[2] = s2;
		o32[3] = s3;
		return out;
	}
	digest() {
		const res = new Uint8Array(BLOCK_SIZE);
		this.digestInto(res);
		this.destroy();
		return res;
	}
};
var Polyval = class extends GHASH {
	constructor(key, expectedLength) {
		key = toBytes$1(key);
		abytes(key);
		const ghKey = _toGHASHKey(copyBytes(key));
		super(ghKey, expectedLength);
		clean(ghKey);
	}
	update(data) {
		data = toBytes$1(data);
		aexists(this);
		const b32 = u32(data);
		const left = data.length % BLOCK_SIZE;
		const blocks = Math.floor(data.length / BLOCK_SIZE);
		for (let i = 0; i < blocks; i++) this._updateBlock(swapLE(b32[i * 4 + 3]), swapLE(b32[i * 4 + 2]), swapLE(b32[i * 4 + 1]), swapLE(b32[i * 4 + 0]));
		if (left) {
			ZEROS16.set(data.subarray(blocks * BLOCK_SIZE));
			this._updateBlock(swapLE(ZEROS32[3]), swapLE(ZEROS32[2]), swapLE(ZEROS32[1]), swapLE(ZEROS32[0]));
			clean(ZEROS32);
		}
		return this;
	}
	digestInto(out) {
		aexists(this);
		aoutput(out, this);
		this.finished = true;
		const { s0, s1, s2, s3 } = this;
		const o32 = u32(out);
		o32[0] = s0;
		o32[1] = s1;
		o32[2] = s2;
		o32[3] = s3;
		return out.reverse();
	}
};
function wrapConstructorWithKey(hashCons) {
	const hashC = (msg, key) => hashCons(key, msg.length).update(toBytes$1(msg)).digest();
	const tmp = hashCons(/* @__PURE__ */ new Uint8Array(16), 0);
	hashC.outputLen = tmp.outputLen;
	hashC.blockLen = tmp.blockLen;
	hashC.create = (key, expectedLength) => hashCons(key, expectedLength);
	return hashC;
}
/** GHash MAC for AES-GCM. */
const ghash = wrapConstructorWithKey((key, expectedLength) => new GHASH(key, expectedLength));
/** Polyval MAC for AES-SIV. */
const polyval = wrapConstructorWithKey((key, expectedLength) => new Polyval(key, expectedLength));

//#endregion
//#region ../../../../../../navop-extensions/node_modules/sm-crypto-v2/dist/index.mjs
var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, {
	enumerable: true,
	configurable: true,
	writable: true,
	value
}) : obj[key] = value;
var __export = (target, all) => {
	for (var name in all) __defProp(target, name, {
		get: all[name],
		enumerable: true
	});
};
var __publicField = (obj, key, value) => {
	__defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
	return value;
};
var sm2_exports = {};
__export(sm2_exports, {
	EmptyArray: () => EmptyArray,
	arrayToHex: () => arrayToHex,
	arrayToUtf8: () => arrayToUtf8,
	calculateSharedKey: () => calculateSharedKey,
	comparePublicKeyHex: () => comparePublicKeyHex,
	compressPublicKeyHex: () => compressPublicKeyHex,
	doDecrypt: () => doDecrypt,
	doEncrypt: () => doEncrypt,
	doSignature: () => doSignature,
	doVerifySignature: () => doVerifySignature,
	ecdh: () => getSharedSecret,
	generateKeyPairHex: () => generateKeyPairHex,
	getHash: () => getHash,
	getPoint: () => getPoint,
	getPublicKeyFromPrivateKey: () => getPublicKeyFromPrivateKey,
	getZ: () => getZ,
	hexToArray: () => hexToArray,
	initRNGPool: () => initRNGPool,
	leftPad: () => leftPad,
	precomputePublicKey: () => precomputePublicKey,
	utf8ToHex: () => utf8ToHex,
	verifyPublicKey: () => verifyPublicKey
});
var ZERO = BigInt(0);
var ONE = BigInt(1);
var TWO = BigInt(2);
function bigintToValue(bigint) {
	let h = bigint.toString(16);
	if (h[0] !== "-") {
		if (h.length % 2 === 1) h = "0" + h;
		else if (!h.match(/^[0-7]/)) h = "00" + h;
	} else {
		h = h.substring(1);
		let len = h.length;
		if (len % 2 === 1) len += 1;
		else if (!h.match(/^[0-7]/)) len += 2;
		let maskString = "";
		for (let i = 0; i < len; i++) maskString += "f";
		h = ((hexToNumber(maskString) ^ bigint) + ONE).toString(16).replace(/^-/, "");
	}
	return h;
}
var ASN1Object = class {
	constructor(tlv = null, t = "00", l = "00", v = "") {
		this.tlv = tlv;
		this.t = t;
		this.l = l;
		this.v = v;
	}
	/**
	* 获取 der 编码比特流16进制串
	*/
	getEncodedHex() {
		if (!this.tlv) {
			this.v = this.getValue();
			this.l = this.getLength();
			this.tlv = this.t + this.l + this.v;
		}
		return this.tlv;
	}
	getLength() {
		const n = this.v.length / 2;
		let nHex = n.toString(16);
		if (nHex.length % 2 === 1) nHex = "0" + nHex;
		if (n < 128) return nHex;
		else return (128 + nHex.length / 2).toString(16) + nHex;
	}
	getValue() {
		return "";
	}
};
var DERInteger = class extends ASN1Object {
	constructor(bigint) {
		super();
		this.t = "02";
		if (bigint) this.v = bigintToValue(bigint);
	}
	getValue() {
		return this.v;
	}
};
var DEROctetString = class extends ASN1Object {
	constructor(s) {
		super();
		this.s = s;
		__publicField(this, "hV", "");
		this.t = "04";
		if (s) this.v = s.toLowerCase();
	}
	getValue() {
		return this.v;
	}
};
var DERSequence = class extends ASN1Object {
	constructor(asn1Array) {
		super();
		this.asn1Array = asn1Array;
		__publicField(this, "t", "30");
	}
	getValue() {
		this.v = this.asn1Array.map((asn1Object) => asn1Object.getEncodedHex()).join("");
		return this.v;
	}
};
function getLenOfL(str, start) {
	if (+str[start + 2] < 8) return 1;
	const headHex = str.slice(start + 2, start + 6).slice(0, 2);
	return 1 + (parseInt(headHex, 16) - 128);
}
function getL(str, start) {
	const len = getLenOfL(str, start);
	const l = str.substring(start + 2, start + 2 + len * 2);
	if (!l) return -1;
	return +(+l[0] < 8 ? hexToNumber(l) : hexToNumber(l.substring(2))).toString();
}
function getStartOfV(str, start) {
	return start + (getLenOfL(str, start) + 1) * 2;
}
function encodeDer(r, s) {
	return new DERSequence([new DERInteger(r), new DERInteger(s)]).getEncodedHex();
}
function encodeEnc(x2, y, hash, cipher) {
	return new DERSequence([
		new DERInteger(x2),
		new DERInteger(y),
		new DEROctetString(hash),
		new DEROctetString(cipher)
	]).getEncodedHex();
}
function decodeDer(input) {
	if (typeof input !== "string" || input.length > 144 || input.length % 2 !== 0 || /[^0-9a-f]/i.test(input)) throw new Error("invalid DER: expected an SM2 signature in hexadecimal");
	if (!input.startsWith("30") || 4 + 2 * parseInt(input.slice(2, 4), 16) !== input.length) throw new Error("invalid DER: expected a SEQUENCE spanning the entire signature");
	function readInteger(start) {
		if (input.slice(start, start + 2) !== "02") throw new Error("invalid DER: expected an INTEGER");
		const valueStart = start + 4;
		const length = parseInt(input.slice(start + 2, valueStart), 16);
		const next = valueStart + length * 2;
		if (!(length >= 1 && length <= 33 && next <= input.length)) throw new Error("invalid DER: invalid INTEGER length");
		const first = parseInt(input.slice(valueStart, valueStart + 2), 16);
		const second = parseInt(input.slice(valueStart + 2, valueStart + 4), 16);
		if (first >= 128 || first === 0 && length > 1 && second < 128) throw new Error("invalid DER: expected a minimally encoded non-negative INTEGER");
		return {
			value: hexToNumber(input.slice(valueStart, next)),
			next
		};
	}
	const r = readInteger(4);
	const s = readInteger(r.next);
	if (s.next !== input.length) throw new Error("invalid DER: unexpected data after the second INTEGER");
	return {
		r: r.value,
		s: s.value
	};
}
function decodeEnc(input) {
	function extractSequence(input2, start2) {
		const vIndex = getStartOfV(input2, start2);
		const length = getL(input2, start2);
		const value = input2.substring(vIndex, vIndex + length * 2);
		return {
			value,
			nextStart: vIndex + value.length
		};
	}
	const { value: vR, nextStart: startS } = extractSequence(input, getStartOfV(input, 0));
	const { value: vS, nextStart: startHash } = extractSequence(input, startS);
	const { value: hash, nextStart: startCipher } = extractSequence(input, startHash);
	const { value: cipher } = extractSequence(input, startCipher);
	return {
		x: hexToNumber(vR),
		y: hexToNumber(vS),
		hash,
		cipher
	};
}
var DEFAULT_PRNG_POOL_SIZE = 16384;
var prngPool = /* @__PURE__ */ new Uint8Array(0);
var _syncCrypto;
async function initRNGPool() {
	if ("crypto" in globalThis) {
		_syncCrypto = globalThis.crypto;
		return;
	}
	if (prngPool.length > DEFAULT_PRNG_POOL_SIZE / 2) return;
	if ("wx" in globalThis && "getRandomValues" in globalThis.wx) prngPool = await new Promise((r) => {
		wx.getRandomValues({
			length: DEFAULT_PRNG_POOL_SIZE,
			success(res) {
				r(new Uint8Array(res.randomValues));
			}
		});
	});
	else try {
		if (globalThis.crypto) _syncCrypto = globalThis.crypto;
		else _syncCrypto = (await import(
			/* webpackIgnore: true */
			"crypto"
)).webcrypto;
		const array = new Uint8Array(DEFAULT_PRNG_POOL_SIZE);
		_syncCrypto.getRandomValues(array);
		prngPool = array;
	} catch (error) {
		throw new Error("no available csprng, abort.");
	}
}
initRNGPool();
function consumePool(length) {
	if (prngPool.length > length) {
		const prng = prngPool.slice(0, length);
		prngPool = prngPool.slice(length);
		initRNGPool();
		return prng;
	} else throw new Error("random number pool is not ready or insufficient, prevent getting too long random values or too often.");
}
function randomBytes$1(length = 0) {
	const array = new Uint8Array(length);
	if (_syncCrypto) return _syncCrypto.getRandomValues(array);
	else return consumePool(length);
}
var u8a = (a) => a instanceof Uint8Array;
var createView = (arr) => new DataView(arr.buffer, arr.byteOffset, arr.byteLength);
if (!(new Uint8Array(new Uint32Array([287454020]).buffer)[0] === 68)) throw new Error("Non little-endian hardware is not supported");
var hexes = Array.from({ length: 256 }, (v, i) => i.toString(16).padStart(2, "0"));
function bytesToHex$1(bytes) {
	if (!u8a(bytes)) throw new Error("Uint8Array expected");
	let hex = "";
	for (let i = 0; i < bytes.length; i++) hex += hexes[bytes[i]];
	return hex;
}
var te = typeof TextEncoder != "undefined" && /* @__PURE__ */ new TextEncoder();
var slc = (v, s, e) => {
	if (s == null || s < 0) s = 0;
	if (e == null || e > v.length) e = v.length;
	return new Uint8Array(v.subarray(s, e));
};
function strToU8(str) {
	if (te) return te.encode(str);
	const l = str.length;
	let ar = new Uint8Array(str.length + (str.length >> 1));
	let ai = 0;
	const w = (v) => {
		ar[ai++] = v;
	};
	for (let i = 0; i < l; ++i) {
		if (ai + 5 > ar.length) {
			const n = new Uint8Array(ai + 8 + (l - i << 1));
			n.set(ar);
			ar = n;
		}
		let c = str.charCodeAt(i);
		if (c < 128) w(c);
		else if (c < 2048) w(192 | c >> 6), w(128 | c & 63);
		else if (c > 55295 && c < 57344) c = 65536 + (c & 1047552) | str.charCodeAt(++i) & 1023, w(240 | c >> 18), w(128 | c >> 12 & 63), w(128 | c >> 6 & 63), w(128 | c & 63);
		else w(224 | c >> 12), w(128 | c >> 6 & 63), w(128 | c & 63);
	}
	return slc(ar, 0, ai);
}
function toBytes(data) {
	if (typeof data === "string") data = strToU8(data);
	if (!u8a(data)) throw new Error(`expected Uint8Array, got ${typeof data}`);
	return data;
}
var Hash = class {
	clone() {
		return this._cloneInto();
	}
};
function wrapConstructor(hashCons) {
	const hashC = (msg) => hashCons().update(toBytes(msg)).digest();
	const tmp2 = hashCons();
	hashC.outputLen = tmp2.outputLen;
	hashC.blockLen = tmp2.blockLen;
	hashC.create = () => hashCons();
	return hashC;
}
var BoolA = (A, B, C) => A & B | A & C | B & C;
var BoolB = (A, B, C) => A ^ B ^ C;
var BoolC = (A, B, C) => A & B | ~A & C;
function setBigUint64(view, byteOffset, value, isLE2) {
	if (typeof view.setBigUint64 === "function") return view.setBigUint64(byteOffset, value, isLE2);
	const _32n = BigInt(32);
	const _u32_max = BigInt(4294967295);
	const wh = Number(value >> _32n & _u32_max);
	const wl = Number(value & _u32_max);
	const h = isLE2 ? 4 : 0;
	const l = isLE2 ? 0 : 4;
	view.setUint32(byteOffset + h, wh, isLE2);
	view.setUint32(byteOffset + l, wl, isLE2);
}
function rotl(x2, n) {
	const s = n & 31;
	return x2 << s | x2 >>> 32 - s;
}
function P0(X) {
	return X ^ rotl(X, 9) ^ rotl(X, 17);
}
function P1(X) {
	return X ^ rotl(X, 15) ^ rotl(X, 23);
}
var SHA2 = class extends Hash {
	constructor(blockLen, outputLen, padOffset, isLE2) {
		super();
		this.blockLen = blockLen;
		this.outputLen = outputLen;
		this.padOffset = padOffset;
		this.isLE = isLE2;
		__publicField(this, "buffer");
		__publicField(this, "view");
		__publicField(this, "finished", false);
		__publicField(this, "length", 0);
		__publicField(this, "pos", 0);
		__publicField(this, "destroyed", false);
		this.buffer = new Uint8Array(blockLen);
		this.view = createView(this.buffer);
	}
	update(data) {
		const { view, buffer, blockLen } = this;
		data = toBytes(data);
		const len = data.length;
		for (let pos = 0; pos < len;) {
			const take = Math.min(blockLen - this.pos, len - pos);
			if (take === blockLen) {
				const dataView = createView(data);
				for (; blockLen <= len - pos; pos += blockLen) this.process(dataView, pos);
				continue;
			}
			buffer.set(data.subarray(pos, pos + take), this.pos);
			this.pos += take;
			pos += take;
			if (this.pos === blockLen) {
				this.process(view, 0);
				this.pos = 0;
			}
		}
		this.length += data.length;
		this.roundClean();
		return this;
	}
	digestInto(out) {
		this.finished = true;
		const { buffer, view, blockLen, isLE: isLE2 } = this;
		let { pos } = this;
		buffer[pos++] = 128;
		this.buffer.subarray(pos).fill(0);
		if (this.padOffset > blockLen - pos) {
			this.process(view, 0);
			pos = 0;
		}
		for (let i = pos; i < blockLen; i++) buffer[i] = 0;
		setBigUint64(view, blockLen - 8, BigInt(this.length * 8), isLE2);
		this.process(view, 0);
		const oview = createView(out);
		const len = this.outputLen;
		if (len % 4) throw new Error("_sha2: outputLen should be aligned to 32bit");
		const outLen = len / 4;
		const state = this.get();
		if (outLen > state.length) throw new Error("_sha2: outputLen bigger than state");
		for (let i = 0; i < outLen; i++) oview.setUint32(4 * i, state[i], isLE2);
	}
	digest() {
		const { buffer, outputLen } = this;
		this.digestInto(buffer);
		const res = buffer.slice(0, outputLen);
		this.destroy();
		return res;
	}
	_cloneInto(to) {
		to || (to = new this.constructor());
		to.set(...this.get());
		const { blockLen, buffer, length, finished, destroyed, pos } = this;
		to.length = length;
		to.pos = pos;
		to.finished = finished;
		to.destroyed = destroyed;
		if (length % blockLen) to.buffer.set(buffer);
		return to;
	}
};
var IV = new Uint32Array([
	1937774191,
	1226093241,
	388252375,
	3666478592,
	2842636476,
	372324522,
	3817729613,
	2969243214
]);
var SM3_W = /* @__PURE__ */ new Uint32Array(68);
var SM3_M = /* @__PURE__ */ new Uint32Array(64);
var T1 = 2043430169;
var T2 = 2055708042;
var SM3 = class extends SHA2 {
	constructor() {
		super(64, 32, 8, false);
		__publicField(this, "A", IV[0] | 0);
		__publicField(this, "B", IV[1] | 0);
		__publicField(this, "C", IV[2] | 0);
		__publicField(this, "D", IV[3] | 0);
		__publicField(this, "E", IV[4] | 0);
		__publicField(this, "F", IV[5] | 0);
		__publicField(this, "G", IV[6] | 0);
		__publicField(this, "H", IV[7] | 0);
	}
	get() {
		const { A, B, C, D, E, F, G, H } = this;
		return [
			A,
			B,
			C,
			D,
			E,
			F,
			G,
			H
		];
	}
	set(A, B, C, D, E, F, G, H) {
		this.A = A | 0;
		this.B = B | 0;
		this.C = C | 0;
		this.D = D | 0;
		this.E = E | 0;
		this.F = F | 0;
		this.G = G | 0;
		this.H = H | 0;
	}
	process(view, offset) {
		for (let i = 0; i < 16; i++, offset += 4) SM3_W[i] = view.getUint32(offset, false);
		for (let i = 16; i < 68; i++) SM3_W[i] = P1(SM3_W[i - 16] ^ SM3_W[i - 9] ^ rotl(SM3_W[i - 3], 15)) ^ rotl(SM3_W[i - 13], 7) ^ SM3_W[i - 6];
		for (let i = 0; i < 64; i++) SM3_M[i] = SM3_W[i] ^ SM3_W[i + 4];
		let { A, B, C, D, E, F, G, H } = this;
		for (let j = 0; j < 64; j++) {
			let small = j >= 0 && j <= 15;
			let T = small ? T1 : T2;
			let SS1 = rotl(rotl(A, 12) + E + rotl(T, j), 7);
			let SS2 = SS1 ^ rotl(A, 12);
			let TT1 = (small ? BoolB(A, B, C) : BoolA(A, B, C)) + D + SS2 + SM3_M[j] | 0;
			let TT2 = (small ? BoolB(E, F, G) : BoolC(E, F, G)) + H + SS1 + SM3_W[j] | 0;
			D = C;
			C = rotl(B, 9);
			B = A;
			A = TT1;
			H = G;
			G = rotl(F, 19);
			F = E;
			E = P0(TT2);
		}
		A = A ^ this.A | 0;
		B = B ^ this.B | 0;
		C = C ^ this.C | 0;
		D = D ^ this.D | 0;
		E = E ^ this.E | 0;
		F = F ^ this.F | 0;
		G = G ^ this.G | 0;
		H = H ^ this.H | 0;
		this.set(A, B, C, D, E, F, G, H);
	}
	roundClean() {
		SM3_W.fill(0);
	}
	destroy() {
		this.set(0, 0, 0, 0, 0, 0, 0, 0);
		this.buffer.fill(0);
	}
};
var sm3 = wrapConstructor(() => new SM3());
var HMAC = class extends Hash {
	constructor(hash, _key) {
		super();
		__publicField(this, "oHash");
		__publicField(this, "iHash");
		__publicField(this, "blockLen");
		__publicField(this, "outputLen");
		__publicField(this, "finished", false);
		__publicField(this, "destroyed", false);
		const key = toBytes(_key);
		this.iHash = hash.create();
		if (typeof this.iHash.update !== "function") throw new Error("Expected instance of class which extends utils.Hash");
		this.blockLen = this.iHash.blockLen;
		this.outputLen = this.iHash.outputLen;
		const blockLen = this.blockLen;
		const pad = new Uint8Array(blockLen);
		pad.set(key.length > blockLen ? hash.create().update(key).digest() : key);
		for (let i = 0; i < pad.length; i++) pad[i] ^= 54;
		this.iHash.update(pad);
		this.oHash = hash.create();
		for (let i = 0; i < pad.length; i++) pad[i] ^= 106;
		this.oHash.update(pad);
		pad.fill(0);
	}
	update(buf) {
		this.iHash.update(buf);
		return this;
	}
	digestInto(out) {
		this.finished = true;
		this.iHash.digestInto(out);
		this.oHash.update(out);
		this.oHash.digestInto(out);
		this.destroy();
	}
	digest() {
		const out = new Uint8Array(this.oHash.outputLen);
		this.digestInto(out);
		return out;
	}
	_cloneInto(to) {
		to || (to = Object.create(Object.getPrototypeOf(this), {}));
		const { oHash, iHash, finished, destroyed, blockLen, outputLen } = this;
		to = to;
		to.finished = finished;
		to.destroyed = destroyed;
		to.blockLen = blockLen;
		to.outputLen = outputLen;
		to.oHash = oHash._cloneInto(to.oHash);
		to.iHash = iHash._cloneInto(to.iHash);
		return to;
	}
	destroy() {
		this.destroyed = true;
		this.oHash.destroy();
		this.iHash.destroy();
	}
};
var hmac = (hash, key, message) => new HMAC(hash, key).update(message).digest();
hmac.create = (hash, key) => new HMAC(hash, key);
var sm2Fp = Field$1(BigInt("115792089210356248756420345214020892766250353991924191454421193933289684991999"));
var sm2Curve = weierstrass({
	a: BigInt("115792089210356248756420345214020892766250353991924191454421193933289684991996"),
	b: BigInt("18505919022281880113072981827955639221458448578012075254857346196103069175443"),
	Fp: sm2Fp,
	h: ONE,
	n: BigInt("115792089210356248756420345214020892766061623724957744567843809356293439045923"),
	Gx: BigInt("22963146547237050559479531362550074578802567295341616970375194840604139615431"),
	Gy: BigInt("85132369209828568825618990617112496413088388631904505083283536607588877201568"),
	hash: sm3,
	hmac: (key, ...msgs) => hmac(sm3, key, concatBytes(...msgs)),
	randomBytes: randomBytes$1
});
var field = Field$1(BigInt(sm2Curve.CURVE.n));
function generateKeyPairHex(str) {
	const privateKey = str ? numberToBytesBE(mod(BigInt(str), sm2Curve.CURVE.n - ONE) + ONE, 32) : sm2Curve.utils.randomPrivateKey();
	const publicKey = sm2Curve.getPublicKey(privateKey, false);
	return {
		privateKey: leftPad(bytesToHex$2(privateKey), 64),
		publicKey: leftPad(bytesToHex$2(publicKey), 64)
	};
}
function compressPublicKeyHex(s) {
	if (s.length !== 130) throw new Error("Invalid public key to compress");
	const len = (s.length - 2) / 2;
	const xHex = s.substring(2, 2 + len);
	const y = hexToNumber(s.substring(len + 2, len + len + 2));
	let prefix = "03";
	if (mod(y, TWO) === ZERO) prefix = "02";
	return prefix + xHex;
}
function utf8ToHex(input) {
	const bytes = strToU8(input);
	return bytesToHex$2(bytes);
}
function leftPad(input, num) {
	if (input.length >= num) return input;
	return new Array(num - input.length + 1).join("0") + input;
}
function arrayToHex(arr) {
	return arr.map((item) => {
		const hex = item.toString(16);
		return hex.length === 1 ? "0" + hex : hex;
	}).join("");
}
function arrayToUtf8(arr) {
	const str = [];
	for (let i = 0, len = arr.length; i < len; i++) if (arr[i] >= 240 && arr[i] <= 247) {
		str.push(String.fromCodePoint(((arr[i] & 7) << 18) + ((arr[i + 1] & 63) << 12) + ((arr[i + 2] & 63) << 6) + (arr[i + 3] & 63)));
		i += 3;
	} else if (arr[i] >= 224 && arr[i] <= 239) {
		str.push(String.fromCodePoint(((arr[i] & 15) << 12) + ((arr[i + 1] & 63) << 6) + (arr[i + 2] & 63)));
		i += 2;
	} else if (arr[i] >= 192 && arr[i] <= 223) {
		str.push(String.fromCodePoint(((arr[i] & 31) << 6) + (arr[i + 1] & 63)));
		i++;
	} else str.push(String.fromCodePoint(arr[i]));
	return str.join("");
}
function hexToArray(hexStr) {
	let hexStrLength = hexStr.length;
	if (hexStrLength % 2 !== 0) hexStr = leftPad(hexStr, hexStrLength + 1);
	hexStrLength = hexStr.length;
	const wordLength = hexStrLength / 2;
	const words = new Uint8Array(wordLength);
	for (let i = 0; i < wordLength; i++) words[i] = parseInt(hexStr.substring(i * 2, i * 2 + 2), 16);
	return words;
}
function verifyPublicKey(publicKey) {
	const point = sm2Curve.ProjectivePoint.fromHex(publicKey);
	if (!point) return false;
	try {
		point.assertValidity();
		return true;
	} catch (error) {
		return false;
	}
}
function comparePublicKeyHex(publicKey1, publicKey2) {
	const point1 = sm2Curve.ProjectivePoint.fromHex(publicKey1);
	if (!point1) return false;
	const point2 = sm2Curve.ProjectivePoint.fromHex(publicKey2);
	if (!point2) return false;
	return point1.equals(point2);
}
function utf8ToArray(str) {
	const arr = [];
	for (let i = 0, len = str.length; i < len; i++) {
		const point = str.codePointAt(i);
		if (point <= 127) arr.push(point);
		else if (point <= 2047) {
			arr.push(192 | point >>> 6);
			arr.push(128 | point & 63);
		} else if (point <= 55295 || point >= 57344 && point <= 65535) {
			arr.push(224 | point >>> 12);
			arr.push(128 | point >>> 6 & 63);
			arr.push(128 | point & 63);
		} else if (point >= 65536 && point <= 1114111) {
			i++;
			arr.push(240 | point >>> 18 & 28);
			arr.push(128 | point >>> 12 & 63);
			arr.push(128 | point >>> 6 & 63);
			arr.push(128 | point & 63);
		} else {
			arr.push(point);
			throw new Error("input is not supported");
		}
	}
	return new Uint8Array(arr);
}
function sm32(input, options) {
	input = typeof input === "string" ? utf8ToArray(input) : input;
	if (options) {
		if ((options.mode || "hmac") !== "hmac") throw new Error("invalid mode");
		let key = options.key;
		if (!key) throw new Error("invalid key");
		key = typeof key === "string" ? hexToArray(key) : key;
		return bytesToHex$1(hmac(sm3, key, input));
	}
	return bytesToHex$1(sm3(input));
}
function kdf(z, keylen, iv) {
	z = typeof z === "string" ? utf8ToArray(z) : z;
	const IV2 = iv == null ? EmptyArray : typeof iv === "string" ? utf8ToArray(iv) : iv;
	let msg = new Uint8Array(keylen);
	let ct = 1;
	let offset = 0;
	let t = EmptyArray;
	const ctShift = /* @__PURE__ */ new Uint8Array(4);
	const nextT = () => {
		ctShift[0] = ct >> 24 & 255;
		ctShift[1] = ct >> 16 & 255;
		ctShift[2] = ct >> 8 & 255;
		ctShift[3] = ct & 255;
		t = sm3(concatBytes(z, ctShift, IV2));
		ct++;
		offset = 0;
	};
	nextT();
	for (let i = 0, len = msg.length; i < len; i++) {
		if (offset === t.length) nextT();
		msg[i] = t[offset++] & 255;
	}
	return msg;
}
var wPow2 = hexToNumber("80000000000000000000000000000000");
var wPow2Sub1 = hexToNumber("7fffffffffffffffffffffffffffffff");
function calculateSharedKey(keypairA, ephemeralKeypairA, publicKeyB, ephemeralPublicKeyB, sharedKeyLength, isRecipient = false, idA = "1234567812345678", idB = "1234567812345678") {
	const RA = sm2Curve.ProjectivePoint.fromHex(ephemeralKeypairA.publicKey);
	const RB = sm2Curve.ProjectivePoint.fromHex(ephemeralPublicKeyB);
	const PB = sm2Curve.ProjectivePoint.fromHex(publicKeyB);
	let ZA = getZ(keypairA.publicKey, idA);
	let ZB = getZ(publicKeyB, idB);
	if (isRecipient) [ZA, ZB] = [ZB, ZA];
	const rA = hexToNumber(ephemeralKeypairA.privateKey);
	const dA = hexToNumber(keypairA.privateKey);
	const x1_ = wPow2 + (RA.x & wPow2Sub1);
	const tA = field.add(dA, field.mulN(x1_, rA));
	const x2 = RB.x;
	const x2_ = field.add(wPow2, x2 & wPow2Sub1);
	const U = RB.multiply(x2_).add(PB).multiply(tA);
	const xU = hexToArray(leftPad(numberToHexUnpadded(U.x), 64));
	const yU = hexToArray(leftPad(numberToHexUnpadded(U.y), 64));
	return kdf(concatBytes(xU, yU, ZA, ZB), sharedKeyLength);
}
var { getSharedSecret } = sm2Curve;
function xorCipherStream(x2, y2, msg) {
	const stream = kdf(concatBytes(x2, y2), msg.length);
	for (let i = 0, len = msg.length; i < len; i++) msg[i] ^= stream[i] & 255;
}
var C1C2C3 = 0;
var EmptyArray = /* @__PURE__ */ new Uint8Array();
function doEncrypt(msg, publicKey, cipherMode = 1, options) {
	const msgArr = typeof msg === "string" ? hexToArray(utf8ToHex(msg)) : Uint8Array.from(msg);
	const publicKeyPoint = typeof publicKey === "string" ? sm2Curve.ProjectivePoint.fromHex(publicKey) : publicKey;
	const keypair = generateKeyPairHex();
	const k = hexToNumber(keypair.privateKey);
	let c1 = keypair.publicKey;
	if (c1.length > 128) c1 = c1.substring(c1.length - 128);
	const p = publicKeyPoint.multiply(k);
	const x2 = hexToArray(leftPad(numberToHexUnpadded(p.x), 64));
	const y2 = hexToArray(leftPad(numberToHexUnpadded(p.y), 64));
	const c3 = bytesToHex$1(sm3(concatBytes(x2, msgArr, y2)));
	xorCipherStream(x2, y2, msgArr);
	const c2 = bytesToHex$1(msgArr);
	if (options?.asn1) {
		const point = sm2Curve.ProjectivePoint.fromHex(keypair.publicKey);
		return cipherMode === C1C2C3 ? encodeEnc(point.x, point.y, c2, c3) : encodeEnc(point.x, point.y, c3, c2);
	}
	return cipherMode === C1C2C3 ? c1 + c2 + c3 : c1 + c3 + c2;
}
function doDecrypt(encryptData, privateKey, cipherMode = 1, options) {
	const { output = "string", asn1 = false } = options || {};
	const privateKeyInteger = hexToNumber(privateKey);
	let c1;
	let c2;
	let c3;
	if (asn1) {
		const { x: x3, y, cipher, hash } = decodeEnc(encryptData);
		c1 = sm2Curve.ProjectivePoint.fromAffine({
			x: x3,
			y
		});
		c1.assertValidity();
		c3 = hash;
		c2 = cipher;
		if (cipherMode === C1C2C3) [c2, c3] = [c3, c2];
	} else {
		c1 = sm2Curve.ProjectivePoint.fromHex("04" + encryptData.substring(0, 128));
		c3 = encryptData.substring(128, 192);
		c2 = encryptData.substring(192);
		if (cipherMode === C1C2C3) {
			c3 = encryptData.substring(encryptData.length - 64);
			c2 = encryptData.substring(128, encryptData.length - 64);
		}
	}
	const msg = hexToArray(c2);
	const p = c1.multiply(privateKeyInteger);
	const x2 = hexToArray(leftPad(numberToHexUnpadded(p.x), 64));
	const y2 = hexToArray(leftPad(numberToHexUnpadded(p.y), 64));
	xorCipherStream(x2, y2, msg);
	if (arrayToHex(Array.from(sm3(concatBytes(x2, msg, y2)))) === c3.toLowerCase()) return output === "array" ? msg : arrayToUtf8(msg);
	else return output === "array" ? [] : "";
}
function doSignature(msg, privateKey, options = {}) {
	let { pointPool, der, hash = true, publicKey, userId } = options;
	let hashHex = typeof msg === "string" ? utf8ToHex(msg) : arrayToHex(Array.from(msg));
	if (hash !== false) {
		publicKey = publicKey || getPublicKeyFromPrivateKey(privateKey);
		hashHex = getHash(hashHex, publicKey, userId);
	}
	const dA = hexToNumber(privateKey);
	const e = hexToNumber(hashHex);
	let k = null;
	let r = null;
	let s = null;
	do {
		do {
			let point;
			if (pointPool && pointPool.length) point = pointPool.pop();
			else point = getPoint();
			k = point.k;
			r = field.add(e, point.x1);
		} while (r === ZERO || r + k === sm2Curve.CURVE.n);
		s = field.mul(field.inv(field.addN(dA, ONE)), field.subN(k, field.mulN(r, dA)));
	} while (s === ZERO);
	if (der) return encodeDer(r, s);
	return leftPad(numberToHexUnpadded(r), 64) + leftPad(numberToHexUnpadded(s), 64);
}
function doVerifySignature(msg, signHex, publicKey, options = {}) {
	let hashHex;
	const { hash = true, der, userId } = options;
	const publicKeyHex = typeof publicKey === "string" ? publicKey : publicKey.toHex(false);
	if (hash !== false) hashHex = getHash(typeof msg === "string" ? utf8ToHex(msg) : msg, publicKeyHex, userId);
	else hashHex = typeof msg === "string" ? utf8ToHex(msg) : arrayToHex(Array.from(msg));
	let r;
	let s;
	if (der) {
		try {
			const signature = decodeDer(signHex);
			r = signature.r;
			s = signature.s;
		} catch {
			return false;
		}
		const n = sm2Curve.CURVE.n;
		if (r < ONE || r >= n || s < ONE || s >= n) return false;
	} else {
		r = hexToNumber(signHex.substring(0, 64));
		s = hexToNumber(signHex.substring(64));
	}
	const PA = typeof publicKey === "string" ? sm2Curve.ProjectivePoint.fromHex(publicKey) : publicKey;
	const e = hexToNumber(hashHex);
	const t = field.add(r, s);
	if (t === ZERO) return false;
	const x1y1 = sm2Curve.ProjectivePoint.BASE.multiply(s).add(PA.multiply(t));
	const R = field.add(e, x1y1.x);
	return r === R;
}
function getZ(publicKey, userId = "1234567812345678") {
	userId = utf8ToHex(userId);
	const a = leftPad(numberToHexUnpadded(sm2Curve.CURVE.a), 64);
	const b = leftPad(numberToHexUnpadded(sm2Curve.CURVE.b), 64);
	const gx = leftPad(numberToHexUnpadded(sm2Curve.ProjectivePoint.BASE.x), 64);
	const gy = leftPad(numberToHexUnpadded(sm2Curve.ProjectivePoint.BASE.y), 64);
	let px;
	let py;
	if (publicKey.length === 128) {
		px = publicKey.substring(0, 64);
		py = publicKey.substring(64, 128);
	} else {
		const point = sm2Curve.ProjectivePoint.fromHex(publicKey);
		px = leftPad(numberToHexUnpadded(point.x), 64);
		py = leftPad(numberToHexUnpadded(point.y), 64);
	}
	const data = hexToArray(userId + a + b + gx + gy + px + py);
	const entl = userId.length * 4;
	return sm3(concatBytes(new Uint8Array([entl >> 8 & 255, entl & 255]), data));
}
function getHash(hashHex, publicKey, userId = "1234567812345678") {
	const z = getZ(publicKey, userId);
	return bytesToHex$1(sm3(concatBytes(z, typeof hashHex === "string" ? hexToArray(hashHex) : hashHex)));
}
function precomputePublicKey(publicKey, windowSize) {
	const point = sm2Curve.ProjectivePoint.fromHex(publicKey);
	return sm2Curve.utils.precompute(windowSize, point);
}
function getPublicKeyFromPrivateKey(privateKey) {
	const pubKey = sm2Curve.getPublicKey(privateKey, false);
	return leftPad(bytesToHex$2(pubKey), 64);
}
function getPoint() {
	const keypair = generateKeyPairHex();
	const PA = sm2Curve.ProjectivePoint.fromHex(keypair.publicKey);
	const k = hexToNumber(keypair.privateKey);
	return {
		...keypair,
		k,
		x1: PA.x
	};
}
var sm4_exports = {};
__export(sm4_exports, {
	decrypt: () => decrypt,
	encrypt: () => encrypt,
	sm4: () => sm4
});
var DECRYPT = 0;
var ROUND = 32;
var BLOCK$1 = 16;
var Sbox = Uint8Array.from([
	214,
	144,
	233,
	254,
	204,
	225,
	61,
	183,
	22,
	182,
	20,
	194,
	40,
	251,
	44,
	5,
	43,
	103,
	154,
	118,
	42,
	190,
	4,
	195,
	170,
	68,
	19,
	38,
	73,
	134,
	6,
	153,
	156,
	66,
	80,
	244,
	145,
	239,
	152,
	122,
	51,
	84,
	11,
	67,
	237,
	207,
	172,
	98,
	228,
	179,
	28,
	169,
	201,
	8,
	232,
	149,
	128,
	223,
	148,
	250,
	117,
	143,
	63,
	166,
	71,
	7,
	167,
	252,
	243,
	115,
	23,
	186,
	131,
	89,
	60,
	25,
	230,
	133,
	79,
	168,
	104,
	107,
	129,
	178,
	113,
	100,
	218,
	139,
	248,
	235,
	15,
	75,
	112,
	86,
	157,
	53,
	30,
	36,
	14,
	94,
	99,
	88,
	209,
	162,
	37,
	34,
	124,
	59,
	1,
	33,
	120,
	135,
	212,
	0,
	70,
	87,
	159,
	211,
	39,
	82,
	76,
	54,
	2,
	231,
	160,
	196,
	200,
	158,
	234,
	191,
	138,
	210,
	64,
	199,
	56,
	181,
	163,
	247,
	242,
	206,
	249,
	97,
	21,
	161,
	224,
	174,
	93,
	164,
	155,
	52,
	26,
	85,
	173,
	147,
	50,
	48,
	245,
	140,
	177,
	227,
	29,
	246,
	226,
	46,
	130,
	102,
	202,
	96,
	192,
	41,
	35,
	171,
	13,
	83,
	78,
	111,
	213,
	219,
	55,
	69,
	222,
	253,
	142,
	47,
	3,
	255,
	106,
	114,
	109,
	108,
	91,
	81,
	141,
	27,
	175,
	146,
	187,
	221,
	188,
	127,
	17,
	217,
	92,
	65,
	31,
	16,
	90,
	216,
	10,
	193,
	49,
	136,
	165,
	205,
	123,
	189,
	45,
	116,
	208,
	18,
	184,
	229,
	180,
	176,
	137,
	105,
	151,
	74,
	12,
	150,
	119,
	126,
	101,
	185,
	241,
	9,
	197,
	110,
	198,
	132,
	24,
	240,
	125,
	236,
	58,
	220,
	77,
	32,
	121,
	238,
	95,
	62,
	215,
	203,
	57,
	72
]);
var CK = new Uint32Array([
	462357,
	472066609,
	943670861,
	1415275113,
	1886879365,
	2358483617,
	2830087869,
	3301692121,
	3773296373,
	4228057617,
	404694573,
	876298825,
	1347903077,
	1819507329,
	2291111581,
	2762715833,
	3234320085,
	3705924337,
	4177462797,
	337322537,
	808926789,
	1280531041,
	1752135293,
	2223739545,
	2695343797,
	3166948049,
	3638552301,
	4110090761,
	269950501,
	741554753,
	1213159005,
	1684763257
]);
function byteSub(a) {
	return (Sbox[a >>> 24 & 255] & 255) << 24 | (Sbox[a >>> 16 & 255] & 255) << 16 | (Sbox[a >>> 8 & 255] & 255) << 8 | Sbox[a & 255] & 255;
}
function sms4Crypt(input, output, roundKey) {
	let x0 = 0, x1 = 0, x2 = 0, x3 = 0, tmp0 = 0, tmp1 = 0, tmp2 = 0, tmp3 = 0;
	tmp0 = input[0] & 255;
	tmp1 = input[1] & 255;
	tmp2 = input[2] & 255;
	tmp3 = input[3] & 255;
	x0 = tmp0 << 24 | tmp1 << 16 | tmp2 << 8 | tmp3;
	tmp0 = input[4] & 255;
	tmp1 = input[5] & 255;
	tmp2 = input[6] & 255;
	tmp3 = input[7] & 255;
	x1 = tmp0 << 24 | tmp1 << 16 | tmp2 << 8 | tmp3;
	tmp0 = input[8] & 255;
	tmp1 = input[9] & 255;
	tmp2 = input[10] & 255;
	tmp3 = input[11] & 255;
	x2 = tmp0 << 24 | tmp1 << 16 | tmp2 << 8 | tmp3;
	tmp0 = input[12] & 255;
	tmp1 = input[13] & 255;
	tmp2 = input[14] & 255;
	tmp3 = input[15] & 255;
	x3 = tmp0 << 24 | tmp1 << 16 | tmp2 << 8 | tmp3;
	for (let r = 0; r < 32; r += 4) {
		tmp0 = x1 ^ x2 ^ x3 ^ roundKey[r];
		tmp0 = byteSub(tmp0);
		x0 ^= tmp0 ^ (tmp0 << 2 | tmp0 >>> 30) ^ (tmp0 << 10 | tmp0 >>> 22) ^ (tmp0 << 18 | tmp0 >>> 14) ^ (tmp0 << 24 | tmp0 >>> 8);
		tmp1 = x2 ^ x3 ^ x0 ^ roundKey[r + 1];
		tmp1 = byteSub(tmp1);
		x1 ^= tmp1 ^ (tmp1 << 2 | tmp1 >>> 30) ^ (tmp1 << 10 | tmp1 >>> 22) ^ (tmp1 << 18 | tmp1 >>> 14) ^ (tmp1 << 24 | tmp1 >>> 8);
		tmp2 = x3 ^ x0 ^ x1 ^ roundKey[r + 2];
		tmp2 = byteSub(tmp2);
		x2 ^= tmp2 ^ (tmp2 << 2 | tmp2 >>> 30) ^ (tmp2 << 10 | tmp2 >>> 22) ^ (tmp2 << 18 | tmp2 >>> 14) ^ (tmp2 << 24 | tmp2 >>> 8);
		tmp3 = x0 ^ x1 ^ x2 ^ roundKey[r + 3];
		tmp3 = byteSub(tmp3);
		x3 ^= tmp3 ^ (tmp3 << 2 | tmp3 >>> 30) ^ (tmp3 << 10 | tmp3 >>> 22) ^ (tmp3 << 18 | tmp3 >>> 14) ^ (tmp3 << 24 | tmp3 >>> 8);
	}
	output[0] = x3 >>> 24 & 255;
	output[1] = x3 >>> 16 & 255;
	output[2] = x3 >>> 8 & 255;
	output[3] = x3 & 255;
	output[4] = x2 >>> 24 & 255;
	output[5] = x2 >>> 16 & 255;
	output[6] = x2 >>> 8 & 255;
	output[7] = x2 & 255;
	output[8] = x1 >>> 24 & 255;
	output[9] = x1 >>> 16 & 255;
	output[10] = x1 >>> 8 & 255;
	output[11] = x1 & 255;
	output[12] = x0 >>> 24 & 255;
	output[13] = x0 >>> 16 & 255;
	output[14] = x0 >>> 8 & 255;
	output[15] = x0 & 255;
}
function sms4KeyExt(key, roundKey, cryptFlag) {
	let x0 = 0, x1 = 0, x2 = 0, x3 = 0, mid = 0;
	x0 = (key[0] & 255) << 24 | (key[1] & 255) << 16 | (key[2] & 255) << 8 | key[3] & 255;
	x1 = (key[4] & 255) << 24 | (key[5] & 255) << 16 | (key[6] & 255) << 8 | key[7] & 255;
	x2 = (key[8] & 255) << 24 | (key[9] & 255) << 16 | (key[10] & 255) << 8 | key[11] & 255;
	x3 = (key[12] & 255) << 24 | (key[13] & 255) << 16 | (key[14] & 255) << 8 | key[15] & 255;
	x0 ^= 2746333894;
	x1 ^= 1453994832;
	x2 ^= 1736282519;
	x3 ^= 2993693404;
	for (let r = 0; r < 32; r += 4) {
		mid = x1 ^ x2 ^ x3 ^ CK[r + 0];
		mid = byteSub(mid);
		x0 ^= mid ^ (mid << 13 | mid >>> 19) ^ (mid << 23 | mid >>> 9);
		roundKey[r + 0] = x0;
		mid = x2 ^ x3 ^ x0 ^ CK[r + 1];
		mid = byteSub(mid);
		x1 ^= mid ^ (mid << 13 | mid >>> 19) ^ (mid << 23 | mid >>> 9);
		roundKey[r + 1] = x1;
		mid = x3 ^ x0 ^ x1 ^ CK[r + 2];
		mid = byteSub(mid);
		x2 ^= mid ^ (mid << 13 | mid >>> 19) ^ (mid << 23 | mid >>> 9);
		roundKey[r + 2] = x2;
		mid = x0 ^ x1 ^ x2 ^ CK[r + 3];
		mid = byteSub(mid);
		x3 ^= mid ^ (mid << 13 | mid >>> 19) ^ (mid << 23 | mid >>> 9);
		roundKey[r + 3] = x3;
	}
	if (cryptFlag === DECRYPT) for (let r = 0; r < 16; r++) [roundKey[r], roundKey[31 - r]] = [roundKey[31 - r], roundKey[r]];
}
function decodeHex(data, name) {
	try {
		return hexToBytes$1(data);
	} catch {
		throw new Error(`${name} is invalid`);
	}
}
function incrementCounter(counter) {
	for (let i = counter.length - 1; i >= counter.length - 4; i--) {
		counter[i]++;
		if (counter[i] !== 0) break;
	}
}
function sm4Gcm(inArray, key, ivArray, aadArray, cryptFlag, tagArray) {
	if (cryptFlag === DECRYPT && (!tagArray || tagArray.length !== 16)) throw new Error("GCM decryption requires a 16-byte authentication tag");
	function deriveKeys() {
		const roundKey2 = new Uint32Array(ROUND);
		sms4KeyExt(key, roundKey2, 1);
		const authKey = (/* @__PURE__ */ new Uint8Array(16)).fill(0);
		const h2 = /* @__PURE__ */ new Uint8Array(16);
		sms4Crypt(authKey, h2, roundKey2);
		let j0;
		if (ivArray.length === 12) {
			j0 = /* @__PURE__ */ new Uint8Array(16);
			j0.set(ivArray, 0);
			j0[15] = 1;
		} else {
			const g = ghash.create(h2);
			g.update(ivArray);
			const lenIv = /* @__PURE__ */ new Uint8Array(16);
			const view = createView$1(lenIv);
			setBigUint64$1(view, 8, BigInt(ivArray.length * 8), false);
			g.update(lenIv);
			j0 = g.digest();
		}
		const counter2 = new Uint8Array(j0);
		incrementCounter(counter2);
		const tagMask2 = /* @__PURE__ */ new Uint8Array(16);
		sms4Crypt(j0, tagMask2, roundKey2);
		return {
			roundKey: roundKey2,
			h: h2,
			j0,
			counter: counter2,
			tagMask: tagMask2
		};
	}
	function computeTag(h2, data) {
		const aadLength = aadArray.length;
		const dataLength = data.length;
		const g = ghash.create(h2);
		if (aadLength > 0) g.update(aadArray);
		g.update(data);
		const lenBlock = /* @__PURE__ */ new Uint8Array(16);
		const view = createView$1(lenBlock);
		setBigUint64$1(view, 0, BigInt(aadLength * 8), false);
		setBigUint64$1(view, 8, BigInt(dataLength * 8), false);
		g.update(lenBlock);
		return g.digest();
	}
	const { roundKey, h, counter, tagMask } = deriveKeys();
	if (cryptFlag === DECRYPT) {
		const calculatedTag = computeTag(h, inArray);
		for (let i = 0; i < 16; i++) calculatedTag[i] ^= tagMask[i];
		let tagMatch = 0;
		for (let i = 0; i < 16; i++) tagMatch |= calculatedTag[i] ^ tagArray[i];
		if (tagMatch !== 0) throw new Error("authentication tag mismatch");
	}
	const outArray = new Uint8Array(inArray.length);
	let point = 0;
	let restLen = inArray.length;
	while (restLen >= BLOCK$1) {
		const blockOut = new Uint8Array(BLOCK$1);
		sms4Crypt(counter, blockOut, roundKey);
		for (let i = 0; i < BLOCK$1 && i < restLen; i++) outArray[point + i] = inArray[point + i] ^ blockOut[i];
		incrementCounter(counter);
		point += BLOCK$1;
		restLen -= BLOCK$1;
	}
	if (restLen > 0) {
		const blockOut = new Uint8Array(BLOCK$1);
		sms4Crypt(counter, blockOut, roundKey);
		for (let i = 0; i < restLen; i++) outArray[point + i] = inArray[point + i] ^ blockOut[i];
	}
	if (cryptFlag !== DECRYPT) {
		const calculatedTag = computeTag(h, outArray);
		for (let i = 0; i < 16; i++) calculatedTag[i] ^= tagMask[i];
		return {
			output: outArray,
			tag: calculatedTag
		};
	}
	return { output: outArray };
}
var blockOutput = /* @__PURE__ */ new Uint8Array(16);
function sm4(inArray, key, cryptFlag, options = {}) {
	let { padding = "pkcs#7", mode, iv, output, associatedData, tag } = options;
	if (typeof key === "string") key = decodeHex(key, "key");
	if (key.length !== BLOCK$1) throw new Error("key is invalid");
	if (mode === "cbc" || mode === "gcm") {
		if (iv == null) throw new Error(`iv is required for ${mode} mode`);
		if (typeof iv === "string") iv = decodeHex(iv, "iv");
		if (mode === "cbc" ? iv.length !== BLOCK$1 : iv.length === 0) throw new Error("iv is invalid");
	}
	if (mode === "gcm") {
		const keyArray = Uint8Array.from(key);
		const ivArray = Uint8Array.from(iv);
		const aadArray = associatedData ? typeof associatedData === "string" ? decodeHex(associatedData, "associatedData") : Uint8Array.from(associatedData) : /* @__PURE__ */ new Uint8Array(0);
		let inputArray;
		if (typeof inArray === "string") {
			if (cryptFlag !== DECRYPT) inputArray = utf8ToArray(inArray);
			else inputArray = decodeHex(inArray, "ciphertext");
		} else inputArray = Uint8Array.from(inArray);
		const tagArray = tag == null ? void 0 : typeof tag === "string" ? decodeHex(tag, "tag") : Uint8Array.from(tag);
		const result = sm4Gcm(inputArray, keyArray, ivArray, aadArray, cryptFlag, tagArray);
		if (cryptFlag !== DECRYPT) return output === "array" ? {
			output: result.output,
			tag: result.tag
		} : {
			output: bytesToHex$1(result.output),
			tag: bytesToHex$1(result.tag)
		};
		return output === "array" ? result.output : arrayToUtf8(result.output);
	}
	if (typeof inArray === "string") {
		if (cryptFlag !== DECRYPT) inArray = utf8ToArray(inArray);
		else inArray = hexToArray(inArray);
	} else inArray = Uint8Array.from(inArray);
	if ((padding === "pkcs#5" || padding === "pkcs#7") && cryptFlag !== DECRYPT) {
		const paddingCount = BLOCK$1 - inArray.length % BLOCK$1;
		const newArray = new Uint8Array(inArray.length + paddingCount);
		newArray.set(inArray, 0);
		for (let i = 0; i < paddingCount; i++) newArray[inArray.length + i] = paddingCount;
		inArray = newArray;
	}
	const roundKey = new Uint32Array(ROUND);
	sms4KeyExt(key, roundKey, cryptFlag);
	let outArray = new Uint8Array(inArray.length);
	let lastVector = iv;
	let restLen = inArray.length;
	let point = 0;
	while (restLen >= BLOCK$1) {
		const input = inArray.subarray(point, point + 16);
		if (mode === "cbc") {
			for (let i = 0; i < BLOCK$1; i++) if (cryptFlag !== DECRYPT) input[i] ^= lastVector[i];
		}
		sms4Crypt(input, blockOutput, roundKey);
		for (let i = 0; i < BLOCK$1; i++) {
			if (mode === "cbc") {
				if (cryptFlag === DECRYPT) blockOutput[i] ^= lastVector[i];
			}
			outArray[point + i] = blockOutput[i];
		}
		if (mode === "cbc") {
			if (cryptFlag !== DECRYPT) lastVector = blockOutput;
			else lastVector = input;
		}
		restLen -= BLOCK$1;
		point += BLOCK$1;
	}
	if ((padding === "pkcs#5" || padding === "pkcs#7") && cryptFlag === DECRYPT) {
		const len = outArray.length;
		const paddingCount = outArray[len - 1];
		for (let i = 1; i <= paddingCount; i++) if (outArray[len - i] !== paddingCount) throw new Error("padding is invalid");
		outArray = outArray.slice(0, len - paddingCount);
	}
	if (output !== "array") {
		if (cryptFlag !== DECRYPT) return bytesToHex$1(outArray);
		else return arrayToUtf8(outArray);
	} else return outArray;
}
function encrypt(inArray, key, options = {}) {
	return sm4(inArray, key, 1, options);
}
function decrypt(inArray, key, options = {}) {
	return sm4(inArray, key, 0, options);
}
/*! noble-hashes - MIT License (c) 2022 Paul Miller (paulmillr.com) */

//#endregion
//#region pages/sm-crypto/sm.ts
/** GM/T 0003 默认用户标识。 */
const DEFAULT_USER_ID = "1234567812345678";
const BLOCK = 16;
const HEX = /^[0-9a-fA-F]*$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const encoder = new TextEncoder();
const decoder$1 = new TextDecoder("utf-8");
function compactHex(value) {
	return value.replace(/\s+/g, "");
}
function requireHex(value, label) {
	const hex = compactHex(value).toLowerCase();
	if (hex.length === 0 || !HEX.test(hex) || hex.length % 2 !== 0) throw new Error(`${label}必须是非空的偶数长度十六进制。`);
	return hex;
}
function requireBytes(value, bytes, label) {
	const hex = requireHex(value, label);
	if (hex.length !== bytes * 2) throw new Error(`${label}必须是 ${bytes} 字节（${bytes * 2} 位十六进制）。`);
	return hex;
}
function hexToBytes(hex) {
	const bytes = new Uint8Array(hex.length / 2);
	for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
	return bytes;
}
function bytesToHex(bytes) {
	let hex = "";
	for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
	return hex;
}
function normalizePrivateKey(value) {
	return requireBytes(value, 32, "私钥");
}
function normalizePublicKey(value) {
	const hex = requireHex(value, "公钥");
	const prefixed = hex.length === 128 ? `04${hex}` : hex;
	if (prefixed.length !== 130 || !prefixed.startsWith("04")) throw new Error("公钥应为 128 位（不含 04）或 130 位（以 04 开头）十六进制。");
	let valid = false;
	try {
		valid = sm2_exports.verifyPublicKey(prefixed);
	} catch {
		valid = false;
	}
	if (!valid) throw new Error("公钥不是 SM2 曲线上的有效点。");
	return prefixed;
}
function normalizeSignature(value) {
	return requireBytes(value, 64, "签名（r‖s）");
}
function generateKeyPair() {
	const pair = sm2_exports.generateKeyPairHex();
	return {
		privateKey: pair.privateKey.toLowerCase(),
		publicKey: pair.publicKey.toLowerCase()
	};
}
function publicKeyFromPrivateKey(privateKey) {
	const key = normalizePrivateKey(privateKey);
	try {
		return sm2_exports.getPublicKeyFromPrivateKey(key).toLowerCase();
	} catch {
		throw new Error("无法从该私钥推导公钥，请检查私钥是否有效。");
	}
}
/** SM3 摘要，输出小写 hex。 */
function sm3Hex(text) {
	return sm32(text).toLowerCase();
}
/** SM2 签名，默认 ZA；输出 r‖s 128 位 hex。 */
function signText(message, privateKey, userId = DEFAULT_USER_ID) {
	const key = normalizePrivateKey(privateKey);
	try {
		return sm2_exports.doSignature(message, key, { userId }).toLowerCase();
	} catch {
		throw new Error("签名失败：私钥无效或消息过长。");
	}
}
/** SM2 验签；签名格式为 r‖s 128 位 hex（非 DER）。 */
function verifyText(message, publicKey, signature, userId = DEFAULT_USER_ID) {
	const key = normalizePublicKey(publicKey);
	const sig = normalizeSignature(signature);
	try {
		return sm2_exports.doVerifySignature(message, sig, key, { userId });
	} catch {
		return false;
	}
}
/** SM2 加密，C1‖C3‖C2，C1 不携带 04 前缀。 */
function encryptText(message, publicKey) {
	const key = normalizePublicKey(publicKey);
	try {
		return sm2_exports.doEncrypt(message, key).toLowerCase();
	} catch {
		throw new Error("加密失败：公钥无效或消息过长。");
	}
}
/** SM2 解密；接受带或不带 04 前缀的 C1‖C3‖C2 密文。 */
function decryptText(ciphertext, privateKey) {
	const key = normalizePrivateKey(privateKey);
	const body = requireHex(ciphertext, "密文");
	const candidates = body.startsWith("04") && body.length > 130 ? [body.slice(2), body] : [body];
	let valid = false;
	for (const candidate of candidates) {
		if (candidate.length < 192 || (candidate.length - 192) % 2 !== 0) continue;
		valid = true;
		try {
			const plain = sm2_exports.doDecrypt(candidate, key, 1, { output: "array" });
			if (plain.length > 0 || candidate.length === 192) return decoder$1.decode(plain);
		} catch {}
	}
	if (!valid) throw new Error("密文格式无效：需要 C1‖C3‖C2 十六进制，C1 可带 04 前缀。");
	throw new Error("解密失败：私钥不匹配或密文已被篡改。");
}
/** 解析 SM4 密钥 / IV：TEXT 按 UTF-8 取 16 字节，HEX 要求 32 位。 */
function parseSecretBytes(value, format, label) {
	if (format === "text") {
		const bytes = new Uint8Array(encoder.encode(value));
		if (bytes.length !== BLOCK) throw new Error(`${label}按 TEXT 输入时必须正好 16 字节（当前 ${bytes.length} 字节）。`);
		return bytes;
	}
	return hexToBytes(requireBytes(value, BLOCK, label));
}
function encodeData(bytes, format) {
	return format === "base64" ? Buffer.from(bytes).toString("base64") : bytesToHex(bytes);
}
function decodeData(value, format, label) {
	if (format === "hex") return hexToBytes(requireHex(value, label));
	const compact = value.replace(/\s+/g, "");
	if (compact.length === 0 || compact.length % 4 !== 0 || !BASE64.test(compact)) throw new Error(`${label}必须是合法的 Base64。`);
	const bytes = new Uint8Array(Buffer.from(compact, "base64"));
	if (bytes.length === 0) throw new Error(`${label}不能为空。`);
	return bytes;
}
/** 按填充方案补足到 16 字节；Zeros 仅在未对齐时补 0，其余方案总补齐一个分组。 */
function padPlain(bytes, padding) {
	if (padding === "none") {
		if (bytes.length % BLOCK !== 0) throw new Error("无填充模式要求 UTF-8 明文字节数是 16 的倍数。");
		return bytes;
	}
	if (padding === "zeros") {
		const rest = bytes.length % BLOCK;
		if (rest === 0) return bytes;
		const out = new Uint8Array(bytes.length + BLOCK - rest);
		out.set(bytes);
		return out;
	}
	const count = BLOCK - bytes.length % BLOCK;
	const out = new Uint8Array(bytes.length + count);
	out.set(bytes);
	if (padding === "pkcs7") out.fill(count, bytes.length);
	else if (padding === "iso10126") {
		out.set(new Uint8Array(randomBytes(count - 1)), bytes.length);
		out[out.length - 1] = count;
	} else out[out.length - 1] = count;
	return out;
}
function unpadPlain(bytes, padding) {
	if (padding === "none") return bytes;
	if (padding === "zeros") {
		let end = bytes.length;
		while (end > 0 && bytes[end - 1] === 0) end -= 1;
		return bytes.slice(0, end);
	}
	const count = bytes[bytes.length - 1];
	if (count < 1 || count > BLOCK || count > bytes.length) throw new Error("填充校验失败：密文填充不合法。");
	if (padding === "pkcs7") {
		for (let index = bytes.length - count; index < bytes.length; index += 1) if (bytes[index] !== count) throw new Error("填充校验失败：PKCS#7 填充不匹配。");
	} else if (padding === "ansix923") {
		for (let index = bytes.length - count; index < bytes.length - 1; index += 1) if (bytes[index] !== 0) throw new Error("填充校验失败：ANSI X9.23 填充不匹配。");
	}
	return bytes.slice(0, bytes.length - count);
}
function cryptBlock(bytes, key, mode, iv, encrypt) {
	const options = {
		mode,
		padding: "none",
		output: "array",
		...iv === void 0 ? {} : { iv }
	};
	return encrypt ? new Uint8Array(sm4_exports.encrypt(bytes, key, options)) : new Uint8Array(sm4_exports.decrypt(bytes, key, options));
}
/** 单分组 SM4 加密，流模式用它逐块生成密钥流。 */
function encryptBlock(block, key) {
	return new Uint8Array(sm4_exports.encrypt(block, key, {
		padding: "none",
		output: "array"
	}));
}
/** OFB / CFB / CTR 遵循 NIST SP 800-38A，分组运算由 sm-crypto-v2 提供。 */
function cryptStream(bytes, key, mode, iv, encrypt) {
	const out = new Uint8Array(bytes.length);
	if (mode === "ctr") {
		const counter = new Uint8Array(iv);
		for (let offset = 0; offset < bytes.length; offset += BLOCK) {
			const stream = encryptBlock(counter, key);
			const size = Math.min(BLOCK, bytes.length - offset);
			for (let index = 0; index < size; index += 1) out[offset + index] = bytes[offset + index] ^ stream[index];
			for (let index = 15; index >= 0; index -= 1) {
				counter[index] = counter[index] + 1 & 255;
				if (counter[index] !== 0) break;
			}
		}
		return out;
	}
	let feedback = new Uint8Array(iv);
	for (let offset = 0; offset < bytes.length; offset += BLOCK) {
		const stream = encryptBlock(feedback, key);
		const size = Math.min(BLOCK, bytes.length - offset);
		if (mode === "ofb") {
			feedback = stream;
			for (let index = 0; index < size; index += 1) out[offset + index] = bytes[offset + index] ^ stream[index];
			continue;
		}
		const next = new Uint8Array(BLOCK);
		for (let index = 0; index < size; index += 1) {
			out[offset + index] = bytes[offset + index] ^ stream[index];
			next[index] = encrypt ? out[offset + index] : bytes[offset + index];
		}
		feedback = next;
	}
	return out;
}
function secretFor(options) {
	return options.mode === "ecb" ? void 0 : parseSecretBytes(options.iv ?? "", options.ivFormat ?? "hex", "SM4 IV");
}
/** SM4 加密；明文按 UTF-8 编码，密文按 dataFormat 输出（默认 hex）。 */
function sm4Encrypt(plain, keyInput, options) {
	const key = parseSecretBytes(keyInput, options.keyFormat ?? "hex", "SM4 密钥");
	const iv = secretFor(options);
	const bytes = encoder.encode(plain);
	let cipher;
	if (options.mode === "ecb" || options.mode === "cbc") cipher = cryptBlock(padPlain(bytes, options.padding), key, options.mode, iv, true);
	else {
		if (bytes.length === 0) throw new Error("明文不能为空。");
		cipher = cryptStream(bytes, key, options.mode, iv, true);
	}
	return encodeData(cipher, options.dataFormat ?? "hex");
}
/** SM4 解密；密文按 dataFormat 解析（默认 hex），明文按 UTF-8 输出。 */
function sm4Decrypt(cipherInput, keyInput, options) {
	const key = parseSecretBytes(keyInput, options.keyFormat ?? "hex", "SM4 密钥");
	const iv = secretFor(options);
	const cipher = decodeData(cipherInput, options.dataFormat ?? "hex", "SM4 密文");
	let plain;
	if (options.mode === "ecb" || options.mode === "cbc") {
		if (cipher.length % BLOCK !== 0) throw new Error("SM4 密文长度必须是 16 字节的整数倍。");
		plain = unpadPlain(cryptBlock(cipher, key, options.mode, iv, false), options.padding);
	} else plain = cryptStream(cipher, key, options.mode, iv, false);
	return decoder$1.decode(plain);
}

//#endregion
//#region pages/sm-crypto/App.tsx
const DEFAULT_SM4_KEY = "0123456789abcdeffedcba9876543210";
const DEFAULT_SM4_IV = "000102030405060708090a0b0c0d0e0f";
const DEFAULT_SM4_TEXT_KEY = "navop-sm4-key-01";
const DEFAULT_SM4_TEXT_IV = "navop-sm4-iv-001";
const SM4_MODE_OPTIONS = [
	{
		value: "ecb",
		label: "ECB"
	},
	{
		value: "cbc",
		label: "CBC"
	},
	{
		value: "ofb",
		label: "OFB"
	},
	{
		value: "cfb",
		label: "CFB"
	},
	{
		value: "ctr",
		label: "CTR"
	}
];
const SM4_PADDING_OPTIONS = [
	{
		value: "pkcs7",
		label: "PKCS#7"
	},
	{
		value: "none",
		label: "无填充"
	},
	{
		value: "zeros",
		label: "Zeros"
	},
	{
		value: "ansix923",
		label: "ANSI X9.23"
	},
	{
		value: "iso10126",
		label: "ISO 10126"
	}
];
const SM4_KEY_FORMAT_OPTIONS = [{
	value: "hex",
	label: "HEX",
	testLabel: "密钥格式 HEX"
}, {
	value: "text",
	label: "TEXT",
	testLabel: "密钥格式 TEXT"
}];
const SM4_IV_FORMAT_OPTIONS = [{
	value: "hex",
	label: "HEX",
	testLabel: "IV 格式 HEX"
}, {
	value: "text",
	label: "TEXT",
	testLabel: "IV 格式 TEXT"
}];
const SM4_DATA_FORMAT_OPTIONS = [{
	value: "hex",
	label: "HEX",
	testLabel: "密文格式 HEX"
}, {
	value: "base64",
	label: "BASE64",
	testLabel: "密文格式 BASE64"
}];
const TABS = [
	{
		value: "sm3",
		label: "SM3 摘要"
	},
	{
		value: "sm4",
		label: "SM4 加密"
	},
	{
		value: "sm2",
		label: "SM2 签名与加密"
	}
];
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
		bindProp(__nsh_hv1, "accessibilityLabel", () => props.label);
		bindProp(__nsh_hv1, "testID", () => props.label);
		bindProp(__nsh_hv1, "value", () => props.value);
		bindProp(__nsh_hv1, "placeholder", () => props.placeholder);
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
			...props.height === void 0 ? {
				flex: 1,
				minHeight: 220
			} : { height: props.height },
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
function Footer(props) {
	return (() => {
		const __nsh_hv4 = element("view");
		bindProp(__nsh_hv4, "style", () => ({
			paddingHorizontal: 16,
			paddingVertical: 10,
			borderTopWidth: 1,
			borderTopColor: c.line()
		}));
		insert(__nsh_hv4, component(Row, {
			wrap: true,
			gap: 8,
			style: { justifyContent: "space-between" },
			get children() {
				return [(() => {
					const __nsh_hv5 = element("view");
					prop(__nsh_hv5, "style", {
						flex: 1,
						minWidth: 240
					});
					insert(__nsh_hv5, () => component(Notice, {
						get message() {
							return props.message ?? "";
						},
						get tone() {
							return props.danger ? "danger" : "neutral";
						}
					}));
					return __nsh_hv5;
				})(), () => props.children];
			}
		}));
		return __nsh_hv4;
	})();
}
function App$2() {
	const tab = signal("sm3");
	const error = signal(null);
	const notice = signal(null);
	const sm3Input = signal("");
	const sm3Output = signal("");
	const sm4Direction = signal("encrypt");
	const sm4Mode = signal("cbc");
	const sm4Padding = signal("pkcs7");
	const sm4Key = signal(DEFAULT_SM4_KEY);
	const sm4Iv = signal(DEFAULT_SM4_IV);
	const sm4KeyFormat = signal("hex");
	const sm4IvFormat = signal("hex");
	const sm4DataFormat = signal("hex");
	const sm4Input = signal("");
	const sm4Output = signal("");
	const sm2Private = signal("");
	const sm2Public = signal("");
	const sm2Message = signal("");
	const sm2Signature = signal("");
	const sm2Plain = signal("");
	const sm2Cipher = signal("");
	function resetStatus() {
		error.set(null);
		notice.set(null);
	}
	function changeTab(value) {
		tab.set(value);
		resetStatus();
	}
	async function copy(value) {
		if (!value) return;
		await Clipboard.writeText(value);
		notice.set("已复制结果。");
	}
	function runSm3() {
		try {
			sm3Output.set(sm3Hex(sm3Input()));
			error.set(null);
			notice.set(null);
		} catch (failure) {
			sm3Output.set("");
			error.set(failure instanceof Error ? failure.message : String(failure));
		}
	}
	function runSm4() {
		try {
			const options = {
				mode: sm4Mode(),
				iv: sm4Iv(),
				padding: sm4Padding(),
				keyFormat: sm4KeyFormat(),
				ivFormat: sm4IvFormat(),
				dataFormat: sm4DataFormat()
			};
			const output = sm4Direction() === "encrypt" ? sm4Encrypt(sm4Input(), sm4Key(), options) : sm4Decrypt(sm4Input(), sm4Key(), options);
			if (!output) throw new Error(sm4Direction() === "encrypt" ? "明文为空，无法加密。" : "解密结果为空，请检查密文。");
			sm4Output.set(output);
			error.set(null);
			notice.set(null);
		} catch (failure) {
			sm4Output.set("");
			error.set(failure instanceof Error ? failure.message : String(failure));
		}
	}
	function swapSm4() {
		if (!sm4Output()) return;
		sm4Input.set(sm4Output());
		sm4Output.set("");
		sm4Direction.set(sm4Direction() === "encrypt" ? "decrypt" : "encrypt");
		resetStatus();
	}
	function makeKeyPair() {
		try {
			const pair = generateKeyPair();
			sm2Private.set(pair.privateKey);
			sm2Public.set(pair.publicKey);
			error.set(null);
			notice.set("已生成新的 SM2 密钥对，仅保存在当前窗口。");
		} catch (failure) {
			error.set(failure instanceof Error ? failure.message : String(failure));
		}
	}
	function derivePublic() {
		try {
			sm2Public.set(publicKeyFromPrivateKey(sm2Private()));
			error.set(null);
			notice.set("已由私钥导出公钥。");
		} catch (failure) {
			error.set(failure instanceof Error ? failure.message : String(failure));
		}
	}
	function sign() {
		try {
			sm2Signature.set(signText(sm2Message(), sm2Private()));
			error.set(null);
			notice.set("签名完成，已写入签名字段。");
		} catch (failure) {
			error.set(failure instanceof Error ? failure.message : String(failure));
		}
	}
	function verify() {
		try {
			const passed = verifyText(sm2Message(), sm2Public(), sm2Signature());
			error.set(passed ? null : "验签失败：签名与当前消息、公钥不匹配。");
			notice.set(passed ? "验签通过。" : null);
		} catch (failure) {
			error.set(failure instanceof Error ? failure.message : String(failure));
		}
	}
	function encryptSm2() {
		try {
			sm2Cipher.set(encryptText(sm2Plain(), sm2Public()));
			error.set(null);
			notice.set("加密完成，密文为 C1‖C3‖C2。");
		} catch (failure) {
			error.set(failure instanceof Error ? failure.message : String(failure));
		}
	}
	function decryptSm2() {
		try {
			const plain = decryptText(sm2Cipher(), sm2Private());
			sm2Plain.set(plain);
			error.set(null);
			notice.set("解密完成，明文已回填。");
		} catch (failure) {
			error.set(failure instanceof Error ? failure.message : String(failure));
		}
	}
	function clearCurrent() {
		error.set(null);
		notice.set(null);
		if (tab() === "sm3") {
			sm3Input.set("");
			sm3Output.set("");
		} else if (tab() === "sm4") {
			sm4Input.set("");
			sm4Output.set("");
		} else {
			sm2Message.set("");
			sm2Signature.set("");
			sm2Plain.set("");
			sm2Cipher.set("");
		}
	}
	function renderSm3() {
		return (() => {
			const __nsh_hv6 = element("view");
			prop(__nsh_hv6, "style", {
				flex: 1,
				minHeight: 0
			});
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
								insert(__nsh_hv11, () => `${sm3Input().length} 字符`);
								return __nsh_hv11;
							})()];
						} }), component(Editor$1, {
							label: "SM3 输入",
							get value() {
								return sm3Input();
							},
							onChange: (value) => {
								sm3Input.set(value);
								error.set(null);
							},
							placeholder: "粘贴任意文本，计算 256 位摘要"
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
								const __nsh_hv14 = text("摘要");
								append(__nsh_hv13, __nsh_hv14);
								return __nsh_hv13;
							})(), (() => {
								const __nsh_hv15 = element("text");
								bindProp(__nsh_hv15, "style", () => t.meta);
								const __nsh_hv16 = text("SM3 · 64 位十六进制");
								append(__nsh_hv15, __nsh_hv16);
								return __nsh_hv15;
							})()];
						} }), () => sm3Output() ? (() => {
							const __nsh_hv17 = element("view");
							prop(__nsh_hv17, "selectable", true);
							prop(__nsh_hv17, "style", {
								flex: 1,
								minHeight: 220
							});
							insert(__nsh_hv17, component(Editor$1, {
								label: "SM3 摘要",
								get value() {
									return sm3Output();
								},
								onChange: () => {},
								placeholder: "",
								readonly: true
							}));
							return __nsh_hv17;
						})() : component(Empty, {
							title: "等待计算",
							hint: "输入内容后点击计算摘要。"
						})]);
						return __nsh_hv12;
					})()];
				}
			}));
			append(__nsh_hv6, __nsh_hv7);
			insert(__nsh_hv6, component(Footer, {
				get message() {
					return error() ?? notice() ?? "SM3 输出 256 位摘要，摘要不可逆。";
				},
				get danger() {
					return error() !== null;
				},
				get children() {
					return component(Row, {
						gap: 6,
						get children() {
							return [component(Button, {
								label: "复制结果",
								small: true,
								get disabled() {
									return !sm3Output();
								},
								onPress: () => void copy(sm3Output())
							}), component(Button, {
								label: "计算摘要",
								tone: "primary",
								onPress: runSm3
							})];
						}
					});
				}
			}));
			return __nsh_hv6;
		})();
	}
	function changeSm4KeyFormat(value) {
		sm4KeyFormat.set(value);
		sm4Key.set(value === "hex" ? DEFAULT_SM4_KEY : DEFAULT_SM4_TEXT_KEY);
		sm4Output.set("");
		resetStatus();
	}
	function changeSm4IvFormat(value) {
		sm4IvFormat.set(value);
		sm4Iv.set(value === "hex" ? DEFAULT_SM4_IV : DEFAULT_SM4_TEXT_IV);
		sm4Output.set("");
		resetStatus();
	}
	function renderSm4() {
		const stream = sm4Mode() !== "ecb" && sm4Mode() !== "cbc";
		const title = sm4Direction() === "encrypt" ? "SM4 明文" : "SM4 密文";
		const dataLabel = sm4DataFormat() === "base64" ? "Base64" : "十六进制";
		const keyHint = sm4KeyFormat() === "hex" ? "32 位十六进制（16 字节）" : "16 字节文本（UTF-8）";
		const ivHint = sm4IvFormat() === "hex" ? "32 位十六进制（16 字节）" : "16 字节文本（UTF-8）";
		return (() => {
			const __nsh_hv18 = element("view");
			prop(__nsh_hv18, "style", {
				flex: 1,
				minHeight: 0
			});
			const __nsh_hv19 = element("view");
			bindProp(__nsh_hv19, "style", () => ({
				paddingHorizontal: 16,
				paddingVertical: 10,
				borderBottomWidth: 1,
				borderBottomColor: c.line(),
				gap: 8
			}));
			insert(__nsh_hv19, [component(Row, {
				wrap: true,
				gap: 8,
				get children() {
					return [
						component(Segmented, {
							options: [{
								value: "encrypt",
								label: "加密"
							}, {
								value: "decrypt",
								label: "解密"
							}],
							get value() {
								return sm4Direction();
							},
							onChange: (value) => {
								sm4Direction.set(value);
								sm4Input.set("");
								sm4Output.set("");
								resetStatus();
							}
						}),
						component(Segmented, {
							options: SM4_MODE_OPTIONS,
							get value() {
								return sm4Mode();
							},
							onChange: (value) => {
								sm4Mode.set(value);
								sm4Output.set("");
								resetStatus();
							}
						}),
						() => stream ? (() => {
							const __nsh_hv20 = element("text");
							bindProp(__nsh_hv20, "style", () => t.meta);
							const __nsh_hv21 = text("流模式无需填充");
							append(__nsh_hv20, __nsh_hv21);
							return __nsh_hv20;
						})() : component(Segmented, {
							options: SM4_PADDING_OPTIONS,
							get value() {
								return sm4Padding();
							},
							onChange: (value) => {
								sm4Padding.set(value);
								sm4Output.set("");
								resetStatus();
							}
						})
					];
				}
			}), component(Row, {
				wrap: true,
				gap: 8,
				get children() {
					return [
						(() => {
							const __nsh_hv22 = element("view");
							prop(__nsh_hv22, "style", {
								flex: 2,
								flexBasis: 280,
								minWidth: 240
							});
							insert(__nsh_hv22, component(Field, {
								label: "SM4 密钥",
								get value() {
									return sm4Key();
								},
								onChange: (value) => {
									sm4Key.set(value);
									error.set(null);
								},
								placeholder: keyHint
							}));
							return __nsh_hv22;
						})(),
						component(Segmented, {
							options: SM4_KEY_FORMAT_OPTIONS,
							get value() {
								return sm4KeyFormat();
							},
							onChange: changeSm4KeyFormat,
							size: "small"
						}),
						() => sm4Mode() !== "ecb" ? (() => {
							const __nsh_hv23 = element("view");
							prop(__nsh_hv23, "style", {
								flex: 2,
								flexBasis: 280,
								minWidth: 240
							});
							insert(__nsh_hv23, component(Field, {
								label: "SM4 IV",
								get value() {
									return sm4Iv();
								},
								onChange: (value) => {
									sm4Iv.set(value);
									error.set(null);
								},
								placeholder: ivHint
							}));
							return __nsh_hv23;
						})() : null,
						() => sm4Mode() !== "ecb" ? component(Segmented, {
							options: SM4_IV_FORMAT_OPTIONS,
							get value() {
								return sm4IvFormat();
							},
							onChange: changeSm4IvFormat,
							size: "small"
						}) : null,
						component(Row, {
							gap: 4,
							style: { marginLeft: 6 },
							get children() {
								return [(() => {
									const __nsh_hv24 = element("text");
									bindProp(__nsh_hv24, "style", () => t.meta);
									const __nsh_hv25 = text("密文格式");
									append(__nsh_hv24, __nsh_hv25);
									return __nsh_hv24;
								})(), component(Segmented, {
									options: SM4_DATA_FORMAT_OPTIONS,
									get value() {
										return sm4DataFormat();
									},
									onChange: (value) => {
										sm4DataFormat.set(value);
										sm4Output.set("");
										resetStatus();
									},
									size: "small"
								})];
							}
						})
					];
				}
			})]);
			const __nsh_hv26 = element("view");
			prop(__nsh_hv26, "style", {
				flex: 1,
				minHeight: 0,
				padding: 16
			});
			insert(__nsh_hv26, component(Row, {
				wrap: true,
				gap: 14,
				align: "stretch",
				style: { flex: 1 },
				get children() {
					return [(() => {
						const __nsh_hv27 = element("view");
						prop(__nsh_hv27, "style", {
							flex: 1,
							flexBasis: 300,
							minWidth: 280,
							minHeight: 0,
							gap: 7
						});
						insert(__nsh_hv27, [component(Row, { get children() {
							return [(() => {
								const __nsh_hv28 = element("text");
								bindProp(__nsh_hv28, "style", () => t.h2);
								insert(__nsh_hv28, title);
								return __nsh_hv28;
							})(), (() => {
								const __nsh_hv29 = element("text");
								bindProp(__nsh_hv29, "style", () => t.meta);
								insert(__nsh_hv29, () => `${sm4Input().length} 字符`);
								return __nsh_hv29;
							})()];
						} }), component(Editor$1, {
							label: title,
							get value() {
								return sm4Input();
							},
							onChange: (value) => {
								sm4Input.set(value);
								error.set(null);
							},
							get placeholder() {
								return sm4Direction() === "encrypt" ? "输入明文，按 UTF-8 编码" : `粘贴 ${dataLabel} 密文`;
							}
						})]);
						return __nsh_hv27;
					})(), (() => {
						const __nsh_hv30 = element("view");
						prop(__nsh_hv30, "style", {
							flex: 1,
							flexBasis: 300,
							minWidth: 280,
							minHeight: 0,
							gap: 7
						});
						insert(__nsh_hv30, [component(Row, { get children() {
							return [(() => {
								const __nsh_hv31 = element("text");
								bindProp(__nsh_hv31, "style", () => t.h2);
								insert(__nsh_hv31, () => sm4Direction() === "encrypt" ? "密文" : "明文");
								return __nsh_hv31;
							})(), (() => {
								const __nsh_hv32 = element("text");
								bindProp(__nsh_hv32, "style", () => t.meta);
								insert(__nsh_hv32, () => sm4Direction() === "encrypt" ? stream ? `SM4-${sm4Mode().toUpperCase()} · ${dataLabel}` : `SM4 · ${dataLabel}` : "UTF-8");
								return __nsh_hv32;
							})()];
						} }), () => sm4Output() ? (() => {
							const __nsh_hv33 = element("view");
							prop(__nsh_hv33, "selectable", true);
							prop(__nsh_hv33, "style", {
								flex: 1,
								minHeight: 220
							});
							insert(__nsh_hv33, component(Editor$1, {
								label: "SM4 输出",
								get value() {
									return sm4Output();
								},
								onChange: () => {},
								placeholder: "",
								readonly: true
							}));
							return __nsh_hv33;
						})() : component(Empty, {
							title: "等待处理",
							hint: "设置密钥与参数后执行加解密。"
						})]);
						return __nsh_hv30;
					})()];
				}
			}));
			append(__nsh_hv18, __nsh_hv19);
			append(__nsh_hv18, __nsh_hv26);
			insert(__nsh_hv18, component(Footer, {
				get message() {
					return error() ?? notice() ?? "SM4 支持 ECB/CBC/OFB/CFB/CTR；填充 PKCS#7/无/Zeros/ANSI X9.23/ISO 10126；密钥与 IV 可按 HEX 或 TEXT 输入。";
				},
				get danger() {
					return error() !== null;
				},
				get children() {
					return component(Row, {
						gap: 6,
						get children() {
							return [
								component(Button, {
									label: "复制结果",
									small: true,
									get disabled() {
										return !sm4Output();
									},
									onPress: () => void copy(sm4Output())
								}),
								component(Button, {
									label: "交换回填",
									small: true,
									get disabled() {
										return !sm4Output();
									},
									onPress: swapSm4
								}),
								component(Button, {
									get label() {
										return sm4Direction() === "encrypt" ? "执行加密" : "执行解密";
									},
									tone: "primary",
									onPress: runSm4
								})
							];
						}
					});
				}
			}));
			return __nsh_hv18;
		})();
	}
	function renderSm2() {
		return (() => {
			const __nsh_hv34 = element("view");
			prop(__nsh_hv34, "style", {
				flex: 1,
				minHeight: 0
			});
			const __nsh_hv35 = element("view");
			prop(__nsh_hv35, "style", {
				flex: 1,
				minHeight: 0,
				padding: 16
			});
			insert(__nsh_hv35, component(Row, {
				wrap: true,
				gap: 14,
				align: "stretch",
				style: { flex: 1 },
				get children() {
					return [(() => {
						const __nsh_hv36 = element("view");
						prop(__nsh_hv36, "style", {
							flex: 1,
							flexBasis: 340,
							minWidth: 300,
							gap: 9
						});
						insert(__nsh_hv36, [
							component(Row, { get children() {
								return [(() => {
									const __nsh_hv37 = element("text");
									bindProp(__nsh_hv37, "style", () => t.h2);
									const __nsh_hv38 = text("密钥对");
									append(__nsh_hv37, __nsh_hv38);
									return __nsh_hv37;
								})(), (() => {
									const __nsh_hv39 = element("text");
									bindProp(__nsh_hv39, "style", () => t.meta);
									const __nsh_hv40 = text("SM2 · 256 位");
									append(__nsh_hv39, __nsh_hv40);
									return __nsh_hv39;
								})()];
							} }),
							component(Field, {
								label: "SM2 私钥",
								get value() {
									return sm2Private();
								},
								onChange: (value) => {
									sm2Private.set(value);
									error.set(null);
								},
								placeholder: "64 位十六进制私钥"
							}),
							component(Field, {
								label: "SM2 公钥",
								get value() {
									return sm2Public();
								},
								onChange: (value) => {
									sm2Public.set(value);
									error.set(null);
								},
								placeholder: "128 位（不含 04）或 130 位公钥"
							}),
							component(Row, {
								gap: 6,
								get children() {
									return [component(Button, {
										label: "生成密钥对",
										small: true,
										onPress: makeKeyPair
									}), component(Button, {
										label: "由私钥导出公钥",
										small: true,
										onPress: derivePublic
									})];
								}
							}),
							component(Row, { get children() {
								return [(() => {
									const __nsh_hv41 = element("text");
									bindProp(__nsh_hv41, "style", () => t.h2);
									const __nsh_hv42 = text("签名 / 验签");
									append(__nsh_hv41, __nsh_hv42);
									return __nsh_hv41;
								})(), (() => {
									const __nsh_hv43 = element("text");
									bindProp(__nsh_hv43, "style", () => t.meta);
									const __nsh_hv44 = text("r‖s · ZA 默认");
									append(__nsh_hv43, __nsh_hv44);
									return __nsh_hv43;
								})()];
							} }),
							component(Editor$1, {
								label: "SM2 消息",
								get value() {
									return sm2Message();
								},
								onChange: (value) => {
									sm2Message.set(value);
									error.set(null);
								},
								placeholder: "输入待签名消息",
								height: 72
							}),
							component(Row, {
								gap: 6,
								get children() {
									return [
										(() => {
											const __nsh_hv45 = element("view");
											prop(__nsh_hv45, "style", {
												flex: 1,
												minWidth: 180
											});
											insert(__nsh_hv45, component(Field, {
												label: "SM2 签名",
												get value() {
													return sm2Signature();
												},
												onChange: (value) => {
													sm2Signature.set(value);
													error.set(null);
												},
												placeholder: "128 位 r‖s 签名"
											}));
											return __nsh_hv45;
										})(),
										component(Button, {
											label: "签名",
											small: true,
											onPress: sign
										}),
										component(Button, {
											label: "验签",
											small: true,
											onPress: verify
										})
									];
								}
							})
						]);
						return __nsh_hv36;
					})(), (() => {
						const __nsh_hv46 = element("view");
						prop(__nsh_hv46, "style", {
							flex: 1,
							flexBasis: 340,
							minWidth: 300,
							gap: 9
						});
						insert(__nsh_hv46, [
							component(Row, { get children() {
								return [(() => {
									const __nsh_hv47 = element("text");
									bindProp(__nsh_hv47, "style", () => t.h2);
									const __nsh_hv48 = text("加密 / 解密");
									append(__nsh_hv47, __nsh_hv48);
									return __nsh_hv47;
								})(), (() => {
									const __nsh_hv49 = element("text");
									bindProp(__nsh_hv49, "style", () => t.meta);
									const __nsh_hv50 = text("C1‖C3‖C2");
									append(__nsh_hv49, __nsh_hv50);
									return __nsh_hv49;
								})()];
							} }),
							component(Editor$1, {
								label: "SM2 明文",
								get value() {
									return sm2Plain();
								},
								onChange: (value) => {
									sm2Plain.set(value);
									error.set(null);
								},
								placeholder: "输入待加密明文",
								height: 88
							}),
							component(Editor$1, {
								label: "SM2 密文",
								get value() {
									return sm2Cipher();
								},
								onChange: (value) => {
									sm2Cipher.set(value);
									error.set(null);
								},
								placeholder: "粘贴十六进制密文（可带 04 前缀）",
								height: 110
							}),
							component(Row, {
								gap: 6,
								get children() {
									return [
										component(Button, {
											label: "加密",
											small: true,
											onPress: encryptSm2
										}),
										component(Button, {
											label: "解密",
											small: true,
											onPress: decryptSm2
										}),
										component(Button, {
											label: "复制密文",
											small: true,
											get disabled() {
												return !sm2Cipher();
											},
											onPress: () => void copy(sm2Cipher())
										})
									];
								}
							})
						]);
						return __nsh_hv46;
					})()];
				}
			}));
			append(__nsh_hv34, __nsh_hv35);
			insert(__nsh_hv34, component(Footer, {
				get message() {
					return error() ?? notice() ?? "私钥仅在本机内存中使用；签名默认使用 ZA=1234567812345678（SM3 摘要）。";
				},
				get danger() {
					return error() !== null;
				},
				get children() {
					return component(Row, {
						gap: 6,
						get children() {
							return component(Button, {
								label: "生成密钥对",
								small: true,
								onPress: makeKeyPair
							});
						}
					});
				}
			}));
			return __nsh_hv34;
		})();
	}
	return (() => {
		const __nsh_hv51 = element("view");
		bindProp(__nsh_hv51, "style", () => ({
			flex: 1,
			minHeight: 0,
			backgroundColor: c.bg()
		}));
		const __nsh_hv52 = element("view");
		bindProp(__nsh_hv52, "style", () => ({
			paddingHorizontal: 16,
			paddingVertical: 10,
			borderBottomWidth: 1,
			borderBottomColor: c.line()
		}));
		insert(__nsh_hv52, component(Segmented, {
			get options() {
				return TABS.map((item) => ({
					value: item.value,
					label: item.label
				}));
			},
			get value() {
				return tab();
			},
			onChange: (value) => changeTab(value)
		}));
		append(__nsh_hv51, __nsh_hv52);
		insert(__nsh_hv51, component(Toolbar, {
			title: "国密 SM 工具箱",
			hint: "SM2 签名 · SM3 摘要 · SM4 分组加密 · 本机计算",
			get right() {
				return component(Row, {
					gap: 6,
					get children() {
						return [component(Badge, {
							text: "GM/T",
							tone: "info"
						}), component(Button, {
							label: "清空",
							small: true,
							onPress: clearCurrent
						})];
					}
				});
			}
		}), __nsh_hv52);
		insert(__nsh_hv51, () => tab() === "sm3" ? renderSm3() : tab() === "sm4" ? renderSm4() : renderSm2());
		return __nsh_hv51;
	})();
}

//#endregion
//#region pages/jwt/jwt.ts
const decoder = new TextDecoder("utf-8", { fatal: true });
const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;
const MAX_DATE_MS = 864e13;
const CLAIM_LABELS = {
	exp: "过期时间",
	nbf: "生效时间",
	iat: "签发时间"
};
function pad2(value) {
	return String(value).padStart(2, "0");
}
/** 按本地时区格式化时间，附带 UTC 偏移，例如 `2026-12-16 13:54:00 UTC+08:00`。 */
function formatLocalTime(ms) {
	const date = new Date(ms);
	const offset = -date.getTimezoneOffset();
	const sign = offset >= 0 ? "+" : "-";
	const abs = Math.abs(offset);
	return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())} UTC${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
}
/** 把毫秒差格式化成可读时长。 */
function formatDuration(ms) {
	const seconds = Math.max(0, Math.round(ms / 1e3));
	if (seconds < 1) return "不到 1 秒";
	if (seconds < 60) return `${seconds} 秒`;
	const minutes = Math.floor(seconds / 60);
	const restSeconds = seconds % 60;
	if (minutes < 60) return restSeconds ? `${minutes} 分 ${restSeconds} 秒` : `${minutes} 分钟`;
	const hours = Math.floor(minutes / 60);
	const restMinutes = minutes % 60;
	if (hours < 24) return restMinutes ? `${hours} 小时 ${restMinutes} 分` : `${hours} 小时`;
	const days = Math.floor(hours / 24);
	const restHours = hours % 24;
	return restHours ? `${days} 天 ${restHours} 小时` : `${days} 天`;
}
/** 解码一段 Base64URL（容忍缺失或多余的 `=` 补位），返回字节。 */
function base64UrlDecode(segment) {
	const compact = segment.trim();
	if (!compact) throw new Error("JWT 段为空。");
	if (!BASE64URL.test(compact)) throw new Error("JWT 段包含 Base64URL 不允许的字符。");
	const normalized = compact.replace(/=+$/, "").replace(/-/g, "+").replace(/_/g, "/");
	if (normalized.length % 4 === 1) throw new Error("Base64URL 长度无效。");
	const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
	return new Uint8Array(Buffer.from(padded, "base64"));
}
function decodeSegmentText(segment, label) {
	const bytes = base64UrlDecode(segment);
	try {
		return decoder.decode(bytes);
	} catch {
		throw new Error(`${label} 不是有效的 UTF-8 文本。`);
	}
}
function stripTokenInput(input) {
	let text = input.trim();
	if (!text) throw new Error("请输入 JWT。");
	for (let pass = 0; pass < 2; pass += 1) {
		text = text.replace(/^Bearer\s+/i, "").trim();
		if (text.length >= 2) {
			const first = text[0];
			const last = text[text.length - 1];
			if (first === "\"" && last === "\"" || first === "'" && last === "'") text = text.slice(1, -1).trim();
		}
	}
	return text.replace(/\s+/g, "");
}
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function parseJson(text) {
	try {
		return {
			value: JSON.parse(text),
			isJson: true
		};
	} catch {
		return {
			value: null,
			isJson: false
		};
	}
}
function prettyText(raw, parsed) {
	if (!parsed.isJson) return raw;
	return JSON.stringify(parsed.value, null, 2);
}
function claimStatus(name, ms, now) {
	if (name === "exp") {
		if (now >= ms) return {
			status: `已过期 ${formatDuration(now - ms)}`,
			tone: "danger"
		};
		return {
			status: `有效期剩余 ${formatDuration(ms - now)}`,
			tone: "ok"
		};
	}
	if (name === "nbf") {
		if (now < ms) return {
			status: `尚未生效，${formatDuration(ms - now)} 后生效`,
			tone: "warn"
		};
		return {
			status: "已生效",
			tone: "ok"
		};
	}
	if (now >= ms) return {
		status: `已签发 ${formatDuration(now - ms)}`,
		tone: "neutral"
	};
	return {
		status: `签发时间晚于当前时间 ${formatDuration(ms - now)}`,
		tone: "warn"
	};
}
/**
* 解析 JWT（JWS 紧凑序列化）：只解码 Header / Payload 并换算标准时间声明，
* 不验证签名。`now` 可注入，便于测试。
*/
function parseJwt(input, now = Date.now()) {
	const token = stripTokenInput(input);
	const parts = token.split(".");
	if (parts.length === 5) throw new Error("这是 5 段的 JWE 密文，当前只支持 JWT（JWS）三段式解析。");
	if (parts.length !== 3) throw new Error(`JWT 应为 header.payload.signature 三段，当前为 ${parts.length} 段。`);
	const headerSegment = parts[0] ?? "";
	const payloadSegment = parts[1] ?? "";
	const signatureSegment = parts[2] ?? "";
	if (!headerSegment || !payloadSegment) throw new Error("JWT 的 Header 与 Payload 段不能为空。");
	const rawHeader = decodeSegmentText(headerSegment, "Header");
	const rawPayload = decodeSegmentText(payloadSegment, "Payload");
	const header = parseJson(rawHeader);
	const payload = parseJson(rawPayload);
	const headerRecord = isRecord(header.value) ? header.value : null;
	const payloadRecord = isRecord(payload.value) ? payload.value : null;
	const alg = headerRecord && typeof headerRecord.alg === "string" ? headerRecord.alg : null;
	const typ = headerRecord && typeof headerRecord.typ === "string" ? headerRecord.typ : null;
	const warnings = [];
	if (!header.isJson) warnings.push("Header 不是合法 JSON。");
	if (!payload.isJson) warnings.push("Payload 不是合法 JSON，已按 UTF-8 文本显示。");
	if (signatureSegment === "") warnings.push("未包含签名段（可能是无签名 JWT）。");
	else if (!BASE64URL.test(signatureSegment)) warnings.push("签名段包含非 Base64URL 字符。");
	if (alg === "none") warnings.push("Header 声明 alg=none，表示未签名。");
	const claims = [];
	let millisecondClaim = false;
	for (const name of [
		"exp",
		"nbf",
		"iat"
	]) {
		const raw = payloadRecord?.[name];
		if (raw === void 0) continue;
		if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) {
			warnings.push(`${name} 不是有效的时间戳（应为非负数字）。`);
			continue;
		}
		const isMilliseconds = raw > 0xe8d4a51000;
		const ms = isMilliseconds ? raw : raw * 1e3;
		if (ms > MAX_DATE_MS || !Number.isFinite(ms)) {
			warnings.push(`${name} 超出可表示的时间范围。`);
			continue;
		}
		if (isMilliseconds) millisecondClaim = true;
		const state = claimStatus(name, ms, now);
		claims.push({
			name,
			label: CLAIM_LABELS[name],
			raw,
			local: formatLocalTime(ms),
			status: state.status,
			tone: state.tone
		});
	}
	if (millisecondClaim) warnings.push("检测到毫秒级时间戳，已自动按毫秒换算。");
	const expired = claims.find((claim) => claim.name === "exp" && claim.tone === "danger");
	const notYetValid = claims.find((claim) => claim.name === "nbf" && claim.tone === "warn");
	const hasExp = claims.some((claim) => claim.name === "exp");
	const state = expired ? {
		text: "Token 已过期",
		tone: "danger"
	} : notYetValid ? {
		text: "Token 尚未生效",
		tone: "warn"
	} : hasExp ? {
		text: "Token 在有效期内",
		tone: "ok"
	} : {
		text: "未包含 exp / nbf，无法判断有效期",
		tone: "neutral"
	};
	return {
		token,
		headerSegment,
		payloadSegment,
		signatureSegment,
		rawHeader,
		rawPayload,
		headerText: prettyText(rawHeader, header),
		payloadText: prettyText(rawPayload, payload),
		headerIsJson: header.isJson,
		payloadIsJson: payload.isJson,
		alg,
		typ,
		claims,
		state,
		warnings
	};
}

//#endregion
//#region pages/jwt/App.tsx
const SAMPLE_TOKEN = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IuW8oOS4iSIsImFkbWluIjp0cnVlLCJpYXQiOjE3MzU2ODk2MDAsImV4cCI6MTczNTY5MzIwMH0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
function Editor(props) {
	return (() => {
		const __nsh_hv0 = element("view");
		bindProp(__nsh_hv0, "style", () => ({
			...props.height === void 0 ? {
				flex: 1,
				minHeight: 220
			} : { height: props.height },
			borderWidth: 1,
			borderColor: c.field(),
			borderRadius: r.control,
			backgroundColor: c.bg(),
			padding: 12
		}));
		const __nsh_hv1 = element("input");
		bindProp(__nsh_hv1, "accessibilityLabel", () => props.label);
		bindProp(__nsh_hv1, "testID", () => props.label);
		bindProp(__nsh_hv1, "value", () => props.value);
		bindProp(__nsh_hv1, "placeholder", () => props.placeholder);
		prop(__nsh_hv1, "multiline", true);
		bindProp(__nsh_hv1, "readonly", () => props.readonly === true);
		prop(__nsh_hv1, "onChange", (event) => props.onChange(typeof event === "string" ? event : event.value));
		prop(__nsh_hv1, "style", {
			flex: 1,
			fontSize: 12.5,
			lineHeight: 20,
			fontVariant: ["tabular-nums"],
			paddingHorizontal: 0,
			borderWidth: 0,
			backgroundColor: "transparent"
		});
		append(__nsh_hv0, __nsh_hv1);
		return __nsh_hv0;
	})();
}
function ResultView(props) {
	const result = props.result;
	return (() => {
		const __nsh_hv2 = element("view");
		prop(__nsh_hv2, "style", { gap: 12 });
		const __nsh_hv6 = element("view");
		prop(__nsh_hv6, "style", { gap: 6 });
		const __nsh_hv9 = element("view");
		prop(__nsh_hv9, "selectable", true);
		insert(__nsh_hv9, component(Editor, {
			label: "JWT Header",
			height: 110,
			get value() {
				return result.headerText;
			},
			onChange: () => {},
			placeholder: "",
			readonly: true
		}));
		append(__nsh_hv6, __nsh_hv9);
		insert(__nsh_hv6, component(Row, {
			style: { justifyContent: "space-between" },
			get children() {
				return [(() => {
					const __nsh_hv7 = element("text");
					bindProp(__nsh_hv7, "style", () => t.h2);
					const __nsh_hv8 = text("Header");
					append(__nsh_hv7, __nsh_hv8);
					return __nsh_hv7;
				})(), component(Button, {
					label: "复制 Header",
					small: true,
					onPress: () => props.onCopy("Header", result.headerText)
				})];
			}
		}), __nsh_hv9);
		const __nsh_hv10 = element("view");
		prop(__nsh_hv10, "style", { gap: 6 });
		const __nsh_hv13 = element("view");
		prop(__nsh_hv13, "selectable", true);
		insert(__nsh_hv13, component(Editor, {
			label: "JWT Payload",
			height: 230,
			get value() {
				return result.payloadText;
			},
			onChange: () => {},
			placeholder: "",
			readonly: true
		}));
		append(__nsh_hv10, __nsh_hv13);
		insert(__nsh_hv10, component(Row, {
			style: { justifyContent: "space-between" },
			get children() {
				return [(() => {
					const __nsh_hv11 = element("text");
					bindProp(__nsh_hv11, "style", () => t.h2);
					const __nsh_hv12 = text("Payload");
					append(__nsh_hv11, __nsh_hv12);
					return __nsh_hv11;
				})(), component(Button, {
					label: "复制 Payload",
					small: true,
					onPress: () => props.onCopy("Payload", result.payloadText)
				})];
			}
		}), __nsh_hv13);
		const __nsh_hv14 = element("view");
		prop(__nsh_hv14, "style", { gap: 6 });
		const __nsh_hv15 = element("text");
		bindProp(__nsh_hv15, "style", () => t.h2);
		const __nsh_hv16 = text("时间声明");
		append(__nsh_hv15, __nsh_hv16);
		append(__nsh_hv14, __nsh_hv15);
		insert(__nsh_hv14, () => result.claims.length === 0 ? (() => {
			const __nsh_hv17 = element("text");
			bindProp(__nsh_hv17, "style", () => t.meta);
			const __nsh_hv18 = text("Payload 里没有 exp / nbf / iat。");
			append(__nsh_hv17, __nsh_hv18);
			return __nsh_hv17;
		})() : result.claims.map((claim) => component(Row, {
			wrap: true,
			gap: 8,
			get children() {
				return [
					component(Badge, {
						get text() {
							return claim.name;
						},
						get tone() {
							return claim.tone;
						}
					}),
					(() => {
						const __nsh_hv19 = element("text");
						bindProp(__nsh_hv19, "style", () => t.label);
						insert(__nsh_hv19, () => claim.local);
						return __nsh_hv19;
					})(),
					component(Notice, {
						get message() {
							return `${claim.label}：${claim.status}`;
						},
						get tone() {
							return claim.tone;
						}
					})
				];
			}
		})));
		const __nsh_hv20 = element("view");
		prop(__nsh_hv20, "style", { gap: 6 });
		const __nsh_hv21 = element("text");
		bindProp(__nsh_hv21, "style", () => t.h2);
		const __nsh_hv22 = text("签名");
		append(__nsh_hv21, __nsh_hv22);
		const __nsh_hv23 = element("view");
		prop(__nsh_hv23, "selectable", true);
		const __nsh_hv24 = element("text");
		bindProp(__nsh_hv24, "style", () => t.monoDim);
		insert(__nsh_hv24, () => result.signatureSegment || "（空）");
		append(__nsh_hv23, __nsh_hv24);
		append(__nsh_hv20, __nsh_hv21);
		append(__nsh_hv20, __nsh_hv23);
		insert(__nsh_hv20, component(Notice, { message: "仅解码显示，未验证签名，也未检查 alg 是否可信。" }));
		append(__nsh_hv2, __nsh_hv6);
		append(__nsh_hv2, __nsh_hv10);
		append(__nsh_hv2, __nsh_hv14);
		append(__nsh_hv2, __nsh_hv20);
		insert(__nsh_hv2, [component(Row, {
			wrap: true,
			gap: 6,
			get children() {
				return [
					component(Badge, {
						get text() {
							return result.state.text;
						},
						get tone() {
							return result.state.tone;
						},
						dot: true
					}),
					() => result.alg ? (() => {
						const __nsh_hv3 = element("text");
						bindProp(__nsh_hv3, "style", () => t.meta);
						insert(__nsh_hv3, () => `alg: ${result.alg}`);
						return __nsh_hv3;
					})() : null,
					() => result.typ ? (() => {
						const __nsh_hv4 = element("text");
						bindProp(__nsh_hv4, "style", () => t.meta);
						insert(__nsh_hv4, () => `typ: ${result.typ}`);
						return __nsh_hv4;
					})() : null,
					(() => {
						const __nsh_hv5 = element("text");
						bindProp(__nsh_hv5, "style", () => t.meta);
						insert(__nsh_hv5, () => `${result.claims.length} 个时间声明`);
						return __nsh_hv5;
					})()
				];
			}
		}), () => result.warnings.map((warning) => component(Notice, {
			message: warning,
			tone: "warn"
		}))], __nsh_hv6);
		return __nsh_hv2;
	})();
}
function App$1() {
	const input = signal("");
	const result = signal(null);
	const error = signal(null);
	const notice = signal(null);
	function runParse() {
		try {
			const decoded = parseJwt(input());
			result.set(decoded);
			error.set(null);
			notice.set("解析完成；不验证签名。");
		} catch (failure) {
			result.set(null);
			notice.set(null);
			error.set(failure instanceof Error ? failure.message : String(failure));
		}
	}
	async function copyText(label, value) {
		if (!value) return;
		await Clipboard.writeText(value);
		error.set(null);
		notice.set(`已复制 ${label}。`);
	}
	return (() => {
		const __nsh_hv25 = element("view");
		bindProp(__nsh_hv25, "style", () => ({
			flex: 1,
			minHeight: 0,
			backgroundColor: c.bg()
		}));
		const __nsh_hv26 = element("view");
		prop(__nsh_hv26, "style", {
			flex: 1,
			minHeight: 0,
			padding: 16
		});
		insert(__nsh_hv26, component(Row, {
			wrap: true,
			gap: 14,
			align: "stretch",
			style: { flex: 1 },
			get children() {
				return [(() => {
					const __nsh_hv27 = element("view");
					prop(__nsh_hv27, "style", {
						flex: 1,
						flexBasis: 300,
						minWidth: 280,
						minHeight: 0,
						gap: 7
					});
					insert(__nsh_hv27, [component(Row, { get children() {
						return [(() => {
							const __nsh_hv28 = element("text");
							bindProp(__nsh_hv28, "style", () => t.h2);
							const __nsh_hv29 = text("JWT");
							append(__nsh_hv28, __nsh_hv29);
							return __nsh_hv28;
						})(), (() => {
							const __nsh_hv30 = element("text");
							bindProp(__nsh_hv30, "style", () => t.meta);
							insert(__nsh_hv30, () => `${input().length} 字符`);
							return __nsh_hv30;
						})()];
					} }), component(Editor, {
						label: "JWT 输入",
						get value() {
							return input();
						},
						onChange: (value) => {
							input.set(value);
							error.set(null);
							notice.set(null);
						},
						placeholder: "粘贴 JWT，可带 Bearer 前缀或换行"
					})]);
					return __nsh_hv27;
				})(), (() => {
					const __nsh_hv31 = element("view");
					prop(__nsh_hv31, "style", {
						flex: 1,
						flexBasis: 300,
						minWidth: 280,
						minHeight: 0,
						gap: 7
					});
					insert(__nsh_hv31, [component(Row, { get children() {
						return [(() => {
							const __nsh_hv32 = element("text");
							bindProp(__nsh_hv32, "style", () => t.h2);
							const __nsh_hv33 = text("解析结果");
							append(__nsh_hv32, __nsh_hv33);
							return __nsh_hv32;
						})(), (() => {
							const __nsh_hv34 = element("text");
							bindProp(__nsh_hv34, "style", () => t.meta);
							const __nsh_hv35 = text("Header / Payload 按 UTF-8 解码");
							append(__nsh_hv34, __nsh_hv35);
							return __nsh_hv34;
						})()];
					} }), () => result() ? (() => {
						const __nsh_hv36 = element("view");
						bindProp(__nsh_hv36, "style", () => ({
							flex: 1,
							minHeight: 0,
							borderWidth: 1,
							borderColor: c.line(),
							borderRadius: r.control,
							backgroundColor: c.bg(),
							overflow: "hidden"
						}));
						const __nsh_hv37 = element("scroll");
						prop(__nsh_hv37, "style", {
							flex: 1,
							minHeight: 0
						});
						const __nsh_hv38 = element("view");
						prop(__nsh_hv38, "style", { padding: 12 });
						insert(__nsh_hv38, component(ResultView, {
							get result() {
								return result();
							},
							onCopy: (label, value) => void copyText(label, value)
						}));
						append(__nsh_hv37, __nsh_hv38);
						append(__nsh_hv36, __nsh_hv37);
						return __nsh_hv36;
					})() : error() ? component(Empty, {
						title: "无法解析",
						get hint() {
							return error() ?? "";
						}
					}) : component(Empty, {
						title: "等待解析",
						hint: "粘贴 JWT 后点击「解析 JWT」，支持 Header / Payload 含中文。"
					})]);
					return __nsh_hv31;
				})()];
			}
		}));
		const __nsh_hv39 = element("view");
		bindProp(__nsh_hv39, "style", () => ({
			paddingHorizontal: 16,
			paddingVertical: 10,
			borderTopWidth: 1,
			borderTopColor: c.line()
		}));
		insert(__nsh_hv39, component(Row, {
			wrap: true,
			gap: 8,
			style: { justifyContent: "space-between" },
			get children() {
				return [(() => {
					const __nsh_hv40 = element("view");
					prop(__nsh_hv40, "style", {
						flex: 1,
						minWidth: 240
					});
					insert(__nsh_hv40, component(Notice, {
						get message() {
							return error() ?? notice() ?? "JWT 解析只解码 Header / Payload，不验证签名，也未检查 alg 是否可信。";
						},
						get tone() {
							return error() ? "danger" : "neutral";
						}
					}));
					return __nsh_hv40;
				})(), component(Row, {
					gap: 6,
					get children() {
						return [component(Button, {
							label: "填入示例",
							small: true,
							onPress: () => {
								input.set(SAMPLE_TOKEN);
								runParse();
							}
						}), component(Button, {
							label: "解析 JWT",
							tone: "primary",
							onPress: runParse
						})];
					}
				})];
			}
		}));
		append(__nsh_hv25, __nsh_hv26);
		append(__nsh_hv25, __nsh_hv39);
		insert(__nsh_hv25, component(Toolbar, {
			title: "JWT 解析器",
			hint: "Base64URL · UTF-8 · 本机解析，不验签",
			get right() {
				return component(Row, {
					gap: 6,
					get children() {
						return component(Button, {
							label: "清空",
							small: true,
							onPress: () => {
								input.set("");
								result.set(null);
								error.set(null);
								notice.set(null);
							}
						});
					}
				});
			}
		}), __nsh_hv26);
		return __nsh_hv25;
	})();
}

//#endregion
//#region App.tsx
const PAGES = [
	{
		id: "text-codec",
		title: "编码 / 摘要",
		subtitle: "Base64 · Hex · URL · SHA · HMAC",
		render: App$4
	},
	{
		id: "password-crypto",
		title: "AES 加密",
		subtitle: "AES-256-GCM · PBKDF2",
		render: App$3
	},
	{
		id: "sm-crypto",
		title: "国密 SM",
		subtitle: "SM2 · SM3 · SM4",
		render: App$2
	},
	{
		id: "jwt",
		title: "JWT 解析",
		subtitle: "Header · Payload · 时间声明",
		render: App$1
	}
];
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
		const __nsh_hv6 = text("编码摘要 · AES · 国密 SM · JWT · 全部本机计算 · ⌘1 … ⌘4 切换");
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