import { expect, test } from "nsh/test";
import { draftForOperation, parseOpenApi } from "./openapi";

test("OpenAPI 3 导入 server、路径/query 参数、鉴权和 JSON body 示例", () => {
  const document = parseOpenApi(JSON.stringify({
    openapi: "3.0.1",
    info: { title: "User Service" },
    servers: [{ url: "https://dev.example.com/v1" }, { url: "https://prod.example.com/v1" }],
    components: {
      securitySchemes: { bearerAuth: { type: "http", scheme: "bearer" } },
      schemas: { User: { type: "object", properties: { name: { type: "string", example: "Navop" }, active: { type: "boolean" } } } },
    },
    paths: {
      "/users/{id}": {
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", example: "42" } }],
        post: {
          summary: "创建用户",
          tags: ["Users"],
          parameters: [{ name: "notify", in: "query", example: "true" }, { name: "X-Tenant", in: "header", schema: { default: "navop" } }],
          requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/User" } } } },
          security: [{ bearerAuth: [] }],
        },
      },
    },
  }));
  expect(document.title).toBe("User Service");
  expect(document.servers).toHaveLength(2);
  expect(document.operations).toHaveLength(1);
  const operation = document.operations[0];
  expect(operation.draft.method).toBe("POST");
  expect(operation.draft.url).toBe("{{baseUrl}}/users/{{id}}");
  expect(operation.draft.params.map((row) => row.key)).toEqual(["notify"]);
  expect(operation.draft.headers.map((row) => row.key)).toEqual(["X-Tenant"]);
  expect(operation.draft.variables.some((row) => row.key === "id" && row.value === "42")).toBe(true);
  expect(operation.draft.auth.type).toBe("bearer");
  expect(operation.draft.auth.token).toBe("{{bearer_token}}");
  expect(operation.draft.rawBody).toContain('"name": "Navop"');
  expect(operation.draft.rawBody).toContain('"active": true');
  const production = draftForOperation(operation, document.servers[1]);
  expect(production.variables.find((row) => row.key === "baseUrl")?.value).toBe("https://prod.example.com/v1");
});

test("Swagger 2 YAML 导入 host/basePath、表单和 Query API Key", () => {
  const document = parseOpenApi(`
swagger: "2.0"
info:
  title: Legacy API
host: api.example.com
basePath: /v2
schemes: [https]
securityDefinitions:
  key:
    type: apiKey
    name: api_key
    in: query
paths:
  /upload:
    post:
      operationId: upload
      consumes: [multipart/form-data]
      parameters:
        - name: caption
          in: formData
          type: string
          default: hello
        - name: attachment
          in: formData
          type: file
      security:
        - key: []
`);
  const operation = document.operations[0];
  expect(document.kind).toBe("swagger2");
  expect(document.servers[0]).toBe("https://api.example.com/v2");
  expect(operation.draft.bodyType).toBe("form-data");
  expect(operation.draft.bodyRows).toHaveLength(1);
  expect(operation.draft.bodyRows[0].key).toBe("caption");
  expect(operation.draft.auth.type).toBe("api-key");
  expect(operation.draft.auth.addTo).toBe("query");
  expect(document.warnings.some((warning) => warning.includes("attachment"))).toBe(true);
});

test("OpenAPI pathItem 与参数引用可解析，命名 examples 保留有效 JSON", () => {
  const document = parseOpenApi(JSON.stringify({
    openapi: "3.1.0",
    paths: {
      "/ping": {
        $ref: "#/components/pathItems/Ping",
      },
    },
    components: {
      pathItems: {
        Ping: {
          get: {
            responses: {},
            parameters: [{ $ref: "#/components/parameters/Verbose" }],
          },
        },
      },
      parameters: {
        Verbose: { name: "verbose", in: "query", example: true },
      },
      examples: {},
    },
  }));
  expect(document.operations).toHaveLength(1);
  expect(document.operations[0].draft.params[0].value).toBe("true");
});

test("无法识别或损坏的文档给出稳定错误", () => {
  expect(() => parseOpenApi("{}")).toThrow("Swagger 2.0 和 OpenAPI 3.x");
  expect(() => parseOpenApi("not: [valid")).toThrow("JSON 或 YAML");
});
