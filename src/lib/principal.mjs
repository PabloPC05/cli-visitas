// Las acciones de la CLI `visitas`: leer la API de Umami y enseñarlo en una línea por elemento, o en JSON con --json.
//
//   visitas sitios                          las webs con sus totales, los del periodo anterior y quién hay ahora
//   visitas resumen --web ejemplo.com       una web: totales, comparación y la serie
//   visitas metricas --web ejemplo.com --tipo paginas
//   visitas estado                          comprueba la URL y las credenciales
//   visitas login                           guarda las credenciales (0600)
//   visitas salir                           borra el token guardado
//
// Los nombres de las acciones, sus opciones y el documento de --json son los de siempre, para que lo que ya está
// escrito (agentes, guiones, jq) siga valiendo.

import { Fallo, analizar, esAyuda, ejecutarCli, imprimirJson, leerStdin, resolverOrden } from "./cli.mjs";
import { ZONA_POR_DEFECTO, anterior, fechaHora, fechas, huecos, periodo, rango, zona } from "./rango.mjs";
import { TIPOS, dominio, nombreDe, sinAcentos } from "./nombres.mjs";
import { URL_POR_DEFECTO, crearApi, normalizarUrl } from "./umami.mjs";
import {
  archivoConfig,
  archivoSesion,
  borrarConfig,
  borrarSesion,
  guardarConfig,
  guardarSesion,
  huellaDe,
  leerConfig,
  leerSesion,
  preguntar,
  preguntarOculto,
  resolver,
  VIDA_TOKEN_MS,
} from "./credenciales.mjs";

// La versión que contesta `--version`; la prueba de `visitas.test.mjs` comprueba que es la de package.json.
const VERSION = "1.0.0";

export const AYUDA = `visitas: las visitas de tus webs (Umami), en solo lectura.

  visitas sitios [--desde 7d] [--hasta F]                       las webs, cada una con sus totales del periodo, los del
                                                                periodo anterior de la misma duración y quién hay ahora
  visitas resumen --web W [--desde 7d] [--hasta F]              una web: totales, comparación y la serie
  visitas metricas --web W --tipo T [--desde 7d] [--limite 20]  lo más visto de una web, de más a menos
  visitas estado [--json]                                       comprueba la URL y las credenciales de Umami
  visitas login [--url U] [--usuario U] [--clave]               guarda las credenciales en la carpeta de configuración
  visitas salir [--si] [--todo]                                 borra el token guardado (--todo, también las credenciales)

  --web W        la web: su dominio (ejemplo.com), su nombre o su id; las que hay salen en «visitas sitios»
  --tipo T       ${Object.keys(TIPOS).join(", ")}
  --desde F      desde cuándo: un atajo (24h, 7d, 30d, 90d, o cualquier Nh/Nd; 7d = los 7 últimos días contando hoy) o
                 ISO 8601 (2026-11-01, o con hora; sin zona, hora de ${ZONA_POR_DEFECTO}). Por defecto, 7d
  --hasta F      hasta cuándo, en ISO 8601 (un día solo cuenta entero). Por defecto, ahora
  --limite N     cuántas filas (20 por defecto, hasta 500)
  --json         el documento en JSON, con las mismas claves de siempre (para jq)
  --clave        en «login»: en vez de usuario y contraseña, una clave de API (se lee de stdin o se pregunta sin eco)
  --si           en «salir»: confirma que se borre de verdad
  --todo         en «salir»: borra también las credenciales guardadas, no solo el token

Ej.: visitas sitios; visitas resumen --web ejemplo.com --desde 30d; visitas metricas --web ejemplo.com --tipo paginas --limite 10

Lo más visitado, por tipo: paginas, entradas, salidas, titulos, origenes, canales, paises, regiones, ciudades,
navegadores, sistemas, dispositivos, idiomas y eventos. Son visitantes distintos (en eventos, las veces).

Se habla directamente con la API de Umami. Credenciales, en este orden: las variables de entorno VISITAS_URL,
VISITAS_CLAVE (clave de API: Umami Cloud, o un token de larga duración de uno propio) o VISITAS_USUARIO y
VISITAS_PASSWORD; y si no están, ~/.config/cli-visitas/config.json, que solo se lee si está a 0600 (lo escribe
«visitas login»). La URL por defecto es ${URL_POR_DEFECTO}; si solo das el dominio, se le añade /api (para Umami
Cloud, la suya entera: https://api.umami.is/v1). Con usuario y contraseña se entra una vez y el token se guarda hasta
12 h en sesion.json (0600), renovándolo solo cuando Umami dice que ya no vale. Nada de esto se acepta por argumentos
ni sale por la salida. La serie va por horas (periodos de hasta 2 días), por días (hasta 400) o por meses, en la zona
de VISITAS_ZONA (${ZONA_POR_DEFECTO} por defecto). Códigos de salida: 0 bien, 1 lo que dijo Umami, 2 uso o
credenciales, 3 red.
`;

