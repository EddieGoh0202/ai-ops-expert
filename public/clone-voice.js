import { recordVoice } from "./record-voice.js";

const referenceText = "您好，我是舆情哨兵的讲解员。今天我们先看如何设置监测关键词，再了解怎样用预警和报告跟进舆情。";
const previewText = "舆情哨兵支持关键词监测。设置好地域、主体和事件词以后，可以用 AI 研判筛查监测结果，再按需要生成报告。";

export function setupCloneVoice({ interrupt, onSpeaking }) {
  const el = (id) => document.getElementById("clone" + id);
  const status = (text) => { el("Status").textContent = text; };
  el("Prompt").textContent = referenceText;
  let ready = false;
  let sample = "";
  let recording;
  let acquiring = false;
  let enabled = false;
  let auditioned = false;
  let sampleVersion = 0;
  let active;

  function update() {
    const allowed = el("Consent").checked;
    el("Record").disabled = acquiring || (!recording && !allowed);
    el("Record").textContent = recording ? "停止录音" : "开始录音";
    el("Preview").disabled = !ready || !allowed || !sample || !!recording || acquiring || !!active;
    el("Use").disabled = !allowed || !ready || !auditioned || !!recording || acquiring || !!active;
    el("Use").textContent = enabled ? "切回浏览器音色" : "启用讲解";
    el("Clear").disabled = !allowed && !recording && !acquiring && !sample;
  }

  function stop() { active?.finish("cancelled"); }

  async function play(text) {
    if (!sample || !el("Consent").checked) return "unavailable";
    stop();
    return new Promise((resolve) => {
      const abort = new AbortController();
      let audio;
      let url;
      let speaking = false;
      const run = { finish };
      function finish(result) {
        if (active !== run) return;
        active = undefined;
        abort.abort();
        clearTimeout(timer);
        if (audio) {
          audio.onended = audio.onerror = audio.onplaying = null;
          audio.pause();
        }
        if (url) URL.revokeObjectURL(url);
        if (speaking) onSpeaking(false);
        update();
        resolve(result);
      }
      const timer = setTimeout(() => finish("error"), 300_000);
      active = run;
      update();
      void (async () => {
        try {
          const response = await fetch("/api/voice/synthesize", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ consent: true, audio: sample, referenceText, text }),
            signal: abort.signal
          });
          if (!response.ok) {
            status((await response.json()).error || "合成失败");
            return finish("error");
          }
          const blob = await response.blob();
          if (active !== run) return;
          url = URL.createObjectURL(blob);
          audio = new Audio(url);
          audio.onplaying = () => { speaking = true; onSpeaking(true); };
          audio.onended = () => finish("ended");
          audio.onerror = () => finish("error");
          await audio.play();
        } catch {
          if (active === run) {
            status("无法播放合成音频。请检查浏览器播放权限和本地模型。");
            finish("error");
          }
        }
      })();
    });
  }

  function clear() {
    sampleVersion++;
    interrupt();
    recording?.stop();
    sample = "";
    auditioned = enabled = false;
    el("Consent").checked = false;
    status("已撤销授权并清除此页录音，讲解使用浏览器音色。");
    update();
  }

  async function check() {
    el("Check").disabled = true;
    try {
      const response = await fetch("/api/voice/status", { cache: "no-store" });
      ready = response.ok && (await response.json()).ready;
    } catch { ready = false; }
    status(ready ? "本地 Qwen3-TTS 已就绪。" : "本地 Qwen3-TTS 未就绪。可以先录音，启动模型后再试听。");
    el("Check").disabled = false;
    update();
  }

  el("Check").onclick = check;
  el("Consent").onchange = () => el("Consent").checked ? update() : clear();
  el("Clear").onclick = clear;
  el("Record").onclick = async () => {
    if (recording) return recording.stop();
    if (!el("Consent").checked) return;
    const version = ++sampleVersion;
    interrupt();
    sample = "";
    auditioned = enabled = false;
    acquiring = true;
    update();
    try {
      recording = await recordVoice();
      acquiring = false;
      if (version !== sampleVersion) recording.stop();
      else status("正在录音，请朗读上方提示词。");
      update();
      const wav = await recording.result;
      if (version === sampleVersion) {
        sample = wav;
        status("录音完成。请试听合成效果后启用。");
      }
    } catch (error) {
      if (version === sampleVersion) status(error.message || "录音失败，请检查麦克风权限。");
    } finally {
      acquiring = false;
      recording = undefined;
      update();
    }
  };
  el("Preview").onclick = async () => {
    const version = sampleVersion;
    interrupt();
    status("正在生成试听音频…");
    const result = await play(previewText);
    if (result === "ended" && version === sampleVersion) {
      auditioned = true;
      status("试听完成。可以启用专属音色。");
      update();
    }
  };
  el("Use").onclick = () => {
    interrupt();
    enabled = !enabled;
    status(enabled ? "专属音色已用于讲解和答疑，当前讲稿可继续播放。" : "已切回浏览器音色。");
    update();
  };
  window.addEventListener("pagehide", () => {
    sampleVersion++;
    recording?.stop();
    sample = "";
    auditioned = enabled = false;
    el("Consent").checked = false;
    stop();
    update();
  });
  update();
  void check();
  return { play, stop, enabled: () => enabled };
}
