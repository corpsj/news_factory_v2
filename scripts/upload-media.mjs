// migrate-from-supabase.mjs media 로 내려받은 파일을 R2(news-factory-media)에 올린다.
//   node scripts/upload-media.mjs <출력폴더> --local|--remote
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";

const [dir, target] = process.argv.slice(2);
if (!dir || !["--local", "--remote"].includes(target)) {
  console.error("사용법: node scripts/upload-media.mjs <출력폴더> --local|--remote");
  process.exit(1);
}
const start = Number(process.env.START ?? 0); // 중단됐다면 START=<마지막 진행 수 - 200> 으로 이어서 올린다(R2 put은 덮어쓰기라 안전)
const files = JSON.parse(readFileSync(join(dir, "files.json"), "utf8")).slice(start);
const BUCKET = "news-factory-media";

function put(f) {
  return new Promise((resolve, reject) => {
    const p = spawn(
      "./node_modules/.bin/wrangler",
      ["r2", "object", "put", `${BUCKET}/${f.key}`, "--file", join(dir, "media", f.key), "--content-type", f.type, target],
      { stdio: "ignore" },
    );
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${f.key} 업로드 실패(${code})`))));
  });
}

let done = 0;
const failed = [];
const queue = [...files];
await Promise.all(
  Array.from({ length: 6 }, async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      for (let attempt = 1; ; attempt++) {
        try {
          await put(f);
          break;
        } catch (e) {
          if (attempt >= 5) {
            failed.push(f.key);
            break;
          }
          await new Promise((r) => setTimeout(r, 2000 * attempt));
        }
      }
      if (++done % 25 === 0) console.log(`${done}/${files.length}`);
    }
  }),
);
console.log("업로드 완료:", done - failed.length, "실패:", failed.length);
if (failed.length) console.log(failed.join("\n"));
