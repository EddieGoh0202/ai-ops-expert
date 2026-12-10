# 舆情哨兵 · AI 运营专家（数字人讲解台）

一个零依赖的本地 Web 应用：按标准动线讲解产品、随时打断答疑、会后自动出纪要。
没有模型密钥也能完整演示——“资料直答”模式不编造，查不到就说查不到。

> **脱敏说明**：本仓库是演示版。产品名「舆情哨兵」是占位名称，`public/figures/` 里的界面图是
> 程序生成的示意线框，不是任何真实产品的截图。知识库只保留通用的产品机制描述，
> 不含客户信息、商务条款、内部原文与真实界面素材。

## 快速开始

```bash
node --version        # 需要 18 以上，本项目在 24 上验证
npm start             # 等价于 node src/server.mjs
```

打开 http://127.0.0.1:9310 。

- `PORT` / `HOST`：改端口与监听地址，默认 `127.0.0.1:9310`。
- 不需要 `npm install`，没有任何第三方依赖。

## 在线体验（静态演示版）

本机版需要 Node 进程和本地模型，没法直接托管到免费静态空间。`build:static` 会把检索、
答疑、讲解目录、会议纪要全部搬到浏览器里跑，产出一个纯静态目录，可以直接丢到
GitHub Pages / 任意静态托管：

```bash
npm run build:static     # 生成 dist/
npm run preview:static   # 生成并本地预览，默认 http://127.0.0.1:9320
```

静态版已接入 `.github/workflows/pages.yml`：推到 `main` 即自动构建并发布 Pages。

和本机版的差异只在后端能力，前端交互完全一致：

| 能力 | 本机版 | 静态版 |
| --- | --- | --- |
| 检索、答疑、越界拒答 | 服务端 | 浏览器内，结果一致 |
| 三种讲解模式、插问续讲 | 支持 | 支持 |
| 对话跳转操作手册 | 支持 | 支持 |
| 会议纪要 | 规则提取或模型整理 | 仅规则提取 |
| 语音 | 浏览器音色 + 本地 Qwen3-TTS 克隆 | 仅浏览器音色 |
| 导出 | 写 `output/*.md` | 只在页面展示 |

## 三个页签

| 页签 | 用途 |
| --- | --- |
| 产品讲解 | 10 章完整连播、按章节选讲或按功能点选讲，可插问并导出培训记录 |
| 会议纪要 | 粘贴转写（建议每行`姓名：内容`），生成议题、结论、待办并落盘 |
| 知识库 | 检索 36 条产品知识，显示“资料覆盖度”，便于核对口径 |

语音播报用浏览器自带 TTS，语音提问用浏览器自带语音识别；不支持的浏览器会自动禁用麦克风按钮，不影响文字使用。

在「产品讲解」选好讲解方式后，点击「开始讲解」。完整模式会按顺序自动播报，章节和功能点模式会在讲完所选内容后停止。暂停或插问后，点击「继续讲解」可从中断的句子开始。关闭语音后会显示讲稿，在完整模式下点击「下一章」逐章阅读。

## 接入大模型（可选）

### 本地专属音色

专属音色使用 [Qwen3-TTS-12Hz-0.6B-Base](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-Base)（Apache-2.0）。Qwen3-ASR 可做转写，无需用于此流程，因为录音会按照固定文本朗读。

本机已装好一套自包含环境（`.tts\`，含 CPython 3.11、CPU 版 PyTorch 与 2.4GB 权重），不写系统 PATH、不需要管理员权限：

```cmd
npm run tts
```

该命令等价于 `.tts\env\Scripts\python.exe scripts\local_tts.py --device auto --checkpoint .tts\models\qwen3-tts`。`--device auto` 会优先用 CUDA，没有 GPU 就退回 CPU。首次启动加载权重约 1–2 分钟，之后保持进程常驻即可。

从零重装（换机器时用）：

```cmd
scripts\dl-qwen-tts.cmd            :: 下载两个大权重文件
scripts\dl-qwen-tts-small.cmd      :: 下载分词器等小文件
node scripts\verify-qwen-tts.mjs   :: 按 SHA256 校验
```

如已准备兼容 CUDA 的 PyTorch，可以指定 `--device cuda:0`。已有本地权重则可指定 `--checkpoint <权重目录>`。
模型就绪后，另开窗口运行 `npm start`，打开 `http://127.0.0.1:9310/`，展开「专属音色」，依次操作「检查模型」「本人授权」「开始录音」「试听」「启用讲解」。
录音仅供当前页使用。撤销或刷新会清除样本并切回浏览器音色。模型服务默认仅在本机监听 `127.0.0.1:9355`，录音不写入项目文件。

