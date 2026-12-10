import { createVoice, splitSpeech } from "./voice.js";
import { setupCloneVoice } from "./clone-voice.js";

const $ = (s) => document.querySelector(s);
const sessionId = "s-" + Date.now().toString(36);
const history = [];
let chapters = [];
let features = [];
let busy = false;
let playback = null;
let revision = 0;
let progressWrite = Promise.resolve();

async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || r.status);
  return data;
}

/* ---------- 语音：浏览器自带 TTS / 语音识别，不出镜 ---------- */
function onSpeaking(active) {
  $("#avatarCard").classList.toggle("talking", active);
  $("#voiceDot").classList.toggle("speaking", active);
}
const browserVoice = createVoice({ onSpeaking });
const cloneVoice = setupCloneVoice({ interrupt: pausePlayback, onSpeaking });
const voice = {
  stop() { browserVoice.stop(); cloneVoice.stop(); },
  play(text) { return (cloneVoice.enabled() ? cloneVoice : browserVoice).play(text); }
};

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
if (SR) {
  const rec = new SR();
  rec.lang = "zh-CN";
  rec.interimResults = false;
  rec.onresult = (e) => {
    $("#askInput").value = e.results[0][0].transcript;
    $("#askForm").requestSubmit();
  };
  rec.onend = () => $("#btnMic").classList.remove("on");
  $("#btnMic").onclick = () => {
    pausePlayback();
    $("#btnMic").classList.add("on");
    try { rec.start(); } catch { $("#btnMic").classList.remove("on"); }
  };
} else {
  $("#btnMic").disabled = true;
  $("#btnMic").title = "当前浏览器不支持语音识别";
}

/* ---------- 对话 ---------- */
function addMsg(role, text, { tag = "", cites = [], confidence = "", guides = [] } = {}) {
  const el = document.createElement("div");
  el.className = "msg " + role;
  if (tag) {
    const t = document.createElement("span");
    t.className = "tag";
    t.textContent = tag;
    el.appendChild(t);
  }
  el.appendChild(document.createTextNode(text));
  if (role === "bot" && confidence) {
    const c = document.createElement("span");
    c.className = "cite" + (confidence === "low" ? " low" : "");
    c.textContent = confidence === "low" ? "⚠ 资料未覆盖，已记入待确认清单" : "依据：" + cites.map((x) => x.title).join("；");
    el.appendChild(c);
  }
  if (role === "bot" && guides.length) {
    const box = document.createElement("div");
    box.className = "guide-jump";
    box.append(document.createTextNode("操作手册："));
    for (const g of guides) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "guide-link";
      b.textContent = g.title;
      b.onclick = () => void openGuide(g.id);
      box.appendChild(b);
    }
    el.appendChild(box);
  }
  $("#msgs").appendChild(el);
  $("#msgs").scrollTop = $("#msgs").scrollHeight;
  return el;
}

function setSuggest(list) {
  const box = $("#suggest");
  box.innerHTML = "";
  for (const q of list || []) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = q;
    b.onclick = () => ask(q);
    box.appendChild(b);
  }
}

async function ask(q) {
  if (busy || !q.trim()) return;
  busy = true;
  pausePlayback();
  const askedDuring = revision;
  addMsg("user", q);
  history.push({ role: "user", content: q });
  const pending = addMsg("bot", "思考中…");
  try {
    const r = await api("/api/ask", { question: q, history: history.slice(-6), sessionId });
    pending.remove();
    addMsg("bot", r.text + (r.note ? "\n（" + r.note + "）" : ""), {
      cites: r.cites,
      confidence: r.confidence,
      guides: r.guides || []
    });
    history.push({ role: "assistant", content: r.text });
    if (askedDuring === revision && $("#ttsOn").checked) void voice.play(r.text);
  } catch (e) {
    pending.textContent = "出错了：" + e.message;
  } finally {
    busy = false;
  }
}

