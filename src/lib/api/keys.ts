import { safeEqual } from "@/lib/auth/site-session";

/** `nf_live_` + 무작위 64자리 16진수. */
export function generateApiKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `nf_live_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

const SHA_PREFIX = "sha256:";

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * 새 키는 SHA-256으로 저장한다. 키가 256비트 난수라 느린 해시가 필요 없고,
 * bcrypt(비용 12)는 Workers 무료 플랜의 CPU 한도(10ms)를 넘기기 때문이다.
 */
export async function hashApiKey(apiKey: string): Promise<string> {
  return SHA_PREFIX + (await sha256Hex(apiKey));
}

/** `sha256:` 해시는 빠르게 비교하고, Supabase 시절 bcrypt 해시는 그대로 검증한다(Paid 플랜 CPU 필요). */
export async function verifyApiKey(apiKey: string, stored: string): Promise<boolean> {
  if (stored.startsWith(SHA_PREFIX)) {
    return safeEqual(stored, await hashApiKey(apiKey));
  }
  const { default: bcrypt } = await import("bcryptjs");
  return bcrypt.compare(apiKey, stored);
}
