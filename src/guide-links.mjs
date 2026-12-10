// 把知识库命中条目映射到「使用指南」，供对话里给出跳转入口。
// 指南标题直接取自 public/usage-guides.js，避免两处文案各写一份、后期漂移。
import { usageGuides } from "../public/usage-guides.js";

// 键是 data/kb.jsonl 的条目 id，值是指南 id（可多个，按优先级排列）。
const KB_TO_GUIDES = {
  "overview": [],
  "monitor-overview": ["monitor-plan"],
  "monitor-plan": ["monitor-plan"],
  "monitor-keywords": ["monitor-plan"],
  "monitor-noise": ["monitor-plan"],
  "monitor-target": ["account-monitor", "monitor-plan"],
  "monitor-filter": ["filter-panel"],
  "monitor-backfill": ["monitor-plan"],
  "item-ai": ["filter-panel"],
  "item-tools": ["filter-panel"],
  "filter-panel": ["filter-panel"],
  "ai-judge": ["ai-judge-config"],
  "ai-judge-config": ["ai-judge-config"],
  "dashboard": ["filter-panel"],
  "account-monitor": ["account-monitor"],
  "location-monitor": ["account-monitor"],
  "alert": ["alert"],
  "lead-pool": ["lead-pool"],
  "search-overview": ["search-overview"],
  "search-deep": ["search-overview"],
  "report-overview": ["report-overview"],
  "report-monitor": ["report-overview"],
  "report-event": ["report-overview"],
  "report-reputation": ["report-overview"],
  "report-custom": ["report-overview"],
  "tools-comment": ["tools-comment"],
  "tools-image": ["tools-comment"],
  "tools-task": ["tools-comment"],
  "tools-kb": ["tools-comment"],
  "value-positioning": [],
  "value-scenario": [],
  "demo-flow": [],
  "objection-ai": [],
  "objection-data": [],
  "boundary": [],
  "role-training": []
};

const MAX_GUIDES = 2;
const MIN_RATIO = 0.45; // 第二名低于首名的 45% 就不展示，避免带出无关手册
const TITLES = new Map(usageGuides.map((guide) => [guide.id, guide.title]));
const KEYWORDS = usageGuides.map((guide) => ({
  id: guide.id,
  words: (guide.keywords || []).map(normalize).filter((w) => w.length >= 3)
}));

function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[\s\u3000]+/g, "")
    .replace(/[，。！？、；：""''（）\[\]{}<>《》·…—\-\.,!?;:()"']/g, "");
}

/**
 * 指南打分：知识库命中给出基础分（按命中分数），问题里的关键词再加权。
 * 关键词权重按字符长度算，长词更具体，能盖过检索分数的偶然接近。
 */
export function rankGuides(cites = [], question = "") {
  const scores = new Map();
  const bump = (id, value) => {
    if (!TITLES.has(id)) return;
    scores.set(id, (scores.get(id) || 0) + value);
  };
  for (const cite of cites) {
    const score = Number(cite?.score) || 0;
    for (const id of KB_TO_GUIDES[cite?.id] || []) bump(id, score / 10);
  }
  const q = normalize(question);
  if (q) {
    for (const { id, words } of KEYWORDS) {
      let hit = 0;
      for (const word of words) if (q.includes(word)) hit += Math.min(word.length, 8);
      if (hit) bump(id, hit);
    }
  }
  return [...scores].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
}

export function guidesForCites(cites = [], question = "") {
  const ranked = rankGuides(cites, question);
  if (!ranked.length) return [];
  const top = ranked[0][1];
  return ranked
    .filter(([, value], index) => index === 0 || value >= top * MIN_RATIO)
    .slice(0, MAX_GUIDES)
    .map(([id]) => ({ id, title: TITLES.get(id) }));
}

export { KB_TO_GUIDES, MAX_GUIDES };
