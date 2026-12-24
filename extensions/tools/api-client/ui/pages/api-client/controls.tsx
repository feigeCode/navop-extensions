import { Scroll, Text, View, type ViewStyle } from "nsh";
import { Checkbox, Input, Select } from "nsh/base";
import { Button, Empty, IconButton, Row } from "@navop/extension-kit/ui";
import { c, r, t } from "@navop/extension-kit/theme";
import { keyValue, type KeyValue } from "../../lib/model";

export type SelectOption = { value: string; title: string };

export function Field(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  testID?: string;
  masked?: boolean;
  multiline?: boolean;
  readonly?: boolean;
  style?: ViewStyle;
}) {
  return (
    <View
      style={{
        ...(props.multiline === true ? { minHeight: 100, flex: 1 } : { height: 30 }),
        minWidth: 0,
        paddingHorizontal: 9,
        ...(props.multiline === true ? { paddingVertical: 8 } : {}),
        borderRadius: r.control,
        borderWidth: 1,
        borderColor: c.field(),
        backgroundColor: c.bg(),
        justifyContent: "center",
        ...props.style,
      }}
    >
      <Input
        accessibilityLabel={props.label}
        testID={props.testID ?? props.label}
        value={props.value}
        placeholder={props.placeholder ?? ""}
        masked={props.masked === true}
        multiline={props.multiline === true}
        readonly={props.readonly === true}
        autoCapitalize="none"
        autoCorrect={false}
        onChange={(event: string | { value: string }) => props.onChange(typeof event === "string" ? event : event.value)}
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 12,
          lineHeight: props.multiline === true ? 18 : undefined,
          color: c.text(),
          placeholderColor: c.muted(),
          caretColor: c.text(),
          paddingHorizontal: 0,
          borderWidth: 0,
          backgroundColor: "transparent",
          fontVariant: props.multiline === true ? ["tabular-nums"] : undefined,
        }}
      />
    </View>
  );
}

export function SelectField(props: {
  label: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  color?: string;
  style?: ViewStyle;
}) {
  return (
    <Select
      items={props.options}
      value={props.value}
      accessibilityLabel={props.label}
      onChange={({ value }) => {
        if (value !== null) props.onChange(value);
      }}
      style={{ height: 30, minWidth: 0, ...props.style }}
      popupStyle={{
        backgroundColor: c.panel(),
        borderWidth: 1,
        borderColor: c.line(),
        borderRadius: r.control,
        padding: 4,
      }}
      itemStyle={{ color: c.text(), fontSize: 12, paddingHorizontal: 9, paddingVertical: 6 }}
      trigger={
        <View
          style={{
            height: 28,
            width: "100%",
            minWidth: 0,
            paddingHorizontal: 9,
            borderRadius: r.control,
            borderWidth: 1,
            borderColor: c.field(),
            backgroundColor: c.bg(),
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
          }}
        >
          <Text style={{ ...t.body, numberOfLines: 1, color: props.color ?? c.text(), flex: 1, minWidth: 0 }}>
            {props.options.find((option) => option.value === props.value)?.title ?? props.value}
          </Text>
          <Text style={{ ...t.meta, flexShrink: 0 }}>▾</Text>
        </View>
      }
    />
  );
}

