import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";

export const HANDOFF_TTL_SECONDS = 600;
export const HANDOFF_COOKIE = "multichat-signin";
export const HANDOFF_COOKIE_PATH = "/api/auth";
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
export function newHandoff() {
  return {
    id: randomBytes(32).toString("base64url"),
    proof: randomBytes(32).toString("base64url"),
  };
}
export function validAttempt(value: unknown): value is string {
  return typeof value === "string" && tokenPattern.test(value);
}
export function proofHash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
export function parseHandoffCookie(value: string | undefined) {
  const [id, proof, method, ...rest] = (value ?? "").split(".");
  return validAttempt(id) &&
    validAttempt(proof) &&
    rest.length === 0 &&
    (method === undefined || method === "google")
    ? { id, proof, ...(method ? { method } : {}) }
    : null;
}
function master(value: string) {
  const key = Buffer.from(value, "base64url");
  if (key.length !== 32) throw new Error("Invalid handoff key");
  return key;
}
export function handoffCredential(secret: string) {
  return createHmac("sha256", master(secret)).update("multichat-handoff-rpc-v1").digest("hex");
}
function encryptionKey(secret: string) {
  return createHmac("sha256", master(secret)).update("multichat-handoff-encryption-v1").digest();
}
export function sealHandoff(secret: string, id: string, value: unknown) {
  if (!validAttempt(id)) throw new Error("Invalid attempt");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(secret), iv);
  cipher.setAAD(Buffer.from("multichat-handoff-v1:" + id));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return [
    "v1",
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}
export function openHandoff(secret: string, id: string, value: string): unknown {
  if (!validAttempt(id) || value.length > 32768) throw new Error("Invalid handoff");
  const [version, iv, tag, body, ...rest] = value.split(".");
  if (version !== "v1" || !iv || !tag || !body || rest.length) throw new Error("Invalid handoff");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(secret),
    Buffer.from(iv, "base64url"),
  );
  decipher.setAAD(Buffer.from("multichat-handoff-v1:" + id));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return JSON.parse(
    Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString(
      "utf8",
    ),
  );
}
