import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildOpenApiSpec } from "../src/http/openapi.js";

describe("OpenAPI 3.1 spec", () => {
  it("defines IdempotencyKey header parameter and attaches it to all mutating operations", () => {
    const spec = buildOpenApiSpec();

    assert.deepEqual(spec.components.parameters.IdempotencyKey, {
      name: "Idempotency-Key",
      in: "header",
      required: false,
      description:
        "Optional caller-supplied key to safely retry mutating requests without duplicating side effects.",
      schema: {
        type: "string",
        minLength: 1,
        maxLength: 255,
      },
    });

    const mutatingMethods = new Set(["post", "put", "patch"]);
    let mutatingCount = 0;

    for (const pathItem of Object.values(spec.paths)) {
      for (const [method, operation] of Object.entries(pathItem)) {
        if (!operation || typeof operation !== "object") continue;
        const op = operation as { parameters?: Array<{ $ref?: string }> };
        const hasIdempotencyRef = (op.parameters ?? []).some(
          (param) => param.$ref === "#/components/parameters/IdempotencyKey",
        );
        if (mutatingMethods.has(method.toLowerCase())) {
          mutatingCount += 1;
          assert.equal(hasIdempotencyRef, true);
        } else {
          assert.equal(hasIdempotencyRef, false);
        }
      }
    }

    assert.ok(mutatingCount > 0);
  });

  it("defines RFC 9457 Problem Details ErrorResponse schema", () => {
    const spec = buildOpenApiSpec();
    const errorSchema = spec.components.schemas.ErrorResponse as {
      type: string;
      required: string[];
      properties: Record<string, { type: string }>;
    };

    assert.equal(errorSchema.type, "object");
    assert.deepEqual(errorSchema.required, ["type", "title", "status", "retryable"]);
    for (const field of [
      "type",
      "title",
      "status",
      "detail",
      "instance",
      "retryable",
      "traceId",
      "error",
    ]) {
      assert.ok(
        field in errorSchema.properties,
        `expected ${field} in ErrorResponse.properties`,
      );
    }
  });
});
