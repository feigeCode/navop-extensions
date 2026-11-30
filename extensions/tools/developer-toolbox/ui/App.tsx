import { host, mount, signal, Text, View } from "nsh";
import { c, t } from "@navop/extension-kit/theme";
import TextCodec from "./pages/text-codec/App";
import PasswordCrypto from "./pages/password-crypto/App";
import Otp from "./pages/otp/App";

const PAGES = [
  { id: "text-codec", title: "编码 / 摘要", subtitle: "Base64 · Hex · URL · SHA · HMAC", render: TextCodec },
  { id: "password-crypto", title: "AES 加密", subtitle: "AES-256-GCM · PBKDF2", render: PasswordCrypto },
  { id: "otp", title: "OTP 验证码", subtitle: "TOTP · HOTP · RFC 6238/4226", render: Otp },
] as const;
type PageId = typeof PAGES[number]["id"];
const route = host.params.route as string | undefined;
const initial = PAGES.find((page) => page.id === route)?.id ?? "text-codec";
let activePageSetter: (id: PageId) => void = () => {};

function App() {
  const active = signal<PageId>(initial);
  const index = () => Math.max(0, PAGES.findIndex((page) => page.id === active()));
  const current = () => PAGES[index()];
  const select = (id: PageId) => active.set(id);
  activePageSetter = select;
  return <View style={{ flex: 1, minHeight: 0, backgroundColor: c.bg() }}>
    <View style={{ paddingHorizontal: 14, paddingTop: 12, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: c.line(), gap: 9 }}>
      <View style={{ gap: 2 }}>
        <Text style={{ ...t.h1, fontSize: 16 }}>开发者工具箱</Text>
        <Text style={t.meta}>所有计算均在本机完成 · ⌘1 … ⌘3 切换</Text>
      </View>
      <View style={{ display: "flex", flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
        {PAGES.map((page, number) => <View
          accessibilityLabel={`工具页 ${page.title}`}
          role="button"
          accessibilityState={{ selected: active() === page.id }}
          style={{ paddingHorizontal: 10, paddingVertical: 7, gap: 1, borderRadius: 7,
            borderWidth: 1, borderColor: active() === page.id ? c.accent() : c.line(),
            backgroundColor: active() === page.id ? c.hover() : c.bg() }}
          onPress={() => select(page.id)}>
          <Text style={{ ...t.label, fontWeight: 600, color: active() === page.id ? c.accent() : c.text() }}>{`${number + 1}. ${page.title}`}</Text>
          <Text style={{ ...t.meta, fontSize: 10 }}>{page.subtitle}</Text>
        </View>)}
      </View>
    </View>
    <View style={{ flex: 1, minHeight: 0 }}>{current().render()}</View>
  </View>;
}
host.on("navop.event", (payload) => {
  if (!payload || typeof payload !== "object") return;
  const event = payload as { type?: string; payload?: { key?: string; modifiers?: string[] } };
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
