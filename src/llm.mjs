/**
 * 模型适配层：任何 OpenAI 兼容接口都能接（通义、豆包、DeepSeek、vLLM、Ollama…）。
 * 未配置时自动降级为「检索直答」，保证没有密钥也能演示和培训。
 */
const BASE = (process.env.LLM_BASE_URL || "").replace(/\/+$/, "");
const KEY = process.env.LLM_API_KEY || "";
const MODEL = process.env.LLM_MODEL || "gpt-4o-mini";

export function llmStatus() {
  return {
    enabled: Boolean(BASE && KEY),
    baseUrl: BASE ? BASE.replace(/\/\/[^/]+/, "//***") : "",
    model: MODEL
  };
}

export async function chat(messages, { temperature = 0.3, maxTokens = 900, timeoutMs = 60000 } = {}) {
  if (!BASE || !KEY) return { ok: false, reason: "unconfigured" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${BASE}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${KEY}`
      },
      body: JSON.stringify({
        model: MODEL,
        messages,
        temperature,
        max_tokens: maxTokens
      }),
      signal: ctrl.signal
    });
    if (!res.ok) {
      const body = await res.text();
      return { ok: false, reason: `http_${res.status}`, detail: body.slice(0, 300) };
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content?.trim();
    if (!text) return { ok: false, reason: "empty" };
    return { ok: true, text };
  } catch (e) {
    return { ok: false, reason: e.name === "AbortError" ? "timeout" : "network", detail: e.message };
  } finally {
    clearTimeout(timer);
  }
}
