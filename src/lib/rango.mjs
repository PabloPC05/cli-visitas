// Fechas, rangos y huecos de las series de la CLI `visitas`, en la zona horaria de quien pregunta.
//
// «7d» son los 7 últimos días contando hoy, desde las 00:00; «24h», las 24 horas hasta ahora; y la serie va por horas
// (periodos de hasta 2 días), por días (hasta 400) o por meses. Umami devuelve las etiquetas de la serie en la zona que
// se le pide en `timezone` («2026-11-15 22:00:00») y solo los huecos que tienen datos: aquí se rellenan con ceros.
//
// La zona por defecto es Europe/Madrid (la que se ha usado siempre en esta CLI, para que la salida no cambie); se cambia
// con VISITAS_ZONA, con cualquier nombre IANA («America/Bogota», «UTC»…).
//
// Los errores llevan `codigo` (2, error de uso) y la CLI los convierte en su Fallo.

import { Fallo } from "./cli.mjs";

export const ZONA_POR_DEFECTO = "Europe/Madrid";

const MS_HORA = 3600_000;
const MS_DIA = 86_400_000;

const fallo = (mensaje, codigo = 2) => new Fallo(mensaje, codigo);

// ---------- La zona horaria ----------

let zonaActual = null;
let formato = null;

/** El nombre de la zona que vale ahora (VISITAS_ZONA o la de por defecto). */
export const zona = () => process.env.VISITAS_ZONA?.trim() || ZONA_POR_DEFECTO;

/** El formateador de esa zona, montado una vez; si el nombre no es una zona IANA, error de uso. */
function formateador() {
  const z = zona();
  if (z !== zonaActual) {
    try {
      formato = new Intl.DateTimeFormat("en-GB", {
        timeZone: z,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      });
    } catch {
      throw fallo(`VISITAS_ZONA no es una zona horaria IANA: «${z}». Por ejemplo: ${ZONA_POR_DEFECTO}, UTC o America/Bogota.`);
    }
    zonaActual = z;
  }
  return formato;
}

// ---------- Fechas en esa zona ----------

function partes(ms) {
  const p = Object.fromEntries(formateador().formatToParts(ms).map((x) => [x.type, x.value]));
  return { a: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}

/** Cuánto va la zona por delante de UTC en ese instante (ms). */
const desfase = (ms) => {
  const p = partes(ms);
  return Date.UTC(p.a, p.m - 1, p.d, p.h, p.mi, p.s) - (ms - (ms % 1000));
};

/** Una hora de la zona → el instante (ms). El día puede pasarse de mes: Date.UTC lo arregla. */
function deZona(a, m, d, h = 0, mi = 0, s = 0) {
  const local = Date.UTC(a, m - 1, d, h, mi, s);
  return local - desfase(local - desfase(local));
}

const dos = (n) => String(n).padStart(2, "0");

/** «2026-11-15T09:30:00+01:00». */
export function isoZona(ms) {
  const p = partes(ms);
  const min = Math.round(desfase(ms) / 60_000);
  return `${p.a}-${dos(p.m)}-${dos(p.d)}T${dos(p.h)}:${dos(p.mi)}:${dos(p.s)}${min < 0 ? "-" : "+"}${dos(Math.floor(Math.abs(min) / 60))}:${dos(Math.abs(min) % 60)}`;
}

/** «2026-11-15 09:30», en la zona: lo que se enseña de un periodo. */
export const fechaHora = (ms) => {
  const p = partes(ms);
  return `${p.a}-${dos(p.m)}-${dos(p.d)} ${dos(p.h)}:${dos(p.mi)}`;
};

/** Una fecha que llega por la línea de órdenes: ISO con zona, o sin ella (hora de la zona); solo el día = su comienzo (o, en `hasta`, su final). */
function leerFecha(texto, hasta) {
  const t = String(texto).trim();
  const m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const [a, mes, d] = [+m[1], +m[2], +m[3]];
    if (m[4] === undefined) return deZona(a, mes, hasta ? d + 1 : d);
    return deZona(a, mes, d, +m[4], +m[5], +(m[6] ?? 0));
  }
  const ms = Date.parse(t);
  if (Number.isNaN(ms)) {
    throw fallo(`fecha no válida: «${t}». Usa ISO 8601 (2026-11-01 o 2026-11-01T10:00:00+01:00) o un atajo (24h, 7d, 30d, 90d).`);
  }
  return ms;
}

