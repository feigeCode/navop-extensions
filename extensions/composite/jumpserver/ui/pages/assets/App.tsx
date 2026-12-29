import { cleanup, Scroll, Storage, Text, View, signal, windowSize } from "nsh";
import { Input, Select } from "nsh/base";
import type { JSX } from "nsh";
import { Badge, Button, Empty, LoadError, Loading, Notice, Row } from "../../lib/ui";
import { c, r, t } from "../../lib/theme";
import AccountDialog from "./AccountDialog";
import AssetCard from "./AssetCard";
import {
  assetDetail,
  connectionDraft,
  editDraft,
  listAssets,
  openDraft,
  retryLogin,
  sessionInfo,
  verifyMfa,
} from "../../lib/jumpserver";
import type { Asset, AssetDetail, AssetPage, DraftAction, PermedAccount, SessionInfo } from "../../types";

const PAGE_SIZE = 50;
const DOUBLE_PRESS_MS = 350;
const CARD_MIN_WIDTH = 248;
const CARD_MAX_WIDTH = 384;
const CARD_GAP = 12;
const CONTENT_PADDING = 20;

function assetCardWidth(): number {
  const available = Math.max(0, windowSize().width - CONTENT_PADDING * 2);
  const columns = Math.max(1, Math.floor((available + CARD_GAP) / (CARD_MIN_WIDTH + CARD_GAP)));
  return Math.max(0, Math.min(CARD_MAX_WIDTH, (available - (columns - 1) * CARD_GAP) / columns));
}

function errorMessage(failure: unknown): string {
  const message = (failure as { message?: string })?.message;
  return typeof message === "string" && message.length > 0 ? message : String(failure);
}

function accountKey(account: PermedAccount): string {
  return account.id ?? (account.virtual ? "manual" : `username:${account.username}`);
}

type RememberedAccount = { accountId: string; username?: string };

const defaultAccountKey = (assetId: string) => `jumpserver.default-account.${assetId}`;

async function loadRememberedAccount(assetId: string): Promise<RememberedAccount | null> {
  const raw = await Storage.getItem(defaultAccountKey(assetId));
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as Partial<RememberedAccount>;
    if (typeof value.accountId !== "string" || value.accountId.length === 0) throw new Error("invalid account preference");
    return {
      accountId: value.accountId,
      ...(typeof value.username === "string" ? { username: value.username } : {}),
    };
  } catch {
    await Storage.removeItem(defaultAccountKey(assetId));
    return null;
  }
}

