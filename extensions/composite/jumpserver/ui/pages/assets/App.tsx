import { cleanup, Scroll, Text, View, signal } from "nsh";
import { Input, Select } from "nsh/base";
import type { JSX } from "nsh";
import { Badge, Button, Empty, LoadError, Loading, Notice, Row } from "../../lib/ui";
import { c, r, t } from "../../lib/theme";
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

const PAGE_SIZE = 20;
const DOUBLE_PRESS_MS = 350;

function errorMessage(failure: unknown): string {
  const message = (failure as { message?: string })?.message;
  return typeof message === "string" && message.length > 0 ? message : String(failure);
}

function accountKey(account: PermedAccount): string {
  return account.id ?? (account.virtual ? "manual" : `username:${account.username}`);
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

  async function selectAsset(asset: Asset, connectAfter = false): Promise<void> {
    const serial = ++detailSerial;
    selectedAssetId.set(asset.id);
    detail.set(null);
    detailBusy.set(true);
    selectedAccountId.set("");
    manualUsername.set("");
    actionError.set("");
    notice.set("");
    try {
      const current = await assetDetail(asset.id);
      if (disposed || serial !== detailSerial) return;
      detail.set(current);
      if (current.accounts.length === 1) selectedAccountId.set(accountKey(current.accounts[0]));
      if (connectAfter) {
        if (current.accounts.length === 1) {
          await performAction("connect");
        } else if (current.accounts.length > 1) {
          notice.set("请选择授权账号后连接");
        } else {
          actionError.set("该资产没有可用于 SSH 的授权账号");
        }
      }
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
    void selectAsset(asset, doubled);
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
        if (!disposed && result.accepted) notice.set("已请求打开原生 SSH 终端");
      } else {
        const result = await editDraft(draft);
        if (!disposed && result.accepted) notice.set("已打开原生连接表单，请确认后保存");
      }
    } catch (failure) {
      if (!disposed) {
        const message = errorMessage(failure);
        if (message.includes("LOGIN_REQUIRED")) session.set({ ...session()!, authStatus: "login_required" });
        else actionError.set(message);
      }
    } finally {
      if (!disposed) actionBusy.set(null);
    }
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

  function detailPanel(): JSX.Element | null {
    if (selectedAssetId() === null) return null;
    return (
      <View style={{ flexShrink: 0, padding: 14, borderTopWidth: 1, borderTopColor: c.line(), backgroundColor: c.panel(), gap: 10 }}>
        {detailBusy() ? <Loading label="正在重新校验授权协议和账号…" /> : detail() === null ? (
          <Text style={{ color: c.danger(), fontSize: 12 }}>{actionError() || "授权详情加载失败"}</Text>
        ) : (
          <>
            <Row wrap gap={10}>
              <View style={{ flex: 1, minWidth: 220 }}>
                <Text style={t.label}>授权账号</Text>
                <Row wrap gap={6} style={{ marginTop: 5 }}>
                  {detail()!.accounts.map((account) => {
                    const key = accountKey(account);
                    const label = account.virtual ? "手工输入账号" : `${account.name ?? account.username} (${account.username})`;
                    return (
                      <View
                        role="button"
                        accessibilityLabel={`账号 ${label}`}
                        accessibilityState={{ selected: selectedAccountId() === key }}
                        onPress={() => {
                          selectedAccountId.set(key);
                          actionError.set("");
                        }}
                        style={{ paddingHorizontal: 9, paddingVertical: 6, borderRadius: r.control, borderWidth: 1, borderColor: selectedAccountId() === key ? c.accent() : c.line(), backgroundColor: selectedAccountId() === key ? c.hover() : c.bg() }}
                      >
                        <Text style={{ ...t.meta, color: selectedAccountId() === key ? c.text() : c.muted() }}>{label}</Text>
                      </View>
                    );
                  })}
                </Row>
              </View>
              {detail()!.accounts.find((account) => accountKey(account) === selectedAccountId())?.virtual ? (
                <View style={{ flex: 1, minWidth: 180 }}>
                  <Text style={t.label}>手工账号名</Text>
                  <Input
                    testID="manual-username"
                    value={manualUsername()}
                    placeholder="例如 root"
                    onChange={(event: string | { value: string }) => manualUsername.set(typeof event === "string" ? event : event.value)}
                    style={{ height: 30, marginTop: 5, paddingHorizontal: 8, color: c.text(), backgroundColor: c.field(), borderWidth: 1, borderColor: c.line(), borderRadius: r.control }}
                  />
                </View>
              ) : null}
              <Row gap={7} style={{ alignSelf: "flex-end" }}>
                <Button label={actionBusy() === "connect" ? "打开中…" : "连接"} tone="primary" disabled={actionBusy() !== null || detail()!.accounts.length === 0 || detail()!.sshPorts.length === 0} onPress={() => void performAction("connect")} />
                <Button label={actionBusy() === "save" ? "打开中…" : "保存为连接"} disabled={actionBusy() !== null || detail()!.accounts.length === 0 || detail()!.sshPorts.length === 0} onPress={() => void performAction("save")} />
              </Row>
            </Row>
            {detail()!.sshPorts.length === 0 ? <Notice message="该资产当前没有 SSH 协议授权。" tone="warn" /> : null}
          </>
        )}
        {actionError() ? <Notice message={actionError()} tone="danger" /> : null}
        {notice() ? <Notice message={notice()} tone="ok" /> : null}
      </View>
    );
  }

  function readyView(): JSX.Element {
    return (
      <View style={{ flex: 1, minHeight: 0, flexDirection: "column", backgroundColor: c.bg() }}>
        <View style={{ flexShrink: 0, padding: 12, gap: 10, borderBottomWidth: 1, borderBottomColor: c.line(), backgroundColor: c.panel() }}>
          <Row wrap gap={8}>
            <Input
              testID="asset-search"
              value={search()}
              placeholder="搜索资产名称、地址或备注"
              onChange={(event: string | { value: string }) => changeSearch(typeof event === "string" ? event : event.value)}
              style={{ flex: 1, minWidth: 220, height: 30, paddingHorizontal: 9, color: c.text(), backgroundColor: c.field(), borderWidth: 1, borderColor: c.line(), borderRadius: r.control }}
            />
            {(session()?.organizations.length ?? 0) > 1 ? (
              <Select
                items={session()!.organizations.map((organization) => ({ value: organization.id, title: organization.name }))}
                value={organizationId()}
                accessibilityLabel="组织"
                onChange={({ value }: { value: string | null }) => { if (value !== null) changeOrganization(value); }}
                style={{ width: 180, height: 30 }}
              />
            ) : null}
            <Button label={listBusy() ? "刷新中…" : "刷新"} disabled={listBusy()} onPress={() => void loadAssets(offset(), search(), organizationId())} />
            <Badge text={`${session()?.displayName ?? session()?.username ?? ""} · ${session()?.serverVersion ?? "JumpServer v4"}`} tone="ok" dot />
          </Row>
          <Row style={{ justifyContent: "space-between" }}>
            <Text style={t.meta}>{`共 ${total()} 项授权资产 · 仅显示当前账号权限`}</Text>
            <Row gap={6}>
              <Button label="上一页" small disabled={offset() === 0 || listBusy()} onPress={() => void loadAssets(Math.max(0, offset() - PAGE_SIZE), search(), organizationId())} />
              <Text style={t.meta}>{`${total() === 0 ? 0 : offset() + 1}–${Math.min(offset() + assets().length, total())} / ${total()}`}</Text>
              <Button label="下一页" small disabled={nextOffset() === null || listBusy()} onPress={() => { if (nextOffset() !== null) void loadAssets(nextOffset()!, search(), organizationId()); }} />
            </Row>
          </Row>
        </View>
        {listError() && assets().length === 0 ? <LoadError message={listError()} onRetry={() => void loadAssets(offset(), search(), organizationId())} /> : listBusy() && assets().length === 0 ? <Loading label="正在加载授权资产…" /> : assets().length === 0 ? <Empty title="没有匹配的授权资产" hint={search() ? "尝试调整搜索条件；空结果不代表请求失败。" : "当前账号在此组织下没有授权资产。"} /> : (
          <Scroll style={{ flex: 1, minHeight: 0 }}>
            <View style={{ paddingHorizontal: 12, paddingBottom: 8 }}>
              <Row gap={12} style={{ height: 34, borderBottomWidth: 1, borderBottomColor: c.line() }}>
                <Text style={{ ...t.label, width: 190 }}>名称</Text>
                <Text style={{ ...t.label, width: 150 }}>地址</Text>
                <Text style={{ ...t.label, width: 120 }}>平台 / 类型</Text>
                <Text style={{ ...t.label, flex: 1 }}>组织</Text>
                <Text style={{ ...t.label, width: 90 }}>连通性</Text>
                <Text style={{ ...t.label, width: 52 }}>操作</Text>
              </Row>
              {assets().map((asset) => (
                <View role="button" accessibilityLabel={`资产 ${asset.name} ${asset.address}`} onPress={() => pressAsset(asset)} style={{ borderBottomWidth: 1, borderBottomColor: c.line(), backgroundColor: selectedAssetId() === asset.id ? c.hover() : "transparent" }}>
                  <Row gap={12} style={{ minHeight: 42 }}>
                    <Text style={{ ...t.body, width: 190, numberOfLines: 1 }}>{asset.name}</Text>
                    <Text style={{ ...t.mono, width: 150, fontSize: 12, numberOfLines: 1 }}>{asset.address}</Text>
                    <Text style={{ ...t.meta, width: 120, numberOfLines: 1 }}>{[asset.platform, asset.category].filter(Boolean).join(" / ") || "—"}</Text>
                    <Text style={{ ...t.meta, flex: 1, numberOfLines: 1 }}>{asset.organization ?? "—"}</Text>
                    <Text style={{ ...t.meta, width: 90, numberOfLines: 1 }}>{asset.connectivity ?? "—"}</Text>
                    <Text style={{ ...t.meta, width: 52, color: c.accent() }}>选择</Text>
                  </Row>
                </View>
              ))}
            </View>
          </Scroll>
        )}
        {listError() && assets().length > 0 ? <Notice message={`刷新失败：${listError()}`} tone="danger" /> : null}
        {detailPanel()}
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
    </View>
  );
}
