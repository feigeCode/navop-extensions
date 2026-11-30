// 单一「开发工具」扩展：一个工具入口，多个任务页签；敏感权限由宿主在首次使用时申请。
import { host, mount, Scroll, signal, Text, View } from "nsh";
import { c, r, t } from "@navop/extension-kit/theme";
import TextCodec from "./pages/text-codec/App";
import PasswordCrypto from "./pages/password-crypto/App";
import TextDiff from "./pages/text-diff/App";
import Otp from "./pages/otp/App";
import HostsEditor from "./pages/hosts-editor/App";
import JsonTool from "./pages/json/App";

const PAGES = [
  { id: "json", label: "JSON", component: JsonTool },
  { id: "codec", label: "编码 / 摘要", component: TextCodec },
  { id: "crypto", label: "AES 加密", component: PasswordCrypto },
  { id: "diff", label: "文本对比", component: TextDiff },
  { id: "otp", label: "OTP 验证码", component: Otp },
  { id: "hosts", label: "Hosts", component: HostsEditor },
] as const;
type PageId = typeof PAGES[number]["id"];

export function DevTools() {
  const initial = host.params.route;
  const active = signal<PageId>(PAGES.some((page) => page.id === initial) ? initial as PageId : "json");
  return <View style={{ flex: 1, minHeight: 0, flexDirection: "column", backgroundColor: c.bg() }}>
    <View style={{ flexShrink: 0, borderBottomWidth: 1, borderBottomColor: c.line(), backgroundColor: c.panel() }}>
      <Scroll horizontal style={{ flexShrink: 0 }}>
        <View style={{ flexDirection: "row", paddingHorizontal: 12, gap: 4, height: 42, alignItems: "center" }}>
          {PAGES.map((page) => <View
            role="button"
            accessibilityLabel={`工具页 ${page.label}`}
            accessibilityState={{ selected: active() === page.id }}
            onPress={() => active.set(page.id)}
            hoverStyle={{ backgroundColor: c.hover() }}
            style={{
              height: 30, paddingHorizontal: 12, justifyContent: "center", borderRadius: r.control,
              backgroundColor: active() === page.id ? c.hover() : "transparent",
              borderBottomWidth: active() === page.id ? 2 : 0, borderBottomColor: c.accent(),
            }}>
            <Text style={{ fontSize: 12, fontWeight: active() === page.id ? "600" : "400", color: active() === page.id ? c.text() : c.muted() }}>{page.label}</Text>
          </View>)}
        </View>
      </Scroll>
    </View>
    <View style={{ flex: 1, minHeight: 0 }}>
      {() => {
        const Page = PAGES.find((page) => page.id === active())?.component ?? JsonTool;
        return <Page />;
      }}
    </View>
  </View>;
}

mount(DevTools);
