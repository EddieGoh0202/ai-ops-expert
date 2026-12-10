const MODEL = "http://127.0.0.1:9355";
const LIMIT = 960_000;
const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
const localAddresses = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

function json(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

export async function localVoice(req, res, url, request = fetch) {
  if (!localAddresses.has(req.socket.remoteAddress) || !localAddresses.has(req.socket.localAddress) ||
      !localHosts.has(url.hostname) || req.headers.host !== url.host) {
    return json(res, 403, { error: "专属音色仅限本机使用" });
  }
  if (req.method === "GET" && url.pathname === "/api/voice/status") {
    try {
      const upstream = await request(MODEL + "/health", { signal: AbortSignal.timeout(1800), redirect: "error" });
      return json(res, 200, { ready: upstream.ok && (await upstream.json()).ready === true });
    } catch {
      return json(res, 200, { ready: false });
    }
  }
  if (req.method !== "POST" || url.pathname !== "/api/voice/synthesize") {
    return json(res, 404, { error: "接口不存在" });
  }
  if (req.headers.origin !== url.origin || !/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) {
    return json(res, 403, { error: "请求必须来自本机讲解台" });
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > LIMIT) {
      req.resume();
      return json(res, 413, { error: "录音超出大小限制" });
    }
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch {
    return json(res, 400, { error: "请求格式有误" });
  }
  const { consent, audio, text, referenceText } = body ?? {};
  if (consent !== true || typeof audio !== "string" || audio.length < 1000 || !audio.startsWith("UklGR") ||
      ![text, referenceText].every((v) => typeof v === "string" && v.trim()) ||
      [...text].length > 600 || [...referenceText].length > 240) {
    return json(res, 400, { error: "请确认授权并提供有效录音和朗读文本" });
  }
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 240_000);
  const closed = () => abort.abort();
  res.once("close", closed);
  try {
    const upstream = await request(MODEL + "/synthesize", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ audio, text, referenceText }), signal: abort.signal, redirect: "error"
    });
    if (!upstream.ok || !/^audio\/wav\b/i.test(upstream.headers.get("content-type") || "")) {
      return json(res, upstream.status === 400 ? 400 : 503, {
        error: upstream.status === 400 ? "模型未接受这段录音，请重录" : "本地语音模型暂时无法合成"
      });
    }
    const wav = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": wav.length, "Cache-Control": "no-store" });
    res.end(wav);
  } catch {
    if (!res.destroyed) json(res, 503, { error: "本地模型离线或合成超时" });
  } finally {
    clearTimeout(timer);
    res.off("close", closed);
  }
}
