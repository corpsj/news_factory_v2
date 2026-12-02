/** `nf_live_` + 무작위 64자리 16진수. */
export function generateApiKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `nf_live_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}
