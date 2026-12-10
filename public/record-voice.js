const SAMPLE_RATE = 16000;
const MIN_SECONDS = 3;
const MAX_SECONDS = 20;

function encodeWav(samples) {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (offset, text) => bytes.set(new TextEncoder().encode(text), offset);
  ascii(0, "RIFF");
  view.setUint32(4, bytes.length - 8, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x4000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
  }
  return btoa(binary);
}

async function convertRecording(chunks) {
  if (!chunks.length) throw new Error("未录到音频，请重新录制。");
  const decoder = new AudioContext();
  let buffer;
  try {
    const encoded = await new Blob(chunks).arrayBuffer();
    buffer = await decoder.decodeAudioData(encoded);
  } catch {
    throw new Error("无法读取本次录音，请重新录制。");
  } finally {
    await decoder.close().catch(() => {});
  }
  const frames = Math.min(MAX_SECONDS * SAMPLE_RATE, Math.floor(buffer.duration * SAMPLE_RATE));
  if (frames < MIN_SECONDS * SAMPLE_RATE) {
    throw new Error(`录音至少需要 ${MIN_SECONDS} 秒，请重新录制。`);
  }
  const context = new OfflineAudioContext(1, frames, SAMPLE_RATE);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  source.start();
  const mono = await context.startRendering();
  return encodeWav(mono.getChannelData(0));
}

export async function recordVoice() {
  if (!globalThis.navigator?.mediaDevices?.getUserMedia ||
      !globalThis.MediaRecorder || !globalThis.AudioContext || !globalThis.OfflineAudioContext) {
    throw new Error("当前环境无法录音，请通过本机页面或 HTTPS 在新版浏览器中打开。");
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: { ideal: 1 }, echoCancellation: true },
    video: false
  });
  const release = () => stream.getTracks().forEach((track) => track.stop());
  let recorder;
  try {
    recorder = new MediaRecorder(stream);
    recorder.start();
  } catch {
    release();
    throw new Error("麦克风已打开，但浏览器无法开始录音。");
  }

  const chunks = [];
  let timer;
  let settled = false;
  const result = new Promise((resolve, reject) => {
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      release();
      if (error) reject(error);
      else convertRecording(chunks).then(resolve, reject);
    };
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size) chunks.push(event.data);
    });
    recorder.addEventListener("error", () => finish(new Error("录音中断，请重新录制。")));
    recorder.addEventListener("stop", () => finish());
  });
  function stop() {
    if (recorder.state !== "inactive") recorder.stop();
    release();
  }
  timer = setTimeout(stop, MAX_SECONDS * 1000);
  return { stop, result };
}
