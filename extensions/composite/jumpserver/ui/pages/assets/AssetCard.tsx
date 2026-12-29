import { reduceMotion, Text, View } from "nsh";
import { ContextMenu, MenuItem } from "nsh/base";
import type { JSX } from "nsh";
import { Badge, Row } from "../../lib/ui";
import { c, r, t } from "../../lib/theme";
import type { Asset } from "../../types";

export const ASSET_CARD_HEIGHT = 72;

function connectivityTone(value?: string): "neutral" | "ok" | "warn" | "danger" {
  const normalized = value?.trim().toLowerCase();
  if (normalized === "ok" || normalized === "online" || normalized === "success" || normalized === "normal") return "ok";
  if (normalized === "failed" || normalized === "error" || normalized === "offline") return "danger";
  if (normalized === "warning" || normalized === "degraded") return "warn";
  return "neutral";
}

/** 与主页连接列表一致的资产卡片：图标位、名称、地址和状态。 */
export default function AssetCard(props: {
  asset: Asset;
  selected: boolean;
  busy: boolean;
  width: number;
  onPress: (asset: Asset) => void;
  onSelect: (asset: Asset) => void;
  onOpen: (asset: Asset) => void;
  onSave: (asset: Asset) => void;
}): JSX.Element {
  return (
    <ContextMenu
      onOpenChange={({ open }) => { if (open) props.onSelect(props.asset); }}
      popupStyle={{ minWidth: 160, padding: 4, borderWidth: 1, borderColor: c.line(), borderRadius: r.control, backgroundColor: c.panel() }}
      trigger={
        <View
      testID={`asset-card-${props.asset.id}`}
      role="button"
      focusable
      accessibilityLabel={`资产 ${props.asset.name} ${props.asset.address}`}
      accessibilityState={{ selected: props.selected, busy: props.busy }}
      onPress={() => props.onPress(props.asset)}
      hoverStyle={{
        backgroundColor: props.selected ? c.hover() : c.sidebarActive(),
        borderColor: props.selected ? c.accent() : c.line(),
      }}
      activeStyle={{ backgroundColor: c.sidebarActive() }}
      focusVisibleStyle={{ borderColor: c.accent() }}
      style={{
        width: props.width,
        height: ASSET_CARD_HEIGHT,
        flexShrink: 0,
        justifyContent: "center",
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderWidth: 1,
        borderRadius: r.card,
        borderColor: props.selected ? c.accent() : c.line(),
        backgroundColor: props.selected ? c.hover() : c.panel(),
        overflow: "hidden",
        cursor: "default",
        transitionProperty: "colors",
        transitionDuration: reduceMotion() ? 0 : 120,
        transitionTimingFunction: "ease-out",
      }}
    >
      <Row gap={10} style={{ width: "100%" }}>
        <View
          style={{
            width: 38,
            height: 38,
            flexShrink: 0,
            alignItems: "center",
            justifyContent: "center",
            borderRadius: r.card,
            backgroundColor: props.selected ? c.sidebarActive() : c.hover(),
          }}
        >
          <Text style={{ ...t.label, color: c.accent() }}>SSH</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
          <Row gap={6} style={{ width: "100%" }}>
            <Text style={{ ...t.row, flex: 1, minWidth: 0, numberOfLines: 1 }}>{props.asset.name}</Text>
            <Badge text={props.busy ? "处理中…" : props.asset.connectivity ?? "未知"} tone={props.busy ? "info" : connectivityTone(props.asset.connectivity)} />
          </Row>
          <Text style={{ ...t.monoDim, numberOfLines: 1 }}>
            {[props.asset.address, props.asset.platform, props.asset.category].filter(Boolean).join(" · ")}
          </Text>
        </View>
      </Row>
        </View>
      }
    >
      <MenuItem onSelect={() => props.onOpen(props.asset)} hoverStyle={{ backgroundColor: c.hover() }} style={{ paddingHorizontal: 10, paddingVertical: 8, borderRadius: r.control }}>
        <Text style={t.body}>打开连接</Text>
      </MenuItem>
      <MenuItem onSelect={() => props.onSave(props.asset)} hoverStyle={{ backgroundColor: c.hover() }} style={{ paddingHorizontal: 10, paddingVertical: 8, borderRadius: r.control }}>
        <Text style={t.body}>保存为连接</Text>
      </MenuItem>
    </ContextMenu>
  );
}
