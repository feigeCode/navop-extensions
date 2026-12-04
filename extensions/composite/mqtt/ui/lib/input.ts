/** nsh Input 的 onChange 在不同宿主上可能传字符串或事件对象。 */
export function inputValue(event: string | { value: string }): string {
  return typeof event === "string" ? event : event.value;
}
