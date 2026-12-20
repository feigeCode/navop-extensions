import { Picker } from "nsh";

export async function readTextFile(extensions: string[]): Promise<{ name: string; text: string } | null> {
  const picked = await Picker.pickFiles({
    multiple: false,
    filters: [{ name: "支持的文档", extensions }],
  });
  const item = picked[0];
  if (!item) return null;
  if (item.file.size > 10 * 1024 * 1024) {
    throw new Error(`${item.file.name} 超过 10 MB，请使用较小的文档。`);
  }
  return { name: item.file.name, text: await item.file.text() };
}
