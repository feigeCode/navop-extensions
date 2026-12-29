import { reduceMotion, Text, View } from "nsh";
import type { JSX } from "nsh";
import { Checkbox, Dialog, Input, Radio, RadioGroup } from "nsh/base";
import { Button, Notice, Row } from "../../lib/ui";
import { c, r, t } from "../../lib/theme";
import type { Asset, DraftAction, PermedAccount } from "../../types";

function accountKey(account: PermedAccount): string {
  return account.id ?? (account.virtual ? "manual" : `username:${account.username}`);
}

/** 多账号或手工账号的模态选择框；只保存账号偏好，不保存凭据。 */
export default function AccountDialog(props: {
  action: DraftAction | null;
  asset: Asset | null;
  accounts: PermedAccount[];
  selectedAccountId: string;
  manualUsername: string;
  remember: boolean;
  busy: boolean;
  error: string;
  onSelect: (accountId: string) => void;
  onManualUsername: (username: string) => void;
  onRemember: (remember: boolean) => void;
  onCancel: () => void;
  onConfirm: () => void;
}): JSX.Element {
  return (
    <Dialog
      testID="account-dialog"
      open={props.action !== null}
      animation={reduceMotion() ? "none" : "fade"}
      accessibilityLabel="选择授权账号"
      onOpenChange={({ open }) => { if (!open) props.onCancel(); }}
      style={{ width: 380, maxWidth: "90%", margin: "auto", padding: 16, borderRadius: r.card, borderWidth: 1, borderColor: c.line(), backgroundColor: c.panel() }}
      backdropStyle={{ backgroundColor: c.bg(), opacity: 0.65 }}
    >
      <View testID="account-dialog-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <View style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <Text style={t.h1}>选择授权账号</Text>
          <Text style={t.meta}>
            {props.asset === null ? "选择本次操作使用的账号" : `${props.asset.name} · ${props.action === "save" ? "选择后打开连接表单" : "选择后打开 SSH 连接"}`}
          </Text>
        </View>
        <RadioGroup axis="vertical" accessibilityLabel="授权账号">
          <View style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {props.accounts.map((account) => {
              const key = accountKey(account);
              const label = account.virtual ? "手工输入账号" : `${account.name ?? account.username} (${account.username})`;
              return (
                <Radio
                  checked={props.selectedAccountId === key}
                  disabled={props.busy}
                  accessibilityLabel={`账号 ${label}`}
                  onChange={() => props.onSelect(key)}
                  hoverStyle={{ backgroundColor: c.hover() }}
                  focusVisibleStyle={{ borderColor: c.accent() }}
                  style={{ width: "100%", flexDirection: "row", alignItems: "center", gap: 9, padding: 10, borderWidth: 1, borderRadius: r.control, borderColor: props.selectedAccountId === key ? c.accent() : c.line(), backgroundColor: props.selectedAccountId === key ? c.hover() : c.bg(), cursor: "default" }}
                >
                  <View style={{ width: 12, height: 12, borderRadius: r.pill, borderWidth: 1, borderColor: props.selectedAccountId === key ? c.accent() : c.line(), backgroundColor: props.selectedAccountId === key ? c.accent() : c.bg(), alignItems: "center", justifyContent: "center" }}>
                    <View style={{ width: 4, height: 4, borderRadius: r.pill, backgroundColor: c.accentText(), opacity: props.selectedAccountId === key ? 1 : 0 }} />
                  </View>
                  <Text style={{ ...t.body, flex: 1, minWidth: 0, numberOfLines: 1 }}>{label}</Text>
                </Radio>
              );
            })}
          </View>
        </RadioGroup>
        {props.accounts.find((account) => accountKey(account) === props.selectedAccountId)?.virtual ? (
          <View style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            <Text style={t.label}>手工账号名</Text>
            <Input
              testID="manual-username"
              value={props.manualUsername}
              placeholder="例如 root"
              onChange={(event: string | { value: string }) => props.onManualUsername(typeof event === "string" ? event : event.value)}
              style={{ height: 32, paddingHorizontal: 9, color: c.text(), backgroundColor: c.field(), borderWidth: 1, borderColor: c.line(), borderRadius: r.control }}
            />
          </View>
        ) : null}
        {props.action === "connect" ? (
          <View style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            <Checkbox
              checked={props.remember}
              disabled={props.selectedAccountId === "" || props.busy}
              accessibilityLabel="记住默认打开账号"
              onChange={({ checked }) => props.onRemember(checked)}
              style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 8, opacity: props.selectedAccountId === "" ? 0.45 : 1 }}
              indicatorStyle={{ width: 14, height: 14, borderRadius: r.chip, borderWidth: 1, borderColor: props.remember ? c.accent() : c.line(), backgroundColor: props.remember ? c.accent() : c.bg(), alignItems: "center", justifyContent: "center" }}
              indicator={<View style={{ width: 6, height: 6, borderRadius: 2, backgroundColor: c.accentText(), opacity: props.remember ? 1 : 0 }} />}
            >
              <Text style={t.body}>记住默认打开账号</Text>
            </Checkbox>
            <Text style={t.meta}>后续双击此资产将直接使用该账号；右键打开仍可更改</Text>
          </View>
        ) : null}
        {props.error ? <Notice message={props.error} tone="danger" /> : null}
        <Row gap={8} style={{ justifyContent: "flex-end" }}>
          <Button label="取消" disabled={props.busy} onPress={props.onCancel} />
          <Button label={props.busy ? "处理中…" : props.action === "save" ? "保存为连接" : "连接"} tone="primary" disabled={props.selectedAccountId === "" || props.busy} onPress={props.onConfirm} />
        </Row>
      </View>
    </Dialog>
  );
}
