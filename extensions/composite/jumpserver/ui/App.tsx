import { mount, View } from "nsh";
import type { JSX } from "nsh";
import { Empty } from "./lib/ui";
import { params } from "./lib/navop";
import AssetsPage from "./pages/assets/App";

const ROUTES: Record<string, () => JSX.Element> = { assets: AssetsPage };

function JumpServerApp(): JSX.Element {
  if (params.connection == null) {
    return (
      <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
        <Empty title="请先打开一个 JumpServer 服务连接" hint="授权资产列表需要通过已保存的 JumpServer 服务连接打开。" />
      </View>
    );
  }
  const Page = ROUTES[params.route ?? "assets"] ?? AssetsPage;
  return (
    <View style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" }}>
      <Page />
    </View>
  );
}

mount(JumpServerApp);
