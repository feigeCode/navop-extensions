import { nativeComponent, View } from "nsh";
import { c, t } from "@navop/extension-kit/theme";

/** 编辑器、语法高亮、自动解析和树折叠均由宿主 json_view 提供。 */
const Json = nativeComponent("navop.json", { props: [] });

export default function JsonTool() {
  return <View style={{ flex: 1, minHeight: 0, backgroundColor: c.bg() }}><Json /></View>;
}
