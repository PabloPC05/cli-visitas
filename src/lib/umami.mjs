// El cliente de la API de Umami de la CLI `visitas`.
//
// Umami tiene dos formas de dejar entrar a su API, y aquí valen las dos:
//   - un Umami autoalojado (el de siempre): usuario y contraseña en POST <url>/auth/login → un token que se manda en
//     `authorization: Bearer …` y que se guarda 12 h (o hasta que conteste 401);
//   - una clave de API (Umami Cloud, o un token de larga duración de un Umami propio): se manda tal cual en
//     `x-umami-api-key` y no hay que entrar en cada comando.
//
// Las rutas que se usan son las de Umami 3 tal cual, colgando de la URL base: /websites, /websites/<id>/stats,
// /websites/<id>/pageviews, /websites/<id>/metrics y /websites/<id>/active. `VISITAS_URL` es esa base: la de un Umami
// autoalojado acaba en /api («https://umami.ejemplo.com/api», que es lo que se pone si das solo el dominio) y la de
// Umami Cloud en /v1 («https://api.umami.is/v1»).
//
// La credencial no viaja a otro sitio: solo se acepta https: en cualquier host, o http: contra 127.0.0.1/localhost (un
// Umami en la misma máquina, que es como suele estar; en la red, https o un túnel), nunca con usuario ni contraseña
// dentro de la URL, y no se siguen redirecciones (`redirect: "error"`).

import { Fallo, registrarSecreto } from "./cli.mjs";

/** La base de la API por defecto: un Umami 3 autoalojado en esta máquina (su puerto de siempre). */
export const URL_POR_DEFECTO = "http://127.0.0.1:3000/api";

const ESPERA_MS = 15_000;
const HOSTS_LOCALES = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** El motivo de un fallo de red, en corto y en español. */
function motivoDe(e, esperaMs) {
  const causa = e?.cause ?? {};
  const codigo = causa.code ?? e?.code ?? "";
  const texto = String(causa.message ?? e?.message ?? "");
  if (e?.name === "TimeoutError" || e?.name === "AbortError" || codigo === "ETIMEDOUT") return `no contesta en ${esperaMs / 1000} s`;
  if (/redirect/i.test(texto)) return "quiso redirigir a otra dirección y las redirecciones no se siguen";
  switch (codigo) {
    case "ECONNREFUSED":
      return "no hay nada escuchando ahí (ECONNREFUSED)";
    case "ENOTFOUND":
      return "ese nombre no resuelve (ENOTFOUND)";
    case "EAI_AGAIN":
      return "el DNS no contesta ahora mismo (EAI_AGAIN)";
    case "ECONNRESET":
      return "se cortó la conexión (ECONNRESET)";
    case "CERT_HAS_EXPIRED":
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "ERR_TLS_CERT_ALTNAME_INVALID":
      return `el certificado TLS no es válido (${codigo})`;
    default:
      return codigo || texto || String(e);
  }
}

/**
 * La URL base de la API, comprobada: https: en cualquier sitio (o http: solo contra 127.0.0.1/localhost), sin usuario
 * ni contraseña dentro, sin la barra del final y con /api puesto si solo se da el dominio.
 */
export function normalizarUrl(valor) {
  const dado = String(valor ?? "").trim();
  if (!dado) return URL_POR_DEFECTO;
  let u;
  try {
    u = new URL(dado);
  } catch {
    throw new Fallo(`VISITAS_URL no es una URL válida: «${dado}». Pon la base de la API, como ${URL_POR_DEFECTO}.`, 2);
  }
  if (u.username || u.password) throw new Fallo("VISITAS_URL no puede llevar usuario ni contraseña dentro: van aparte.", 2);
  const local = HOSTS_LOCALES.has(u.hostname.toLowerCase());
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) {
    throw new Fallo(
      `VISITAS_URL tiene que ser https:// (la credencial no se manda en claro). Solo se admite http:// contra 127.0.0.1 o localhost: «${dado}».`,
      2,
    );
  }
  const camino = u.pathname.replace(/\/+$/, "");
  u.pathname = camino || "/api";
  return `${u.origin}${u.pathname}`;
}

/** Lo que dice Umami de un error, en una línea (sin volcar el JSON entero). */
function detalle(json, texto) {
  const e = json?.error;
  if (!e) return String(texto ?? "").trim().slice(0, 200);
  if (typeof e === "string") return e;
  if (Array.isArray(e.issues) && e.issues.length) return e.issues.map((i) => i.message ?? JSON.stringify(i)).join("; ");
  if (Array.isArray(e.errors) && e.errors.length) return e.errors.join("; ");
  if (e.properties) return JSON.stringify(e.properties);
  return String(e.message ?? "").trim().slice(0, 200);
}

/**
 * El cliente de la API: `obtener(ruta, parámetros)` hace un GET y devuelve el JSON de Umami.
 *
 * - `clave`: clave de API (se manda en `x-umami-api-key`, sin entrar);
 * - `usuario` y `password`: se entra con `auth/login` y el token se guarda con `sesion.guardar/leer/olvidar`
 *   (o solo en memoria, si no hay dónde guardarlo).
 */
