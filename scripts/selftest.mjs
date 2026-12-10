import assert from "node:assert/strict";
import { search } from "../src/kb.mjs";
import { allDocs } from "../src/kb.mjs";
import { answer } from "../src/answer.mjs";
import { summarize, SAMPLE_TRANSCRIPT } from "../src/meeting.mjs";
import { createServer } from "../src/server.mjs";
import { GUIDE } from "../src/persona.mjs";
import { guidesForCites, KB_TO_GUIDES } from "../src/guide-links.mjs";
import { usageGuides } from "../public/usage-guides.js";

let pass = 0;
async function t(name, fn) {
  await fn();
  pass++;
  console.log("✓", name);
}

const CASES = [
  ["最多能开几个AI专家", "ai-judge-config"],
  ["预警能推到微信吗", "alert"],
  ["怎么屏蔽营销号", "monitor-noise"],
  ["事件报告包含什么", "report-event"],
  ["能按位置监测吗", "location-monitor"],
  ["以图搜视频怎么用", "tools-image"],
  ["你们产品优势是什么", "value-positioning"],
  ["监测报告最大跨度多久", "report-monitor"]
];

await t("检索命中（Top1）", () => {
  for (const [q, id] of CASES) {
    const top = search(q, 3)[0];
    assert.equal(top?.id, id, `「${q}」期望 ${id}，实际 ${top?.id}（${top?.score}）`);
  }
});

await t("覆盖内问题高置信直答", async () => {
  const r = await answer({ question: "最多能绑定几个微信账号" });
  assert.equal(r.confidence, "high");
  assert.match(r.text, /20/);
});

await t("超范围问题拒绝编造", async () => {
  const OOS = [
    "你们和竞品A比价格便宜多少",
    "支持对接飞书吗",
    "能私有化部署吗",
    "交付周期多久",
    "有等保三级证书吗",
    "有哪些客户案例"
  ];
  for (const q of OOS) {
    const r = await answer({ question: q });
    assert.equal(r.confidence, "low", `「${q}」应为低置信，实际 top=${r.cites?.[0]?.id}`);
    assert.match(r.text, /确认/);
    assert.ok(!/应答口径|介绍时应如实|建议的演示动线是/.test(r.text), `「${q}」出现了内部话术`);
  }
});

await t("越界但仍给出已有事实（企业微信）", async () => {
  const r = await answer({ question: "预警能推到企业微信吗" });
  assert.equal(r.confidence, "low");
  assert.match(r.text, /微信公众号|20/);
  assert.match(r.text, /确认/);
});

await t("资料未覆盖的产品参数不硬答", async () => {
  for (const q of ["支持几个人同时用", "有没有手机App", "关键字配多少条合适"]) {
    const r = await answer({ question: q });
    assert.equal(r.confidence, "low", `「${q}」不应判为已覆盖`);
  }
});

await t("讲解脚本结构完整", () => {
  assert.equal(GUIDE.length, 7);
  for (const s of GUIDE) {
    assert.ok(s.points?.length >= 2, `${s.key} 缺少要点`);
    assert.ok(s.demo, `${s.key} 缺少演示提示`);
    assert.ok(s.talk.length < 400, `${s.key} 讲解过长`);
  }
});

await t("会议纪要规则提取", async () => {
  const r = await summarize(SAMPLE_TRANSCRIPT);
  assert.deepEqual(r.speakers.sort(), ["李顾问", "王经理"].sort());
  assert.ok(r.questions.length >= 2, "应识别客户提问");
  assert.ok(r.actions.some((a) => a.due.includes("下周三")), "应识别「下周三」截止时间");
  assert.match(r.markdown, /## 五、待办事项/);
});

await t("指南映射覆盖全部知识条目", () => {
  const guideIds = new Set(usageGuides.map((g) => g.id));
  const kbIds = new Set(allDocs().map((d) => d.id));
  for (const id of kbIds) {
    assert.ok(Object.hasOwn(KB_TO_GUIDES, id), `知识条目 ${id} 未配置指南映射`);
    for (const guideId of KB_TO_GUIDES[id]) {
      assert.ok(guideIds.has(guideId), `${id} 指向不存在的指南 ${guideId}`);
    }
  }
  for (const id of Object.keys(KB_TO_GUIDES)) {
    assert.ok(kbIds.has(id), `映射里的 ${id} 不在知识库中`);
  }
});

await t("对话按问题给出操作手册", async () => {
  const CASES = [
    ["AI报告怎么生成", "report-overview"],
    ["监测方案怎么创建", "monitor-plan"],
    ["AI专家怎么创建", "ai-judge-config"],
    ["预警能推到微信吗", "alert"]
  ];
  for (const [q, id] of CASES) {
    const r = await answer({ question: q });
    const guides = guidesForCites(r.cites, q);
    assert.equal(guides[0]?.id, id, `「${q}」期望 ${id}，实际 ${guides.map((g) => g.id).join(",") || "无"}`);
    assert.ok(guides[0].title, "指南应带标题");
  }
  assert.deepEqual(guidesForCites([]), [], "无命中时不返回指南");
  assert.deepEqual(guidesForCites([], "你们和竞品A比价格便宜多少"), [], "超范围问题不返回指南");
});

await t("HTTP 接口端到端", async () => {
  const srv = createServer().listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const home = await fetch(base + "/");
    assert.equal(home.status, 200);
    assert.match(await home.text(), /AI 运营专家/);
    const g = await (await fetch(base + "/api/guide")).json();
    assert.equal(g.steps.length, 7);
    const a = await fetch(base + "/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: "AI研判有什么用", sessionId: "t" }) });
    assert.equal(a.status, 200);
    const answerJson = await a.json();
    assert.equal(answerJson.cites[0].id, "ai-judge");
    assert.equal(answerJson.guides[0].id, "ai-judge-config", "应给出对应的操作手册");
    const shot = await fetch(base + "/shots/report-tab-event.png");
    assert.equal(shot.status, 200);
    assert.equal(shot.headers.get("content-type"), "image/png", "截图需按图片类型返回");
    const ex = await (await fetch(base + "/api/session/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: "t" }) })).json();
    assert.match(ex.markdown, /AI研判有什么用/);
    const trav = await fetch(base + "/..%2f..%2fpackage.json");
    assert.notEqual(trav.status, 200, "不得越权读取文件");
  } finally {
    srv.close();
  }
});

await t("HTTP 异常输入", async () => {
  const srv = createServer().listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (p, body) =>
    fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body });
  try {
    assert.equal((await post("/api/ask", JSON.stringify({ question: "  " }))).status, 400);
    assert.equal((await post("/api/ask", "{bad json")).status, 400);
    assert.equal((await post("/api/meeting", JSON.stringify({ transcript: "太短" }))).status, 400);
    const mods = await (await fetch(base + "/api/modules")).json();
    assert.ok(mods.length >= 6, "应返回模块分组");
    assert.ok(mods[0].items[0].content, "知识库浏览应带正文");
    const long = await post("/api/ask", JSON.stringify({ question: "预警".repeat(400) }));
    assert.equal(long.status, 200);
  } finally {
    srv.close();
  }
});

console.log(`\n全部通过：${pass} 项`);
