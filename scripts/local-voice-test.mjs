import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { localVoice } from "../src/local-voice.mjs";

test("专属音色仅转发已授权的本机请求，返回音频或明确离线", async () => {
  const calls = [];
  let offline = false;
  const model = async (target, options) => {
    calls.push({ target, options });
    if (offline) throw new Error("offline");
    return target.endsWith("/health") ? Response.json({ ready: true })
      : new Response("stub audio", { headers: { "Content-Type": "audio/wav" } });
  };
  const server = createServer((req, res) => {
    void localVoice(req, res, new URL(req.url, "http://" + req.headers.host), model);
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const payload = { consent: true, audio: "UklGR" + "A".repeat(1024), text: "试听讲稿", referenceText: "录音原文" };
  const post = (body, origin = base) => fetch(base + "/api/voice/synthesize", {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  try {
    assert.deepEqual(await (await fetch(base + "/api/voice/status")).json(), { ready: true });
    assert.equal((await post(payload, "https://example.org")).status, 403);
    assert.equal((await post({ ...payload, consent: false })).status, 400);
    assert.equal(calls.length, 1);
    const rendered = await post(payload);
    assert.equal(rendered.status, 200);
    assert.equal(rendered.headers.get("content-type"), "audio/wav");
    assert.equal(rendered.headers.get("cache-control"), "no-store");
    assert.equal(await rendered.text(), "stub audio");
    const { consent, ...forwarded } = payload;
    assert.deepEqual(JSON.parse(calls[1].options.body), forwarded);
    offline = true;
    assert.deepEqual(await (await fetch(base + "/api/voice/status")).json(), { ready: false });
    assert.equal((await post(payload)).status, 503);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