const OPCIONES = {
  sitios: { desde: "valor", hasta: "valor" },
  resumen: { web: "valor", desde: "valor", hasta: "valor" },
  metricas: { web: "valor", tipo: "valor", desde: "valor", hasta: "valor", limite: "entero" },
  estado: {},
  login: { url: "valor", usuario: "valor", clave: "bool" },
  salir: { si: "bool", todo: "bool", simular: "bool" },
};
// --json vale en las que enseñan algo.
const DEF = Object.fromEntries(
  Object.entries(OPCIONES).map(([orden, def]) => [orden, { ...def, ...(orden === "login" || orden === "salir" ? {} : { json: "bool" }) }]),
);

const miles = new Intl.NumberFormat("es-ES");
const num = (n) => miles.format(Number(n) || 0);
/** Un decimal con coma, como se escribe en español. */
const decimal = (n) => String(Math.round(Number(n) * 10) / 10).replace(".", ",");

/** El trozo que va detrás del periodo: «, -16,7 %». */
function variacion(ahora, antes) {
  if (!antes) return "";
  const d = ((ahora - antes) / antes) * 100;
  return `, ${d > 0 ? "+" : d < 0 ? "-" : ""}${decimal(Math.abs(d))} %`;
}

/** La línea que identifica a una web: su dominio (o su nombre) y, si no coinciden, el otro entre paréntesis. */
function refWeb(w) {
  const ref = w.dominio || w.nombre || w.id;
  const otro = w.dominio && w.nombre && sinAcentos(w.nombre) !== sinAcentos(w.dominio) ? w.nombre : "";
  return `${ref}${otro ? ` (${otro})` : ""}`;
}

/** Los totales de un periodo, en una línea: «120 visitantes · 145 visitas · 320 páginas · rebote 43,4 % · 62 s/visita». */
function lineaTotales(t) {
  const partes = [`${num(t.visitantes)} visitantes`, `${num(t.visitas)} visitas`, `${num(t.paginas)} páginas`];
  if (t.rebote !== null) partes.push(`rebote ${decimal(t.rebote)} %`);
  if (t.tiempoMedio !== null) partes.push(`${num(t.tiempoMedio)} s/visita`);
  return partes.join(" · ");
}

/** Un tramo, en la zona de quien pregunta: «2026-11-09 00:00 → 2026-11-15 18:34». */
const legible = (inicio, fin) => `${fechaHora(inicio)} → ${fechaHora(fin)}`;
const fechasLegibles = (rg) => legible(rg.inicio, rg.fin);

/** Los totales de Umami (stats o su comparison), con el rebote (% de visitas de una sola página) y el tiempo medio por visita (s). */
function totales(s = {}) {
  const n = (v) => Number(v) || 0;
  const visitas = n(s.visits);
  return {
    visitantes: n(s.visitors),
    visitas,
    paginas: n(s.pageviews),
    rebote: visitas ? Math.round((Math.min(n(s.bounces), visitas) / visitas) * 1000) / 10 : null,
    tiempoMedio: visitas ? Math.round(n(s.totaltime) / visitas) : null,
  };
}

// --- las consultas a Umami ---

/** Las webs dadas de alta en Umami. */
async function listaWebs(api) {
  const r = await api.obtener("/websites", { pageSize: 200 });
  return (Array.isArray(r) ? r : (r.data ?? [])).map((w) => ({ id: w.id, nombre: w.name, dominio: w.domain }));
}

/** Una web por su id, su nombre o su dominio. */
async function elegirWeb(api, ref) {
  const lista = await listaWebs(api);
  const r = String(ref ?? "").trim();
  const w =
    lista.find((x) => x.id === r) ??
    lista.find((x) => sinAcentos(x.nombre) === sinAcentos(r)) ??
    lista.find((x) => x.dominio && dominio(x.dominio) === dominio(r));
  if (!w) {
    const cuales = lista.map((x) => `${x.nombre} (${x.dominio})`).join(", ") || "ninguna";
    throw new Fallo(`no hay ninguna web «${r}» en Umami. Están: ${cuales}.`, 1);
  }
  return w;
}

