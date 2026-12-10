/**
 * 生成可公网托管的纯静态演示版（dist/）。
 *
 * 服务端的那套检索、答疑、讲解目录逻辑本身不依赖 Node 的任何能力，
 * 唯一的外部依赖是 kb.mjs 读文件、llm.mjs 发 HTTP、server.mjs 写文件。
 * 所以这里做三件事：知识库打成 JS 模块、模型适配层换成空实现、
 * 前端 fetch 用一个 bridge 就地接管——整个应用就能跑在静态空间里。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const DIST = path.join(ROOT, "dist");

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const write = (rel, text) => {
  const abs = path.join(DIST, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text, "utf8");
};
// 图片必须按二进制搬运，用 utf8 读写会把 PNG 字节改坏
const writeBin = (rel, buf) => {
  const abs = path.join(DIST, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, buf);
};

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

/* ---------- 1. 前端静态资源 ---------- */
for (const f of ["app.js", "style.css", "voice.js", "clone-voice.js", "record-voice.js"]) write(f, read(`public/${f}`));

// 公开版把真实界面截图换成脱敏示意图；路径同时改成文档相对路径，
// 这样 GitHub Pages 的项目子路径也能正确加载。
write("usage-guides.js", read("public/usage-guides.js").replaceAll("/shots/", "figures/"));

const figuresDir = path.join(ROOT, "public", "figures");
if (!fs.existsSync(figuresDir)) throw new Error("缺少 public/figures，请先运行 scripts/make-figures.mjs");
let figureCount = 0;
for (const name of fs.readdirSync(figuresDir)) {
  if (!/\.png$/i.test(name)) continue;
  writeBin(`figures/${name}`, fs.readFileSync(path.join(figuresDir, name)));
  figureCount++;
}

/* ---------- 2. 知识库打成模块 ---------- */
const kbLines = read("data/kb.jsonl")
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter(Boolean);
const docs = kbLines.map((line, i) => {
  try {
    return JSON.parse(line);
  } catch (e) {
    throw new Error(`data/kb.jsonl 第 ${i + 1} 行解析失败：${e.message}`);
  }
});
write("src/kb-data.mjs", `// 由 scripts/build-static.mjs 从 data/kb.jsonl 生成，请勿手改\nexport const KB_DOCS = ${JSON.stringify(docs, null, 0)};\n`);

/* ---------- 3. 服务端模块：只改掉与 Node 绑定的两处 ---------- */
const PATCHES = {
  "answer.mjs": (s) => s,
  "persona.mjs": (s) => s,
  "curriculum.mjs": (s) => s,
  "meeting.mjs": (s) => s,
  // guide-links 原本找 ../public/usage-guides.js，静态版两者同在 dist 根
  "guide-links.mjs": (s) => s.replaceAll('"../public/usage-guides.js"', '"../usage-guides.js"'),
  "kb.mjs": (s) => {
    const head = s.indexOf('import fs from "node:fs"');
    const headEnd = s.indexOf("const KB_PATH");
    const headEndLine = s.indexOf("\n", headEnd);
    if (head < 0 || headEnd < 0 || headEndLine < 0) throw new Error("kb.mjs 头部结构与预期不符");
    s = s.slice(0, head) + 'import { KB_DOCS } from "./kb-data.mjs";\n' + s.slice(headEndLine + 1);

    const start = s.indexOf("export function loadKB()");
    const end = s.indexOf("const docs = loadKB();");
    if (start < 0 || end < 0) throw new Error("loadKB 结构与预期不符");
    return s.slice(0, start) + "export function loadKB() {\n  return KB_DOCS;\n}\n\n" + s.slice(end);
  }
};

for (const [name, patch] of Object.entries(PATCHES)) {
  write(`src/${name}`, patch(read(`src/${name}`)));
}

// 模型适配层：静态版没有后端可代理，直接返回未启用，
// answer/meeting 会自动走各自的降级路径（资料直答 / 规则提取）。
write(
  "src/llm.mjs",
  [
    "// 静态演示版：没有后端代理模型请求，统一按「未配置模型」处理。",
    "export function llmStatus() {",
    "  return { enabled: false, model: \"\", baseUrl: \"\" };",
    "}",
    "",
    "export async function chat() {",
    "  return { ok: false, reason: \"静态演示版未接入模型\" };",
    "}",
    ""
  ].join("\n")
);

