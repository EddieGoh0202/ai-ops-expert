const MAX_SPEECH_LENGTH = 100;

export function splitSpeech(text) {
  const sentences = String(text ?? "")
    .replace(/[#*>|]/g, "")
    .split(/(?<=[。！？!?；;])(?=[^。！？!?；;])|(?<=\.)\s+|\r?\n+/);
  return sentences.flatMap((sentence) => {
    const parts = [];
    let rest = sentence.trim();
    while (rest.length > MAX_SPEECH_LENGTH) {
      const prefix = rest.slice(0, MAX_SPEECH_LENGTH);
      const boundary = Math.max(prefix.lastIndexOf("，"), prefix.lastIndexOf("、"), prefix.lastIndexOf(" "));
      let end = boundary >= MAX_SPEECH_LENGTH / 2 ? boundary + 1 : MAX_SPEECH_LENGTH;
      if (/[\uD800-\uDBFF]/.test(rest[end - 1])) end--;
      parts.push(rest.slice(0, end).trim());
      rest = rest.slice(end).trimStart();
    }
    if (rest) parts.push(rest);
    return parts;
  });
}

export function createVoice({
  synth = globalThis.speechSynthesis,
  Utterance = globalThis.SpeechSynthesisUtterance,
  onSpeaking = () => {},
  timeoutFor = (text) => 12000 + text.length * 500
} = {}) {
  let active = null;

  function stop() {
    const run = active;
    if (!run) return;
    active = null;
    run.finish?.("cancelled");
  }

  function speakPart(run, text) {
    return new Promise((resolve) => {
      const utterance = new Utterance(text);
      utterance.lang = "zh-CN";
      utterance.rate = 1.05;
      const voices = synth.getVoices();
      const chineseVoice = voices.find((voice) => /^zh[-_]CN$/i.test(voice.lang))
        ?? voices.find((voice) => /^zh(?:[-_]|$)/i.test(voice.lang));
      if (chineseVoice) {
        utterance.voice = chineseVoice;
        utterance.lang = chineseVoice.lang;
      }

      let speaking = false;
      function finish(result) {
        if (run.finish !== finish) return;
        run.finish = null;
        clearTimeout(timer);
        utterance.onstart = utterance.onend = utterance.onerror = null;
        if (result !== "ended") synth.cancel();
        if (speaking) onSpeaking(false);
        resolve(result);
      }
      utterance.onstart = () => {
        if (active !== run || run.finish !== finish || speaking) return;
        speaking = true;
        onSpeaking(true);
      };
      utterance.onend = () => finish("ended");
      utterance.onerror = () => finish("error");
      const timer = setTimeout(() => finish("error"), timeoutFor(text));
      run.finish = finish;
      try {
        synth.speak(utterance);
      } catch {
        finish("error");
      }
    });
  }

  async function play(text) {
    stop();
    const parts = splitSpeech(text);
    if (!parts.length) return "ended";
    if (!synth || !Utterance) return "unavailable";
    const run = { finish: null };
    active = run;
    try {
      for (const part of parts) {
        const result = await speakPart(run, part);
        if (active !== run) return "cancelled";
        if (result !== "ended") return result;
      }
      return "ended";
    } catch {
      if (active !== run) return "cancelled";
      synth.cancel();
      return "error";
    } finally {
      if (active === run) active = null;
    }
  }

  return { play, stop };
}
