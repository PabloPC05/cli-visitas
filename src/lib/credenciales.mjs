// Las credenciales de la CLI, en cualquier ordenador:
//
//   1. variables de entorno: VISITAS_URL, VISITAS_CLAVE (clave de API) o VISITAS_USUARIO + VISITAS_PASSWORD;
//   2. si no están, ~/.config/cli-visitas/config.json, que solo se lee si está a 0600 (si está más abierto, no se lee);
//
// y el token de sesión que da Umami al entrar se guarda en ~/.config/cli-visitas/sesion.json (0600) mientras dure, para
// no pedir la contraseña en cada comando. Ni las credenciales ni el token salen nunca por la salida ni por los errores.
//
// Ninguna credencial se acepta por argumentos: `visitas login` las pide (sin eco) o lee la clave de API por stdin.

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { Fallo, registrarSecreto } from "./cli.mjs";

const NOMBRE = "cli-visitas";
/** Cuánto se da por bueno el token guardado (Umami lo da por 24 h; se renueva antes, y siempre que conteste 401). */
export const VIDA_TOKEN_MS = 12 * 3600_000;

/** La carpeta de configuración: VISITAS_DIR, o ~/.config/cli-visitas (respetando XDG_CONFIG_HOME). */
export function dirConfig() {
  const dado = process.env.VISITAS_DIR?.trim();
  if (dado) return dado;
  const casa = (() => {
    try {
      return homedir();
    } catch {
      return "";
    }
  })();
  if (!casa) throw new Fallo("no sé dónde guardar la configuración: falta HOME (o define VISITAS_DIR).", 2);
  return join(process.env.XDG_CONFIG_HOME?.trim() || join(casa, ".config"), NOMBRE);
}

export const archivoConfig = () => join(dirConfig(), "config.json");
export const archivoSesion = () => join(dirConfig(), "sesion.json");

/** Lee un JSON que tiene que ser privado (0600): si está más abierto, no se lee. Devuelve null si no está. */
function leerPrivado(archivo, que) {
  let info;
  try {
    info = statSync(archivo);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw new Fallo(`no pude leer ${archivo} (${e.code ?? e.message}).`, 2);
  }
  if (!info.isFile()) throw new Fallo(`${archivo} no es un archivo.`, 2);
  const abierto = info.mode & 0o077;
  if (abierto) {
    const modo = `0${(info.mode & 0o777).toString(8)}`;
    throw new Fallo(`${archivo} tiene permisos abiertos (${modo}) y lleva ${que}: ciérralo con «chmod 600 ${archivo}».`, 2);
  }
  const texto = readFileSync(archivo, "utf8");
  try {
    return JSON.parse(texto);
  } catch {
    throw new Fallo(`${archivo} no es un JSON válido.`, 2);
  }
}

/** Lo que hay en config.json (o null si no está). */
export function leerConfig() {
  const datos = leerPrivado(archivoConfig(), "credenciales");
  if (!datos) return null;
  if (typeof datos !== "object" || Array.isArray(datos)) throw new Fallo(`${archivoConfig()} tiene que ser un objeto JSON.`, 2);
  return datos;
}

/** Escribe un JSON privado (carpeta 0700, archivo 0600, de una vez con un temporal y un rename). */
function escribirPrivado(archivo, datos) {
  const carpeta = dirname(archivo);
  mkdirSync(carpeta, { recursive: true, mode: 0o700 });
  const temporal = `${archivo}.${process.pid}.tmp`;
  writeFileSync(temporal, `${JSON.stringify(datos, null, 2)}\n`, { mode: 0o600 });
  chmodSync(temporal, 0o600);
  renameSync(temporal, archivo);
  chmodSync(archivo, 0o600);
}