/** Totales del periodo y del anterior (de la misma duración, justo antes). */
async function stats(api, w, rg) {
  const s = await api.obtener(`/websites/${w.id}/stats`, fechas(rg));
  return { totales: totales(s), anterior: s.comparison ? totales(s.comparison) : null };
}

/** La serie del periodo, con los huecos que Umami no da rellenos de ceros. */
async function serie(api, w, rg) {
  const r = await api.obtener(`/websites/${w.id}/pageviews`, { ...fechas(rg), unit: rg.unidad, timezone: zona() });
  const paginas = new Map((r.pageviews ?? []).map((p) => [String(p.x).slice(0, 19), Number(p.y) || 0]));
  const visitantes = new Map((r.sessions ?? []).map((p) => [String(p.x).slice(0, 19), Number(p.y) || 0]));
  return huecos(rg).map(({ x, fecha }) => ({ fecha, paginas: paginas.get(x) ?? 0, visitantes: visitantes.get(x) ?? 0 }));
}

/** Lo más visto de un tipo, de más a menos. */
async function metricas(api, w, tipo, rg, limite) {
  const r = await api.obtener(`/websites/${w.id}/metrics`, {
    ...fechas(rg),
    type: TIPOS[tipo],
    limit: limite,
    timezone: zona(),
  });
  return (Array.isArray(r) ? r : (r.data ?? [])).map((f) => {
    const valor = String(f.x ?? "");
    const nombre = nombreDe(tipo, valor);
    return { valor, ...(nombre !== valor ? { nombre } : {}), n: Number(f.y) || 0 };
  });
}

/** Cuántos visitantes hay ahora mismo (si Umami lo dice). */
async function activos(api, w) {
  try {
    return Number((await api.obtener(`/websites/${w.id}/active`)).visitors) || 0;
  } catch {
    return null;
  }
}

// --- las tres acciones de lectura ---

async function sitios(api, op) {
  const rg = rangoDe(op);
  const lista = await listaWebs(api);
  const filas = await Promise.all(
    lista.map(async (w) => {
      const [s, ahora] = await Promise.all([stats(api, w, rg), activos(api, w)]);
      return { ...w, ...s, activos: ahora };
    }),
  );
  if (op.json) return imprimirJson({ periodo: periodo(rg), periodoAnterior: anterior(rg), sitios: filas });
  const salida = [`${filas.length === 1 ? "1 web" : `${filas.length} webs`} · ${fechasLegibles(rg)}`];
  for (const s of filas) {
    let linea = `${refWeb(s)} · ${lineaTotales(s.totales)}`;
    if (s.activos !== null) linea += ` · ahora ${num(s.activos)}`;
    if (s.anterior) linea += ` · antes ${num(s.anterior.visitantes)} visitantes${variacion(s.totales.visitantes, s.anterior.visitantes)}`;
    salida.push(linea);
  }
  if (!filas.length) salida.push("no hay ninguna web en Umami");
  return escribir(salida);
}

async function resumen(api, op) {
  const rg = rangoDe(op);
  const w = await elegirWeb(api, op.web);
  const [s, puntos] = await Promise.all([stats(api, w, rg), serie(api, w, rg)]);
  if (op.json) return imprimirJson({ sitio: w, periodo: periodo(rg), periodoAnterior: anterior(rg), ...s, serie: puntos });
  const salida = [`${refWeb(w)} · ${fechasLegibles(rg)}`, lineaTotales(s.totales)];
  if (s.anterior) {
    const a = s.anterior;
    const dur = rg.fin - rg.inicio;
    salida.push(
      `antes ${num(a.visitantes)} visitantes · ${num(a.visitas)} visitas · ${num(a.paginas)} páginas (${legible(rg.inicio - dur, rg.inicio)})`,
    );
  }
  for (const p of puntos) salida.push(`${p.fecha} · ${num(p.paginas)} páginas · ${num(p.visitantes)} visitantes`);
  return escribir(salida);
}

