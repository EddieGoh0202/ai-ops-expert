// 走应用自身 /api/voice/synthesize 代理，验证浏览器实际使用的那条链路。
import fs from "node:fs";

const base = process.argv[2] || "http://127.0.0.1:9413";
const ref = fs.readFileSync("tmp/ref.wav").toString("base64");
const started = Date.now();
const res = await fetch(base + "/api/voice/synthesize", {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: base },
  body: JSON.stringify({
    consent: true,
    audio: ref,
    text: "舆情监测支持关键词、账号与位置三类盯防。",
    referenceText: "我是舆情哨兵的讲解员，接下来为您演示舆情监测的完整流程。"
  })
});
const elapsed = ((Date.now() - started) / 1000).toFixed(1);
if (!res.ok) {
  console.log("失败", res.status, await res.text());
  process.exit(1);
}
const wav = Buffer.from(await res.arrayBuffer());
fs.writeFileSync("tmp/proxy.wav", wav);
console.log(`代理链路正常，耗时 ${elapsed}s，${(wav.length / 1024).toFixed(0)}KB，类型 ${res.headers.get("content-type")}`);
