import { append, bindProp, component, cond, element, insert, prop, setup } from "nsh:rt";
import { Clipboard, Text, View, batch, cleanup, effect, mount, signal, token, untracked } from "nsh";
import { createHmac } from "crypto";
import { Buffer } from "buffer";

//#region \0nsh-app
setup(null, null, null, null, "{\"id\":\"com.navop.tools.otp\",\"name\":\"OTP 验证码\",\"version\":\"0.1.0\",\"build\":1,\"development\":true}");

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
/** 分区标题（列表上方的分组名）。 */
function SectionTitle(props) {
	return component(Row, {
		style: {
			justifyContent: "space-between",
			paddingBottom: 2
		},
		get children() {
			return [component(Row, {
				gap: 8,
				get children() {
					return [(() => {
						const __nsh_hv44 = element("text");
						bindProp(__nsh_hv44, "style", () => t.label);
						insert(__nsh_hv44, () => props.title);
						return __nsh_hv44;
					})(), () => props.hint === void 0 ? null : (() => {
						const __nsh_hv45 = element("text");
						bindProp(__nsh_hv45, "style", () => t.meta);
						insert(__nsh_hv45, () => props.hint);
						return __nsh_hv45;
					})()];
				}
			}), () => props.right];
		}
	});
}
/** 无描边分区：标题 + 内容，详情页用它替代「卡片套卡片」。 */
function Section(props) {
	return (() => {
		const __nsh_hv46 = element("view");
		bindProp(__nsh_hv46, "style", () => ({
			display: "flex",
			flexDirection: "column",
			gap: props.gap ?? 8
		}));
		insert(__nsh_hv46, [cond(() => props.title !== void 0, () => component(SectionTitle, {
			get title() {
				return props.title ?? "";
			},
			get hint() {
				return props.hint;
			},
			get right() {
				return props.right;
			}
		})), () => props.children]);
		return __nsh_hv46;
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
/** 图标按钮：单字形，无描边，hover 出底色。用于刷新/关闭这类高频小操作。 */
function IconButton(props) {
	const danger = props.tone === "danger";
	return (() => {
		const __nsh_hv49 = element("view");
		prop(__nsh_hv49, "role", "button");
		bindProp(__nsh_hv49, "onPress", () => pick(props.disabled ?? false) ? void 0 : props.onPress);
		bindProp(__nsh_hv49, "accessibilityLabel", () => props.label ?? props.glyph);
		bindProp(__nsh_hv49, "hoverStyle", () => ({ backgroundColor: c.hover() }));
		bindProp(__nsh_hv49, "activeStyle", () => ({ backgroundColor: c.sidebarActive() }));
		bindProp(__nsh_hv49, "style", () => ({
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
		const __nsh_hv50 = element("text");
		bindProp(__nsh_hv50, "style", () => ({
			fontSize: 13,
			fontWeight: "500",
			color: danger ? c.danger() : c.text()
		}));
		insert(__nsh_hv50, () => props.glyph);
		append(__nsh_hv49, __nsh_hv50);
		return __nsh_hv49;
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
//#region otp/core.ts
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const HMAC_ALGORITHMS = {
	SHA1: "sha1",
	SHA256: "sha256",
	SHA512: "sha512"
};
function fail(message) {
	throw new Error(message);
}
/** 规范化并解码 Base32。分隔符不计入密钥；padding 若给出就必须完整且只在末尾。 */
function normalizeBase32(source) {
	if (typeof source !== "string") fail("Base32 密钥必须是文本。");
	const compact = source.replace(/[\s-]/g, "").toUpperCase();
	if (compact.length === 0) fail("Base32 密钥不能为空。");
	const firstPadding = compact.indexOf("=");
	const data = firstPadding === -1 ? compact : compact.slice(0, firstPadding);
	const padding = firstPadding === -1 ? "" : compact.slice(firstPadding);
	if (!/^[A-Z2-7]+$/.test(data)) fail("Base32 密钥含非法字符：只允许 A–Z、2–7、空格与连字符。");
	if (!/^={0,6}$/.test(padding)) fail("Base32 padding 不合法。");
	if (firstPadding !== -1 && compact.length % 8 !== 0) fail("Base32 padding 不合法：完整长度必须是 8 的倍数。");
	const remainder = data.length % 8;
	if (!(remainder === 0 || remainder === 2 || remainder === 4 || remainder === 5 || remainder === 7)) fail("Base32 密钥长度不合法。");
	const expectedPadding = [
		0,
		6,
		4,
		3,
		1
	][[
		0,
		2,
		4,
		5,
		7
	].indexOf(remainder)];
	if (firstPadding !== -1 && padding.length !== expectedPadding) fail("Base32 padding 数量不正确。");
	return data;
}
function decodeBase32(source) {
	const data = normalizeBase32(source);
	const output = [];
	let accumulator = 0;
	let bits = 0;
	for (const character of data) {
		accumulator = accumulator * 32 + BASE32_ALPHABET.indexOf(character);
		bits += 5;
		if (bits >= 8) {
			bits -= 8;
			output.push(Math.floor(accumulator / 2 ** bits) % 256);
			accumulator %= 2 ** bits;
		}
	}
	if (accumulator !== 0) fail("Base32 密钥末尾包含非零填充位。");
	return Buffer.from(output);
}
function validateOptions(options) {
	const algorithm = options.algorithm ?? "SHA1";
	const digits = options.digits ?? 6;
	if (!Object.hasOwn(HMAC_ALGORITHMS, algorithm)) fail(`不支持的算法：${String(algorithm)}。`);
	if (digits !== 6 && digits !== 8) fail("OTP 位数只能是 6 或 8。");
	return {
		algorithm,
		digits
	};
}
function validateCounter(counter) {
	if (!Number.isSafeInteger(counter) || counter < 0) fail("counter 必须是 0 到 Number.MAX_SAFE_INTEGER 之间的整数。");
}
function validatePeriod(period) {
	if (!Number.isSafeInteger(period) || period < 1 || period > 86400) fail("period 必须是 1–86400 秒之间的整数。");
}
function validateUnixTime(unixSeconds) {
	if (!Number.isSafeInteger(unixSeconds) || unixSeconds < 0) fail("Unix 时间必须是非负整数秒。");
}
/** RFC 4226 动态截取；counter 按 8 字节大端无符号整数编码。 */
function generateHotp(secret, counter, options = {}) {
	const { algorithm, digits } = validateOptions(options);
	validateCounter(counter);
	const key = decodeBase32(secret);
	const high = Math.floor(counter / 4294967296);
	const low = counter >>> 0;
	const message = Buffer.from([
		Math.floor(high / 16777216) % 256,
		Math.floor(high / 65536) % 256,
		Math.floor(high / 256) % 256,
		high % 256,
		Math.floor(low / 16777216) % 256,
		Math.floor(low / 65536) % 256,
		Math.floor(low / 256) % 256,
		low % 256
	]);
	const digest = createHmac(HMAC_ALGORITHMS[algorithm], key).update(message).digest();
	const offset = digest[digest.length - 1] & 15;
	const binary = (digest[offset] & 127) * 16777216 + digest[offset + 1] * 65536 + digest[offset + 2] * 256 + digest[offset + 3];
	return String(binary % 10 ** digits).padStart(digits, "0");
}
function totpCounter(unixSeconds, period = 30) {
	validateUnixTime(unixSeconds);
	validatePeriod(period);
	return Math.floor(unixSeconds / period);
}
function generateTotp(secret, unixSeconds, options = {}) {
	return generateHotp(secret, totpCounter(unixSeconds, options.period ?? 30), options);
}
function remainingSeconds(unixSeconds, period = 30) {
	validateUnixTime(unixSeconds);
	validatePeriod(period);
	return period - unixSeconds % period;
}
function formatOtp(code) {
	const midpoint = Math.ceil(code.length / 2);
	return `${code.slice(0, midpoint)} ${code.slice(midpoint)}`;
}
function parseDigits(value) {
	const digits = value === null ? 6 : Number(value);
	if (digits !== 6 && digits !== 8) fail("otpauth digits 只能是 6 或 8。");
	return digits;
}
function parsePeriod(value) {
	const period = value === null ? 30 : Number(value);
	validatePeriod(period);
	return period;
}
/** 解析常见 otpauth URI，并立即校验密钥，避免把错误留到生成时。 */
function parseOtpauthUri(source) {
	const url = new URL(source);
	if (url.protocol !== "otpauth:") fail("URI 必须使用 otpauth://。");
	const type = url.hostname.toLowerCase();
	if (type !== "hotp" && type !== "totp") fail("otpauth 类型只能是 hotp 或 totp。");
	const label = decodeURIComponent(url.pathname.replace(/^\//, ""));
	const rawSecret = url.searchParams.get("secret");
	if (rawSecret === null) fail("otpauth URI 缺少 secret。");
	const secret = normalizeBase32(rawSecret);
	const algorithm = (url.searchParams.get("algorithm") ?? "SHA1").toUpperCase();
	validateOptions({ algorithm });
	const digits = parseDigits(url.searchParams.get("digits"));
	const base = {
		type,
		label,
		issuer: url.searchParams.get("issuer"),
		secret,
		algorithm,
		digits
	};
	if (type === "totp") return {
		...base,
		type,
		period: parsePeriod(url.searchParams.get("period"))
	};
	const rawCounter = url.searchParams.get("counter");
	if (rawCounter === null) fail("otpauth HOTP URI 缺少 counter。");
	const counter = Number(rawCounter);
	validateCounter(counter);
	return {
		...base,
		type,
		counter
	};
}

//#endregion
//#region otp/App.tsx
const MODES = [{
	value: "totp",
	label: "TOTP"
}, {
	value: "hotp",
	label: "HOTP"
}];
const ALGORITHMS = [
	{
		value: "SHA1",
		label: "SHA-1"
	},
	{
		value: "SHA256",
		label: "SHA-256"
	},
	{
		value: "SHA512",
		label: "SHA-512"
	}
];
const DIGITS = [{
	value: "6",
	label: "6 位"
}, {
	value: "8",
	label: "8 位"
}];
const TIME_SOURCES = [{
	value: "now",
	label: "当前时间"
}, {
	value: "explicit",
	label: "指定时间"
}];
const unixNow = () => Math.floor(Date.now() / 1e3);
const algorithmLabel = (algorithm) => ALGORITHMS.find((item) => item.value === algorithm)?.label ?? algorithm;
function Field(props) {
	return component(View, {
		get style() {
			return {
				flex: props.flex,
				minWidth: props.minWidth ?? 140,
				height: 32,
				paddingHorizontal: 10,
				borderRadius: r.control,
				borderWidth: 1,
				borderColor: c.field(),
				backgroundColor: c.bg()
			};
		},
		get children() {
			return (() => {
				const __nsh_hv0 = element("input");
				bindProp(__nsh_hv0, "value", () => props.value);
				bindProp(__nsh_hv0, "placeholder", () => props.placeholder);
				bindProp(__nsh_hv0, "accessibilityLabel", () => props.label);
				bindProp(__nsh_hv0, "masked", () => props.masked ?? false);
				prop(__nsh_hv0, "autoCapitalize", "none");
				prop(__nsh_hv0, "autoCorrect", false);
				prop(__nsh_hv0, "autoComplete", "off");
				prop(__nsh_hv0, "onChange", (event) => props.onChange(typeof event === "string" ? event : event.value));
				bindProp(__nsh_hv0, "style", () => ({
					flex: 1,
					fontSize: 12.5,
					paddingHorizontal: 0,
					borderWidth: 0,
					backgroundColor: "transparent",
					color: c.text(),
					placeholderColor: c.muted(),
					fontVariant: props.mono === true ? ["tabular-nums"] : void 0
				}));
				return __nsh_hv0;
			})();
		}
	});
}
function OtpWorkbench() {
	const secret = signal("");
	const showSecret = signal(false);
	const mode = signal("totp");
	const algorithm = signal("SHA1");
	const digits = signal(6);
	const period = signal("30");
	const counter = signal("0");
	const timeSource = signal("now");
	const explicitTime = signal("");
	const now = signal(unixNow());
	const result = signal(null);
	const error = signal(null);
	const notice = signal(null);
	const importOpen = signal(false);
	const otpauthUri = signal("");
	const accountLabel = signal("");
	effect(() => {
		if (mode() !== "totp" || timeSource() !== "now") return;
		const timer = setInterval(() => {
			const current = unixNow();
			now.set(current);
			const existing = untracked(result);
			if (existing !== null && totpCounter(current, existing.period) !== existing.counter) generateAt(current);
		}, 1e3);
		cleanup(() => clearInterval(timer));
	});
	effect(() => {
		const secretValue = secret();
		const modeValue = mode();
		const algorithmValue = algorithm();
		const digitsValue = digits();
		const periodValue = period();
		const counterValue = counter();
		const sourceValue = timeSource();
		const explicitValue = explicitTime();
		const timestamp = modeValue === "totp" && sourceValue === "explicit" ? Number(explicitValue) : now();
		untracked(() => {
			if (secretValue.trim().length === 0) {
				result.set(null);
				error.set(null);
				return;
			}
			try {
				if (modeValue === "hotp") {
					const value = Number(counterValue);
					result.set({
						code: generateHotp(secretValue, value, {
							algorithm: algorithmValue,
							digits: digitsValue
						}),
						type: "hotp",
						algorithm: algorithmValue,
						digits: digitsValue,
						period: 30,
						counter: value,
						unixSeconds: null
					});
				} else {
					const value = Number(periodValue);
					result.set({
						code: generateTotp(secretValue, timestamp, {
							algorithm: algorithmValue,
							digits: digitsValue,
							period: value
						}),
						type: "totp",
						algorithm: algorithmValue,
						digits: digitsValue,
						period: value,
						counter: totpCounter(timestamp, value),
						unixSeconds: timestamp
					});
				}
				error.set(null);
			} catch (failure) {
				result.set(null);
				error.set(errorMessage(failure));
			}
		});
	});
	function generateAt(timestamp) {
		try {
			const options = {
				algorithm: algorithm(),
				digits: digits()
			};
			if (mode() === "hotp") {
				const value = Number(counter());
				const code = generateHotp(secret(), value, options);
				result.set({
					code,
					type: "hotp",
					...options,
					period: 30,
					counter: value,
					unixSeconds: null
				});
			} else {
				const value = Number(period());
				const code = generateTotp(secret(), timestamp, {
					...options,
					period: value
				});
				result.set({
					code,
					type: "totp",
					...options,
					period: value,
					counter: totpCounter(timestamp, value),
					unixSeconds: timestamp
				});
			}
			error.set(null);
		} catch (failure) {
			result.set(null);
			error.set(errorMessage(failure));
		}
	}
	function importUri() {
		try {
			const parsed = parseOtpauthUri(otpauthUri().trim());
			batch(() => {
				mode.set(parsed.type);
				secret.set(parsed.secret);
				algorithm.set(parsed.algorithm);
				digits.set(parsed.digits);
				period.set(String(parsed.period ?? 30));
				counter.set(String(parsed.counter ?? 0));
				timeSource.set("now");
				accountLabel.set(parsed.label);
				now.set(unixNow());
				importOpen.set(false);
				otpauthUri.set("");
				error.set(null);
				notice.set(`已导入${parsed.issuer ? ` ${parsed.issuer}` : ""}的 ${parsed.type.toUpperCase()} 参数。`);
			});
		} catch (failure) {
			error.set(`otpauth 导入失败：${errorMessage(failure)}`);
		}
	}
	function incrementCounter() {
		const current = Number(counter());
		if (!Number.isSafeInteger(current) || current < 0 || current >= Number.MAX_SAFE_INTEGER) {
			result.set(null);
			error.set("counter 必须是 0 到 Number.MAX_SAFE_INTEGER 之间的整数，且已到最后可用值。");
			return;
		}
		counter.set(String(current + 1));
	}
	async function copy() {
		const current = result();
		if (current === null) return;
		try {
			await Clipboard.writeText(current.code);
			notice.set("已复制验证码。");
		} catch (failure) {
			notice.set(`复制失败：${errorMessage(failure)}`);
		}
	}
	function clear() {
		batch(() => {
			secret.set("");
			showSecret.set(false);
			mode.set("totp");
			algorithm.set("SHA1");
			digits.set(6);
			period.set("30");
			counter.set("0");
			timeSource.set("now");
			explicitTime.set("");
			accountLabel.set("");
			importOpen.set(false);
			otpauthUri.set("");
			result.set(null);
			error.set(null);
			notice.set(null);
		});
	}
	function settingsPane() {
		return (() => {
			const __nsh_hv1 = element("scroll");
			prop(__nsh_hv1, "style", {
				flex: 1,
				minHeight: 0
			});
			insert(__nsh_hv1, component(View, {
				style: {
					display: "flex",
					flexDirection: "column",
					gap: 20,
					padding: 16
				},
				get children() {
					return [
						component(Section, {
							title: "01  凭据",
							hint: "Base32 · 不保存",
							get children() {
								return [
									component(Row, {
										gap: 6,
										align: "center",
										get children() {
											return [(() => {
												const __nsh_hv2 = element("input");
												bindProp(__nsh_hv2, "value", () => secret());
												prop(__nsh_hv2, "placeholder", "Base32 密钥，例如 GEZDGNBV…");
												prop(__nsh_hv2, "testID", "Base32 密钥");
												prop(__nsh_hv2, "accessibilityLabel", "Base32 密钥");
												bindProp(__nsh_hv2, "masked", () => !showSecret());
												prop(__nsh_hv2, "autoCapitalize", "none");
												prop(__nsh_hv2, "autoCorrect", false);
												prop(__nsh_hv2, "autoComplete", "off");
												prop(__nsh_hv2, "onChange", (event) => {
													secret.set(typeof event === "string" ? event : event.value);
													notice.set(null);
												});
												bindProp(__nsh_hv2, "style", () => ({
													flex: 1,
													fontSize: 12.5,
													paddingHorizontal: 0,
													borderWidth: 0,
													backgroundColor: "transparent",
													color: c.text(),
													placeholderColor: c.muted(),
													fontVariant: ["tabular-nums"]
												}));
												return __nsh_hv2;
											})(), component(IconButton, {
												get glyph() {
													return showSecret() ? "◉" : "○";
												},
												get label() {
													return showSecret() ? "隐藏密钥" : "显示密钥";
												},
												onPress: () => showSecret.set(!showSecret()),
												size: 30
											})];
										}
									}),
									component(Row, {
										gap: 8,
										align: "center",
										style: { justifyContent: "space-between" },
										get children() {
											return [component(Text, {
												get style() {
													return {
														...t.meta,
														flex: 1,
														minWidth: 0,
														numberOfLines: 2
													};
												},
												get children() {
													return "支持小写、空格、连字符与可省略的 padding。";
												}
											}), component(Button, {
												get label() {
													return importOpen() ? "取消导入" : "导入 otpauth";
												},
												small: true,
												onPress: () => {
													importOpen.set(!importOpen());
													error.set(null);
												}
											})];
										}
									}),
									() => importOpen() ? component(View, {
										get style() {
											return {
												display: "flex",
												flexDirection: "column",
												gap: 8,
												paddingTop: 10,
												borderTopWidth: 1,
												borderTopColor: c.line()
											};
										},
										get children() {
											return [
												component(Text, {
													get style() {
														return t.label;
													},
													get children() {
														return "OTPAUTH URI";
													}
												}),
												component(Field, {
													get value() {
														return otpauthUri();
													},
													get onChange() {
														return otpauthUri.set;
													},
													label: "otpauth URI",
													placeholder: "otpauth://totp/issuer:account?secret=…",
													flex: 1,
													minWidth: 0
												}),
												component(Row, {
													gap: 8,
													align: "center",
													style: { justifyContent: "space-between" },
													get children() {
														return [component(Text, {
															get style() {
																return {
																	...t.meta,
																	flex: 1,
																	minWidth: 0,
																	numberOfLines: 2
																};
															},
															get children() {
																return "导入类型、算法、位数及周期或 counter；URI 也不会保存。";
															}
														}), component(Button, {
															label: "导入并生成",
															small: true,
															tone: "primary",
															onPress: importUri
														})];
													}
												})
											];
										}
									}) : null,
									() => accountLabel().length === 0 ? null : component(Row, {
										gap: 6,
										align: "center",
										get children() {
											return [component(Badge, {
												text: "当前账号",
												tone: "info"
											}), component(View, {
												selectable: true,
												style: {
													flex: 1,
													minWidth: 0
												},
												get children() {
													return component(Text, {
														get style() {
															return {
																...t.body,
																numberOfLines: 1
															};
														},
														get children() {
															return accountLabel();
														}
													});
												}
											})];
										}
									})
								];
							}
						}),
						component(View, { get style() {
							return {
								height: 1,
								backgroundColor: c.line()
							};
						} }),
						component(Section, {
							title: "02  生成参数",
							hint: "修改后立即重新计算",
							get children() {
								return [component(View, {
									style: {
										display: "flex",
										flexDirection: "column",
										gap: 5
									},
									get children() {
										return [
											component(Text, {
												get style() {
													return t.label;
												},
												get children() {
													return "标准";
												}
											}),
											component(Segmented, {
												options: MODES,
												get value() {
													return mode();
												},
												get onChange() {
													return mode.set;
												}
											}),
											component(Text, {
												get style() {
													return t.meta;
												},
												get children() {
													return mode() === "totp" ? "RFC 6238 · 按时间周期生成" : "RFC 4226 · 按计数器生成";
												}
											})
										];
									}
								}), component(Row, {
									wrap: true,
									gap: 12,
									align: "flex-start",
									get children() {
										return [component(View, {
											style: {
												display: "flex",
												flexDirection: "column",
												gap: 5
											},
											get children() {
												return [component(Text, {
													get style() {
														return t.label;
													},
													get children() {
														return "HMAC 算法";
													}
												}), component(Segmented, {
													options: ALGORITHMS,
													get value() {
														return algorithm();
													},
													get onChange() {
														return algorithm.set;
													}
												})];
											}
										}), component(View, {
											style: {
												display: "flex",
												flexDirection: "column",
												gap: 5
											},
											get children() {
												return [component(Text, {
													get style() {
														return t.label;
													},
													get children() {
														return "验证码长度";
													}
												}), component(Segmented, {
													options: DIGITS,
													get value() {
														return String(digits());
													},
													onChange: (value) => digits.set(Number(value))
												})];
											}
										})];
									}
								})];
							}
						}),
						component(View, { get style() {
							return {
								height: 1,
								backgroundColor: c.line()
							};
						} }),
						component(Section, {
							get title() {
								return mode() === "totp" ? "03  时间基准" : "03  计数器";
							},
							get hint() {
								return mode() === "totp" ? "Unix 秒" : "与服务端保持同步";
							},
							get children() {
								return mode() === "totp" ? component(View, {
									style: {
										display: "flex",
										flexDirection: "column",
										gap: 10
									},
									get children() {
										return [
											component(Segmented, {
												options: TIME_SOURCES,
												get value() {
													return timeSource();
												},
												get onChange() {
													return timeSource.set;
												}
											}),
											component(Row, {
												wrap: true,
												gap: 8,
												align: "center",
												get children() {
													return [component(View, {
														style: {
															flex: 1,
															minWidth: 110,
															display: "flex",
															flexDirection: "column",
															gap: 5
														},
														get children() {
															return [component(Text, {
																get style() {
																	return t.label;
																},
																get children() {
																	return "周期（秒）";
																}
															}), component(Field, {
																get value() {
																	return period();
																},
																get onChange() {
																	return period.set;
																},
																label: "TOTP 周期",
																placeholder: "周期（1–86400 秒）",
																mono: true,
																flex: 1,
																minWidth: 110
															})];
														}
													}), () => timeSource() === "explicit" ? component(View, {
														style: {
															flex: 1,
															minWidth: 130,
															display: "flex",
															flexDirection: "column",
															gap: 5
														},
														get children() {
															return [component(Text, {
																get style() {
																	return t.label;
																},
																get children() {
																	return "指定 Unix 时间";
																}
															}), component(Field, {
																get value() {
																	return explicitTime();
																},
																get onChange() {
																	return explicitTime.set;
																},
																label: "指定 Unix 时间",
																placeholder: "Unix 秒，例如 59",
																mono: true,
																flex: 1,
																minWidth: 130
															})];
														}
													}) : null];
												}
											}),
											component(Text, {
												get style() {
													return t.meta;
												},
												get children() {
													return timeSource() === "now" ? "使用本机时间，每秒更新倒计时，跨周期自动刷新。" : "固定非负整数 Unix 秒，便于复现 RFC 测试向量。";
												}
											})
										];
									}
								}) : component(View, {
									style: {
										display: "flex",
										flexDirection: "column",
										gap: 8
									},
									get children() {
										return [component(Row, {
											gap: 8,
											align: "center",
											get children() {
												return [component(Field, {
													get value() {
														return counter();
													},
													get onChange() {
														return counter.set;
													},
													label: "HOTP counter",
													placeholder: "计数器 counter",
													mono: true,
													flex: 1,
													minWidth: 0
												}), component(Button, {
													label: "counter +1",
													small: true,
													onPress: incrementCounter
												})];
											}
										}), component(Text, {
											get style() {
												return t.meta;
											},
											get children() {
												return "递增后立即生成新验证码，不会自动改写服务端计数器。";
											}
										})];
									}
								});
							}
						})
					];
				}
			}));
			return __nsh_hv1;
		})();
	}
	function codePane() {
		const current = result();
		if (current === null) return component(View, {
			style: {
				flex: 1,
				alignItems: "center",
				justifyContent: "center",
				padding: 28,
				gap: 10
			},
			get children() {
				return [
					component(Badge, { text: "等待有效参数" }),
					component(Text, {
						get style() {
							return {
								...t.h1,
								fontSize: 16
							};
						},
						get children() {
							return "输入密钥，即刻生成";
						}
					}),
					component(Text, {
						get style() {
							return {
								...t.meta,
								textAlign: "center",
								maxWidth: 300,
								numberOfLines: 3
							};
						},
						get children() {
							return "可手动填写 Base32 密钥，或导入 otpauth URI。所有计算仅在这台设备上进行。";
						}
					})
				];
			}
		});
		const timestamp = current.type === "totp" && timeSource() === "now" ? now() : current.unixSeconds;
		const remaining = timestamp === null ? null : remainingSeconds(timestamp, current.period);
		return (() => {
			const __nsh_hv3 = element("scroll");
			prop(__nsh_hv3, "style", {
				flex: 1,
				minHeight: 0
			});
			insert(__nsh_hv3, component(View, {
				style: {
					flex: 1,
					minHeight: 360,
					alignItems: "center",
					justifyContent: "center",
					paddingHorizontal: 28,
					paddingVertical: 32,
					gap: 20
				},
				get children() {
					return [
						component(Row, {
							gap: 8,
							align: "center",
							get children() {
								return [
									component(Badge, {
										get text() {
											return current.type.toUpperCase();
										},
										tone: "ok",
										dot: true
									}),
									component(Badge, {
										get text() {
											return algorithmLabel(current.algorithm);
										},
										tone: "info"
									}),
									component(Badge, { get text() {
										return `${current.digits} 位`;
									} }),
									() => current.type === "totp" ? component(Badge, { get text() {
										return `${current.period} 秒`;
									} }) : component(Badge, { get text() {
										return `counter = ${current.counter}`;
									} })
								];
							}
						}),
						component(View, {
							selectable: true,
							testID: "OTP 验证码",
							style: { paddingVertical: 10 },
							get children() {
								return component(Text, {
									get style() {
										return {
											...t.mono,
											fontSize: current.digits === 8 ? 42 : 48,
											lineHeight: current.digits === 8 ? 54 : 60,
											fontWeight: "600",
											letterSpacing: 3,
											textAlign: "center"
										};
									},
									get children() {
										return formatOtp(current.code);
									}
								});
							}
						}),
						component(View, {
							selectable: true,
							get children() {
								return component(Text, {
									get style() {
										return t.monoDim;
									},
									get children() {
										return current.code;
									}
								});
							}
						}),
						component(Button, {
							label: "复制验证码",
							tone: "primary",
							onPress: () => void copy()
						}),
						() => remaining === null ? component(View, {
							get style() {
								return {
									width: "100%",
									maxWidth: 360,
									gap: 8,
									paddingTop: 12,
									borderTopWidth: 1,
									borderTopColor: c.line()
								};
							},
							get children() {
								return [component(Row, {
									style: { justifyContent: "space-between" },
									get children() {
										return [component(Text, {
											get style() {
												return t.label;
											},
											get children() {
												return "HOTP COUNTER";
											}
										}), component(Text, {
											get style() {
												return {
													...t.mono,
													fontSize: 15
												};
											},
											get children() {
												return String(current.counter);
											}
										})];
									}
								}), component(Text, {
									get style() {
										return {
											...t.meta,
											textAlign: "center"
										};
									},
									get children() {
										return "此验证码不随时间变化；递增 counter 可生成下一组。";
									}
								})];
							}
						}) : component(View, {
							style: {
								width: "100%",
								maxWidth: 360,
								display: "flex",
								flexDirection: "column",
								gap: 9
							},
							get children() {
								return [
									component(Meter, {
										ratio: () => remaining / current.period,
										get label() {
											return timeSource() === "now" ? "当前周期" : "指定时间点";
										},
										caption: `剩余 ${remaining} 秒`,
										tone: () => remaining <= 5 ? "warn" : "info"
									}),
									component(Row, {
										style: { justifyContent: "space-between" },
										get children() {
											return [component(Text, {
												get style() {
													return t.meta;
												},
												get children() {
													return `Unix 时间：${timestamp ?? 0} 秒`;
												}
											}), component(Text, {
												get style() {
													return t.meta;
												},
												get children() {
													return `counter ${current.counter}`;
												}
											})];
										}
									}),
									component(Text, {
										get style() {
											return {
												...t.meta,
												textAlign: "center"
											};
										},
										get children() {
											return timeSource() === "now" ? "周期结束将自动刷新；复制内容不含分组空格。" : "指定时间结果保持固定，不会自动换码。";
										}
									})
								];
							}
						})
					];
				}
			}));
			return __nsh_hv3;
		})();
	}
	return component(View, {
		get style() {
			return {
				flex: 1,
				minHeight: 0,
				display: "flex",
				flexDirection: "column",
				backgroundColor: c.bg()
			};
		},
		get children() {
			return [
				component(Toolbar, {
					title: "OTP 一次性验证码",
					hint: "RFC 4226 / RFC 6238",
					get right() {
						return component(Row, {
							gap: 6,
							align: "center",
							get children() {
								return [component(Badge, {
									text: "本地计算 · 不保存密钥",
									tone: "ok"
								}), component(Button, {
									label: "清空",
									small: true,
									onPress: clear
								})];
							}
						});
					}
				}),
				component(View, {
					style: {
						flex: 1,
						minHeight: 0,
						display: "flex",
						flexDirection: "row"
					},
					get children() {
						return [component(View, {
							get style() {
								return {
									width: 430,
									flexShrink: 0,
									minHeight: 0,
									borderRightWidth: 1,
									borderRightColor: c.line(),
									backgroundColor: c.panel()
								};
							},
							get children() {
								return () => settingsPane();
							}
						}), component(View, {
							get style() {
								return {
									flex: 1,
									minWidth: 360,
									minHeight: 0,
									display: "flex",
									flexDirection: "column",
									backgroundColor: c.bg()
								};
							},
							get children() {
								return () => codePane();
							}
						})];
					}
				}),
				() => error() === null && notice() === null ? null : component(View, {
					get style() {
						return {
							flexShrink: 0,
							paddingHorizontal: 16,
							paddingVertical: 9,
							borderTopWidth: 1,
							borderTopColor: c.line(),
							backgroundColor: c.panel()
						};
					},
					get children() {
						return () => error() !== null ? component(Notice, {
							get message() {
								return error() ?? "";
							},
							tone: "danger"
						}) : component(Notice, {
							get message() {
								return notice() ?? "";
							},
							tone: "ok"
						});
					}
				}),
				component(View, {
					get style() {
						return {
							paddingHorizontal: 16,
							paddingVertical: 7,
							borderTopWidth: 1,
							borderTopColor: c.line()
						};
					},
					get children() {
						return component(Text, {
							get style() {
								return {
									...t.meta,
									fontSize: 10.5,
									textAlign: "center",
									numberOfLines: 1
								};
							},
							get children() {
								return "安全提示：密钥仅在本机使用，请勿上传或分享。";
							}
						});
					}
				})
			];
		}
	});
}

//#endregion
//#region App.tsx
mount(OtpWorkbench);

//#endregion