import pLimit from "p-limit";
import type { ImagesLike, R2Like } from "@/lib/cf/bindings";

const MAX_BYTES = 20 * 1024 * 1024;
const MIN_DIMENSION = 200;
const IMAGE_TIMEOUT_MS = 15000;
const IMAGE_CONCURRENCY = 2;
const MAX_RETRIES = 2;

/** DB에는 이 접두사로 시작하는 상대 경로를 저장하고, 응답 시 절대 주소로 바꾼다. */
export const MEDIA_PREFIX = "/media/";

export type ProcessImagesOptions = {
  imageUrls: string[];
  originId: string;
  articleDate: string;
  fetchBinary: (url: string, options?: { referer?: string }) => Promise<Uint8Array>;
  media: R2Like;
  images?: ImagesLike;
  signal?: AbortSignal;
};

function streamOf(bytes: Uint8Array): ReadableStream {
  return new Blob([bytes as BlobPart]).stream();
}

function sniffContentType(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return "image/gif";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57) return "image/webp";
  return null;
}

/**
 * 원격 이미지를 받아 R2에 저장하고 `/media/<키>` 경로 목록을 돌려준다.
 * Images 바인딩이 있으면 1920px 이내 WebP로 변환하고, 없거나 실패하면 원본을 그대로 저장한다.
 */
export async function processImages(options: ProcessImagesOptions): Promise<string[]> {
  const { imageUrls, originId, articleDate, fetchBinary, media, images, signal } = options;
  const siteId = originId.split("-")[0] ?? originId;
  const month = articleDate.slice(0, 7);
  const limit = pLimit(IMAGE_CONCURRENCY);
  const pathsByIndex: Array<string | null> = new Array(imageUrls.length).fill(null);

  const tasks = imageUrls.map((url, index) =>
    limit(async () => {
      if (signal?.aborted || url.startsWith("data:")) return;

      try {
        const referer = new URL(url).origin;

        let bytes: Uint8Array | null = null;
        for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
          try {
            bytes = await Promise.race([
              fetchBinary(url, { referer }),
              new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error("[images] Download timeout")), IMAGE_TIMEOUT_MS),
              ),
            ]);
            break;
          } catch (dlError) {
            if (attempt < MAX_RETRIES) {
              await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
              continue;
            }
            throw dlError;
          }
        }

        if (!bytes || bytes.byteLength > MAX_BYTES) return;

        let body: ArrayBuffer | Uint8Array = bytes;
        let ext = "bin";
        let contentType = sniffContentType(bytes);

        if (images) {
          try {
            const info = await images.info(streamOf(bytes));
            if (info.format === "image/svg+xml") return;
            if ((info.width ?? 0) < MIN_DIMENSION || (info.height ?? 0) < MIN_DIMENSION) return;

            const out = await images
              .input(streamOf(bytes))
              .transform({ width: 1920, height: 1920, fit: "scale-down" })
              .output({ format: "image/webp", quality: 80 });
            body = await out.response().arrayBuffer();
            contentType = "image/webp";
            ext = "webp";
          } catch (convError) {
            console.warn("[images] 변환 실패, 원본을 저장합니다:", url, convError);
          }
        }

        if (!contentType) return; // 이미지가 아닌 응답(HTML 오류 페이지 등)
        if (ext === "bin") ext = contentType.split("/")[1].replace("jpeg", "jpg");

        const key = `${siteId}/${month}/${originId}/${index}.${ext}`;
        await media.put(key, body, { httpMetadata: { contentType } });
        pathsByIndex[index] = `${MEDIA_PREFIX}${key}`;
      } catch (error) {
        console.error("[images] Failed to process image:", url, error);
      }
    }),
  );

  await Promise.allSettled(tasks);
  return pathsByIndex.filter((value): value is string => Boolean(value));
}

/** 저장된 `/media/..` 경로를 외부 소비자용 절대 주소로 바꾼다. 그 밖의 값은 그대로 둔다. */
export function absolutizeMedia(value: unknown, baseUrl: string): unknown {
  if (Array.isArray(value)) return value.map((v) => absolutizeMedia(v, baseUrl));
  if (typeof value === "string" && value.startsWith(MEDIA_PREFIX)) {
    return `${baseUrl.replace(/\/$/, "")}${value}`;
  }
  return value;
}
