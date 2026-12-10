import test from "node:test";
import assert from "node:assert/strict";
import { apiPresets, listApiModels, requestTranscription, validEndpoint } from "./custom-api.ts";

const config = { endpoint: "https://example.test/v1/chat/completions", model: "vision-test", key: "fixture" };
const image = "data:image/jpeg;base64,AA==";
test("sends only the supplied crop and returns the recognized text", async t => {
  const signal = new AbortController().signal;
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, config.endpoint);
    assert.equal(options.signal, signal);
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    assert.equal(new Headers(options.headers).get("Authorization"), "Bearer fixture");
    const body = JSON.parse(String(options.body));
    assert.equal(body.model, config.model);
    assert.deepEqual(body.messages[0].content[1], { type: "image_url", image_url: { url: image } });
    return Response.json({ choices: [{ message: { content: " 古今和歌集 " }, finish_reason: "stop" }] });
  });
  assert.equal(await requestTranscription(config, image, signal, true), "古今和歌集");
});

test("rejects unusable endpoints and incomplete or failed recognition", async t => {
  for (const url of ["http://example.test", "https://user:pass@example.test", "https://example.test/?key=secret", ""]) assert.equal(validEndpoint(url), false);
  const replies = [new Response(null, {status: 401}), Response.json({choices: []}),
    Response.json({choices: [{finish_reason: "length", message: {content: "partial"}}]})];
  t.mock.method(globalThis, "fetch", async () => replies.shift());
  for (let i = 0; i < 3; i++) await assert.rejects(requestTranscription(config, image, new AbortController().signal, true));
});

test("OpenRouter lists only models declaring image input and text output", async t => {
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(url.href, "https://openrouter.ai/api/v1/models");
    assert.equal(new Headers(init.headers).has("Authorization"), false);
    return Response.json({ data: [
      { id: "vision", architecture: { input_modalities: ["image"], output_modalities: ["text"] } },
      { id: "text", architecture: { input_modalities: ["text"], output_modalities: ["text"] } },
      { id: "missing" },
    ] });
  });
  const endpoint = apiPresets.find(p => p.name === "OpenRouter")!.endpoint;
  assert.deepEqual(await listApiModels(endpoint, "fixture", new AbortController().signal), ["vision"]);
});

test("Anthropic catalogs follow pagination and selected models accept JPEG regions", async t => {
  const endpoint = apiPresets.find(p => p.name === "Anthropic")!.endpoint;
  const signal = new AbortController().signal;
  t.mock.method(globalThis, "fetch", async (url: URL | string, init: RequestInit) => {
    if (init.method === "POST") {
      const body = JSON.parse(String(init.body));
      assert.equal(body.model, "model-b");
      assert.equal(url, "https://api.anthropic.com/v1/chat/completions");
      assert.equal(new Headers(init.headers).get("Authorization"), "Bearer fixture");
      assert.deepEqual(body.messages[0].content[1], {type: "image_url", image_url: {url: image}});
      return Response.json({choices: [{message: {content: "翻刻"}, finish_reason: "stop"}]});
    }
    assert.equal(new Headers(init.headers).get("x-api-key"), "fixture");
    assert.equal(new URL(url).pathname, "/v1/models");
    return new URL(url).searchParams.get("after_id") === "model-a"
      ? Response.json({data: [{id: "model-b"}], has_more: false})
      : Response.json({data: [{id: "model-a"}], has_more: true, last_id: "model-a"});
  });
  assert.deepEqual(await listApiModels(endpoint, "fixture", signal), ["model-a", "model-b"]);
  assert.equal(await requestTranscription({endpoint, model: "model-b", key: "fixture"}, image, signal, true), "翻刻");
});