/* ---------- 主动讲解 ---------- */
function selectMode() {
  const mode = $("#lessonMode").value;
  const target = $("#lessonTarget");
  $("#lessonTargetWrap").hidden = mode === "full";
  $("#lessonTargetLabel").textContent = mode === "feature" ? "选择功能点" : "选择章节";
  $("#lessonHint").textContent = {
    full: `从产品定位开始，连续讲完全部 ${chapters.length} 章。`,
    chapter: "讲完所选章节后停止。",
    feature: "只讲所选功能，方便培训现场按需展开。"
  }[mode];
  target.replaceChildren();
  if (mode === "chapter") {
    chapters.forEach((chapter, index) =>
      target.add(new Option(`${index + 1}. ${chapter.title}`, chapter.key)));
  } else if (mode === "feature") {
    const groups = new Map();
    for (const feature of features) {
      if (!groups.has(feature.module)) {
        const group = document.createElement("optgroup");
        group.label = feature.module;
        groups.set(feature.module, group);
        target.appendChild(group);
      }
      groups.get(feature.module).appendChild(new Option(feature.title, feature.id));
    }
  }
}

function renderPoints(step) {
  const box = $("#pointsPanel");
  if (!step?.points) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const ul = $("#pointList");
  ul.innerHTML = "";
  for (const p of step.points) {
    const li = document.createElement("li");
    li.textContent = p;
    ul.appendChild(li);
  }
  $("#demoHint").textContent = step.demo ? "演示提示：" + step.demo : "";
}

function updatePlayback(message) {
  const p = playback;
  $("#playbackState").textContent = !p ? message : `${message} · ${p.mode === "full" ? `${p.index + 1}/${p.items.length} · ` : ""}${p.items[p.index].title}`;
  $("#btnPause").disabled = !p || p.state === "done" || p.state === "reading";
  $("#btnPause").textContent = p?.state === "paused" ? "继续讲解" : "暂停";
  $("#btnNext").disabled = !p || p.state === "done" || p.index >= p.items.length - 1;
}

function pausePlayback() {
  revision++;
  voice.stop();
  if (playback?.state === "playing") {
    playback.state = "paused";
    updatePlayback("已暂停");
  }
}

async function runPlayback() {
  const p = playback;
  const run = ++revision;
  voice.stop();
  p.state = "playing";
  while (run === revision) {
    const item = p.items[p.index];
    const withVoice = $("#ttsOn").checked;
    updatePlayback(withVoice ? "正在播报" : "文字讲解");
    const clone = cloneVoice.enabled();
    if (!p.lines) {
      renderPoints(item);
      addMsg("bot", item.talk, { tag: item.title });
      history.push({ role: "assistant", content: item.talk });
      setSuggest(item.ask);
    }
    if (!p.lines || p.clone !== clone) {
      p.lines = clone ? [item.talk] : splitSpeech(item.talk);
      p.line = 0;
      p.clone = clone;
    }
    if (withVoice && p.line < p.lines.length) {
      const result = await voice.play(p.lines[p.line]);
      if (run !== revision) return;
      if (result !== "ended") {
        p.state = "paused";
        updatePlayback("语音播报未完成。可重试，或关闭语音后继续");
        return;
      }
      p.line++;
      continue;
    }
    if (item.key) {
      progressWrite = progressWrite.then(() => api("/api/guide/progress", { sessionId, key: item.key }))
        .catch(() => addMsg("bot", "本章进度保存失败，可重讲本章后再导出。"));
    }
    if (p.index === p.items.length - 1) {
      p.state = "done";
      updatePlayback(p.mode === "full" ? "完整讲解已结束" : "讲解已结束");
      return;
    }
    if (!withVoice) {
      p.state = "reading";
      updatePlayback("本章文字已展示，点击下一章继续");
      return;
    }
    p.index++;
    p.lines = null;
  }
}

function startPlayback() {
  const mode = $("#lessonMode").value;
  const id = $("#lessonTarget").value;
  const feature = features.find((entry) => entry.id === id);
  const items = mode === "full" ? chapters : mode === "chapter"
    ? chapters.filter((chapter) => chapter.key === id)
    : feature ? [{ title: feature.title, talk: feature.content }] : [];
  if (!items.length) return;
  playback = { mode, items, index: 0, lines: null };
  void runPlayback();
}