export function crearApi({ url, usuario = "", password = "", clave = "", sesion = null, esperaMs = ESPERA_MS }) {
  const base = normalizarUrl(url);
  registrarSecreto(clave);
  registrarSecreto(password);
  let tokenEnMemoria = null;

  /** Una petición, con su tope de tiempo y sin seguir redirecciones. Devuelve { estado, json, texto }. */
  async function pedir(camino, { metodo = "GET", cuerpo, cabeceras = {} } = {}) {
    const cab = { accept: "application/json", ...cabeceras };
    if (cuerpo !== undefined) cab["content-type"] = "application/json";
    let r;
    try {
      r = await fetch(`${base}${camino}`, {
        method: metodo,
        headers: cab,
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
        redirect: "error",
        signal: AbortSignal.timeout(esperaMs),
      });
    } catch (e) {
      throw new Fallo(`no pude hablar con Umami (${base}): ${motivoDe(e, esperaMs)}.`, 3);
    }
    const texto = await r.text().catch(() => "");
    let json = null;
    if (texto) {
      try {
        json = JSON.parse(texto);
      } catch {
        json = null;
      }
    }
    return { estado: r.status, json, texto };
  }

  /** Entra con usuario y contraseña y devuelve el token (que además se guarda en sesion.json). */
  async function entrar() {
    const r = await pedir("/auth/login", { metodo: "POST", cuerpo: { username: usuario, password } });
    if (r.estado === 401 || r.estado === 400) {
      throw new Fallo(`Umami no acepta ese usuario y esa contraseña (${r.estado}). Revisa VISITAS_USUARIO y VISITAS_PASSWORD.`, 1);
    }
    if (r.estado < 200 || r.estado >= 300) {
      const motivo = detalle(r.json, r.texto);
      throw new Fallo(`Umami no deja entrar (error ${r.estado})${motivo ? `: ${motivo}` : ""}.`, 1);
    }
    const t = r.json?.token;
    if (typeof t !== "string" || !t) throw new Fallo("Umami no dio ningún token al entrar.", 1);
    registrarSecreto(t);
    tokenEnMemoria = t;
    sesion?.guardar?.(t);
    return t;
  }

  /** El token que vale ahora: el de la memoria, el guardado (si es de estas credenciales) o uno nuevo. */
  async function tokenVigente() {
    if (tokenEnMemoria) return tokenEnMemoria;
    const guardado = sesion?.leer?.();
    if (guardado?.token) {
      registrarSecreto(guardado.token);
      tokenEnMemoria = guardado.token;
      return tokenEnMemoria;
    }
    return entrar();
  }

  /** GET a una ruta de la API. Lanza un Fallo con su código si Umami dice que no. */
  async function obtener(ruta, params = {}) {
    const q = new URLSearchParams(
      Object.entries(params)
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([k, v]) => [k, String(v)]),
    );
    const camino = `${ruta}${q.size ? `?${q}` : ""}`;
    for (let intento = 0; ; intento++) {
      const cabeceras = clave ? { "x-umami-api-key": clave } : { authorization: `Bearer ${await tokenVigente()}` };
      const r = await pedir(camino, { cabeceras });
      if (r.estado >= 200 && r.estado < 300) return r.json;
      // La sesión guardada caducó o se revocó: se entra otra vez y se repite una vez.
      if (r.estado === 401 && !clave && intento === 0) {
        tokenEnMemoria = null;
        sesion?.olvidar?.();
        continue;
      }
      const motivo = detalle(r.json, r.texto);
      if (r.estado === 401) {
        throw clave
          ? new Fallo("Umami no acepta esa clave de API (401). Revisa VISITAS_CLAVE.", 1)
          : new Fallo("Umami no acepta la sesión (401): revisa VISITAS_USUARIO y VISITAS_PASSWORD.", 1);
      }
      if (r.estado === 404) throw new Fallo(`Umami no conoce esa consulta (${ruta})${motivo ? `: ${motivo}` : ""}.`, 1);
      if (r.estado === 403) throw new Fallo(`esa cuenta de Umami no puede ver esto (403)${motivo ? `: ${motivo}` : ""}.`, 1);
      throw new Fallo(`Umami contestó ${r.estado} a ${ruta}${motivo ? `: ${motivo}` : ""}.`, 1);
    }
  }

  /** Comprueba que se puede entrar y leer: devuelve la base, el modo y cuántas webs hay (`visitas estado`). */
  async function estado() {
    const r = await obtener("/websites", { pageSize: 1 });
    const total = Number(r?.count ?? (Array.isArray(r) ? r.length : r?.data?.length) ?? 0) || 0;
    return { url: base, modo: clave ? "clave" : "login", webs: total };
  }

  return { url: base, modo: clave ? "clave" : "login", obtener, estado };
}