/**
 * desde/hasta → { inicio, fin, unidad } (ms). `desde`: ISO o atajo («24h»: las 24 horas hasta `hasta`; «7d»: 7 días
 * contando el de `hasta`, desde las 00:00). `hasta`: por defecto, ahora. La unidad de la serie: horas hasta 2 días,
 * días hasta 400 y meses si es más.
 */
export function rango(desde = "7d", hasta, ahora = Date.now()) {
  const fin = hasta ? leerFecha(hasta, true) : ahora;
  const atajo = String(desde).trim().match(/^(\d{1,4})\s*(h|d)$/i);
  let inicio;
  if (atajo) {
    const n = Number(atajo[1]);
    if (n < 1) throw fallo("el periodo tiene que ser de al menos 1 hora o 1 día.");
    if (atajo[2].toLowerCase() === "h") inicio = fin - n * MS_HORA;
    else {
      const p = partes(fin - 1);
      inicio = deZona(p.a, p.m, p.d - (n - 1));
    }
  } else inicio = leerFecha(desde, false);
  if (!(inicio < fin)) throw fallo("«--desde» tiene que ser anterior a «--hasta».");
  const dur = fin - inicio;
  const unidad = dur <= 2 * MS_DIA ? "hour" : dur <= 400 * MS_DIA ? "day" : "month";
  return { inicio, fin, unidad };
}

/** El periodo como se enseña: { desde, hasta, unidad } (ISO en la zona y la unidad en español). */
export const periodo = (rg) => ({
  desde: isoZona(rg.inicio),
  hasta: isoZona(rg.fin),
  unidad: { hour: "hora", day: "dia", month: "mes" }[rg.unidad],
});

/** El periodo anterior de la misma duración, justo antes. */
export const anterior = (rg) => ({ desde: isoZona(rg.inicio - (rg.fin - rg.inicio)), hasta: isoZona(rg.inicio) });

/** Los instantes que va a pedir a Umami una consulta de un periodo (en milisegundos, como los quiere su API). */
export const fechas = ({ inicio, fin }) => ({ startAt: inicio, endAt: fin });

/** Los huecos de la serie, con la etiqueta con la que los da Umami («2026-11-15 22:00:00», en la zona que se le pide). */
export function huecos({ inicio, fin, unidad }) {
  const lista = [];
  const p = partes(inicio);
  if (unidad === "hour") {
    for (let t = inicio - (inicio % MS_HORA); t <= fin; t += MS_HORA) {
      const q = partes(t);
      const x = `${q.a}-${dos(q.m)}-${dos(q.d)} ${dos(q.h)}:00:00`;
      if (lista.at(-1)?.x !== x) lista.push({ x, t, fecha: x.slice(0, 16) });
    }
  } else if (unidad === "day") {
    for (let k = 0; ; k++) {
      const u = new Date(Date.UTC(p.a, p.m - 1, p.d + k));
      const t = deZona(u.getUTCFullYear(), u.getUTCMonth() + 1, u.getUTCDate());
      if (t > fin) break;
      const fecha = u.toISOString().slice(0, 10);
      lista.push({ x: `${fecha} 00:00:00`, t, fecha });
    }
  } else {
    for (let k = 0; ; k++) {
      const u = new Date(Date.UTC(p.a, p.m - 1 + k, 1));
      const t = deZona(u.getUTCFullYear(), u.getUTCMonth() + 1, 1);
      if (t > fin) break;
      const fecha = u.toISOString().slice(0, 7);
      lista.push({ x: `${fecha}-01 00:00:00`, t, fecha });
    }
  }
  return lista;
}