/** Guarda las credenciales en config.json (0600). Lo que no se pase no se toca. */
export function guardarConfig(datos) {
  const actual = (() => {
    try {
      return leerConfig() ?? {};
    } catch {
      // Si el que había no se podía leer (permisos abiertos, JSON roto), se reemplaza entero: lo que se guarda es esto.
      return {};
    }
  })();
  const nuevo = { ...actual };
  for (const [clave, valor] of Object.entries(datos)) {
    if (valor === undefined || valor === null || valor === "") delete nuevo[clave];
    else nuevo[clave] = String(valor);
  }
  try {
    escribirPrivado(archivoConfig(), nuevo);
  } catch (e) {
    throw new Fallo(`no pude guardar ${archivoConfig()} (${e.code ?? e.message}).`, 2);
  }
  return archivoConfig();
}

/** La huella de unas credenciales: para saber si el token guardado es de estas y no de otras. */
export const huellaDe = (url, usuario, password) =>
  createHash("sha256").update(`${url}\n${usuario}\n${password}`).digest("hex").slice(0, 16);

/**
 * Las credenciales que valen ahora: { url, modo, usuario, password, clave, origen }.
 * `modo` es "clave" (clave de API, sin entrar) o "login" (usuario y contraseña). Sin nada, error de uso (2).
 */
export function resolver() {
  const delEntorno = Boolean(
    process.env.VISITAS_CLAVE || process.env.VISITAS_USUARIO || process.env.VISITAS_PASSWORD || process.env.VISITAS_CONTRASENA,
  );
  // Del entorno si está; si no, del archivo (y si el archivo está mal y no hay nada en el entorno, se dice por qué).
  let config = {};
  try {
    config = leerConfig() ?? {};
  } catch (e) {
    if (!delEntorno) throw e;
  }
  const url = String(process.env.VISITAS_URL ?? config.url ?? "").trim();
  const clave = String(process.env.VISITAS_CLAVE ?? config.clave ?? "").trim();
  const usuario = String(process.env.VISITAS_USUARIO ?? config.usuario ?? "").trim();
  const password = String(process.env.VISITAS_PASSWORD ?? process.env.VISITAS_CONTRASENA ?? config.password ?? "");
  registrarSecreto(clave);
  registrarSecreto(password);
  const origen = delEntorno ? "entorno" : config && Object.keys(config).length ? "archivo" : "ninguna";

  if (clave) return { url, modo: "clave", usuario, clave, password: "", origen };
  if (usuario && password) return { url, modo: "login", usuario, password, clave: "", origen };

  const falta = usuario ? "la contraseña (VISITAS_PASSWORD)" : password ? "el usuario (VISITAS_USUARIO)" : "el usuario y la contraseña";
  throw new Fallo(
    `faltan las credenciales de Umami: ${falta}. Define VISITAS_CLAVE (clave de API) o VISITAS_USUARIO y VISITAS_PASSWORD ` +
      `en el entorno, o guárdalas con «visitas login» (en ${archivoConfig()}, 0600).`,
    2,
  );
}

/** El token guardado, si es de estas credenciales y no ha pasado su vida. */
export function leerSesion({ url, usuario, huella, vidaMs = VIDA_TOKEN_MS, ahora = Date.now() }) {
  let datos;
  try {
    datos = leerPrivado(archivoSesion(), "el token de sesión");
  } catch (e) {
    if (e instanceof Fallo && /permisos abiertos/.test(e.message)) throw e;
    return null;
  }
  if (!datos || typeof datos !== "object") return null;
  if (datos.url !== url || datos.usuario !== usuario || datos.huella !== huella) return null;
  if (typeof datos.token !== "string" || !datos.token) return null;
  const obtenido = Number(datos.obtenido) || 0;
  if (ahora - obtenido >= vidaMs || obtenido > ahora + 60_000) return null;
  return { token: datos.token, obtenido };
}

/** Guarda el token (0600). Si la carpeta no se puede escribir, no pasa nada: se usa solo en memoria. */
export function guardarSesion({ url, usuario, huella, token }) {
  try {
    escribirPrivado(archivoSesion(), { url, usuario, huella, token, obtenido: Date.now() });
    return true;
  } catch {
    return false;
  }
}

/** Borra el token guardado. Devuelve true si había algo. */
export function borrarSesion() {
  try {
    unlinkSync(archivoSesion());
    return true;
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw new Fallo(`no pude borrar ${archivoSesion()} (${e.code ?? e.message}).`, 2);
  }
}

