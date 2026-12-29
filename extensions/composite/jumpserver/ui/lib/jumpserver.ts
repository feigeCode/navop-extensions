import { invoke, openConnection, openConnectionEditor } from "./navop";
import type { AssetDetail, AssetPage, ConnectionDraft, SessionInfo } from "../types";

export const sessionInfo = () => invoke<SessionInfo>("jumpserver/session/info");
export const retryLogin = () => invoke<SessionInfo>("jumpserver/auth/retry");
export const verifyMfa = (code: string, type?: string) =>
  invoke<SessionInfo>("jumpserver/auth/mfa", { code, ...(type ? { type } : {}) });

export const listAssets = (params: { offset: number; limit: number; search: string; orgId?: string }) =>
  invoke<AssetPage>("jumpserver/assets/list", params);

export const assetDetail = (assetId: string) =>
  invoke<AssetDetail>("jumpserver/assets/detail", { assetId });

export const connectionDraft = (params: {
  assetId: string;
  accountId?: string;
  accountUsername?: string;
  workspaceId?: number;
}) => invoke<ConnectionDraft>("jumpserver/assets/connection-draft", params);

export const openDraft = (draft: ConnectionDraft) =>
  openConnection({ connection: draft, mode: "activate", source: "manual" });

export const editDraft = (draft: ConnectionDraft) =>
  openConnectionEditor({
    connection: draft,
    editorMode: "new",
    ...(draft.workspace_id === undefined ? {} : { workspaceId: draft.workspace_id }),
  });
