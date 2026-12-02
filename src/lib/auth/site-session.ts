// 사이트 비밀번호 로그인 쿠키(서명된 만료 토큰)와 관리자 요청 판별. WebCrypto만 사용한다.

export const SITE_COOKIE = "site_access";
export const SESSION_TTL_SEC = 60 * 60 * 24 * 30;

const encoder = new TextEncoder();

async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function safeEqual(a: string, b: string): boolean {
  const ea = encoder.encode(a);
  const eb = encoder.encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

export async function signSession(secret: string, now = Date.now()): Promise<string> {
  const exp = Math.floor(now / 1000) + SESSION_TTL_SEC;
  return `${exp}.${await hmac(secret, `nf-site:${exp}`)}`;
}

export async function verifySession(
  secret: string | undefined,
  token: string | undefined,
  now = Date.now(),
): Promise<boolean> {
  if (!secret || !token) return false;
  const [expRaw, sig] = token.split(".");
  const exp = Number(expRaw);
  if (!sig || !Number.isFinite(exp) || exp * 1000 < now) return false;
  return safeEqual(sig, await hmac(secret, `nf-site:${exp}`));
}

/** `Authorization: Bearer <CRON_SECRET>` 헤더가 맞는지(자동화·운영 호출용). */
export function hasCronBearer(request: Request, cronSecret: string | undefined): boolean {
  if (!cronSecret) return false;
  const header = request.headers.get("authorization") ?? "";
  return safeEqual(header, `Bearer ${cronSecret}`);
}
