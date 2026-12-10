import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

/**
 * 生成脱敏示意图（public/figures/），用来替代真实产品界面截图。
 * 依赖 sharp：`npm i sharp` 之后直接跑；没有本地安装时用 SHARP_PATH 指到任意一份 sharp。
 *
 *   node scripts/make-figures.mjs
 *   SHARP_PATH=/path/to/sharp node scripts/make-figures.mjs
 */
const require = createRequire(import.meta.url);
const sharp = require(process.env.SHARP_PATH || "sharp");
const { usageGuides } = await import("../public/usage-guides.js");

const W = 1200;
const H = 675;
const LINE = "#e2e8f0";
const BAR = "#eef2f6";
const ACCENT = "#12a06a";
const ACCENT_SOFT = "#e7f6ef";
const TEXT = "#64748b";
const FONT = "Microsoft YaHei, SimHei, sans-serif";

const r = (x, y, w, h, fill = BAR, radius = 6, stroke = "none") =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}" fill="${fill}" stroke="${stroke}"/>`;
const bar = (x, y, w, h = 10) => r(x, y, w, h, BAR, h / 2);

/** 顶栏 + 左侧导航，三个版式共用 */
function chrome() {
  let s = r(0, 0, W, H, "#ffffff", 0);
  s += r(1, 1, W - 2, H - 2, "none", 16, LINE);
  s += r(0, 0, W, 56, "#fbfcfd", 0);
  s += `<line x1="0" y1="56" x2="${W}" y2="56" stroke="${LINE}"/>`;
  for (let i = 0; i < 3; i++) s += `<circle cx="${28 + i * 22}" cy="28" r="6" fill="#dfe6ee"/>`;
  s += bar(110, 22, 160, 12);
  s += r(0, 56, 208, H - 56, "#fbfcfd", 0);
  s += `<line x1="208" y1="56" x2="208" y2="${H}" stroke="${LINE}"/>`;
  const widths = [96, 120, 82, 104, 90, 70];
  widths.forEach((w, i) => {
    const y = 96 + i * 44;
    if (i === 1) s += r(20, y - 9, 168, 30, ACCENT_SOFT, 8);
    s += bar(36, y, w, 12);
  });
  return s;
}

function tag() {
  return (
    r(W - 232, 14, 208, 30, ACCENT_SOFT, 15) +
    `<text x="${W - 128}" y="35" font-family="${FONT}" font-size="19" fill="${ACCENT}" text-anchor="middle">示意图 · 已脱敏</text>`
  );
}

function layoutReport() {
  let s = "";
  const tabs = [150, 150, 150, 150];
  let x = 248;
  for (const w of tabs) {
    s += bar(x, 92, w, 30);
    x += w + 14;
  }
  s += r(248, 148, 700, 250, "#fbfcfd", 10, LINE);
  s += bar(276, 178, 120, 10);
  s += r(276, 200, 644, 120, "#ffffff", 8, LINE);
  s += bar(296, 222, 520, 10) + bar(296, 248, 430, 10) + bar(296, 274, 300, 10);
  s += `<circle cx="908" cy="372" r="22" fill="${ACCENT}"/>`;
  for (let i = 0; i < 3; i++) {
    s += r(248, 424 + i * 68, 700, 56, "#fbfcfd", 8, LINE) + bar(268, 448 + i * 68, 260, 10);
  }
  s += r(980, 148, 180, 400, "#fbfcfd", 10, LINE);
  for (let i = 0; i < 4; i++) s += bar(1000, 180 + i * 60, 140, 10);
  return chrome() + s + tag();
}

function layoutMonitor() {
  let s = "";
  s += r(240, 92, 150, 26, ACCENT_SOFT, 13);
  for (let i = 0; i < 6; i++) s += bar(248, 148 + i * 40, i % 3 === 0 ? 150 : 120, 12);
  s += `<line x1="432" y1="80" x2="432" y2="${H - 60}" stroke="${LINE}"/>`;
  for (let i = 0; i < 4; i++) {
    s += bar(468, 108 + i * 96, 90, 10);
    s += r(468, 130 + i * 96, 360, 44, "#ffffff", 8, LINE);
  }
  s += `<line x1="880" y1="80" x2="880" y2="${H - 60}" stroke="${LINE}"/>`;
  s += r(908, 92, 252, 150, "#fbfcfd", 10, LINE) + bar(930, 118, 100, 10);
  for (let i = 0; i < 3; i++) s += r(930 + i * 74, 146, 58, 70, BAR, 8);
  s += r(908, 264, 252, 300, "#fbfcfd", 10, LINE);
  for (let i = 0; i < 5; i++) s += bar(930, 292 + i * 46, 200 - i * 18, 10);
  return chrome() + s + tag();
}

function layoutExpert() {
  let s = "";
  s += bar(248, 92, 140, 26) + bar(408, 92, 100, 26);
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 3; col++) {
      const x = 248 + col * 300;
      const y = 150 + row * 236;
      const dashed = row === 0 && col === 0;
      s += dashed
        ? `<rect x="${x}" y="${y}" width="272" height="200" rx="12" fill="#fbfcfd" stroke="${ACCENT}" stroke-dasharray="7 7"/>` +
          `<text x="${x + 136}" y="${y + 112}" font-family="${FONT}" font-size="56" fill="${ACCENT}" text-anchor="middle">+</text>`
        : r(x, y, 272, 200, "#fbfcfd", 12, LINE) +
          `<circle cx="${x + 44}" cy="${y + 48}" r="20" fill="${BAR}"/>` +
          bar(x + 78, y + 38, 130, 10) +
          bar(x + 28, y + 96, 200, 10) +
          bar(x + 28, y + 122, 160, 10) +
          r(x + 28, y + 152, 76, 26, ACCENT_SOFT, 13);
    }
  }
  return chrome() + s + tag();
}

const LAYOUTS = { report: layoutReport, monitor: layoutMonitor, expert: layoutExpert };
const OUT = path.join("public", "figures");
fs.mkdirSync(OUT, { recursive: true });

let n = 0;
for (const g of usageGuides) {
  for (const img of g.images || []) {
    const name = path.basename(img.src).replace(/\.png$/, ".png");
    const kind = name.split("-")[0];
    const svg = LAYOUTS[kind] ? LAYOUTS[kind]() : layoutReport();
    const full = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${svg}</svg>`;
    await sharp(Buffer.from(full)).png({ compressionLevel: 9 }).toFile(path.join(OUT, name));
    n++;
  }
}
console.log(`已生成 ${n} 张示意图 → public/figures/`);