$("#lessonMode").onchange = selectMode;
$("#btnStart").onclick = startPlayback;
$("#btnPause").onclick = () => {
  if (playback?.state === "playing") pausePlayback();
  else if (playback?.state === "paused") void runPlayback();
};
$("#btnNext").onclick = () => {
  if (!playback || playback.index >= playback.items.length - 1) return;
  playback.index++;
  playback.lines = null;
  void runPlayback();
};
$("#ttsOn").onchange = () => {
  if (playback?.state === "playing") void runPlayback();
  else voice.stop();
};
$("#askForm").onsubmit = (e) => {
  e.preventDefault();
  const q = $("#askInput").value.trim();
  $("#askInput").value = "";
  ask(q);
};

$("#btnExport").onclick = async () => {
  try {
    await progressWrite;
    const r = await api("/api/session/export", { sessionId });
    addMsg("bot", "培训记录已保存到 " + r.file + "\n\n" + r.markdown);
  } catch (e) {
    addMsg("bot", "导出失败：" + e.message);
  }
};

/* ---------- 会议纪要 ---------- */
$("#btnSample").onclick = async () => ($("#transcript").value = (await api("/api/meeting/sample")).text);
$("#btnSummarize").onclick = async () => {
  const btn = $("#btnSummarize");
  btn.disabled = true;
  btn.textContent = "整理中…";
  try {
    const r = await api("/api/meeting", { transcript: $("#transcript").value });
    $("#minutes").classList.remove("empty");
    $("#minutes").textContent = r.markdown + "\n\n已保存：" + r.file;
  } catch (e) {
    $("#minutes").textContent = "出错了：" + e.message;
  } finally {
    btn.disabled = false;
    btn.textContent = "生成纪要";
  }
};
$("#btnCopy").onclick = () => navigator.clipboard?.writeText($("#minutes").textContent);

/* ---------- 知识库 ---------- */
let kbTimer;
let kbRequest = 0;
let guideCatalog;
const kbText = (tag, text, className) => {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
};

function renderGuide(guide) {
  const panel = document.createElement("details");
  panel.className = "kb-guide";
  panel.id = "guide-" + guide.id;
  panel.dataset.guideId = guide.id;
  const title = document.createElement("summary");
  title.append(kbText("strong", guide.title), kbText("small", guide.module));
  const body = document.createElement("div");
  body.className = "kb-guide-body";
  body.append(kbText("p", guide.summary));
  if (guide.steps.length) {
    const list = document.createElement("ol");
    list.append(...guide.steps.map((step) => kbText("li", step)));
    body.append(list);
  }
  if (guide.images?.length) {
    const gallery = document.createElement("div");
    gallery.className = "kb-shots";
    gallery.append(...guide.images.map((shot) => {
      const fig = document.createElement("figure");
      fig.className = "kb-shot";
      const img = document.createElement("img");
      img.src = shot.src;
      img.alt = shot.caption || guide.title;
      img.loading = "lazy";
      fig.append(img, kbText("figcaption", shot.caption || ""));
      return fig;
    }));
    body.append(gallery);
  }
  if (guide.note) body.append(kbText("p", guide.note, "kb-guide-note"));
  panel.append(title, body);
  return panel;
}

// 从对话跳转到对应操作手册：切页签、切类型、清筛选、展开并滚动定位。
async function openGuide(guideId) {
  document.querySelector('.tab[data-tab="kb"]')?.click();
  $("#kbKind").value = "guides";
  $("#kbQuery").value = "";
  $("#kbModule").value = "";
  guideCatalog ??= (await import("./usage-guides.js")).usageGuides;
  await loadKB();
  const target = document.getElementById("guide-" + guideId);
  if (!target) return false;
  target.open = true;
  target.scrollIntoView({ block: "start", behavior: "smooth" });
  target.classList.add("kb-guide-focus");
  setTimeout(() => target.classList.remove("kb-guide-focus"), 1600);
  return true;
}

