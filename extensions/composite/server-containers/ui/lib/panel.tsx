// 面板共用的状态区：面板只服务打开它的那台终端，没有连接切换。
import { Text, View } from "nsh";
import { Button, Empty, Row } from "./ui";
import { c, t } from "./theme";

export function NoTarget(props: { onRetry: () => void; hint: string }) {
  return (
    <Empty
      title="当前连接不可用"
      hint={props.hint}
      action={<Button label="重试" small onPress={props.onRetry} />}
    />
  );
}

export function PanelFooter(props: { left: string; right: string }) {
  return (
    <Row
      style={{
        paddingHorizontal: 12,
        paddingVertical: 6,
        flexShrink: 0,
        justifyContent: "space-between",
        borderTopWidth: 1,
        borderTopColor: c.line(),
      }}
    >
      <Text style={t.meta}>{props.left}</Text>
      <Text style={t.meta}>{props.right}</Text>
    </Row>
  );
}

/** 面板根容器：统一背景与纵向布局边界。 */
export function PanelBody(props: { children: unknown }) {
  return (
    <View
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        flexDirection: "column",
        backgroundColor: c.bg(),
      }}
    >
      {props.children as never}
    </View>
  );
}
