import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { search, modules, allDocs } from "./kb.mjs";
import { answer } from "./answer.mjs";
import { summarize, SAMPLE_TRANSCRIPT } from "./meeting.mjs";
import { GUIDE, GUIDE_INTRO, PRODUCT } from "./persona.mjs";
import { chapters, features } from "./curriculum.mjs";
import { llmStatus } from "./llm.mjs";
import { localVoice } from "./local-voice.mjs";
import { guidesForCites } from "./guide-links.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const PUBLIC = path.join(ROOT, "public");
const OUT = path.join(ROOT, "output");
// 端口优先级：环境变量 > 命令行参数 > 默认值
const PORT = Number(process.env.PORT || process.argv[2] || 9310);
const HOST = process.env.HOST || "127.0.0.1";

fs.mkdirSync(OUT, { recursive: true });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon"
};

function send(res, code, data) {
  const body = typeof data === "string" ? data : JSON.stringify(data);
  res.writeHead(code, {
    "Content-Type": typeof data === "string" ? "text/plain; charset=utf-8" : "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function readBody(req, limit = 512 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        const e = new Error("请求体过大");
        e.status = 413;
        reject(e);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        const e = new Error("JSON 格式错误");
        e.status = 400;
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** 培训会话记录：内存保存，结束时落盘 */
const sessions = new Map();
function getSession(id) {
  const key = String(id || "default").slice(0, 64);
  if (!sessions.has(key)) sessions.set(key, { id: key, startedAt: new Date().toISOString(), steps: [], qa: [] });
  return sessions.get(key);
}

function sessionMarkdown(s) {
  const L = [`# ${PRODUCT} 培训记录`, "", `- 会话：${s.id}`, `- 开始：${new Date(s.startedAt).toLocaleString("zh-CN")}`, `- 结束：${new Date().toLocaleString("zh-CN")}`, ""];
  L.push(`## 讲解进度（${s.steps.length}/${chapters.length}）`, "");
  for (const g of chapters) L.push(`- [${s.steps.includes(g.key) ? "x" : " "}] ${g.title}`);
  L.push("", `## 问答记录（${s.qa.length} 条）`, "");
  const pending = [];
  s.qa.forEach((x, i) => {
    L.push(`### Q${i + 1}. ${x.q}`, "", x.a, "", `> 置信度：${x.confidence === "high" ? "资料覆盖" : "资料未覆盖"}｜依据：${x.cites.join("、") || "无"}`, "");
    if (x.confidence !== "high") pending.push(x.q);
  });
  L.push("## 待产品团队确认", "");
  if (pending.length) pending.forEach((q) => L.push(`- ${q}`));
  else L.push("- 无");
  return L.join("\n");
}

async function api(req, res, url) {
  const p = url.pathname;
  if (p.startsWith("/api/voice/")) return localVoice(req, res, url);

  if (p === "/api/status" && req.method === "GET") {
    return send(res, 200, { product: PRODUCT, llm: llmStatus(), docs: allDocs().length });
  }
  if (p === "/api/guide" && req.method === "GET") {
    return send(res, 200, { intro: GUIDE_INTRO, steps: GUIDE, chapters, features });
  }
  if (p === "/api/modules" && req.method === "GET") {
    return send(res, 200, modules());
  }
  if (p === "/api/search" && req.method === "GET") {
    return send(res, 200, search(url.searchParams.get("q") || "", 5));
  }
  if (p === "/api/meeting/sample" && req.method === "GET") {
    return send(res, 200, { text: SAMPLE_TRANSCRIPT });
  }

  if (req.method !== "POST") return send(res, 404, { error: "not found" });
  const body = await readBody(req);

  if (p === "/api/ask") {
    const q = String(body.question || "").trim().slice(0, 500);
    if (!q) return send(res, 400, { error: "问题不能为空" });
    const r = await answer({ question: q, history: Array.isArray(body.history) ? body.history : [] });
    const s = getSession(body.sessionId);
    s.qa.push({ q, a: r.text, confidence: r.confidence, cites: (r.cites || []).map((c) => c.title) });
    return send(res, 200, {
      text: r.text,
      mode: r.mode,
      note: r.note || "",
      confidence: r.confidence,
      cites: (r.cites || []).map(({ id, module, title, score }) => ({ id, module, title, score })),
      guides: guidesForCites(r.cites || [], q)
    });
  }

  if (p === "/api/guide/progress") {
    if (!chapters.some(({ key }) => key === body?.key)) {
      return send(res, 400, { error: "无效的讲解章节" });
    }
    const s = getSession(body.sessionId);
    if (body.key && !s.steps.includes(body.key)) s.steps.push(String(body.key));
    return send(res, 200, { steps: s.steps });
  }

  if (p === "/api/session/export") {
    const s = getSession(body.sessionId);
    const md = sessionMarkdown(s);
    const file = path.join(OUT, `培训记录-${stamp()}.md`);
    fs.writeFileSync(file, md, "utf8");
    return send(res, 200, { markdown: md, file: path.relative(ROOT, file) });
  }

  if (p === "/api/meeting") {
    const text = String(body.transcript || "").trim();
    if (text.length < 10) return send(res, 400, { error: "会议内容太短" });
    const r = await summarize(text);
    const file = path.join(OUT, `会议纪要-${stamp()}.md`);
    fs.writeFileSync(file, r.markdown, "utf8");
    return send(res, 200, { ...r, file: path.relative(ROOT, file) });
  }

  return send(res, 404, { error: "not found" });
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === "/") rel = "/index.html";
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) return send(res, 403, "forbidden");
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, "not found");
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(buf);
  });
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    try {
      if (url.pathname.startsWith("/api/")) return await api(req, res, url);
      return serveStatic(req, res, url);
    } catch (e) {
      return send(res, e.status || 500, { error: e.message });
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createServer().listen(PORT, HOST, () => {
    const st = llmStatus();
    console.log(`${PRODUCT} AI 运营专家已启动：http://${HOST}:${PORT}`);
    console.log(st.enabled ? `模型：${st.model}` : "未配置模型：问答使用资料直答，纪要使用规则提取");
  });
}
