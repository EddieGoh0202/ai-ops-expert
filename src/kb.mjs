import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KB_PATH = path.join(__dirname, "..", "data", "kb.jsonl");

const STOP = new Set([
  "的","了","是","在","和","与","有","吗","呢","啊","吧","我","你","他","她","它",
  "这","那","就","都","也","还","要","会","能","可以","怎么","什么","如何","为什么",
  "请问","一下","这个","那个","我们","你们","他们","一个","哪些","是否","以及","或者"
]);

function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[\s\u3000]+/g, "")
    .replace(/[，。！？、；：""''（）\[\]{}<>《》·…—\-\.,!?;:()"']/g, "");
}

/** 中文按二元组切分，英文数字按词切分。零依赖，够用且可解释。 */
export function tokenize(text) {
  const s = normalize(text);
  const tokens = [];
  const latin = s.match(/[a-z0-9]+/g) || [];
  for (const w of latin) tokens.push(w);
  const cjk = s.replace(/[a-z0-9]+/g, "|").split("|").filter(Boolean);
  for (const seg of cjk) {
    for (let i = 0; i < seg.length; i++) {
      tokens.push(seg[i]);
      if (i < seg.length - 1) tokens.push(seg.slice(i, i + 2));
    }
  }
  return tokens.filter((t) => t && !STOP.has(t));
}

function fieldText(doc) {
  return {
    title: `${doc.title} ${(doc.tags || []).join(" ")}`,
    ask: (doc.ask || []).join(" "),
    content: doc.content || ""
  };
}

export function loadKB() {
  const raw = fs.readFileSync(KB_PATH, "utf8");
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, i) => {
      try {
        return JSON.parse(line);
      } catch (e) {
        console.error(`[kb] 第 ${i + 1} 行 JSON 解析失败，已跳过：${e.message}`);
        return null;
      }
    })
    .filter(Boolean);
}

const docs = loadKB();

/** 建立倒排索引与字段权重 */
const WEIGHTS = { title: 3.2, ask: 2.4, content: 1 };
const index = new Map();
const docLens = [];
const docTokens = [];

docs.forEach((doc, di) => {
  const f = fieldText(doc);
  let totalLen = 0;
  const seen = new Set();
  for (const [field, text] of Object.entries(f)) {
    const toks = tokenize(text);
    totalLen += toks.length;
    for (const tk of toks) {
      seen.add(tk);
      if (!index.has(tk)) index.set(tk, new Map());
      const posting = index.get(tk);
      const prev = posting.get(di) || 0;
      posting.set(di, prev + WEIGHTS[field]);
    }
  }
  docTokens[di] = seen;
  docLens[di] = Math.max(totalLen, 1);
});

const N = docs.length;
const avgLen = docLens.reduce((a, b) => a + b, 0) / Math.max(N, 1);
const MAX_IDF = Math.log(1 + (N + 0.5) / 0.5);

/**
 * 问题对某个文档的「覆盖度」：把问题拆成词，按信息量加权，
 * 看这个文档里到底出现了多少。它是判断「资料能不能回答」的主依据——
 * BM25 分数只说明谁最像，覆盖度才说明资料够不够。
 */
function coverage(qTokens, di) {
  let total = 0;
  let hit = 0;
  const missing = [];
  for (const tk of new Set(qTokens)) {
    const posting = index.get(tk);
    const spec = tk.length >= 2 ? 1 : 0.25;
    const idf = posting
      ? Math.log(1 + (N - posting.size + 0.5) / (posting.size + 0.5))
      : MAX_IDF * 1.6; // 资料里根本没出现过的词，是强边界信号
    const w = spec * Math.max(idf, 0.15);
    total += w;
    if (docTokens[di].has(tk)) hit += w;
    else if (!posting && tk.length >= 2) missing.push(tk);
  }
  return { cover: total ? hit / total : 0, missing };
}

/** BM25 变体：字段加权 + 长度归一 */
export function search(query, topK = 4) {
  const qTokens = tokenize(query);
  if (!qTokens.length) return [];
  const scores = new Map();
  const k1 = 1.4;
  const b = 0.75;

  for (const tk of qTokens) {
    const posting = index.get(tk);
    if (!posting) continue;
    const df = posting.size;
    const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
    for (const [di, weight] of posting) {
      const tf = weight;
      const norm = 1 - b + b * (docLens[di] / avgLen);
      const s = idf * ((tf * (k1 + 1)) / (tf + k1 * norm));
      scores.set(di, (scores.get(di) || 0) + s);
    }
  }

  // 完整短语命中额外加分，避免「监测」这类高频词主导结果
  const q = normalize(query);
  for (let di = 0; di < docs.length; di++) {
    const hay = normalize(
      `${docs[di].title}${(docs[di].tags || []).join("")}${(docs[di].ask || []).join("")}${docs[di].content}`
    );
    if (q.length >= 3 && hay.includes(q)) scores.set(di, (scores.get(di) || 0) + 6);
  }

  return [...scores.entries()]
    .sort((a, b2) => b2[1] - a[1])
    .slice(0, topK)
    .map(([di, score]) => {
      const c = coverage(qTokens, di);
      return {
        ...docs[di],
        score: Number(score.toFixed(3)),
        cover: Number(c.cover.toFixed(3)),
        missing: c.missing.slice(0, 4)
      };
    });
}

export function getDoc(id) {
  return docs.find((d) => d.id === id) || null;
}

export function allDocs() {
  return docs.map(({ content, ...rest }) => rest);
}

export function modules() {
  const map = new Map();
  for (const d of docs) {
    if (!map.has(d.module)) map.set(d.module, []);
    map.get(d.module).push({ id: d.id, title: d.title, content: d.content });
  }
  return [...map.entries()].map(([name, items]) => ({ name, items }));
}