/* ---------- 4. 前端 fetch 桥 ---------- */
write("bridge.js", `import { answer } from "./src/answer.mjs";
import { search, modules, allDocs } from "./src/kb.mjs";
import { summarize, SAMPLE_TRANSCRIPT } from "./src/meeting.mjs";
import { PRODUCT } from "./src/persona.mjs";
import { GUIDE, GUIDE_INTRO } from "./src/persona.mjs";
import { chapters, features } from "./src/curriculum.mjs";
import { guidesForCites } from "./src/guide-links.mjs";

/* 把服务端的 /api/* 就地实现一遍。浏览器里跑，没有 Node，也不发网络请求。 */

const sessions = new Map();
function session(id) {
  const key = String(id || "default").slice(0, 64);
  if (!sessions.has(key)) sessions.set(key, { steps: [], qa: [] });
  return sessions.get(key);
}

const reply = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });

function sessionMarkdown(s) {
  const L = ["# " + PRODUCT + " 培训记录", "", "## 讲解进度（" + s.steps.length + "/" + chapters.length + "）", ""];
  for (const c of chapters) L.push("- [" + (s.steps.includes(c.key) ? "x" : " ") + "] " + c.title);
  L.push("", "## 问答记录（" + s.qa.length + " 条）", "");
  s.qa.forEach((x, i) => {
    L.push("### Q" + (i + 1) + ". " + x.q, "", x.a, "", "> 置信度：" + (x.confidence === "high" ? "资料覆盖" : "资料未覆盖") + "｜依据：" + (x.cites.join("、") || "无"), "");
  });
  return L.join("\\n");
}

async function route(pathname, query, body) {
  if (pathname === "/api/status") {
    return reply({ product: PRODUCT, llm: { enabled: false, model: "" }, docs: allDocs().length, static: true });
  }
  if (pathname === "/api/guide") {
    return reply({ intro: GUIDE_INTRO, steps: GUIDE, chapters, features });
  }
  if (pathname === "/api/modules") return reply(modules());
  if (pathname === "/api/search") return reply(search(query.get("q") || "", 5));
  if (pathname === "/api/meeting/sample") return reply({ text: SAMPLE_TRANSCRIPT });

  if (pathname === "/api/ask") {
    const q = String(body.question || "").trim().slice(0, 500);
    if (!q) return reply({ error: "问题不能为空" }, 400);
    const r = await answer({ question: q, history: Array.isArray(body.history) ? body.history : [] });
    const s = session(body.sessionId);
    s.qa.push({ q, a: r.text, confidence: r.confidence, cites: (r.cites || []).map((c) => c.title) });
    return reply({
      text: r.text,
      mode: r.mode,
      note: r.note || "",
      confidence: r.confidence,
      cites: (r.cites || []).map(({ id, module, title, score }) => ({ id, module, title, score })),
      guides: guidesForCites(r.cites || [], q)
    });
  }

  if (pathname === "/api/guide/progress") {
    if (!chapters.some((c) => c.key === body?.key)) return reply({ error: "无效的讲解章节" }, 400);
    const s = session(body.sessionId);
    if (body.key && !s.steps.includes(body.key)) s.steps.push(String(body.key));
    return reply({ steps: s.steps });
  }

  if (pathname === "/api/session/export") {
    return reply({ markdown: sessionMarkdown(session(body.sessionId)), file: "（静态演示版仅在页面上展示，不写文件）" });
  }

  if (pathname === "/api/meeting") {
    const text = String(body.transcript || "").trim();
    if (text.length < 10) return reply({ error: "会议内容太短" }, 400);
    const r = await summarize(text);
    return reply({ ...r, file: "（静态演示版仅在页面上展示，不写文件）" });
  }

  if (pathname.startsWith("/api/voice/")) {
    return reply({ error: "静态演示版没有本地语音模型，讲解使用浏览器音色", ready: false }, 200);
  }

  return reply({ error: "not found" }, 404);
}

const nativeFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input.url;
  const parsed = new URL(url, location.href);
  if (!parsed.pathname.startsWith("/api/")) return nativeFetch(input, init);

  let body = {};
  if (init?.body) {
    try {
      body = JSON.parse(init.body);
    } catch {
      return reply({ error: "JSON 格式错误" }, 400);
    }
  }
  try {
    return await route(parsed.pathname, parsed.searchParams, body);
  } catch (e) {
    return reply({ error: e.message || "服务异常" }, 500);
  }
};

document.documentElement.dataset.demo = "static";
`);

/* ---------- 5. 首页：改相对路径 + 先加载 bridge ---------- */
let html = read("public/index.html");
if (!html.includes('src="/app.js"')) throw new Error("index.html 结构与预期不符：没找到 /app.js");
html = html
  .replace('href="/style.css"', 'href="style.css"')
  .replace(
    '<script type="module" src="/app.js"></script>',
    '<script type="module" src="bridge.js"></script>\n<script type="module" src="app.js"></script>'
  );
write("index.html", html);
write(".nojekyll", "");

const total = fs.readdirSync(DIST, { recursive: true })
  .map((f) => path.join(DIST, f))
  .filter((f) => fs.statSync(f).isFile())
  .reduce((s, f) => s + fs.statSync(f).size, 0);

console.log(
  `静态演示版已生成：dist/（${docs.length} 条知识、${fs.readdirSync(path.join(DIST, "src")).length} 个模块、${figureCount} 张示意图、${Math.round(total / 1024)} KB）`
);
