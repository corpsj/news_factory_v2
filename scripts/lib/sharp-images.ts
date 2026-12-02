import sharp from "sharp";
import type { ImagesLike } from "@/lib/cf/bindings";

async function toBuffer(stream: ReadableStream): Promise<Buffer> {
  return Buffer.from(await new Response(stream).arrayBuffer());
}

/** Workers의 Images 바인딩과 같은 모양의 sharp 구현(Node에서 이미지를 WebP로 줄일 때 쓴다). */
export const sharpImages: ImagesLike = {
  async info(stream) {
    const meta = await sharp(await toBuffer(stream)).metadata();
    return {
      format: meta.format === "svg" ? "image/svg+xml" : `image/${meta.format ?? "unknown"}`,
      width: meta.width,
      height: meta.height,
    };
  },
  input(stream) {
    return {
      transform: (opts) => ({
        output: async (out) => {
          const buf = await sharp(await toBuffer(stream))
            .resize({ width: opts.width, height: opts.height, fit: "inside", withoutEnlargement: true })
            .webp({ quality: out.quality ?? 80 })
            .toBuffer();
          return { response: () => new Response(new Uint8Array(buf), { headers: { "Content-Type": "image/webp" } }) };
        },
      }),
    };
  },
};
