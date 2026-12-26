import { expect, open, test } from "nsh/test";
import { TEST_PARAMS } from "./lib/test-host";

test("没有连接时显示空态，不调用 Provider", async () => {
  const app = await open("./App.tsx", {
    host: { params: { ...TEST_PARAMS, route: null, connection: null }, handlers: {} },
  });
  await app.waitFor("text:请先打开一个 JumpServer 服务连接");
  expect(app.host.calls().length).toBe(0);
  app.dispose();
});

test("未知 route 回落资产页", async () => {
  const app = await open("./App.tsx", {
    host: {
      params: { ...TEST_PARAMS, route: "unknown" },
      handlers: {
        "navop.resource.invoke": () => ({ authStatus: "mfa_required", username: "alice", organizations: [], mfaChoices: ["otp"] }),
      },
    },
  });
  await app.waitFor("text:需要 MFA 验证");
  app.dispose();
});
