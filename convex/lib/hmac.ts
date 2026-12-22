// HMAC-SHA256 signing shared by both directions (Convex -> n8n and n8n -> Convex).
//
// Signed string: `${timestamp}.${method}.${path}.${body}`
// Headers:       X-LendLoop-Timestamp (unix seconds), X-LendLoop-Signature (hex)
//
// Binding method and path stops a signature for one endpoint being replayed on another;
// the timestamp window stops old requests being replayed later.

export const TIMESTAMP_HEADER = "x-lendloop-timestamp";
export const SIGNATURE_HEADER = "x-lendloop-signature";
export const MAX_SKEW_SECONDS = 300;

const encoder = new TextEncoder();

export function canonicalString(timestamp: string, method: string, path: string, body: string) {
  return `${timestamp}.${method.toUpperCase()}.${path}.${body}`;
}

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return Array.from(new Uint8Array(signature), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Compares two strings in time that does not depend on where they differ. */
export function constantTimeEqual(a: string, b: string): boolean {
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

export async function signRequest(
  secret: string,
  method: string,
  path: string,
  body: string,
  nowMs = Date.now(),
): Promise<Record<string, string>> {
  const timestamp = Math.floor(nowMs / 1000).toString();
  const signature = await hmacHex(secret, canonicalString(timestamp, method, path, body));
  return { [TIMESTAMP_HEADER]: timestamp, [SIGNATURE_HEADER]: signature };
}

export type VerifyResult = { ok: true } | { ok: false; reason: string };

export async function verifySignature(args: {
  secret: string | undefined;
  method: string;
  path: string;
  body: string;
  timestamp: string | null;
  signature: string | null;
  nowMs?: number;
}): Promise<VerifyResult> {
  if (!args.secret) return { ok: false, reason: "server secret not configured" };
  if (!args.timestamp || !args.signature) return { ok: false, reason: "missing signature headers" };
  if (!/^\d+$/.test(args.timestamp)) return { ok: false, reason: "bad timestamp" };

  const nowSeconds = Math.floor((args.nowMs ?? Date.now()) / 1000);
  if (Math.abs(nowSeconds - Number(args.timestamp)) > MAX_SKEW_SECONDS) {
    return { ok: false, reason: "timestamp outside allowed window" };
  }

  const expected = await hmacHex(
    args.secret,
    canonicalString(args.timestamp, args.method, args.path, args.body),
  );
  if (!constantTimeEqual(expected, args.signature.toLowerCase())) {
    return { ok: false, reason: "bad signature" };
  }
  return { ok: true };
}
