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
const files = JSON.parse(readFileSync(join(dir, "files.json"), "utf8"));
const BUCKET = "news-factory-media";

function put(f) {
  return new Promise((resolve, reject) => {
    const p = spawn(
      "npx",
      ["wrangler", "r2", "object", "put", `${BUCKET}/${f.key}`, "--file", join(dir, "media", f.key), "--content-type", f.type, target],
      { stdio: "ignore" },
    );
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${f.key} 업로드 실패(${code})`))));
  });
}

let done = 0;
const queue = [...files];
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      await put(f);
      if (++done % 25 === 0) console.log(`${done}/${files.length}`);
    }
  }),
);
console.log("업로드 완료:", done);