async function metricasDe(api, op) {
  const tipo = String(op.tipo ?? "").trim();
  if (!Object.hasOwn(TIPOS, tipo)) {
    throw new Fallo(`--tipo «${tipo}» no existe. Son: ${Object.keys(TIPOS).join(", ")}.`, 2);
  }
  const limite = op.limite ?? 20;
  if (limite < 1 || limite > 500) throw new Fallo("--limite va de 1 a 500 (20 por defecto).", 2);
  const rg = rangoDe(op);
  const w = await elegirWeb(api, op.web);
  const filas = await metricas(api, w, tipo, rg, limite);
  if (op.json) return imprimirJson({ sitio: w, periodo: periodo(rg), tipo, filas });
  const cuenta = tipo === "eventos" ? "veces" : "visitantes distintos";
  const salida = [`${refWeb(w)} · ${fechasLegibles(rg)} · ${tipo} · ${filas.length === 1 ? "1 fila" : `${filas.length} filas`} (${cuenta})`];
  // El nombre claro cuando Umami guarda un código (chrome → Chrome); el valor crudo está en --json.
  for (const f of filas) salida.push(`${f.nombre ?? f.valor} · ${num(f.n)}`);
  if (!filas.length) salida.push("sin datos en ese periodo");
  return escribir(salida);
}

// --- las de mantenimiento ---

/** Comprueba la URL y las credenciales: entra y lee la lista de webs (nada de datos de nadie). */
async function estadoDe(api, op) {
  const r = await api.estado();
  if (op.json) return imprimirJson(r);
  const como = r.modo === "clave" ? "con clave de API" : "con usuario y contraseña";
  return escribir([`Umami en ${r.url} · ${como} · ${r.webs === 1 ? "1 web" : `${r.webs} webs`}`]);
}

/** Lo que el cliente lleva en el token guardado: leerlo, guardarlo y olvidarlo cuando Umami lo rechaza. */
function sesionDe({ url, usuario, password }) {
  const base = normalizarUrl(url);
  const huella = huellaDe(base, usuario, password);
  return {
    leer: () => leerSesion({ url: base, usuario, huella, vidaMs: VIDA_TOKEN_MS }),
    guardar: (token) => guardarSesion({ url: base, usuario, huella, token }),
    olvidar: () => borrarSesion(),
  };
}

/** Las credenciales de este comando, con su cliente de Umami ya montado. */
function abrirApi() {
  const cred = resolver();
  const sesion = cred.modo === "login" ? sesionDe({ url: cred.url, usuario: cred.usuario, password: cred.password }) : null;
  return crearApi({ url: cred.url, usuario: cred.usuario, password: cred.password, clave: cred.clave, sesion });
}

/** Por dónde seguir si no hay terminal para preguntar la contraseña. */
const PISTA_PASSWORD = "pon la contraseña en VISITAS_PASSWORD (o guarda una clave de API con «visitas login --clave»).";

/** Lo que hay guardado ahora (o nada): «login» también sirve para arreglar un config.json que no se puede leer. */
function configActual() {
  try {
    return leerConfig() ?? {};
  } catch {
    return {};
  }
}

/** Guarda la clave de API (0600) después de comprobar que Umami la acepta. */
async function loginConClave(url, op) {
  const clave = op.claveTexto ?? "";
  if (!clave) throw new Fallo("no he recibido ninguna clave: pásala por stdin (echo … | visitas login --clave) o escríbela cuando se pregunte.", 2);
  const api = crearApi({ url, clave });
  const r = await api.estado();
  // La clave sustituye a lo que hubiera: el usuario y la contraseña viejos no se quedan al lado (serían un secreto que
  // se cree sustituido y no lo está).
  const archivo = guardarConfig({ url: api.url, usuario: "", password: "", clave });
  return escribir([`clave de API guardada en ${archivo} (0600) · Umami en ${r.url} · ${r.webs === 1 ? "1 web" : `${r.webs} webs`}`]);
}

/**
 * Pide usuario y contraseña (sin eco) y los guarda (0600). Lo que esté en el entorno o en `config.json` se usa tal cual,
 * sin preguntar: así `login` también sirve sin terminal (con VISITAS_USUARIO y VISITAS_PASSWORD puestas, se guardan).
 */
