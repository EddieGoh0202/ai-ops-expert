// 从 ModelScope 拉取 Qwen3-TTS 权重到 .tts/models/qwen3-tts。
// 用 Node 内置 fetch 流式落盘，已完整的文件自动跳过，便于中断后续传。
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const REPO = "Qwen/Qwen3-TTS-12Hz-0.6B-Base";
const API = `https://www.modelscope.cn/api/v1/models/${REPO}/repo/files?Recursive=true`;
const BASE = `https://www.modelscope.cn/models/${REPO}/resolve/master/`;
const OUT = path.resolve(".tts/models/qwen3-tts");
const SKIP = new Set([".gitattributes", "README.md"]);

const list = await (await fetch(API)).json();
const files = (list?.Data?.Files || []).filter((f) => f.Type === "blob" && !SKIP.has(f.Path));
if (!files.length) throw new Error("ModelScope 文件列表为空，检查网络或仓库名");

let total = 0;
for (const file of files) {
  const dest = path.join(OUT, file.Path);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (fs.existsSync(dest) && fs.statSync(dest).size === file.Size) {
    console.log(`跳过 ${file.Path}（已完整）`);
    total += file.Size;
    continue;
  }
  const url = BASE + file.Path.split("/").map(encodeURIComponent).join("/");
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`${file.Path} 下载失败 HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(dest + ".part"));
  const size = fs.statSync(dest + ".part").size;
  if (size !== file.Size) throw new Error(`${file.Path} 大小不符：${size}/${file.Size}`);
  fs.renameSync(dest + ".part", dest);
  total += size;
  console.log(`完成 ${file.Path} ${(size / 2 ** 20).toFixed(1)}MB`);
}
console.log(`全部就绪，共 ${(total / 2 ** 20).toFixed(0)}MB → ${OUT}`);
