export type ConnectionKind =
  | "database"
  | "ssh_sftp"
  | "ftp"
  | "redis"
  | "mongodb"
  | "serial"
  | "telnet"
  | "port_forwarding"
  | "rdp"
  | "vnc"
  | "extension";

export type ConnectionSecretRef = { secretRef: string };

export type ConnectionDraft = {
  kind: ConnectionKind;
  database_type?: string;
  values: Record<string, unknown>;
  workspace_id?: number;
  remark?: string;
  sync_enabled?: boolean;
};

export type OpenConnectionSource = "mcp" | "manual";

export type OpenConnectionRequest =
  | { connectionId: string | number; mode?: "activate" | "background"; source?: OpenConnectionSource }
  | { connection: ConnectionDraft; mode?: "activate" | "background"; source?: OpenConnectionSource };

export type ConnectionEditorMode = "new" | "edit" | "duplicate";

export type OpenConnectionEditorRequest =
  | { connectionId: string | number; editorMode: "edit" | "duplicate" }
  | { connection: ConnectionDraft; editorMode?: "new"; workspaceId?: number };

export type ConnectionPublicInfo = {
  id: string | null;
  name: string;
  kind: string;
};

export type OpenConnectionResult = {
  accepted: boolean;
  connection: ConnectionPublicInfo;
  editorMode?: ConnectionEditorMode | null;
};

export type OpenConnectionEditorResult = {
  accepted: boolean;
  connection: ConnectionPublicInfo;
  editorMode?: ConnectionEditorMode | null;
};