async function loginConUsuario(url, op) {
  const config = configActual();
  const usuario =
    String(op.usuario ?? process.env.VISITAS_USUARIO ?? config.usuario ?? "").trim() ||
    (await preguntar("usuario de Umami: ", "pon el usuario en VISITAS_USUARIO."));
  const delEntorno = process.env.VISITAS_PASSWORD ?? process.env.VISITAS_CONTRASENA ?? "";
  const contrasena =
    delEntorno ||
    String(config.password ?? "") ||
    (await preguntarOculto("contraseña de Umami (no se verá): ", PISTA_PASSWORD));
  if (!usuario || !contrasena) throw new Fallo("hacen falta el usuario y la contraseña.", 2);
  const api = crearApi({ url, usuario, password: contrasena });
  const r = await api.estado();
  const archivo = guardarConfig({ url: api.url, usuario, password: contrasena, clave: "" });
  return escribir([`credenciales guardadas en ${archivo} (0600) · Umami en ${r.url} · ${r.webs === 1 ? "1 web" : `${r.webs} webs`}`]);
}

async function login(op) {
  const config = configActual();
  const url = normalizarUrl(String(op.url ?? process.env.VISITAS_URL ?? config.url ?? "").trim());
  if (!op.clave) return loginConUsuario(url, op);
  // La clave no se enseña ni se pregunta por argumentos: de stdin si no hay terminal, o sin eco si la hay.
  const claveTexto = process.stdin.isTTY
    ? (await preguntarOculto("clave de API de Umami (no se verá): ", "pásala por stdin (echo … | visitas login --clave).")).trim()
    : primeraLinea(leerStdin());
  return loginConClave(url, { ...op, claveTexto });
}

/** La primera línea con algo de un texto (lo que se lee de stdin para la clave). */
const primeraLinea = (texto) => String(texto ?? "").split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";

async function salir(op) {
  const token = archivoSesion();
  const credenciales = archivoConfig();
  // --simular no borra nada: se enseña qué se borraría y no hace falta --si (como en el resto de las CLIs).
  if (op.simular) return imprimirJson({ simulado: true, borraria: op.todo ? [token, credenciales] : [token] });
  if (!op.si) {
    throw new Fallo(`«salir» borra ${token}${op.todo ? ` y ${credenciales}` : ""}: repite con --si si es lo que quieres.`, 2);
  }
  const habiaToken = borrarSesion();
  const habiaCredenciales = op.todo ? borrarConfig() : false;
  const salida = [habiaToken ? `borrado ${token}` : `no había token guardado (${token})`];
  if (op.todo) salida.push(habiaCredenciales ? `borrado ${credenciales}` : `no había credenciales guardadas (${credenciales})`);
  return escribir(salida);
}

/** El rango de las opciones, con los errores de fecha como error de uso (código 2). */
function rangoDe(op) {
  try {
    return rango(op.desde ?? "7d", op.hasta);
  } catch (e) {
    throw e instanceof Fallo ? e : new Fallo(e.message, e.codigo ?? 2);
  }
}

/** Una línea por elemento, y el total ya dicho arriba. Devuelve 0 (el código de salida). */
function escribir(lineas) {
  process.stdout.write(`${lineas.join("\n")}\n`);
  return 0;
}

export async function principal(argv) {
  const [dado, ...resto] = argv;
  if (dado === undefined || esAyuda(dado)) {
    process.stdout.write(AYUDA);
    return 0;
  }
  if (dado === "--version") {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  const orden = resolverOrden("visitas", dado, OPCIONES);
  if (resto.includes("--help") || resto.includes("-h")) {
    process.stdout.write(AYUDA);
    return 0;
  }
  const { pos, op } = analizar(resto, DEF[orden], "Mira visitas --help");
  if (pos.length) throw new Fallo(`«${orden}» no lleva argumentos sueltos: ${pos.join(" ")}. Mira visitas --help.`, 2);
  if (orden === "login" || orden === "salir") return orden === "login" ? login(op) : salir(op);
  if (orden !== "sitios" && orden !== "estado" && !op.web) throw new Fallo("falta --web (la web: su dominio, su nombre o su id). Mira visitas --help.", 2);
  if (orden === "metricas" && !op.tipo) throw new Fallo("falta --tipo. Son: " + Object.keys(TIPOS).join(", ") + ".", 2);
  const api = abrirApi();
  if (orden === "estado") return estadoDe(api, op);
  if (orden === "sitios") return sitios(api, op);
  if (orden === "resumen") return resumen(api, op);
  return metricasDe(api, op);
}

/** El punto de entrada: `visitas.mjs` llama aquí. */
export async function ejecutar() {
  await ejecutarCli("visitas", principal);
}
