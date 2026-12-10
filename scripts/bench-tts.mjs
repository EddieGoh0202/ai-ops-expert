// 对本地 Qwen3-TTS 做一次合成计时，输出 wav 到 tmp/。
import fs from "node:fs";

const ref = fs.readFileSync(process.argv[2] || "tmp/ref.wav");
const text = process.argv[3] || "舆情监测支持关键词、账号与位置三类盯防。";
const transcript = process.argv[4] || "我是舆情哨兵的讲解员，接下来为您演示舆情监测的完整流程。";

const started = Date.now();
const res = await fetch("http://127.0.0.1:9355/synthesize", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ audio: ref.toString("base64"), text, referenceText: transcript })
});
const elapsed = ((Date.now() - started) / 1000).toFixed(1);
if (!res.ok) {
  console.log("失败", res.status, await res.text());
  process.exit(1);
}
const wav = Buffer.from(await res.arrayBuffer());
fs.writeFileSync("tmp/out.wav", wav);
const seconds = (wav.length - 44) / 2 / 24000;
console.log(`合成 ${text.length} 字，耗时 ${elapsed}s，输出 ${(wav.length / 1024).toFixed(0)}KB（约 ${seconds.toFixed(1)}s 音频）`);
