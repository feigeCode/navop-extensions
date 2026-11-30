export type HostLine =
  | { kind: "blank"; raw: string }
  | { kind: "comment"; raw: string }
  | {
      kind: "entry";
      raw: string;
      enabled: boolean;
      ip: string;
      names: string[];
      comment: string;
      touched?: boolean;
    };

export type HostEntry = Extract<HostLine, { kind: "entry" }>;
export type HostDocument = { lines: HostLine[]; eol: "\n" | "\r\n"; trailingNewline: boolean };

export function hostPath(platform: string): string {
  if (platform === "macos" || platform === "darwin" || platform === "linux") return "/etc/hosts";
  if (platform === "windows" || platform === "win32") return "%SYSTEMROOT%\\System32\\drivers\\etc\\hosts";
  throw new Error("Hosts 编辑器仅支持 macOS、Linux 和 Windows 桌面平台。");
}

function validIpv4(ip: string): boolean {
  const parts = ip.split(".");
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function validIpv6(ip: string): boolean {
  if (!/^[0-9a-fA-F:.]+$/.test(ip) || !ip.includes(":")) return false;
  if ((ip.match(/::/g) ?? []).length > 1) return false;
  const halves = ip.split("::");
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const groups = [...left, ...right];
  const last = groups.at(-1);
  let count = groups.length;
  if (last?.includes(".")) {
    if (!validIpv4(last)) return false;
    groups.pop();
    count += 1;
  }
  if (!groups.every((part) => /^[0-9a-fA-F]{1,4}$/.test(part))) return false;
  return halves.length === 2 ? count < 8 : count === 8;
}

export function validIp(ip: string): boolean {
  return validIpv4(ip) || validIpv6(ip);
}

export function validHostname(name: string): boolean {
  if (name.length === 0 || name.length > 253 || name.endsWith(".")) return false;
  return name.split(".").every((label) => {
    if (label.length === 0 || label.length > 63 || label.startsWith("-") || label.endsWith("-")) return false;
    return /^[A-Za-z0-9_-]+$/.test(label);
  });
}

export function isValidHostEntry(ip: string, names: string[]): boolean {
  return validIp(ip) && names.length > 0 && names.every(validHostname);
}

function parseEntry(candidate: string, raw: string, enabled: boolean): HostLine | null {
  const hash = candidate.indexOf("#");
  const body = (hash < 0 ? candidate : candidate.slice(0, hash)).trim();
  const comment = hash < 0 ? "" : candidate.slice(hash).trim();
  const parts = body.split(/\s+/).filter(Boolean);
  if (parts.length < 2 || !validIp(parts[0]) || !parts.slice(1).every(validHostname)) return null;
  return { kind: "entry", raw, enabled, ip: parts[0], names: parts.slice(1), comment };
}

export function parseLine(raw: string): HostLine {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { kind: "blank", raw };
  if (trimmed.startsWith("#")) {
    const disabled = parseEntry(trimmed.replace(/^#+\s*/, ""), raw, false);
    if (disabled) return disabled;
    return { kind: "comment", raw };
  }
  return parseEntry(trimmed, raw, true) ?? { kind: "comment", raw };
}

export function parseHosts(text: string): HostDocument {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const trailingNewline = text.endsWith("\n");
  const lines = text.split(/\r\n|\n/).map(parseLine);
  if (trailingNewline) lines.pop();
  return { lines, eol, trailingNewline };
}

export function composeLine(line: HostLine): string {
  if (line.kind !== "entry") return line.raw;
  if (!line.touched) return line.raw;
  const body = [line.ip, ...line.names].join(" ");
  const comment = line.comment ? ` ${line.comment}` : "";
  return `${line.enabled ? "" : "# "}${body}${comment}`;
}

export function composeHosts(document: HostDocument): string {
  return document.lines.map(composeLine).join(document.eol) + (document.trailingNewline ? document.eol : "");
}

export function toggleEntry(entry: HostEntry): HostEntry {
  return { ...entry, enabled: !entry.enabled, touched: true };
}

export function newEntry(ip: string, names: string[]): HostEntry {
  if (!isValidHostEntry(ip, names)) throw new Error("IP 地址或主机名无效。");
  return { kind: "entry", raw: `${ip} ${names.join(" ")}`, enabled: true, ip, names, comment: "", touched: true };
}
