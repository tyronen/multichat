import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import {
  handoffCredential,
  newHandoff,
  openHandoff,
  parseHandoffCookie,
  proofHash,
  sealHandoff,
  validAttempt,
} from "../lib/auth-handoff-crypto";
import { pkceHandoffClient } from "../lib/auth-handoff-client";

test("handoff encryption is authenticated, bound to one attempt, and contains no plaintext tokens", () => {
  const key = randomBytes(32).toString("base64url"),
    otherKey = randomBytes(32).toString("base64url");
  const a = newHandoff(),
    b = newHandoff();
  const tokens = { access_token: "private-access-value", refresh_token: "private-refresh-value" };
  const sealed = sealHandoff(key, a.id, tokens);
  assert.deepEqual(openHandoff(key, a.id, sealed), tokens);
  assert.ok(!sealed.includes(tokens.refresh_token));
  assert.throws(() => openHandoff(key, b.id, sealed));
  assert.throws(() => openHandoff(otherKey, a.id, sealed));
  const parts = sealed.split(".");
  parts[3] = Buffer.from("tampered").toString("base64url");
  assert.throws(() => openHandoff(key, a.id, parts.join(".")));
  assert.notEqual(sealHandoff(key, a.id, tokens), sealed);
});
test("requesting browser must possess a separate high-entropy claim secret", () => {
  const a = newHandoff();
  assert.ok(validAttempt(a.id));
  assert.notEqual(a.id, a.proof);
  assert.deepEqual(parseHandoffCookie(a.id + "." + a.proof), a);
  assert.equal(parseHandoffCookie(a.id), null);
  assert.equal(parseHandoffCookie(a.id + "." + a.proof + ".extra"), null);
  assert.notEqual(proofHash(a.id), proofHash(a.proof));
  assert.match(proofHash(a.proof), /^[a-f0-9]{64}$/);
  const key = randomBytes(32).toString("base64url");
  assert.match(handoffCredential(key), /^[a-f0-9]{64}$/);
  assert.notEqual(handoffCredential(key), key);
});
test("PKCE survives an email callback in a completely independent browser context", async () => {
  const origin = "https://fixture.supabase.co";
  const attempt = newHandoff();
  let snapshot: Record<string, string> | undefined;
  let challenge = "";
  let redirect = "";
  let otpCalls = 0;
  let exchangeCalls = 0;
  const response = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  const mockedFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (url.pathname === "/auth/v1/otp") {
      assert.ok(snapshot, "PKCE must be encrypted and persisted before the email is sent");
      otpCalls++;
      challenge = body.code_challenge;
      redirect = url.searchParams.get("redirect_to")!;
      return response({});
    }
    if (url.pathname === "/auth/v1/token") {
      exchangeCalls++;
      assert.equal(body.auth_code, "email-authorisation-code");
      assert.equal(createHash("sha256").update(body.code_verifier).digest("base64url"), challenge);
      const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString(
        "base64url",
      );
      const payload = Buffer.from(
        JSON.stringify({ sub: "owner", exp: Math.floor(Date.now() / 1000) + 3600 }),
      ).toString("base64url");
      return response({
        access_token: header + "." + payload + ".signature",
        refresh_token: "private-refresh",
        expires_in: 3600,
        token_type: "bearer",
        user: { id: "owner", email: "owner@example.com" },
      });
    }
    throw new Error("Unexpected request " + url.pathname);
  };
  const requester = pkceHandoffClient(
    origin,
    "publishable-test-key",
    {},
    async (s) => {
      snapshot = structuredClone(s);
    },
    mockedFetch,
  );
  const send = await requester.auth.signInWithOtp({
    email: "owner@example.com",
    options: { emailRedirectTo: "https://app.example/auth/callback?attempt=" + attempt.id },
  });
  assert.equal(send.error, null);
  assert.equal(otpCalls, 1);
  assert.ok(snapshot);
  const callbackUrl = new URL(redirect);
  assert.equal(callbackUrl.searchParams.get("attempt"), attempt.id);
  const flowId = callbackUrl.searchParams.get("sb_flow_id");
  assert.equal(flowId, null); // The pinned SDK does not append flow IDs unless explicitly enabled.
  // This fresh client has no cookies or local session from the requesting PWA.
  const callback = pkceHandoffClient(
    origin,
    "publishable-test-key",
    snapshot,
    undefined,
    mockedFetch,
  );
  const completed = await callback.auth.exchangeCodeForSession(
    "email-authorisation-code",
    flowId ? { flowId } : undefined,
  );
  assert.equal(completed.error, null);
  assert.equal(completed.data.user?.email, "owner@example.com");
  assert.equal(exchangeCalls, 1);
});
