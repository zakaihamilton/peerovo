import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createProblemDetails,
  createProblemResponse,
  isRetryableStatus,
} from "../src/http/problem-details.js";

describe("problem-details", () => {
  it("classifies retryable HTTP status codes", () => {
    for (const status of [408, 429, 502, 503, 504]) {
      assert.equal(isRetryableStatus(status), true);
    }
    for (const status of [400, 401, 403, 404, 409, 422, 500]) {
      assert.equal(isRetryableStatus(status), false);
    }
  });

  it("creates RFC 9457 ProblemDetails objects with defaults", () => {
    const problem = createProblemDetails({
      status: 503,
      title: "Service Unavailable",
      detail: "Signaling backend is temporarily unavailable.",
      instance: "/v1/projects/p1/sessions/s1/peers",
      traceId: "trace-123",
    });

    assert.deepEqual(problem, {
      type: "about:blank",
      title: "Service Unavailable",
      status: 503,
      detail: "Signaling backend is temporarily unavailable.",
      instance: "/v1/projects/p1/sessions/s1/peers",
      retryable: true,
      traceId: "trace-123",
      error: "Signaling backend is temporarily unavailable.",
    });
  });

  it("creates application/problem+json Response with optional headers", async () => {
    const response = createProblemResponse({
      status: 429,
      title: "Too Many Requests",
      detail: "Rate limit exceeded.",
      traceId: "trace-abc",
      retryAfter: 30,
    });

    assert.equal(response.status, 429);
    assert.equal(response.headers.get("Content-Type"), "application/problem+json");
    assert.equal(response.headers.get("X-Trace-Id"), "trace-abc");
    assert.equal(response.headers.get("Retry-After"), "30");

    const body = (await response.json()) as Record<string, unknown>;
    assert.equal(body.retryable, true);
    assert.equal(body.traceId, "trace-abc");
    assert.equal(body.status, 429);
  });
});
