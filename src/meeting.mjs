import { chat, llmStatus } from "./llm.mjs";

const TIME_RE = /((?:本|下|上)?周[一二三四五六日天]|本周|下周|本月|下月|今天|明天|后天|\d{1,2}[月/]\d{1,2}|\d{1,2}号|月底|季度末|尽快|一周内|三个工作日|之前)/g;
const DONE_RE = /(确定|定了|定了下来|决定|结论|一致同意|就这么|敲定|确认|通过)/;
const TODO_RE = /(负责|跟进|安排|落实|对接|提供|整理|输出|推进|协调|反馈|提交|排期|给到|出一版|出个|出份|出方案|发一份|发一版|做一版|准备一版|同步一版)/;
const ASK_RE = /(吗|呢|怎么|如何|能否|是否|多少|什么|哪|会不会|有没有|可不可以)/;

function splitTurns(text) {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line, i) => {
      const m = line.match(/^([^\s：:，。！？]{1,12})[：:]\s*(.+)$/);
      if (m && !/[，。！？]/.test(m[1])) return { speaker: m[1], text: m[2], idx: i };
      return { speaker: null, text: line, idx: i };
    });
}

function uniq(arr, keyFn = (x) => x) {
  const seen = new Set();
  return arr.filter((x) => {
    const k = keyFn(x);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function ruleBased(transcript) {
  const turns = splitTurns(transcript);
  const speakers = [...new Set(turns.map((t) => t.speaker).filter(Boolean))];
  const questions = uniq(
    turns.filter((t) => t.speaker && ASK_RE.test(t.text) && t.text.length > 6).map((t) => ({
      who: t.speaker,
      q: t.text.replace(/[。！]+$/, "")
    })),
    (x) => x.q.slice(0, 16)
  ).slice(0, 8);

  const decisions = uniq(
    turns.filter((t) => DONE_RE.test(t.text) && t.text.length > 8).map((t) => ({
      who: t.speaker || "会议",
      text: t.text
    })),
    (x) => x.text.slice(0, 18)
  ).slice(0, 6);

  const actions = uniq(
    turns.filter((t) => TODO_RE.test(t.text) && t.text.length > 8).map((t) => {
      const due = (t.text.match(TIME_RE) || [])[0] || "";
      return { owner: t.speaker || "待定", task: t.text, due };
    }),
    (x) => x.task.slice(0, 18)
  ).slice(0, 8);

  return { turns: turns.length, speakers, questions, decisions, actions };
}

export function toMarkdown(result, title = "会议纪要") {
  const L = [];
  L.push(`# ${title}`);
  L.push("");
  L.push(`> 生成时间：${new Date().toLocaleString("zh-CN")}｜方式：${result.mode === "llm" ? "模型整理" : "规则提取（未配置模型）"}`);
  L.push("");
  L.push("## 一、会议概览");
  L.push("");
  L.push(`- 有效发言：${result.turns} 条`);
  L.push(`- 参与人：${result.speakers.length ? result.speakers.join("、") : "未识别说话人"}`);
  L.push("");
  if (result.topics?.length) {
    L.push("## 二、核心议题");
    L.push("");
    for (const t of result.topics) L.push(`- **${t.title}**：${t.summary}`);
    L.push("");
  }
  L.push("## 三、客户问题与关注点");
  L.push("");
  if (result.questions.length) {
    for (const q of result.questions) L.push(`- ${q.who ? `${q.who}：` : ""}${q.q}`);
  } else L.push("- 本次未识别到明确提问");
  L.push("");
  L.push("## 四、已达成结论");
  L.push("");
  if (result.decisions.length) {
    for (const d of result.decisions) L.push(`- ${d.who ? `${d.who}：` : ""}${d.text}`);
  } else L.push("- 暂无明确结论记录");
  L.push("");
  L.push("## 五、待办事项");
  L.push("");
  if (result.actions.length) {
    L.push("| 责任人 | 事项 | 时间 |");
    L.push("| --- | --- | --- |");
    for (const a of result.actions) L.push(`| ${a.owner} | ${a.task} | ${a.due || "待定"} |`);
  } else L.push("- 暂无待办");
  L.push("");
  if (result.notes?.length) {
    L.push("## 六、备注");
    L.push("");
    for (const n of result.notes) L.push(`- ${n}`);
    L.push("");
  }
  return L.join("\n");
}

const LLM_PROMPT = `你是会议纪要助手。把下面的会议转写整理成 JSON，字段：
{"topics":[{"title":"","summary":""}],"questions":[{"who":"","q":""}],"decisions":[{"who":"","text":""}],"actions":[{"owner":"","task":"","due":""}],"notes":[""]}
要求：只提取原文有的信息；topics 3-5 条；actions 必须可执行且写清责任人，没有责任人写「待定」；时间没提到就留空字符串；不要编造。
只输出 JSON，不要 Markdown 代码块。`;

export async function summarize(transcript) {
  const base = ruleBased(transcript);
  const status = llmStatus();

  if (!status.enabled) {
    const result = { ...base, mode: "rule", notes: ["未配置模型，以上为规则提取结果；配置模型后可生成议题归纳与结论摘要。"] };
    return { ...result, markdown: toMarkdown(result) };
  }

  const r = await chat(
    [
      { role: "system", content: LLM_PROMPT },
      { role: "user", content: transcript.slice(0, 12000) }
    ],
    { temperature: 0.2, maxTokens: 1400 }
  );

  if (!r.ok) {
    const result = { ...base, mode: "rule", notes: [`模型调用失败（${r.reason}），已降级为规则提取。`] };
    return { ...result, markdown: toMarkdown(result) };
  }

  try {
    const json = JSON.parse(r.text.replace(/^```json\s*|```$/g, "").trim());
    const result = {
      mode: "llm",
      turns: base.turns,
      speakers: base.speakers,
      topics: json.topics || [],
      questions: json.questions?.length ? json.questions : base.questions,
      decisions: json.decisions?.length ? json.decisions : base.decisions,
      actions: json.actions?.length ? json.actions : base.actions,
      notes: json.notes || []
    };
    return { ...result, markdown: toMarkdown(result) };
  } catch {
    const result = { ...base, mode: "rule", notes: ["模型返回格式异常，已降级为规则提取。"] };
    return { ...result, markdown: toMarkdown(result) };
  }
}

export const SAMPLE_TRANSCRIPT = `王经理：今天主要想跟你们确认一下舆情监测这块怎么落地。
李顾问：好的，我先按属地监测给您走一遍。咱们辖区是到街道一级吗？
王经理：对，重点是三个街道，另外区里两个学校周边也要盯。
李顾问：明白，那两个学校我建议单独建专项监测方案，用定点位置加关键词，比如学校名加投诉、食堂、安全这类词。
王经理：这个可以。AI 研判那块准不准？会不会误判很多？
李顾问：AI 研判是二次筛查，只在中性和负面数据上提纯，最后还是要人确认。最多能开三个专家做漏斗叠加。准确率具体数字我需要拿咱们的实测数据给您，不拍脑袋说。
王经理：行，那这样，下周三之前你们出一版三个街道的监测方案给我们看看。
李顾问：没问题，下周三之前给到。另外预警能不能推到微信，我们这边要推到值班群。
李顾问：可以绑微信公众号推送，最多二十个账号，预警统一进预警专区。
王经理：那就先这样，方案出来我们再约一次评审。`;
