/** Generic native connection drafts and host connection operations. */
export type ConnectionKind =
  | 'database'
  | 'ssh_sftp'
  | 'ftp'
  | 'redis'
  | 'mongodb'
  | 'serial'
  | 'telnet'
  | 'port_forwarding'
  | 'rdp'
  | 'vnc'
  | 'extension';

/** Secret values use opaque host references, never plaintext in this contract. */
export type ConnectionSecretRef = { secretRef: string };

export interface ConnectionDraft {
  kind: ConnectionKind;
  database_type?: string;
  values: Record<string, unknown>;
  workspace_id?: number;
  remark?: string;
  sync_enabled?: boolean;
}

export type OpenConnectionMode = 'activate' | 'background';
export type OpenConnectionSource = 'mcp' | 'manual';

export type OpenConnectionRequest =
  | { connectionId: string | number; mode?: OpenConnectionMode; source?: OpenConnectionSource }
  | { connection: ConnectionDraft; mode?: OpenConnectionMode; source?: OpenConnectionSource };

export type ConnectionEditorMode = 'new' | 'edit' | 'duplicate';

export type OpenConnectionEditorRequest =
  | { connectionId: string | number; editorMode: 'edit' | 'duplicate' }
  | { connection: ConnectionDraft; editorMode?: 'new'; workspaceId?: number };

export interface ConnectionPublicInfo {
  id: string | null;
  name: string;
  kind: string;
}

export interface OpenConnectionResult {
  accepted: boolean;
  connection: ConnectionPublicInfo;
  editorMode?: ConnectionEditorMode | null;
}

export interface OpenConnectionEditorResult {
  accepted: boolean;
  connection: ConnectionPublicInfo;
  editorMode?: ConnectionEditorMode | null;
}

export type ConnectionsPermission = 'connections:open' | 'connections:editor';
