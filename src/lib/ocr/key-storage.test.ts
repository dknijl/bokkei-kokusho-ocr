import test from "node:test";
import assert from "node:assert/strict";
import { encryptKey, decryptKey } from "./key-storage.ts";

test("stored API keys round-trip only with their passphrase and original profile", async () => {
  const endpoint = "https://api.example.test/v1/chat/completions";
  const model = "vision";
  const secret = "fixture-only-key";
  const passphrase = "例示用の長いパスフレーズ";
  const record = await encryptKey(secret, passphrase, endpoint, model);
  const saved = JSON.stringify(record);
  assert.ok(!saved.includes(secret) && !saved.includes(passphrase));
  assert.equal(await decryptKey(JSON.parse(saved), passphrase, endpoint, model), secret);
  await assert.rejects(decryptKey(record, "incorrect", endpoint, model));
  await assert.rejects(decryptKey(record, passphrase, endpoint + "/other", model));
  await assert.rejects(decryptKey(record, passphrase, endpoint, "other"));
  const second = await encryptKey(secret, passphrase, endpoint, model);
  assert.notEqual(record.salt, second.salt);
  assert.notEqual(record.iv, second.iv);
  await assert.rejects(decryptKey({...record, ciphertext: second.ciphertext}, passphrase, endpoint, model));
});
