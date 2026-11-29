// Pruebas del cliente de la API de Umami y de lo que lo rodea (src/lib/umami.mjs, src/lib/cli.mjs), sin red: el Umami
// de juguete de test/simulador.mjs, o nada.
//
//   npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import { URL_POR_DEFECTO, crearApi, normalizarUrl } from "../src/lib/umami.mjs";
import { Fallo, registrarSecreto, sanear } from "../src/lib/cli.mjs";
import { crearSimulador } from "./simulador.mjs";

test("normalizarUrl: la base de la API, con sus casos", () => {
  // Sin nada, el Umami de siempre en esta máquina.
  assert.equal(normalizarUrl(""), URL_POR_DEFECTO);
  assert.equal(normalizarUrl("   "), URL_POR_DEFECTO);
  // Solo el dominio: se le pone /api, como en un Umami 3 autoalojado.
  assert.equal(normalizarUrl("https://umami.ejemplo.com"), "https://umami.ejemplo.com/api");
  assert.equal(normalizarUrl("https://umami.ejemplo.com/"), "https://umami.ejemplo.com/api");
  // Una base entera se respeta (Cloud va en /v1), sin la barra del final.
  assert.equal(normalizarUrl("https://api.umami.is/v1/"), "https://api.umami.is/v1");
  assert.equal(normalizarUrl("https://ejemplo.com/umami/api"), "https://ejemplo.com/umami/api");
  // http solo contra la propia máquina (un Umami local de verdad, no solo para pruebas).
  assert.equal(normalizarUrl("http://127.0.0.1:3000"), "http://127.0.0.1:3000/api");
  assert.equal(normalizarUrl("http://localhost:3000/api"), "http://localhost:3000/api");
  assert.equal(normalizarUrl("http://[::1]:3000/api"), "http://[::1]:3000/api");
  // Ni http a otro sitio, ni credenciales dentro de la URL, ni una URL que no lo es.
  assert.throws(() => normalizarUrl("http://umami.ejemplo.com/api"), /tiene que ser https/);
  assert.throws(() => normalizarUrl("http://192.168.1.10:3000/api"), /tiene que ser https/);
  assert.throws(() => normalizarUrl("https://usuario:clave@umami.ejemplo.com/api"), /no puede llevar usuario ni contraseña/);
  assert.throws(() => normalizarUrl("no-es-una-url"), /no es una URL válida/);
});

test("el cliente cuenta lo que dijo el servicio, con sus códigos", async () => {
  const sim = await crearSimulador({
    respuestas: {
      "/api/websites/w1/metrics": { estado: 403, cuerpo: { error: "Forbidden" } },
      "/api/websites/w1/stats": { estado: 500, cuerpo: { error: { message: "algo se rompió" } } },
    },
  });
  try {
    const api = crearApi({ url: sim.url, usuario: "admin", password: "clave-de-juguete" });

    // Un 400 de Umami trae los `issues` de zod: se cuentan en una línea, no el JSON entero.
    await assert.rejects(() => api.obtener("/websites/w1/metrics", { type: "inventado" }), (e) => {
      assert.ok(e instanceof Fallo);
      assert.equal(e.codigo, 1);
      assert.match(e.message, /Umami contestó 400 a \/websites\/w1\/metrics: Invalid enum value: "inventado"/);
      return true;
    });

    // 403: la cuenta no puede verlo.
    await assert.rejects(() => api.obtener("/websites/w1/metrics"), (e) => {
      assert.equal(e.codigo, 1);
      assert.match(e.message, /esa cuenta de Umami no puede ver esto \(403\): Forbidden/);
      return true;
    });

    // 500: lo que diga el servicio, sin volcar el JSON.
    await assert.rejects(() => api.obtener("/websites/w1/stats"), (e) => {
      assert.match(e.message, /Umami contestó 500 a \/websites\/w1\/stats: algo se rompió/);
      return true;
    });

    // 404: una ruta que este Umami no conoce.
    await assert.rejects(() => api.obtener("/websites/w1/active"), /Umami no conoce esa consulta \(\/websites\/w1\/active\)/);
  } finally {
    await sim.cerrar();
  }
});

test("la clave de API va en su cabecera y no se entra", async () => {
  const sim = await crearSimulador({ respuestas: { "/api/websites": { data: [], count: 0 } } });
  try {
    const api = crearApi({ url: sim.url, clave: "clave-api-de-juguete" });
    assert.deepEqual(await api.estado(), { url: sim.url, modo: "clave", webs: 0 });
    assert.equal(sim.estado.logins, 0);
    assert.equal(sim.registro[0].clave, "clave-api-de-juguete");
    assert.equal(sim.registro[0].autorizacion, "");
  } finally {
    await sim.cerrar();
  }
});

test("sanear tacha los secretos, también los cortos (desde 3 letras)", () => {
  const clave = "xyz";
  registrarSecreto(clave);
  assert.equal(sanear(`el servicio dijo: ${clave}`), "el servicio dijo: [oculto]");
  assert.equal(sanear("Authorization: Bearer abc.def-ghi_123"), "Authorization: Bearer [oculto]");
  // Por debajo de 3 letras no se tacha: destrozaría cualquier mensaje y no es una credencial de nadie.
  registrarSecreto("ab");
  assert.equal(sanear("palabra"), "palabra");
});
