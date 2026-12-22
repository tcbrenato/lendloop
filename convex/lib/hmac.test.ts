import { describe, expect, test } from "vitest";
import { constantTimeEqual, hmacHex, signRequest, verifySignature } from "./hmac";

describe("hmac", () => {
  test("matches a known HMAC-SHA256 vector", async () => {
    // RFC 4231 test case 2.
    expect(await hmacHex("Jefe", "what do ya want for nothing?")).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );
  });

  test("constantTimeEqual", () => {
    expect(constantTimeEqual("abc", "abc")).toBe(true);
    expect(constantTimeEqual("abc", "abd")).toBe(false);
    expect(constantTimeEqual("abc", "abcd")).toBe(false);
    expect(constantTimeEqual("", "")).toBe(true);
  });

  test("sign then verify round-trips, and checks every input", async () => {
    const now = 1_800_000_000_000;
    const headers = await signRequest("s3cret", "POST", "/x", '{"a":1}', now);
    const base = {
      secret: "s3cret",
      method: "POST",
      path: "/x",
      body: '{"a":1}',
      timestamp: headers["x-lendloop-timestamp"],
      signature: headers["x-lendloop-signature"],
      nowMs: now,
    };
    expect(await verifySignature(base)).toEqual({ ok: true });
    expect((await verifySignature({ ...base, body: '{"a":2}' })).ok).toBe(false);
    expect((await verifySignature({ ...base, path: "/y" })).ok).toBe(false);
    expect((await verifySignature({ ...base, method: "GET" })).ok).toBe(false);
    expect((await verifySignature({ ...base, secret: "other" })).ok).toBe(false);
    expect((await verifySignature({ ...base, secret: undefined })).ok).toBe(false);
    expect((await verifySignature({ ...base, nowMs: now + 301_000 })).ok).toBe(false);
    expect((await verifySignature({ ...base, timestamp: null })).ok).toBe(false);
  });
});