const guideTitles = new Map();
async function guideTitle(id) {
  guideCatalog ??= (await import("./usage-guides.js")).usageGuides;
  if (!guideTitles.size) for (const g of guideCatalog) guideTitles.set(g.id, g.title);
  return guideTitles.get(id) || "";
}

async function loadKB() {
  const request = ++kbRequest;
  const box = $("#kbList");
  const status = $("#kbStatus");
  const modulePicker = $("#kbModule");
  const guidesMode = $("#kbKind").value === "guides";
  const q = $("#kbQuery").value.trim();
  $("#kbModuleControl").hidden = !guidesMode;
  status.textContent = "正在加载…";
  box.replaceChildren();
  try {
    if (guidesMode) {
      guideCatalog ??= (await import("./usage-guides.js")).usageGuides;
      if (request !== kbRequest) return;
      if (modulePicker.options.length === 1) {
        for (const name of new Set(guideCatalog.map((guide) => guide.module))) modulePicker.add(new Option(name, name));
      }
      const normalize = (s) => s.toLowerCase().replace(/\s+/g, "");
      const results = guideCatalog.filter((guide) => {
        if (modulePicker.value && guide.module !== modulePicker.value) return false;
        const searchable = [guide.title, guide.module, guide.summary, ...guide.steps, ...(guide.keywords ?? [])];
        return q.split(/\s+/).every((word) => searchable.some((s) => normalize(s).includes(normalize(word))));
      });
      box.replaceChildren(...results.map(renderGuide));
      status.textContent = results.length ? `共 ${results.length} 篇指南，点击标题查看。` : "没有匹配的指南，请更换关键词或模块。";
      return;
    }
    const data = q ? await api("/api/search?q=" + encodeURIComponent(q))
      : (await api("/api/modules")).flatMap((m) => m.items.map((it) => ({ ...it, module: m.name })));
    if (request !== kbRequest) return;
    box.replaceChildren(...data.map((entry) => {
      const card = document.createElement("article");
      card.className = "kb-item";
      card.append(kbText("small", entry.module), kbText("b", entry.title), kbText("p", entry.content || ""));
      return card;
    }));
    status.textContent = data.length ? `显示 ${data.length} 条知识条目。` : "没有匹配的知识条目，请更换关键词。";
  } catch {
    if (request === kbRequest) status.textContent = "知识库加载失败，请切换内容类型或刷新后重试。";
  }
}
function refreshKB() {
  clearTimeout(kbTimer);
  void loadKB();
}
$("#kbQuery").oninput = () => {
  clearTimeout(kbTimer);
  kbRequest++;
  kbTimer = setTimeout(refreshKB, 200);
};
$("#kbKind").onchange = $("#kbModule").onchange = refreshKB;

/* ---------- Tab 与初始化 ---------- */
document.querySelectorAll(".tab").forEach((t) =>
  t.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === t));
    document.querySelectorAll(".pane").forEach((p) => p.classList.toggle("active", p.id === "pane-" + t.dataset.tab));
    if (t.dataset.tab !== "guide") pausePlayback();
    if (t.dataset.tab === "kb" && !$("#kbList").children.length) refreshKB();
  })
);

(async () => {
  const [st, g] = await Promise.all([api("/api/status"), api("/api/guide")]);
  $("#status").textContent = `知识条目 ${st.docs} · ${st.llm.enabled ? "模型 " + st.llm.model : "资料直答模式（未接模型）"}`;
  chapters = g.chapters;
  features = g.features;
  selectMode();
  $("#lessonMode").disabled = false;
  $("#btnStart").disabled = false;
  updatePlayback("等待开始");
  addMsg("bot", "您好，我是 舆情哨兵的 AI 运营专家小卫。您可以听完整讲解，也可以选一个章节或功能点。");
  setSuggest(["你们产品优势是什么？", "AI 研判准不准？"]);
})().catch(() => updatePlayback("讲解目录加载失败，请刷新后重试。"));
