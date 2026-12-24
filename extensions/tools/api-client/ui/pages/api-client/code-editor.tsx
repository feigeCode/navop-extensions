import { View } from "nsh";
import { Editor } from "nsh/base";
import { c, r } from "@navop/extension-kit/theme";

export function CodeEditor(props: {
  label: string;
  value: string;
  onChange?: (value: string) => void;
  language?: string;
  placeholder?: string;
  readOnly?: boolean;
  softWrap?: boolean;
  fontSize?: number;
  height?: number;
  maxHeight?: number;
}) {
  return (
    <View
      style={{
        flex: 1,
        minHeight: 0,
        ...(props.height === undefined ? {} : { height: props.height }),
        ...(props.maxHeight === undefined ? {} : { maxHeight: props.maxHeight }),
        overflow: "hidden",
        borderRadius: r.control,
        borderWidth: 1,
        borderColor: c.line(),
        backgroundColor: c.bg(),
      }}
    >
      <Editor
        value={props.value}
        language={props.language ?? "json"}
        placeholder={props.placeholder ?? ""}
        readOnly={props.readOnly === true}
        lineNumbers
        softWrap={props.softWrap === true}
        folding
        activeLine={props.readOnly !== true}
        completion={false}
        autoClose={props.readOnly !== true}
        autoIndent={props.readOnly !== true}
        indentGuides
        highlighting
        fontSize={props.fontSize ?? 12}
        lineHeight={19}
        scrollBeyondLastLine={false}
        accessibilityLabel={props.label}
        onChange={({ value }) => props.onChange?.(value)}
        styles={{
          content: { backgroundColor: c.bg(), padding: 8 },
          line: { color: c.text() },
          gutter: { backgroundColor: c.bg(), paddingRight: 8 },
          lineNumber: { color: c.muted(), fontSize: 10 },
          activeLine: { backgroundColor: c.hover() },
        }}
        style={{
          flex: 1,
          minHeight: 0,
          ...(props.height === undefined ? {} : { height: props.height, flexShrink: 0 }),
        }}
      />
    </View>
  );
}