export function KeyValueEditor(props: {
  noun: string;
  rows: KeyValue[];
  onChange: (update: (rows: KeyValue[]) => KeyValue[]) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  hint: string;
  onPickAttachment?: (row: KeyValue) => void;
}) {
  function update(id: string, patch: Partial<KeyValue>): void {
    props.onChange((rows) => rows.map((row) => row.id === id ? { ...row, ...patch } : row));
  }

  return (
    <View style={{ flex: 1, minHeight: 0, paddingHorizontal: 12, paddingTop: 8, gap: 6 }}>
      <Row style={{ flexShrink: 0 }}>
        <Text style={t.meta}>{`${props.rows.length} 项 · ${props.rows.filter((row) => row.enabled).length} 启用`}</Text>
        <View style={{ flex: 1 }} />
        <Button
          label={`添加${props.noun}`}
          small
          onPress={() => props.onChange((rows) => [...rows, keyValue()])}
        />
      </Row>
      <If when={props.rows.length > 0}>
        <Row gap={6} style={{ paddingHorizontal: 4, flexShrink: 0 }}>
          <View style={{ width: 24, flexShrink: 0 }} />
          <Text style={{ ...t.label, flex: 1 }}>KEY</Text>
          <Text style={{ ...t.label, flex: 1.4 }}>VALUE</Text>
          <View style={{ width: 26, flexShrink: 0 }} />
        </Row>
      </If>
      <If
        when={props.rows.length > 0}
        else={<Empty title={`没有${props.noun}`} hint={props.hint} />}
      >
        <Scroll style={{ flex: 1, minHeight: 0 }}>
          <View style={{ gap: 5, paddingBottom: 10 }}>
            <Each of={props.rows} key={(row) => row.id}>
              {(row, index) => (
                <Row gap={6} style={{ flexShrink: 0, paddingHorizontal: 4, paddingVertical: 3, borderRadius: r.control, backgroundColor: index() % 2 === 1 ? c.hover() : "transparent" }}>
                  <Checkbox
                    checked={row().enabled}
                    accessibilityLabel={`启用${props.noun} ${index() + 1}`}
                    onChange={({ checked }) => update(row().id, { enabled: checked })}
                    style={{ width: 24, height: 28, alignItems: "center", justifyContent: "center", flexShrink: 0 }}
                    indicator={
                      <View
                        style={{
                          width: 15,
                          height: 15,
                          borderRadius: 4,
                          borderWidth: 1,
                          borderColor: row().enabled ? c.accent() : c.field(),
                          backgroundColor: row().enabled ? c.accent() : "transparent",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text style={{ fontSize: 10, color: c.accentText() }}>{row().enabled ? "✓" : ""}</Text>
                      </View>
                    }
                  />
                  {props.onPickAttachment ? (
                    <SelectField
                      label={`字段类型 ${index() + 1}`}
                      value={row().fieldType}
                      options={[{ value: "text", title: "文本" }, { value: "file", title: "文件" }]}
                      onChange={(fieldType) => update(row().id, { fieldType: fieldType === "file" ? "file" : "text" })}
                      style={{ width: 66, flexShrink: 0 }}
                    />
                  ) : null}
                  <Field
                    label={`${props.noun}名 ${index() + 1}`}
                    value={row().key}
                    placeholder={props.keyPlaceholder ?? "键"}
                    onChange={(key) => update(row().id, { key })}
                    style={{ flex: 1 }}
                  />
                  {row().fieldType === "file" ? (
                    <View
                      role="button"
                      accessibilityLabel={`选择附件 ${index() + 1}`}
                      onPress={() => props.onPickAttachment?.(row())}
                      style={{ flex: 1.4, height: 30, minWidth: 0, paddingHorizontal: 9, borderRadius: r.control, borderWidth: 1, borderColor: c.field(), backgroundColor: c.bg(), flexDirection: "row", alignItems: "center", gap: 6 }}
                    >
                      <Text style={{ fontSize: 12, color: c.accent(), flexShrink: 0 }}>⇪</Text>
                      <Text style={{ ...t.body, flex: 1, minWidth: 0, numberOfLines: 1, color: row().fileName ? c.text() : c.muted() }}>{row().fileName || "选择文件"}</Text>
                    </View>
                  ) : (
                    <Field
                      label={`${props.noun}值 ${index() + 1}`}
                      value={row().value}
                      placeholder={props.valuePlaceholder ?? "值，支持 {{variable}}"}
                      onChange={(value) => update(row().id, { value })}
                      style={{ flex: 1.4 }}
                    />
                  )}
                  <IconButton glyph="×" label={`删除${props.noun} ${index() + 1}`} onPress={() => props.onChange((rows) => rows.filter((item) => item.id !== row().id))} />
                </Row>
              )}
            </Each>
          </View>
        </Scroll>
      </If>
    </View>
  );
}
