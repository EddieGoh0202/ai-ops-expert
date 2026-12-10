// 分片并行下载 Qwen3-TTS 大文件：单片失败只重下该片，最后按顺序合并。
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const REPO = "Qwen/Qwen3-TTS-12Hz-0.6B-Base";
const BASE = `https://www.modelscope.cn/api/v1/models/${REPO}/repo?Revision=master&FilePath=`;
const OUT = path.resolve(".tts/models/qwen3-tts");
const CHUNK = 32 * 1024 * 1024;
const CONCURRENCY = 3;

async function head(pathname) {
  const res = await fetch(BASE + encodeURIComponent(pathname), {
    method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(30000)
  });
  return Number(res.headers.get("content-length"));
}

async function fetchRange(pathname, start, end, file) {
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const res = await fetch(BASE + encodeURIComponent(pathname), {
        headers: { Range: `bytes=${start}-${end}` },
        redirect: "follow",
        signal: AbortSignal.timeout(180000)
      });
      if (res.status !== 206) throw new Error(`HTTP ${res.status}`);
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(file));
      const got = fs.statSync(file).size;
      if (got !== end - start + 1) throw new Error(`长度不符 ${got}`);
      return;
    } catch (err) {
      if (attempt === 6) throw err;
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}

async function download(pathname) {
  const dest = path.join(OUT, pathname);
  const size = await head(pathname);
  if (!size) throw new Error(`${pathname} 无法获取长度`);
  if (fs.existsSync(dest) && fs.statSync(dest).size === size) {
    console.log(`跳过 ${pathname}（已完整 ${(size / 2 ** 20).toFixed(0)}MB）`);
    return;
  }
  const parts = [];
  for (let start = 0; start < size; start += CHUNK) {
    parts.push({ start, end: Math.min(start + CHUNK, size) - 1 });
  }
  const dir = dest + ".parts";
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  let done = 0;
  const queue = [...parts.entries()];
  const worker = async () => {
    for (;;) {
      const item = queue.shift();
      if (!item) return;
      const [index, { start, end }] = item;
      const file = path.join(dir, `${index}.bin`);
      if (!(fs.existsSync(file) && fs.statSync(file).size === end - start + 1)) {
        await fetchRange(pathname, start, end, file);
      }
      done++;
      const pct = Math.round((done / parts.length) * 100);
      if (pct % 10 === 0) console.log(`${pathname} ${pct}% (${done}/${parts.length})`);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const out = fs.createWriteStream(dest + ".merging");
  for (let i = 0; i < parts.length; i++) {
    const file = path.join(dir, `${i}.bin`);
    await pipeline(fs.createReadStream(file), out, { end: false });
  }
  await new Promise((r) => out.end(r));
  const merged = fs.statSync(dest + ".merging").size;
  if (merged !== size) throw new Error(`${pathname} 合并后大小不符 ${merged}/${size}`);
  fs.rmSync(dest, { force: true });
  fs.renameSync(dest + ".merging", dest);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`完成 ${pathname} ${(size / 2 ** 20).toFixed(0)}MB`);
}

await download("model.safetensors");
await download("speech_tokenizer/model.safetensors");
console.log("权重下载完成");
