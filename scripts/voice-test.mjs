import assert from "node:assert/strict";
import { test } from "node:test";
import { createVoice, splitSpeech } from "../public/voice.js";

function fixture(timeoutFor) {
  const spoken = [];
  const states = [];
  let cancels = 0;
  const voice = createVoice({
    Utterance: class {
      constructor(text) { this.text = text; }
    },
    synth: {
      getVoices: () => [{ lang: "en-US" }, { lang: "zh-TW" }, { lang: "zh-CN" }],
      speak: (utterance) => spoken.push(utterance),
      cancel: () => { cancels++; }
    },
    onSpeaking: (speaking) => states.push(speaking),
    timeoutFor
  });
  return { voice, spoken, states, cancels: () => cancels };
}

test("中文标点分段并限制长句，保留数字和代理对", () => {
  assert.deepEqual(splitSpeech("第一句。第二句！\n版本 2.1 介绍"), ["第一句。", "第二句！", "版本 2.1 介绍"]);
  const long = "长".repeat(99) + "𠮷" + "句".repeat(130);
  const chunks = splitSpeech(long);
  assert.ok(chunks.every((chunk) => chunk.length <= 100 && !/[\uD800-\uDBFF]$/.test(chunk)));
  assert.equal(chunks.join(""), long);
});

test("只在上句话结束后播放下一句，优先 zh-CN 音色", async () => {
  const { voice, spoken, states } = fixture();
  const playing = voice.play("开场。结束。");
  assert.equal(spoken.length, 1);
  assert.equal(spoken[0].voice.lang, "zh-CN");
  spoken[0].onstart();
  spoken[0].onend();
  await Promise.resolve();
  assert.deepEqual(spoken.map((part) => part.text), ["开场。", "结束。"]);
  spoken[1].onstart();
  spoken[1].onend();
  assert.equal(await playing, "ended");
  assert.deepEqual(states, [true, false, true, false]);
});

test("停止和切换抛弃晚到回调，不推进旧讲稿", async () => {
  const { voice, spoken, states, cancels } = fixture();
  const old = voice.play("旧开场。旧结尾。");
  const lateStart = spoken[0].onstart;
  const lateEnd = spoken[0].onend;
  lateStart();
  const next = voice.play("新开场。");
  spoken[1].onstart();
  lateEnd();
  lateStart();
  assert.equal(await old, "cancelled");
  assert.deepEqual(states, [true, false, true]);
  voice.stop();
  assert.equal(await next, "cancelled");
  assert.deepEqual(states, [true, false, true, false]);
  assert.deepEqual(spoken.map((part) => part.text), ["旧开场。", "新开场。"]);
  assert.equal(cancels(), 2);
});

test("播报错误和超时都取消，后续仍可重新播放", async () => {
  const { voice, spoken, cancels } = fixture(() => 20);
  const failed = voice.play("出错。");
  spoken[0].onerror();
  assert.equal(await failed, "error");
  assert.equal(await voice.play("超时。"), "error");
  assert.equal(cancels(), 2);
  const replay = voice.play("重新播放。");
  spoken[2].onend();
  assert.equal(await replay, "ended");
});

test("没有浏览器语音能力时明确报告不可用", async () => {
  assert.equal(await createVoice({ synth: null }).play("开场。"), "unavailable");
});
