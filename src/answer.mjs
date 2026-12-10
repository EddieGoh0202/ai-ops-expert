import { search } from "./kb.mjs";
import { chat, llmStatus } from "./llm.mjs";
import { SYSTEM } from "./persona.mjs";

const MIN_COVER = 0.35; // 问题对文档的覆盖度下限
const MIN_SCORE = 8; // 且 BM25 分数不能太低
const DEADLINE = 160; // 口头讲解的单段长度上限

/**
 * 资料明确不覆盖、必须转「待产品团队确认」的话题。
 * 这些恰恰是客户最爱问、也最容易讲错的：价格、部署、交付、对接、竞品、资质。
 */
const SCOPE_RULES = [
  { topic: "价格与授权", re: /(价格|报价|多少钱|费用|收费|预算|折扣|优惠|便宜|licen[cs]e|授权模式|买断|年费)/i },
  { topic: "部署与交付", re: /(私有化|本地化|本地部署|部署方式|实施|交付|周期|上线时间|并发|sla|服务器|信创|运维)/i },
  { topic: "资质与合规", re: /(资质|证书|等保|备案|合规证明|信源清单|数据来源清单|数据合规)/ },
  { topic: "第三方对接", re: /(对接|集成|飞书|钉钉|企业微信|接口开发|单点登录|sso)/i },
  { topic: "竞品对比", re: /(竞品|对比|比较|哪家好|别人家|友商)/ },
  { topic: "客户案例", re: /(案例|客户名单|中标|哪个单位在用|谁在用)/ }
];

function scopeHit(question) {
  for (const r of SCOPE_RULES) if (r.re.test(question)) return r.topic;
  return "";
}

export function buildContext(hits) {
  return hits
    .map(
      (h, i) =>
        `[${i + 1}] 模块：${h.module}｜标题：${h.title}\n${h.content}\n常见问法：${(h.ask || []).join(" / ")}`
    )
    .join("\n\n");
}

function guessModule(question) {
  const map = [
    [["报告", "日报", "周报", "月报", "复盘"], "AI 报告"],
    [["搜索", "热榜", "检索", "思维导图", "评论分析"], "舆情搜索"],
    [["预警", "推送", "微信"], "舆情监测"],
    [["线索", "上报"], "线索上报"],
    [["账号", "位置", "监测", "关键词", "关键字", "研判", "降噪"], "舆情监测"],
    [["工具", "以图搜视频", "导出", "知识库"], "AI 工具"],
    [["价格", "报价", "部署", "交付", "资质", "并发"], "商务与交付"]
  ];
  for (const [words, mod] of map) {
    if (words.some((w) => question.includes(w))) return mod;
  }
  return "产品总览";
}

/** 按句子截断，避免把话说到一半 */
function clip(text, max = DEADLINE) {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const head = s.slice(0, max);
  const cut = Math.max(head.lastIndexOf("。"), head.lastIndexOf("；"), head.lastIndexOf("！"));
  if (cut >= max * 0.45) return head.slice(0, cut + 1);
  return head.replace(/[，、]$/, "") + "…";
}

function offlineAnswer(question, hits) {
  const top = hits[0];
  const topic = scopeHit(question);
  const covered = top && top.cover >= MIN_COVER && top.score >= MIN_SCORE;

  if (!covered || topic) {
    const mod = guessModule(question);
    const why = topic || mod;
    // 边界规则本身是「怎么答」的元规则，不能当产品介绍念给客户听
    const usable = covered && top.module !== "边界规则";
    const head = usable
      ? "这个点资料里没有写到，我不能给你拍脑袋的答案。"
      : `${why}这块资料里没有明确写，我不能给你拍脑袋的答案。`;
    const known = usable ? `能确定的是：${clip(top.content, 90)}` : "";
    return {
      text: `${head}${known}这条我先记进待确认清单，跟产品团队核实后再回复你。`,
      cites: hits.slice(0, 2),
      confidence: "low",
      topic: why
    };
  }

  const extra = hits[1] && hits[1].cover >= 0.45 && hits[1].score > top.score * 0.5 ? hits[1] : null;
  const text = extra
    ? `${clip(top.content, 120)}另外，${clip(extra.content, 70)}`
    : clip(top.content);
  return { text, cites: [top, ...(extra ? [extra] : [])], confidence: "high" };
}

export async function answer({ question, history = [] }) {
  const hits = search(question, 4);
  const status = llmStatus();

  if (!status.enabled) return { ...offlineAnswer(question, hits), mode: "offline" };

  const ctx = buildContext(hits);
  const messages = [
    { role: "system", content: SYSTEM.replace("{{CONTEXT}}", ctx) },
    ...history.slice(-6).map((m) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: String(m.content || "").slice(0, 800)
    })),
    { role: "user", content: question }
  ];

  const r = await chat(messages, { temperature: 0.25, maxTokens: 600 });
  if (!r.ok) {
    const fb = offlineAnswer(question, hits);
    return { ...fb, mode: "offline", note: `模型调用失败（${r.reason}），已降级为资料直答` };
  }
  return {
    text: r.text,
    cites: hits.filter((h) => h.cover >= MIN_COVER * 0.8).slice(0, 3),
    confidence: hits[0] && hits[0].cover >= MIN_COVER && !scopeHit(question) ? "high" : "low",
    mode: "llm"
  };
}

export async function guideStep(step, { custom = "" } = {}) {
  if (custom) return { text: custom, mode: "script" };
  return { text: step.talk, mode: "script" };
}
