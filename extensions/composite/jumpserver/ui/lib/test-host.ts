import { TEST_CONNECTION as BASE_CONNECTION, testParams } from "@navop/extension-kit/testing";

export { hostHandlers } from "@navop/extension-kit/testing";

export const TEST_CONNECTION = {
  ...BASE_CONNECTION,
  contributionId: "jumpserver",
  resourceType: "jumpserver",
  alias: "resource",
};

export const TEST_PARAMS: Record<string, unknown> = testParams({
  extension: { id: "com.navop.jumpserver", title: "JumpServer" },
  route: "assets",
  backends: ["resource"],
  connection: TEST_CONNECTION,
});