### 文本模型

任何 OpenAI 兼容接口都行（通义、豆包、DeepSeek、vLLM、Ollama…）：

```bash
set LLM_BASE_URL=https://your-endpoint/v1
set LLM_API_KEY=sk-xxx
set LLM_MODEL=your-model
npm start
```

未配置、超时、返回异常时都会自动降级为检索直答，页面会标注“已降级”，不会卡住演示。

## 目录结构

```
data/kb.jsonl        知识库，一行一条：id / module / title / tags / content / ask
src/kb.mjs           分词、倒排索引、BM25 变体、资料覆盖度
src/answer.mjs       覆盖度判定 + 越界话题表 + 口语化回答组装
src/persona.mjs      人设、系统提示词、七步讲解脚本（含要点与演示提示）
src/curriculum.mjs   完整讲解目录与可单独选讲的功能点
src/llm.mjs          OpenAI 兼容适配层（带超时与降级）
src/meeting.mjs      会议纪要（规则提取 / 模型整理）
src/server.mjs       HTTP 服务、会话与导出
public/              讲解台前端
scripts/selftest.mjs 自测，含越界、异常输入、接口契约
scripts/build-static.mjs  生成可公网托管的静态演示版
scripts/serve-static.mjs  本地预览 dist/
scripts/make-figures.mjs  生成脱敏示意图（依赖 sharp，产物已入库）
dist/                构建产物，不入库（npm run build:static 生成）
output/              导出的培训记录与会议纪要
docs/方案.md         客户培训落地方案
```

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/status` | 知识条目数、模型状态 |
| GET | `/api/guide` | 讲解章节 `chapters`、功能点 `features`，保留原 `steps` |
| GET | `/api/modules` | 按模块分组的知识条目 |
| GET | `/api/search?q=` | 检索，返回 score 与 cover |
| GET | `/api/meeting/sample` | 示例会议转写 |
| POST | `/api/ask` | `{question, history, sessionId}` |
| POST | `/api/guide/progress` | `{sessionId, key}` |
| POST | `/api/session/export` | 导出培训记录 Markdown |
| POST | `/api/meeting` | `{transcript}` 生成纪要 |

错误约定：问题为空 `400`，JSON 非法 `400`，请求体超过 512KB `413`。

## 自测

```bash
npm test
node --test scripts/voice-test.mjs
node --test scripts/local-voice-test.mjs
```

覆盖：检索 Top1、覆盖内高置信、六类越界话题、未覆盖参数、讲解脚本完整性、纪要规则提取、HTTP 端到端（含目录穿越）与异常输入。

## 已知边界

- 知识库只有 36 条，来自《产品全功能讲解内容》。价格、部署、交付、资质、对接、竞品、案例不在资料内，系统会明确转“待确认”。
- 会议纪要的说话人依赖“姓名：内容”格式，未标注时按匿名发言处理。
- 本机无独立显卡，Qwen3-TTS 走 CPU：实测 20 字约 42–82 秒（冷启动偏慢），约为实时的 8–15 倍耗时。适合提前生成讲解音频或短句试听，不适合逐句实时直播；换到 CUDA 机器后可指定 `--device cuda:0`。
- 默认语音使用浏览器音色。专属音色依赖本机 Qwen3-TTS 服务，模型离线时仍可使用默认语音。
- 会话保存在内存，进程重启后清空；导出的 Markdown 会留在 `output/`。