export default function AssetsPage() {
  const session = signal<SessionInfo | null>(null);
  const connecting = signal(true);
  const authBusy = signal(false);
  const authError = signal("");
  const otp = signal("");
  const assets = signal<Asset[]>([]);
  const total = signal(0);
  const offset = signal(0);
  const nextOffset = signal<number | null>(null);
  const search = signal("");
  const organizationId = signal("");
  const listBusy = signal(false);
  const listError = signal("");
  const selectedAssetId = signal<string | null>(null);
  const detail = signal<AssetDetail | null>(null);
  const detailBusy = signal(false);
  const selectedAccountId = signal("");
  const manualUsername = signal("");
  const accountDialogAction = signal<DraftAction | null>(null);
  const rememberAccount = signal(false);
  const actionBusy = signal<DraftAction | null>(null);
  const actionError = signal("");
  const notice = signal("");
  let disposed = false;
  let listSerial = 0;
  let detailSerial = 0;
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let lastPress = { id: "", at: 0 };

  async function bootstrap(): Promise<void> {
    connecting.set(true);
    authError.set("");
    try {
      const current = await sessionInfo();
      if (disposed) return;
      session.set(current);
      organizationId.set(current.organization?.id ?? "");
      if (current.authStatus === "ready") await loadAssets(0, "", organizationId());
    } catch (failure) {
      if (!disposed) authError.set(errorMessage(failure));
    } finally {
      if (!disposed) connecting.set(false);
    }
  }

  async function submitMfa(): Promise<void> {
    if (authBusy()) return;
    const code = otp().trim();
    otp.set("");
    if (!code) {
      authError.set("请输入一次性验证码");
      return;
    }
    authBusy.set(true);
    authError.set("");
    try {
      const current = await verifyMfa(code, session()?.mfaChoices?.[0]);
      if (disposed) return;
      session.set(current);
      if (current.authStatus === "ready") await loadAssets(0, search(), organizationId());
    } catch (failure) {
      if (!disposed) authError.set(errorMessage(failure));
    } finally {
      if (!disposed) authBusy.set(false);
    }
  }

  async function retry(): Promise<void> {
    if (authBusy()) return;
    authBusy.set(true);
    authError.set("");
    try {
      const current = await retryLogin();
      if (disposed) return;
      session.set(current);
      if (current.authStatus === "ready") await loadAssets(0, search(), organizationId());
    } catch (failure) {
      if (!disposed) authError.set(errorMessage(failure));
    } finally {
      if (!disposed) authBusy.set(false);
    }
  }

  async function loadAssets(next: number, query: string, orgId?: string): Promise<void> {
    const serial = ++listSerial;
    listBusy.set(true);
    listError.set("");
    notice.set("");
    try {
      const page: AssetPage = await listAssets({
        offset: next,
        limit: PAGE_SIZE,
        search: query,
        ...(orgId ? { orgId } : {}),
      });
      if (disposed || serial !== listSerial) return;
      assets.set(page.items);
      total.set(page.total);
      offset.set(page.offset);
      nextOffset.set(page.nextOffset ?? null);
      selectedAssetId.set(null);
      detail.set(null);
      accountDialogAction.set(null);
      actionError.set("");
    } catch (failure) {
      if (disposed || serial !== listSerial) return;
      const message = errorMessage(failure);
      if (message.includes("LOGIN_REQUIRED")) {
        session.set({ ...session()!, authStatus: "login_required" });
      }
      listError.set(message);
    } finally {
      if (!disposed && serial === listSerial) listBusy.set(false);
    }
  }

  function changeSearch(value: string): void {
    search.set(value);
    ++listSerial;
    if (searchTimer !== null) clearTimeout(searchTimer);
    const orgId = organizationId();
    searchTimer = setTimeout(() => {
      searchTimer = null;
      void loadAssets(0, value, orgId);
    }, 250);
  }

  function changeOrganization(value: string): void {
    organizationId.set(value);
    ++listSerial;
    void loadAssets(0, search(), value);
  }

  function selectCard(asset: Asset): void {
    selectedAssetId.set(asset.id);
    actionError.set("");
    notice.set("");
  }

  async function beginAction(asset: Asset, action: DraftAction, preferDefault: boolean): Promise<void> {
    if (detailBusy() || actionBusy() !== null) return;
    const serial = ++detailSerial;
    selectCard(asset);
    detail.set(null);
    detailBusy.set(true);
    accountDialogAction.set(null);
    selectedAccountId.set("");
    manualUsername.set("");
    rememberAccount.set(false);
    try {
      const current = await assetDetail(asset.id);
      if (disposed || serial !== detailSerial) return;
      detail.set(current);
      if (current.sshPorts.length === 0) {
        actionError.set("该资产没有 SSH 授权");
        return;
      }
      if (current.accounts.length === 0) {
        actionError.set("该资产没有可用于 SSH 的授权账号");
        return;
      }

      let remembered: RememberedAccount | null = null;
      if (action === "connect") {
        try {
          remembered = await loadRememberedAccount(asset.id);
        } catch (failure) {
          actionError.set(`默认账号读取失败：${errorMessage(failure)}`);
        }
      }
      if (disposed || serial !== detailSerial) return;
      const rememberedAccount = remembered === null ? undefined : current.accounts.find((account) => accountKey(account) === remembered.accountId);
      if (remembered !== null && rememberedAccount === undefined) {
        await Storage.removeItem(defaultAccountKey(asset.id));
        actionError.set("默认账号已失效，请重新选择");
      }

      if (action === "connect" && preferDefault && rememberedAccount !== undefined && (!rememberedAccount.virtual || Boolean(remembered?.username?.trim()))) {
        selectedAccountId.set(accountKey(rememberedAccount));
        manualUsername.set(remembered?.username ?? rememberedAccount.username);
        await performAction("connect");
        return;
      }
      if (current.accounts.length === 1 && !current.accounts[0].virtual) {
        selectedAccountId.set(accountKey(current.accounts[0]));
        await performAction(action);
        return;
      }

      selectedAccountId.set(rememberedAccount !== undefined ? accountKey(rememberedAccount) : current.accounts.length === 1 ? accountKey(current.accounts[0]) : "");
      manualUsername.set(rememberedAccount?.virtual ? remembered?.username ?? "" : "");
      rememberAccount.set(action === "connect" && rememberedAccount !== undefined);
      accountDialogAction.set(action);
    } catch (failure) {
      if (!disposed && serial === detailSerial) {
        const message = errorMessage(failure);
        if (message.includes("LOGIN_REQUIRED")) session.set({ ...session()!, authStatus: "login_required" });
        else actionError.set(message);
      }
    } finally {
      if (!disposed && serial === detailSerial) detailBusy.set(false);
    }
  }

  function pressAsset(asset: Asset): void {
    const now = Date.now();
    const doubled = lastPress.id === asset.id && now - lastPress.at <= DOUBLE_PRESS_MS;
    lastPress = { id: asset.id, at: now };
    selectCard(asset);
    if (doubled) {
      lastPress = { id: "", at: 0 };
      void beginAction(asset, "connect", true);
    }
  }

  async function performAction(action: DraftAction): Promise<void> {
    if (actionBusy() !== null) return;
    const assetId = selectedAssetId();
    const currentDetail = detail();
    const accountId = selectedAccountId();
    const account = currentDetail?.accounts.find((item) => accountKey(item) === accountId);
    if (!assetId || !currentDetail || !account) {
      actionError.set("请先选择资产和授权账号");
      return;
    }
    if (currentDetail.sshPorts.length === 0) {
      actionError.set("该资产没有 SSH 授权");
      return;
    }
    const username = account.virtual ? manualUsername().trim() : account.username;
    if (account.virtual && !username) {
      actionError.set("手工账号需要输入账号名");
      return;
    }
    actionBusy.set(action);
    actionError.set("");
    notice.set("");
    try {
      const draft = await connectionDraft({
        assetId,
        accountId,
        ...(account.virtual ? { accountUsername: username } : {}),
      });
      if (disposed) return;
      if (action === "connect") {
        const result = await openDraft(draft);
        if (!disposed && result.accepted) {
          notice.set("已请求打开原生 SSH 终端");
          accountDialogAction.set(null);
        }
      } else {
        const result = await editDraft(draft);
        if (!disposed && result.accepted) {
          notice.set("已打开原生连接表单，请确认后保存");
          accountDialogAction.set(null);
        }
      }
    } catch (failure) {
      if (!disposed) {
        const message = errorMessage(failure);
        if (message.includes("LOGIN_REQUIRED")) {
          accountDialogAction.set(null);
          session.set({ ...session()!, authStatus: "login_required" });
        } else actionError.set(message);
      }
    } finally {
      if (!disposed) actionBusy.set(null);
    }
  }

  async function confirmAccountAction(): Promise<void> {
    const action = accountDialogAction();
    const assetId = selectedAssetId();
    const currentDetail = detail();
    const accountId = selectedAccountId();
    const account = currentDetail?.accounts.find((item) => accountKey(item) === accountId);
    if (action === null || actionBusy() !== null) return;
    if (!assetId || !currentDetail || !account) {
      actionError.set("请先选择授权账号");
      return;
    }
    const username = account.virtual ? manualUsername().trim() : account.username;
    if (account.virtual && !username) {
      actionError.set("手工账号需要输入账号名");
      return;
    }
    if (action === "connect") {
      try {
        if (rememberAccount()) {
          await Storage.setItem(defaultAccountKey(assetId), JSON.stringify({ accountId, ...(account.virtual ? { username } : {}) }));
        } else {
          await Storage.removeItem(defaultAccountKey(assetId));
        }
      } catch (failure) {
        actionError.set(`默认账号设置保存失败：${errorMessage(failure)}`);
        return;
      }
    }
    await performAction(action);
  }

  function cancelAccountDialog(): void {
    if (actionBusy() !== null) return;
    accountDialogAction.set(null);
    actionError.set("");
    selectedAccountId.set("");
    manualUsername.set("");
    rememberAccount.set(false);
  }

  function mfaView(): JSX.Element {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}>
        <View style={{ width: 360, display: "flex", flexDirection: "column", gap: 12 }}>
          <Text style={t.h1}>需要 MFA 验证</Text>
          <Text style={t.meta}>JumpServer 已接受用户名密码。输入新的一次性验证码完成登录；验证码不会被保存或自动重放。</Text>
          <Input
            testID="mfa-code"
            value={otp()}
            masked
            placeholder="OTP 一次性验证码"
            onChange={(event: string | { value: string }) => otp.set(typeof event === "string" ? event : event.value)}
            onSubmit={() => void submitMfa()}
            style={{ height: 34, paddingHorizontal: 10, color: c.text(), backgroundColor: c.field(), borderWidth: 1, borderColor: c.line(), borderRadius: r.control }}
          />
          {authError() ? <Notice message={authError()} tone="danger" /> : null}
          <Button label={authBusy() ? "验证中…" : "验证并继续"} tone="primary" disabled={authBusy()} onPress={() => void submitMfa()} />
        </View>
      </View>
    );
  }

  function readyView(): JSX.Element {
    return (
      <View style={{ flex: 1, minHeight: 0, flexDirection: "column", backgroundColor: c.bg() }}>
        <View style={{ flexShrink: 0, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 14, gap: 12, borderBottomWidth: 1, borderBottomColor: c.line(), backgroundColor: c.panel() }}>
          <Row wrap gap={10} style={{ justifyContent: "space-between" }}>
            <View style={{ flex: 1, minWidth: 220, display: "flex", flexDirection: "column", gap: 3 }}>
              <Text style={t.h1}>授权资产</Text>
              <Text style={t.meta}>双击连接 · 右键打开或保存</Text>
            </View>
            <Badge text={`${session()?.displayName ?? session()?.username ?? ""} · ${session()?.serverVersion ?? "JumpServer v4"}`} tone="ok" dot />
          </Row>
          <Row wrap gap={8}>
            <Input
              testID="asset-search"
              value={search()}
              placeholder="搜索资产名称、地址或备注"
              onChange={(event: string | { value: string }) => changeSearch(typeof event === "string" ? event : event.value)}
              style={{ flex: 1, minWidth: 220, height: 32, paddingHorizontal: 10, color: c.text(), backgroundColor: c.field(), borderWidth: 1, borderColor: c.line(), borderRadius: r.control }}
            />
            {(session()?.organizations.length ?? 0) > 1 ? (
              <Select
                items={session()!.organizations.map((organization) => ({ value: organization.id, title: organization.name }))}
                value={organizationId()}
                accessibilityLabel="组织"
                onChange={({ value }: { value: string | null }) => { if (value !== null) changeOrganization(value); }}
                style={{ width: 180, height: 32 }}
              />
            ) : null}
            <Button label={listBusy() ? "刷新中…" : "刷新"} disabled={listBusy()} onPress={() => void loadAssets(offset(), search(), organizationId())} />
          </Row>
        </View>
        <Row wrap gap={8} style={{ flexShrink: 0, paddingHorizontal: 20, paddingVertical: 10, justifyContent: "space-between" }}>
          <Text style={t.meta}>{`共 ${total()} 项 · 仅显示当前账号权限`}</Text>
          <Row gap={6}>
            <Button label="上一页" small disabled={offset() === 0 || listBusy()} onPress={() => void loadAssets(Math.max(0, offset() - PAGE_SIZE), search(), organizationId())} />
            <Text style={t.meta}>{`${total() === 0 ? 0 : offset() + 1}–${Math.min(offset() + assets().length, total())} / ${total()}`}</Text>
            <Button label="下一页" small disabled={nextOffset() === null || listBusy()} onPress={() => { if (nextOffset() !== null) void loadAssets(nextOffset()!, search(), organizationId()); }} />
          </Row>
        </Row>
        {accountDialogAction() === null && actionError() ? (
          <View style={{ flexShrink: 0, paddingHorizontal: 20, paddingBottom: 8 }}>
            <Notice message={actionError()} tone="danger" />
          </View>
        ) : null}
        {notice() ? (
          <View style={{ flexShrink: 0, paddingHorizontal: 20, paddingBottom: 8 }}>
            <Notice message={notice()} tone="ok" />
          </View>
        ) : null}
        {listError() && assets().length === 0 ? <LoadError message={listError()} onRetry={() => void loadAssets(offset(), search(), organizationId())} /> : listBusy() && assets().length === 0 ? <Loading label="正在加载授权资产…" /> : assets().length === 0 ? <Empty title="没有匹配的授权资产" hint={search() ? "尝试调整搜索条件；空结果不代表请求失败。" : "当前账号在此组织下没有授权资产。"} /> : (
          <Scroll style={{ flex: 1, minHeight: 0 }}>
            <View style={{ paddingHorizontal: 20, paddingBottom: 20 }}>
              <Row wrap gap={CARD_GAP} align="stretch" style={{ width: "100%", opacity: listBusy() ? 0.65 : 1 }}>
                {assets().map((asset) => (
                  <AssetCard
                    asset={asset}
                    selected={selectedAssetId() === asset.id}
                    busy={(detailBusy() || actionBusy() !== null) && selectedAssetId() === asset.id}
                    width={assetCardWidth()}
                    onPress={pressAsset}
                    onSelect={selectCard}
                    onOpen={(target) => void beginAction(target, "connect", false)}
                    onSave={(target) => void beginAction(target, "save", false)}
                  />
                ))}
              </Row>
            </View>
          </Scroll>
        )}
        {listError() && assets().length > 0 ? (
          <View style={{ flexShrink: 0, paddingHorizontal: 20, paddingBottom: 8 }}>
            <Notice message={`刷新失败：${listError()}`} tone="danger" />
          </View>
        ) : null}
      </View>
    );
  }

  void bootstrap();
  cleanup(() => {
    disposed = true;
    ++listSerial;
    ++detailSerial;
    if (searchTimer !== null) clearTimeout(searchTimer);
  });

  return (
    <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
      {connecting() ? <Loading label="正在连接 JumpServer…" /> : session()?.authStatus === "mfa_required" ? mfaView() : session()?.authStatus === "login_required" || session()?.authStatus === "failed" ? (
        <Empty title={session()?.authStatus === "failed" ? "JumpServer 登录失败" : "JumpServer 会话已过期"} hint={authError() || "请重新登录；不会自动重试或重放 OTP。"} action={<Button label={authBusy() ? "登录中…" : "重新登录"} tone="primary" disabled={authBusy()} onPress={() => void retry()} />} />
      ) : session() === null ? <LoadError message={authError() || "无法读取 JumpServer 会话"} onRetry={() => void bootstrap()} /> : readyView()}
      <AccountDialog
        action={session()?.authStatus === "ready" ? accountDialogAction() : null}
        asset={assets().find((asset) => asset.id === selectedAssetId()) ?? null}
        accounts={detail()?.accounts ?? []}
        selectedAccountId={selectedAccountId()}
        manualUsername={manualUsername()}
        remember={rememberAccount()}
        busy={actionBusy() !== null}
        error={actionError()}
        onSelect={(accountId) => {
          selectedAccountId.set(accountId);
          actionError.set("");
        }}
        onManualUsername={manualUsername.set}
        onRemember={rememberAccount.set}
        onCancel={cancelAccountDialog}
        onConfirm={() => void confirmAccountAction()}
      />
    </View>
  );
}
