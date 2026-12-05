// Prueba rápida de canje.ts sin Deno: node --experimental-strip-types --test canje.test.mjs
// (usa claves de mentira solo en memoria; nada real)
import test from "node:test"; import assert from "node:assert/strict"; import { createHmac } from "node:crypto";
const env = { CANJE_HMAC: "h".repeat(40), CANJE_SAL: "s".repeat(24) };
globalThis.Deno = { env: { get: (k) => env[k] } };
const m = await import("./canje.ts");
test("normalizarCel", () => {
  assert.equal(m.normalizarCel("51917952528"), "+51917952528");
  assert.equal(m.normalizarCel("917 952 528"), "+51917952528");
  assert.equal(m.normalizarCel("+51 917-952-528"), "+51917952528");
  assert.equal(m.normalizarCel("hola"), null);
  assert.equal(m.normalizarCel("123"), null);
});
test("hmac igual a node:crypto y huella de 64 hex", async () => {
  assert.equal(await m.hmacHex("k", "1700000000000.{}"), createHmac("sha256", "k").update("1700000000000.{}").digest("hex"));
  assert.match(await m.huella("+51917952528"), /^[0-9a-f]{64}$/);
});
test("firma verif: buena, mala, vieja y sin prefijo", async () => {
  const cuerpo = '{"accion":"verif_confirmar"}', hora = String(Date.now());
  const buena = createHmac("sha256", env.CANJE_HMAC).update("verif." + hora + "." + cuerpo).digest("hex");
  assert.equal(await m.firmaVerifValida(hora, buena, cuerpo), true);
  assert.equal(await m.firmaVerifValida(hora, buena.replace(/^./, "0"), cuerpo), false);
  assert.equal(await m.firmaVerifValida(String(Date.now() - 6 * 60_000), createHmac("sha256", env.CANJE_HMAC).update("verif." + String(Date.now() - 6 * 60_000) + "." + cuerpo).digest("hex"), cuerpo), false);
  const sinPrefijo = createHmac("sha256", env.CANJE_HMAC).update(hora + "." + cuerpo).digest("hex");
  assert.equal(await m.firmaVerifValida(hora, sinPrefijo, cuerpo), false);
});
test("igual en tiempo constante", () => { assert.equal(m.igual("abc", "abc"), true); assert.equal(m.igual("abc", "abd"), false); assert.equal(m.igual("abc", "ab"), false); });
