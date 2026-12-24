export const HTTP_METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

export const BODY_TYPES = ["none", "raw", "urlencoded", "form-data"] as const;
export type BodyType = (typeof BODY_TYPES)[number];

export const RAW_LANGUAGES = ["json", "xml", "text", "html", "javascript"] as const;
export type RawLanguage = (typeof RAW_LANGUAGES)[number];

export const AUTH_TYPES = ["none", "bearer", "basic", "api-key"] as const;
export type AuthType = (typeof AUTH_TYPES)[number];

export type KeyValue = {
  id: string;
  key: string;
  value: string;
  enabled: boolean;
  fieldType: "text" | "file";
  fileName: string;
  fileSize: number;
};

export type AuthConfig = {
  type: AuthType;
  token: string;
  username: string;
  password: string;
  key: string;
  value: string;
  addTo: "header" | "query";
};

export type RequestDraft = {
  name: string;
  method: HttpMethod;
  url: string;
  params: KeyValue[];
  headers: KeyValue[];
  bodyType: BodyType;
  rawLanguage: RawLanguage;
  rawBody: string;
  bodyRows: KeyValue[];
  auth: AuthConfig;
  variables: KeyValue[];
  timeoutMs: number;
};

export type ResponseHeader = { key: string; value: string };

export type ResponseSnapshot = {
  status: number;
  statusText: string;
  timeMs: number;
  size: number;
  url: string;
  headers: ResponseHeader[];
  cookies: string[];
  rawBody: string;
  body: string;
  isJson: boolean;
  truncated: boolean;
  filePath?: string;
  fileName?: string;
  fileData?: Uint8Array;
};

export type SavedRequest = {
  id: string;
  updatedAt: number;
  draft: RequestDraft;
};

export type HistoryEntry = {
  id: string;
  at: number;
  method: HttpMethod;
  url: string;
  status: number;
  timeMs: number;
  size: number;
  error?: string;
};

export function createId(): string {
  return typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function keyValue(key = "", value = ""): KeyValue {
  return { id: createId(), key, value, enabled: true, fieldType: "text", fileName: "", fileSize: 0 };
}

export function createDraft(): RequestDraft {
  return {
    name: "",
    method: "GET",
    url: "",
    params: [],
    headers: [],
    bodyType: "none",
    rawLanguage: "json",
    rawBody: "",
    bodyRows: [],
    auth: {
      type: "none",
      token: "",
      username: "",
      password: "",
      key: "",
      value: "",
      addTo: "header",
    },
    variables: [],
    timeoutMs: 30_000,
  };
}
