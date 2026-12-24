import { Picker } from "nsh";

export async function readTextFile(extensions: string[]): Promise<{ name: string; text: string } | null> {
  const picked = await Picker.pickFiles({
    multiple: false,
    filters: [{ name: "支持的文档", extensions }],
  });
  const item = picked[0];
  if (!item) return null;
  const file = item.file;
  if (!file) throw new Error(`${item.name} 超过 10 MB 或无法读取。`);
  if (file.size > 10 * 1024 * 1024) {
    throw new Error(`${file.name} 超过 10 MB，请使用较小的文档。`);
  }
  return { name: file.name, text: await file.text() };
}
