"""Loopback-only Qwen3-TTS worker for the training application."""

import argparse
import base64
import binascii
import io
import json
import socket
import threading
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


HOST = "127.0.0.1"
PORT = 9355
MODEL = "Qwen/Qwen3-TTS-12Hz-0.6B-Base"
MAX_WAV_BYTES = 48_000 * 2 * 30 + 4096
MAX_BODY_BYTES = 4 * ((MAX_WAV_BYTES + 2) // 3) + 16_384


def parse_request(body):
    try:
        data = json.loads(body)
    except (UnicodeError, ValueError, RecursionError) as exc:
        raise ValueError("无效的请求格式") from exc
    if not isinstance(data, dict):
        raise ValueError("无效的请求格式")
    text, transcript, encoded = (data.get(key) for key in ("text", "referenceText", "audio"))
    if not isinstance(text, str) or not 1 <= len(text.strip()) <= 600:
        raise ValueError("合成文本须为 1–600 字")
    if not isinstance(transcript, str) or not 1 <= len(transcript.strip()) <= 240:
        raise ValueError("参考朗读文本须为 1–240 字")
    if not isinstance(encoded, str) or len(encoded) > 4 * ((MAX_WAV_BYTES + 2) // 3):
        raise ValueError("录音格式或大小不符合要求")
    try:
        decoded = base64.b64decode(encoded, validate=True)
        if len(decoded) > MAX_WAV_BYTES:
            raise ValueError("录音超过大小上限")
        with wave.open(io.BytesIO(decoded), "rb") as recording:
            rate = recording.getframerate()
            frames = recording.getnframes()
            if not 8000 <= rate <= 48_000 or not 3 * rate <= frames <= 30 * rate:
                raise ValueError("录音须为 3–30 秒且采样率为 8–48 kHz")
            if recording.getsampwidth() != 2 or recording.getnchannels() != 1:
                raise ValueError("录音须为单声道 16 位 PCM WAV")
            samples = recording.readframes(frames)
            if len(samples) != frames * 2:
                raise ValueError("录音数据不完整")
    except (binascii.Error, wave.Error, EOFError) as exc:
        raise ValueError("无效的 WAV 录音") from exc
    return samples, rate, text.strip(), transcript.strip()


def load_worker(device, checkpoint):
    import numpy as np
    import soundfile as sf
    import torch
    from qwen_tts import Qwen3TTSModel

    if device == "auto":
        device = "cuda:0" if torch.cuda.is_available() else "cpu"
        print(f"自动选择设备：{device}", flush=True)
    if device == "cuda:0" and not torch.cuda.is_available():
        raise RuntimeError("当前 PyTorch 未检测到 CUDA，可用 --device cpu 启动")
    dtype = torch.float32 if device == "cpu" else (
        torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
    )
    model = Qwen3TTSModel.from_pretrained(
        checkpoint, device_map=device, dtype=dtype, attn_implementation="sdpa"
    )

    def synthesize(samples, rate, text, transcript):
        reference = np.frombuffer(samples, dtype="<i2").astype(np.float32) / 32768
        with torch.inference_mode():
            clips, sample_rate = model.generate_voice_clone(
                text=text, language="Chinese", ref_audio=(reference, rate), ref_text=transcript
            )
        output = io.BytesIO()
        sf.write(output, clips[0], sample_rate, format="WAV", subtype="PCM_16")
        return output.getvalue()

    return synthesize


def make_handler(synthesize):
    inference = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            self.request.settimeout(15)
            super().setup()

        def log_message(self, _format, *_args):
            return

        def allowed_request(self):
            return self.headers.get("Host") == f"{HOST}:{PORT}" and not self.headers.get("Origin")

        def send_payload(self, status, payload, media_type="application/json; charset=utf-8"):
            if isinstance(payload, dict):
                payload = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            try:
                self.send_response(status)
                self.send_header("Content-Type", media_type)
                self.send_header("Content-Length", str(len(payload)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(payload)
            except (ConnectionError, socket.timeout):
                return

        def do_GET(self):
            if not self.allowed_request():
                self.send_payload(403, {"error": "仅支持本地讲解台访问"})
            elif self.path == "/health":
                self.send_payload(200, {"ready": True, "model": MODEL})
            else:
                self.send_payload(404, {"error": "路径不存在"})

        def do_POST(self):
            if not self.allowed_request():
                self.send_payload(403, {"error": "仅支持本地讲解台访问"})
                return
            if self.path != "/synthesize":
                self.send_payload(404, {"error": "路径不存在"})
                return
            if self.headers.get_content_type() != "application/json":
                self.send_payload(415, {"error": "请求必须为 JSON"})
                return
            try:
                size = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                size = 0
            if not 1 <= size <= MAX_BODY_BYTES:
                self.send_payload(413, {"error": "请求大小不符合要求"})
                return
            try:
                body = self.rfile.read(size)
                args = parse_request(body)
            except (ValueError, socket.timeout) as exc:
                self.send_payload(400, {"error": str(exc)})
                return
            if not inference.acquire(blocking=False):
                self.send_payload(503, {"error": "模型正在合成，请稍后重试"})
                return
            try:
                audio = synthesize(*args)
            except Exception as exc:
                # Exception messages from model dependencies may contain the submitted text.
                print(f"合成失败 ({type(exc).__name__})", flush=True)
                self.send_payload(502, {"error": "模型合成失败"})
                return
            finally:
                inference.release()
            self.send_payload(200, audio, "audio/wav")

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--device", choices=("auto", "cpu", "cuda:0"), default="auto")
    parser.add_argument("--checkpoint", default=MODEL, help="Hugging Face 模型 ID 或本地模型目录")
    args = parser.parse_args()
    print(f"正在加载 Qwen3-TTS ({args.device})…", flush=True)
    synthesize = load_worker(args.device, args.checkpoint)
    with ThreadingHTTPServer((HOST, PORT), make_handler(synthesize)) as server:
        print(f"本地语音服务已就绪 http://{HOST}:{PORT}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
