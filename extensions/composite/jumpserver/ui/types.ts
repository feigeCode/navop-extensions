import type { ConnectionDraft } from "./lib/navop";

export type AuthStatus = "authenticating" | "ready" | "mfa_required" | "login_required" | "failed" | "closed";

export type Organization = { id: string; name: string };

export type SessionInfo = {
  authStatus: AuthStatus;
  username: string;
  displayName?: string;
  organization?: Organization;
  organizations: Organization[];
  serverVersion?: string;
  mfaChoices?: string[];
};

export type Asset = {
  id: string;
  name: string;
  address: string;
  platform?: string;
  category?: string;
  organization?: string;
  connectivity?: string;
};

export type AssetPage = {
  items: Asset[];
  total: number;
  offset: number;
  limit: number;
  nextOffset?: number;
};

export type PermedAccount = {
  id?: string;
  name?: string;
  username: string;
  virtual?: boolean;
  actions: string[];
};

export type AssetDetail = {
  asset: Asset;
  accounts: PermedAccount[];
  sshPorts: number[];
};

export type DraftAction = "connect" | "save";
export type { ConnectionDraft };
