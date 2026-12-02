import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InMemoryIdempotencyStore, withIdempotency } from "../src/http/idempotency.js";

describe("withIdempotency", () => {
  it("passes through requests without Idempotency-Key or with non-mutating methods", async () => {
    const store = new InMemoryIdempotencyStore();
    let calls = 0;

    const getReq = new Request("https://example.com/v1/config", {
      method: "GET",
      headers: { "Idempotency-Key": "key-1" },
    });
    await withIdempotency(
      getReq,
      () => {
        calls += 1;
        return new Response("ok");
      },
      { store },
    );
    await withIdempotency(
      getReq,
      () => {
        calls += 1;
        return new Response("ok");
      },
      { store },
    );
    assert.equal(calls, 2);

    const postNoKey = new Request(
      "https://example.com/v1/projects/p1/sessions/s1/peers",
      {
        method: "POST",
      },
    );
    await withIdempotency(
      postNoKey,
      () => {
        calls += 1;
        return new Response("created", { status: 201 });
      },
      { store },
    );
    assert.equal(calls, 3);
  });

  it("returns 400 Problem Details for invalid Idempotency-Key length", async () => {
    const store = new InMemoryIdempotencyStore();
    const emptyKeyReq = new Request(
      "https://example.com/v1/projects/p1/sessions/s1/peers",
      {
        method: "POST",
        headers: { "Idempotency-Key": "   " },
      },
    );
    const res1 = await withIdempotency(emptyKeyReq, () => new Response("ok"), {
      store,
    });
    assert.equal(res1.status, 400);
    assert.equal(res1.headers.get("Content-Type"), "application/problem+json");

    const longKeyReq = new Request(
      "https://example.com/v1/projects/p1/sessions/s1/peers",
      {
        method: "POST",
        headers: { "Idempotency-Key": "a".repeat(256) },
      },
    );
    const res2 = await withIdempotency(longKeyReq, () => new Response("ok"), { store });
    assert.equal(res2.status, 400);
    assert.equal(res2.headers.get("Content-Type"), "application/problem+json");
  });

  it("replays cached response with Idempotency-Replayed header and scopes by method and pathname", async () => {
    const store = new InMemoryIdempotencyStore();
    let calls = 0;

    const makeReq = (url: string, method = "POST") =>
      new Request(url, {
        method,
        headers: { "Idempotency-Key": "same-key" },
      });

    const first = await withIdempotency(
      makeReq("https://example.com/v1/projects/p1/sessions/s1/peers"),
      () => {
        calls += 1;
        return new Response(JSON.stringify({ id: calls }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      },
      { store },
    );
    assert.equal(first.status, 201);
    assert.equal(first.headers.get("Idempotency-Replayed"), null);
    assert.deepEqual(await first.json(), { id: 1 });

    const replay = await withIdempotency(
      makeReq("https://example.com/v1/projects/p1/sessions/s1/peers"),
      () => {
        calls += 1;
        return new Response(JSON.stringify({ id: calls }), { status: 201 });
      },
      { store },
    );
    assert.equal(replay.status, 201);
    assert.equal(replay.headers.get("Idempotency-Replayed"), "true");
    assert.deepEqual(await replay.json(), { id: 1 });
    assert.equal(calls, 1);

    const differentPath = await withIdempotency(
      makeReq("https://example.com/v1/projects/p2/sessions/s2/peers"),
      () => {
        calls += 1;
        return new Response(JSON.stringify({ id: calls }), { status: 201 });
      },
      { store },
    );
    assert.equal(differentPath.headers.get("Idempotency-Replayed"), null);
    assert.deepEqual(await differentPath.json(), { id: 2 });
    assert.equal(calls, 2);
  });

  it("returns 409 retryable Problem Details when key is in-flight", async () => {
    const store = new InMemoryIdempotencyStore();
    let releaseHandler!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseHandler = resolve;
    });

    const req = () =>
      new Request("https://example.com/v1/projects/p1/sessions/s1/peers", {
        method: "POST",
        headers: { "Idempotency-Key": "inflight-key" },
      });

    const firstPromise = withIdempotency(
      req(),
      async () => {
        await gate;
        return new Response("done", { status: 201 });
      },
      { store },
    );

    const conflict = await withIdempotency(req(), () => new Response("nope"), {
      store,
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.headers.get("Content-Type"), "application/problem+json");
    const body = (await conflict.json()) as { retryable: boolean };
    assert.equal(body.retryable, true);

    releaseHandler();
    const first = await firstPromise;
    assert.equal(first.status, 201);
  });

  it("does not cache 5xx responses or thrown errors and releases the lock", async () => {
    const store = new InMemoryIdempotencyStore();
    const req = () =>
      new Request("https://example.com/v1/projects/p1/sessions/s1/peers", {
        method: "POST",
        headers: { "Idempotency-Key": "retry-after-fail" },
      });

    const errRes = await withIdempotency(
      req(),
      () => new Response("server error", { status: 500 }),
      { store },
    );
    assert.equal(errRes.status, 500);

    await assert.rejects(
      async () =>
        withIdempotency(
          req(),
          () => {
            throw new Error("boom");
          },
          { store },
        ),
      /boom/,
    );

    const okRes = await withIdempotency(
      req(),
      () => new Response("ok", { status: 200 }),
      {
        store,
      },
    );
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get("Idempotency-Replayed"), null);
  });
});
