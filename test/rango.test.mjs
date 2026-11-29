// Pruebas de las fechas de `visitas` (src/lib/rango.mjs), sin red: los atajos, el cambio de hora, la unidad de la serie,
// los huecos con los que se rellena y la zona horaria (por defecto Europe/Madrid, o la de VISITAS_ZONA).
//
//   npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import { anterior, fechas, huecos, isoZona, periodo, rango, zona } from "../src/lib/rango.mjs";

/** Un instante a partir de una fecha ISO con zona (para no depender de la zona de la máquina). */
const ms = (iso) => Date.parse(iso);
const etiquetas = (r) => huecos(r).map((h) => h.fecha);

test("isoZona: invierno va por +01:00 y verano por +02:00", () => {
  assert.equal(isoZona(ms("2026-11-15T08:30:00Z")), "2026-11-15T09:30:00+01:00");
  assert.equal(isoZona(ms("2026-07-15T07:30:00Z")), "2026-07-15T09:30:00+02:00");
});

test("7d: 7 días contando hoy, desde las 00:00", () => {
  const r = rango("7d", "2026-11-15T12:00:00+01:00");
  assert.equal(isoZona(r.inicio), "2026-11-09T00:00:00+01:00");
  assert.equal(isoZona(r.fin), "2026-11-15T12:00:00+01:00");
  assert.equal(r.unidad, "day");
});

test("24h: las 24 horas hasta ahora, por horas", () => {
  const r = rango("24h", "2026-11-15T12:00:00+01:00");
  assert.equal(isoZona(r.inicio), "2026-11-14T12:00:00+01:00");
  assert.equal(r.unidad, "hour");
  assert.equal(huecos(r).length, 25); // 24 horas completas y la de ahora
});

test("un día suelto en «hasta» cuenta entero", () => {
  const r = rango("2026-11-09", "2026-11-12");
  assert.equal(isoZona(r.inicio), "2026-11-09T00:00:00+01:00");
  assert.equal(isoZona(r.fin), "2026-11-13T00:00:00+01:00");
});

test("sin zona, las horas son de la zona de la CLI", () => {
  const r = rango("2026-11-09T10:00", "2026-11-09T12:00");
  assert.equal(isoZona(r.inicio), "2026-11-09T10:00:00+01:00");
  assert.equal(isoZona(r.fin), "2026-11-09T12:00:00+01:00");
});

test("un periodo de más de 400 días va por meses", () => {
  const r = rango("2025-01-01", "2026-11-01");
  assert.equal(r.unidad, "month");
  const meses = etiquetas(r);
  assert.equal(meses[0], "2025-01");
  assert.equal(meses.at(-1), "2026-11");
  assert.equal(meses.length, 23);
});

test("los huecos por horas llevan día y hora, sin repetir la última", () => {
  const r = rango("3h", "2026-11-15T10:30:00+01:00");
  assert.deepEqual(etiquetas(r), ["2026-11-15 07:00", "2026-11-15 08:00", "2026-11-15 09:00", "2026-11-15 10:00"]);
});

test("los huecos por días cruzan el cambio de hora sin perder ninguno", () => {
  // 2026-10-25 es el día que se atrasa el reloj en Madrid (de +02:00 a +01:00).
  const r = rango("2026-10-23", "2026-10-27T00:00");
  assert.deepEqual(etiquetas(r), ["2026-10-23", "2026-10-24", "2026-10-25", "2026-10-26", "2026-10-27"]);
});

test("el periodo y el anterior, como se enseñan", () => {
  const r = rango("2026-11-09", "2026-11-12T00:00");
  assert.deepEqual(periodo(r), { desde: "2026-11-09T00:00:00+01:00", hasta: "2026-11-12T00:00:00+01:00", unidad: "dia" });
  assert.deepEqual(anterior(r), { desde: "2026-11-06T00:00:00+01:00", hasta: "2026-11-09T00:00:00+01:00" });
  assert.deepEqual(fechas(r), { startAt: r.inicio, endAt: r.fin });
});

test("los errores de fecha dicen qué vale", () => {
  assert.throws(() => rango("el martes"), /fecha no válida: «el martes»/);
  assert.throws(() => rango("0h"), /al menos 1 hora o 1 día/);
  assert.throws(() => rango("2026-11-12", "2026-11-09"), /«--desde» tiene que ser anterior a «--hasta»/);
});

test("VISITAS_ZONA cambia la zona de todo, y una que no existe es un error de uso", () => {
  assert.equal(zona(), "Europe/Madrid");
  process.env.VISITAS_ZONA = "America/Bogota";
  try {
    assert.equal(isoZona(ms("2026-11-15T08:30:00Z")), "2026-11-15T03:30:00-05:00");
    assert.equal(isoZona(rango("2026-11-09", "2026-11-12").inicio), "2026-11-09T00:00:00-05:00");
    process.env.VISITAS_ZONA = "No/Existe";
    assert.throws(() => isoZona(ms("2026-11-15T08:30:00Z")), /VISITAS_ZONA no es una zona horaria IANA: «No\/Existe»/);
  } finally {
    delete process.env.VISITAS_ZONA;
  }
  assert.equal(zona(), "Europe/Madrid");
});