/** Borra las credenciales guardadas. Devuelve true si había algo. */
export function borrarConfig() {
  const archivo = archivoConfig();
  if (!existsSync(archivo)) return false;
  try {
    unlinkSync(archivo);
    return true;
  } catch (e) {
    throw new Fallo(`no pude borrar ${archivo} (${e.code ?? e.message}).`, 2);
  }
}

// --- las preguntas por la terminal ---
// Nunca se acepta un secreto por argumentos: o viene del entorno, o se pregunta aquí sin eco, o se lee de stdin.

const SIN_TERMINAL = "sin terminal no hay dónde preguntar: ";

/** Lo que llegó de stdin detrás del salto de línea: la terminal (o un guion) puede mandar dos líneas de golpe. */
let sobrante = "";

/** La siguiente línea que ya está en el sobrante, si la hay. */
function lineaEnSobrante() {
  const i = sobrante.search(/[\r\n]/);
  if (i === -1) return null;
  const linea = sobrante.slice(0, i);
  const salto = sobrante[i] === "\r" && sobrante[i + 1] === "\n" ? 2 : 1;
  sobrante = sobrante.slice(i + salto);
  return linea;
}

/** El trozo que queda detrás del primer salto de línea (para la pregunta siguiente). */
function guardarResto(trozo, i) {
  sobrante = trozo.slice(trozo[i] === "\r" && trozo[i + 1] === "\n" ? i + 2 : i + 1);
}

/**
 * Lee una línea de la terminal en modo crudo: así el eco lo pone esta función y no el terminal, que si no enseñaría lo
 * que llegue detrás del primer salto de línea (pegar usuario y contraseña de una vez enseñaría la contraseña).
 * Ctrl-C y Ctrl-D cancelan sin dejar nada.
 */
function leerLinea({ texto, oculto }) {
  const stdin = process.stdin;
  const ya = lineaEnSobrante();
  if (ya !== null) return Promise.resolve(ya);
  return new Promise((listo, rechazar) => {
    process.stderr.write(texto);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let valor = sobrante;
    sobrante = "";
    if (!oculto && valor) process.stderr.write(valor);
    const acabar = (codigo, motivo) => {
      stdin.removeListener("data", alDato);
      try {
        stdin.setRawMode(false);
      } catch {
        /* ya no es una terminal */
      }
      stdin.pause();
      process.stderr.write("\n");
      if (codigo) rechazar(new Fallo(motivo, codigo));
      else listo(valor);
    };
    const alDato = (trozo) => {
      for (let i = 0; i < trozo.length; i++) {
        const c = trozo[i];
        if (c === "\r" || c === "\n") {
          guardarResto(trozo, i);
          return acabar(0);
        }
        if (c === "\u0003") return acabar(130, "cancelado con Ctrl-C");
        if (c === "\u0004") return acabar(2, "se acabó la entrada (Ctrl-D): no se ha guardado nada.");
        if (c === "\u007f" || c === "\b") {
          if (!valor) continue;
          valor = valor.slice(0, -1);
          if (!oculto) process.stderr.write("\b \b");
          continue;
        }
        if (c >= " ") {
          valor += c;
          if (!oculto) process.stderr.write(c);
        }
      }
    };
    stdin.on("data", alDato);
  });
}

/**
 * Pregunta por la terminal, sin enseñar lo que se escribe (para contraseñas y claves). `pista` es lo que se dice si no
 * hay terminal (por dónde seguir).
 */
export function preguntarOculto(texto, pista = "usa las variables de entorno.") {
  if (!process.stdin.isTTY) throw new Fallo(`${SIN_TERMINAL}${pista}`, 2);
  return leerLinea({ texto, oculto: true });
}

/** Pregunta por la terminal enseñando lo que se escribe (para el usuario). `pista`, como en `preguntarOculto`. */
export async function preguntar(texto, pista = "usa las variables de entorno.") {
  if (!process.stdin.isTTY) throw new Fallo(`${SIN_TERMINAL}${pista}`, 2);
  return (await leerLinea({ texto, oculto: false })).trim();
}
