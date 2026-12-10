// 对照 ModelScope 文件清单校验本地权重：大小 + SHA256。
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const REPO = "Qwen/Qwen3-TTS-12Hz-0.6B-Base";
const OUT = path.resolve(".tts/models/qwen3-tts");
const SKIP = new Set([".gitattributes", "README.md"]);
const list = await (await fetch(`https://www.modelscope.cn/api/v1/models/${REPO}/repo/files?Recursive=true`)).json();
let bad = 0;
for (const f of list.Data.Files.filter((x) => x.Type === "blob" && !SKIP.has(x.Path))) {
  const file = path.join(OUT, f.Path);
  if (!fs.existsSync(file)) { console.log("缺失", f.Path); bad++; continue; }
  const size = fs.statSync(file).size;
  if (size !== f.Size) { console.log("大小不符", f.Path, size, f.Size); bad++; continue; }
  if (f.Sha256) {
    const hash = crypto.createHash("sha256");
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
    const got = hash.digest("hex");
    if (got !== f.Sha256) { console.log("哈希不符", f.Path); bad++; continue; }
  }
  console.log("OK", f.Path);
}
console.log(bad ? `校验失败 ${bad} 个` : "全部校验通过");
process.exit(bad ? 1 : 0);
