// Pruebas de la CLI `visitas` sin Umami ni red: el simulador de juguete (test/simulador.mjs) contesta con documentos de
// Umami 3, y la CLI se ejecuta como un comando más (un proceso, con su entorno y su carpeta de configuración).
//
//   npm test        (o: node --test test/)

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { crearSimulador } from "./simulador.mjs";

const AQUI = dirname(fileURLToPath(import.meta.url));
const CLI = resolve(AQUI, "..", "src", "visitas.mjs");
const PAQUETE = JSON.parse(readFileSync(resolve(AQUI, "..", "package.json"), "utf8"));

const CLAVE = "clave-de-juguete";
const CLAVE_API = "clave-api-de-juguete";

// Un tramo fijo, para que las fechas no dependan del reloj: 4 días, del 9 al 12 de noviembre de 2026.
const DESDE = "2026-11-09T00:00";
const HASTA = "2026-11-12T00:00";

const MI_WEB = { id: "w1", name: "Mi web", domain: "example.com" };
const PORTAFOLIO = { id: "w2", name: "Portafolio", domain: "example.org" };

const RESPUESTAS = {
  "/api/websites": { data: [MI_WEB, PORTAFOLIO], count: 2 },
  "/api/websites/w1/stats": {
    visitors: 120,
    visits: 145,
    pageviews: 320,
    bounces: 63,
    totaltime: 8990,
    comparison: { visitors: 100, visits: 120, pageviews: 250, bounces: 50, totaltime: 7000 },
  },
  "/api/websites/w2/stats": { visitors: 5, visits: 0, pageviews: 7, bounces: 0, totaltime: 0 },
  // Solo dos días tienen datos: los otros dos los rellena la CLI con ceros.
  "/api/websites/w1/pageviews": {
    pageviews: [
      { x: "2026-11-09 00:00:00", y: 45 },
      { x: "2026-11-11 00:00:00", y: 20 },
    ],
    sessions: [{ x: "2026-11-09 00:00:00", y: 12 }],
  },
  "/api/websites/w1/metrics": [
    { x: "chrome", y: 80 },
    { x: "safari", y: 40 },
  ],
  "/api/websites/w1/active": { visitors: 2 },
  "/api/websites/w2/metrics": [{ x: "/", y: 7 }],
};

let raiz;
let sim;

before(async () => {
  raiz = mkdtempSync(join(tmpdir(), "visitas-prueba-"));
  sim = await crearSimulador({ usuarios: { admin: CLAVE }, claveApi: CLAVE_API, respuestas: RESPUESTAS });
});

after(async () => {
  await sim?.cerrar();
  if (raiz) rmSync(raiz, { recursive: true, force: true });
});

/**
 * La CLI, como un comando más: un proceso con su entorno y su carpeta de configuración (una temporal por prueba, salvo
 * que se pase `dir` para compartirla). Las variables VISITAS_* del entorno de quien prueba no se cuelan: solo van las
 * de aquí. Una variable con `undefined` en `extra` se quita.
 */
function correr(args, extra = {}, { dir, entrada } = {}) {
  const casa = dir ?? mkdtempSync(join(raiz, "caso-"));
  mkdirSync(casa, { recursive: true });
  const env = {
    PATH: process.env.PATH,
    HOME: casa,
    VISITAS_DIR: join(casa, "conf"),
    VISITAS_URL: sim.url,
    VISITAS_USUARIO: "admin",
    VISITAS_PASSWORD: CLAVE,
    VISITAS_ZONA: "Europe/Madrid",
  };
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return new Promise((listo) => {
    const p = spawn(process.execPath, [CLI, ...args], { env, stdio: [entrada === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
    let salida = "";
    let error = "";
    p.stdout.on("data", (d) => (salida += d));
    p.stderr.on("data", (d) => (error += d));
    if (entrada !== undefined) p.stdin.end(entrada);
    p.on("close", (estado) => listo({ estado, salida, error, casa }));
  });
}

const lineas = (texto) => texto.trimEnd().split("\n");
const peticiones = (desde) => sim.registro.slice(desde);

/**
 * Una terminal de verdad para probar las preguntas: en Linux, `script` de util-linux; en macOS, el módulo `pty` de Python
 * (el `script` de BSD exige que su entrada sea una terminal, y la de estas pruebas es un socket). Si no hay ninguno, esas
 * pruebas se saltan.
 */
const PTY =
  process.platform === "linux"
    ? ["/usr/bin/script", "/bin/script", "/run/current-system/sw/bin/script"].some((r) => existsSync(r)) ? "script" : null
    : ["/opt/homebrew/bin/python3", "/usr/local/bin/python3", "/run/current-system/sw/bin/python3"].find((r) => existsSync(r)) ?? null;

/** Arranca la CLI dentro de un PTY y devuelve el proceso, lo que va enseñando y cómo esperar a que diga algo. */
function enPty(casa, args, extra = {}) {
  const variables = Object.entries({ VISITAS_DIR: join(casa, "conf"), HOME: casa, VISITAS_URL: sim.url, ...extra })
    .filter(([, valor]) => valor !== undefined)
    .map(([clave, valor]) => `${clave}=${valor}`)
    .join(" ");
  const orden = `env ${variables} ${process.execPath} ${CLI} ${args.join(" ")}`;
  const argumentos =
    process.platform === "linux"
      ? ["-qec", orden, "/dev/null"]
      : ["-c", "import os, pty, sys; sys.exit(os.waitstatus_to_exitcode(pty.spawn(['/bin/sh', '-c', sys.argv[1]])))", orden];
  const p = spawn(PTY, argumentos, {
    env: { PATH: process.env.PATH, HOME: casa },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const salida = { texto: "" };
  const pendientes = [];
  const empujar = (trozo) => {
    salida.texto += trozo;
    for (let i = pendientes.length - 1; i >= 0; i--) {
      if (pendientes[i].re.test(salida.texto)) pendientes.splice(i, 1)[0].ok();
    }
  };
  p.stdout.on("data", empujar);
  p.stderr.on("data", empujar);
  const cuando = (re) =>
    new Promise((ok) => {
      if (re.test(salida.texto)) ok();
      else pendientes.push({ re, ok });
    });
  const fin = new Promise((ok) => p.on("close", ok));
  return { p, salida, cuando, fin: conTope(fin) };
}

/** Un tope de tiempo, para que una prueba en un PTY no se quede colgada. */
const conTope = (promesa, ms = 10_000) =>
  Promise.race([promesa, new Promise((ok) => setTimeout(() => ok("sin respuesta a tiempo"), ms).unref())]);

/** Un puerto libre del todo (se abre y se cierra): para probar un servicio que no está. */
function puertoCerrado() {
  return new Promise((listo) => {
    const servidor = createServer();
    servidor.listen(0, "127.0.0.1", () => {
      const { port } = servidor.address();
      servidor.close(() => listo(port));
    });
  });
}

/** Escribe un config.json en la carpeta de configuración de una casa, con su modo. */
function configurar(casa, datos, modo = 0o600) {
  const carpeta = join(casa, "conf");
  mkdirSync(carpeta, { recursive: true, mode: 0o700 });
  const archivo = join(carpeta, "config.json");
  writeFileSync(archivo, JSON.stringify(datos, null, 2));
  chmodSync(archivo, modo);
  return archivo;
}

// --- la ayuda y los nombres ---------------------------------------------------------------------------------------------------

test("--help dice las acciones, las credenciales y la zona", async () => {
  const { estado, salida } = await correr(["--help"]);
  assert.equal(estado, 0);
  assert.match(salida, /visitas sitios/);
  assert.match(salida, /visitas resumen --web W/);
  assert.match(salida, /visitas metricas --web W --tipo T/);
  assert.match(salida, /visitas login/);
  assert.match(salida, /VISITAS_CLAVE/);
  assert.match(salida, /VISITAS_ZONA/);
  assert.match(salida, /Europe\/Madrid/);
});

test("--version dice la versión del paquete", async () => {
  const { estado, salida } = await correr(["--version"]);
  assert.equal(estado, 0);
  assert.equal(salida, `${PAQUETE.version}\n`);
});

test("un comando que no existe sugiere el que se quería", async () => {
  const { estado, error } = await correr(["sitio"]);
  assert.equal(estado, 2);
  assert.match(error, /no existe «sitio»; ¿querías `visitas sitios`\?/);
});

test("los nombres en inglés valen como alias", async () => {
  const { estado, salida } = await correr(["status", "--json"]);
  assert.equal(estado, 0);
  assert.equal(JSON.parse(salida).modo, "login");
});

// --- sitios -------------------------------------------------------------------------------------------------------------------

test("sitios --json: los totales de cada web, los del periodo anterior y quién hay ahora", async () => {
  const { estado, salida } = await correr(["sitios", "--desde", DESDE, "--hasta", HASTA, "--json"]);
  assert.equal(estado, 0);
  const d = JSON.parse(salida);
  assert.deepEqual(d.periodo, { desde: "2026-11-09T00:00:00+01:00", hasta: "2026-11-12T00:00:00+01:00", unidad: "dia" });
  assert.deepEqual(d.periodoAnterior, { desde: "2026-11-06T00:00:00+01:00", hasta: "2026-11-09T00:00:00+01:00" });
  assert.equal(d.sitios.length, 2);
  assert.deepEqual(d.sitios[0], {
    id: "w1",
    nombre: "Mi web",
    dominio: "example.com",
    totales: { visitantes: 120, visitas: 145, paginas: 320, rebote: 43.4, tiempoMedio: 62 },
    anterior: { visitantes: 100, visitas: 120, paginas: 250, rebote: 41.7, tiempoMedio: 58 },
    activos: 2,
  });
  // Sin visitas no hay rebote ni tiempo medio, y sin `comparison` no hay con qué comparar.
  assert.deepEqual(d.sitios[1].totales, { visitantes: 5, visitas: 0, paginas: 7, rebote: null, tiempoMedio: null });
  assert.equal(d.sitios[1].anterior, null);
  // Si Umami no dice quién hay ahora (404 de /active), no se inventa un cero.
  assert.equal(d.sitios[1].activos, null);
});

test("sitios: una línea por web, con el periodo delante", async () => {
  const { estado, salida } = await correr(["sitios", "--desde", DESDE, "--hasta", HASTA]);
  assert.equal(estado, 0);
  assert.deepEqual(lineas(salida), [
    "2 webs · 2026-11-09 00:00 → 2026-11-12 00:00",
    "example.com (Mi web) · 120 visitantes · 145 visitas · 320 páginas · rebote 43,4 % · 62 s/visita · ahora 2 · antes 100 visitantes, +20 %",
    "example.org (Portafolio) · 5 visitantes · 0 visitas · 7 páginas",
  ]);
});

test("sitios pregunta por las webs con su tamaño de página y los totales en milisegundos", async () => {
  const antes = sim.registro.length;
  await correr(["sitios", "--desde", DESDE, "--hasta", HASTA]);
  const pedidas = peticiones(antes);
  const lista = pedidas.find((p) => p.ruta === "/api/websites");
  assert.equal(lista.query.get("pageSize"), "200");
  const stats = pedidas.find((p) => p.ruta === "/api/websites/w1/stats");
  assert.equal(stats.query.get("startAt"), String(Date.parse("2026-11-08T23:00:00Z")));
  assert.equal(stats.query.get("endAt"), String(Date.parse("2026-11-11T23:00:00Z")));
});

test("sitios con una sola web lo dice en singular", async () => {
  const otro = await crearSimulador({ usuarios: { admin: CLAVE }, respuestas: { ...RESPUESTAS, "/api/websites": { data: [MI_WEB], count: 1 } } });
  try {
    const { estado, salida } = await correr(["sitios", "--desde", DESDE, "--hasta", HASTA], { VISITAS_URL: otro.url });
    assert.equal(estado, 0);
    assert.match(lineas(salida)[0], /^1 web · /);
  } finally {
    await otro.cerrar();
  }
});

test("sin webs en Umami lo dice en lugar de no enseñar nada", async () => {
  const otro = await crearSimulador({ usuarios: { admin: CLAVE }, respuestas: { "/api/websites": { data: [], count: 0 } } });
  try {
    const { estado, salida } = await correr(["sitios"], { VISITAS_URL: otro.url });
    assert.equal(estado, 0);
    assert.deepEqual(lineas(salida).slice(1), ["no hay ninguna web en Umami"]);
  } finally {
    await otro.cerrar();
  }
});

// --- resumen ------------------------------------------------------------------------------------------------------------------

test("resumen --json: la serie con los huecos que Umami no da, rellenos de ceros y sin el instante interno", async () => {
  const { estado, salida } = await correr(["resumen", "--web", "example.com", "--desde", DESDE, "--hasta", HASTA, "--json"]);
  assert.equal(estado, 0);
  const d = JSON.parse(salida);
  assert.deepEqual(d.sitio, { id: "w1", nombre: "Mi web", dominio: "example.com" });
  assert.deepEqual(d.totales, { visitantes: 120, visitas: 145, paginas: 320, rebote: 43.4, tiempoMedio: 62 });
  assert.deepEqual(d.serie, [
    { fecha: "2026-11-09", paginas: 45, visitantes: 12 },
    { fecha: "2026-11-10", paginas: 0, visitantes: 0 },
    { fecha: "2026-11-11", paginas: 20, visitantes: 0 },
    { fecha: "2026-11-12", paginas: 0, visitantes: 0 },
  ]);
  assert.equal(Object.hasOwn(d.serie[0], "t"), false);
});

test("resumen: totales, comparación y una línea por día", async () => {
  const { estado, salida } = await correr(["resumen", "--web", "Mi web", "--desde", DESDE, "--hasta", HASTA]);
  assert.equal(estado, 0);
  assert.deepEqual(lineas(salida), [
    "example.com (Mi web) · 2026-11-09 00:00 → 2026-11-12 00:00",
    "120 visitantes · 145 visitas · 320 páginas · rebote 43,4 % · 62 s/visita",
    "antes 100 visitantes · 120 visitas · 250 páginas (2026-11-06 00:00 → 2026-11-09 00:00)",
    "2026-11-09 · 45 páginas · 12 visitantes",
    "2026-11-10 · 0 páginas · 0 visitantes",
    "2026-11-11 · 20 páginas · 0 visitantes",
    "2026-11-12 · 0 páginas · 0 visitantes",
  ]);
});

test("resumen pide la serie por días, en la zona de VISITAS_ZONA", async () => {
  const antes = sim.registro.length;
  await correr(["resumen", "--web", "example.com", "--desde", DESDE, "--hasta", HASTA]);
  const punto = peticiones(antes).find((p) => p.ruta === "/api/websites/w1/pageviews");
  assert.equal(punto.query.get("unit"), "day");
  assert.equal(punto.query.get("timezone"), "Europe/Madrid");
});

// --- metricas -----------------------------------------------------------------------------------------------------------------

test("metricas: el nombre claro de cada valor y cuántos son", async () => {
  const { estado, salida } = await correr(["metricas", "--web", "example.com", "--tipo", "navegadores", "--desde", DESDE, "--hasta", HASTA]);
  assert.equal(estado, 0);
  assert.deepEqual(lineas(salida), [
    "example.com (Mi web) · 2026-11-09 00:00 → 2026-11-12 00:00 · navegadores · 2 filas (visitantes distintos)",
    "Chrome · 80",
    "Safari · 40",
  ]);
});

test("metricas --json: valor, nombre (cuando lo hay) y n", async () => {
  const { estado, salida } = await correr(["metricas", "--web", "example.com", "--tipo", "navegadores", "--json"]);
  assert.equal(estado, 0);
  const d = JSON.parse(salida);
  assert.equal(d.tipo, "navegadores");
  assert.deepEqual(d.filas, [
    { valor: "chrome", nombre: "Chrome", n: 80 },
    { valor: "safari", nombre: "Safari", n: 40 },
  ]);
});

test("metricas busca la web por su dominio, sin mayúsculas ni www", async () => {
  const { estado, salida } = await correr(["metricas", "--web", "WWW.Example.ORG", "--tipo", "paginas", "--desde", DESDE, "--hasta", HASTA]);
  assert.equal(estado, 0);
  assert.equal(lineas(salida)[1], "/ · 7");
});

test("metricas manda el tipo, el límite y la zona de Umami", async () => {
  const antes = sim.registro.length;
  await correr(["metricas", "--web", "example.com", "--tipo", "canales", "--limite", "5"]);
  const m = peticiones(antes).find((p) => p.ruta === "/api/websites/w1/metrics");
  assert.equal(m.query.get("type"), "channel");
  assert.equal(m.query.get("limit"), "5");
  assert.equal(m.query.get("timezone"), "Europe/Madrid");
});

test("metricas: un tipo que no existe se rechaza antes de preguntar", async () => {
  const antes = sim.registro.length;
  const { estado, error } = await correr(["metricas", "--web", "example.com", "--tipo", "inventado"]);
  assert.equal(estado, 2);
  assert.match(error, /--tipo «inventado» no existe\. Son: paginas, entradas/);
  assert.equal(sim.registro.length, antes);
});

test("metricas: el límite va de 1 a 500", async () => {
  const { estado, error } = await correr(["metricas", "--web", "example.com", "--tipo", "paginas", "--limite", "900"]);
  assert.equal(estado, 2);
  assert.match(error, /--limite va de 1 a 500/);
});

test("metricas sin datos lo dice en lugar de no enseñar nada", async () => {
  const otro = await crearSimulador({ usuarios: { admin: CLAVE }, respuestas: { ...RESPUESTAS, "/api/websites/w1/metrics": [] } });
  try {
    const { estado, salida } = await correr(["metricas", "--web", "example.com", "--tipo", "paginas", "--desde", DESDE, "--hasta", HASTA], {
      VISITAS_URL: otro.url,
    });
    assert.equal(estado, 0);
    assert.deepEqual(lineas(salida), [
      "example.com (Mi web) · 2026-11-09 00:00 → 2026-11-12 00:00 · paginas · 0 filas (visitantes distintos)",
      "sin datos en ese periodo",
    ]);
  } finally {
    await otro.cerrar();
  }
});

// --- errores de uso y del servicio ----------------------------------------------------------------------------------------------

test("resumen sin --web es un error de uso", async () => {
  const { estado, error } = await correr(["resumen"]);
  assert.equal(estado, 2);
  assert.match(error, /falta --web/);
});

test("metricas sin --tipo lo dice", async () => {
  const { estado, error } = await correr(["metricas", "--web", "example.com"]);
  assert.equal(estado, 2);
  assert.match(error, /falta --tipo\. Son: paginas/);
});

test("una fecha que no se entiende se dice con un ejemplo", async () => {
  const { estado, error } = await correr(["sitios", "--desde", "el martes"]);
  assert.equal(estado, 2);
  assert.match(error, /fecha no válida: «el martes»/);
});

test("una opción de otro comando es un error de uso", async () => {
  const { estado, error } = await correr(["sitios", "--limite", "3"]);
  assert.equal(estado, 2);
  assert.match(error, /opción desconocida --limite/);
});

test("un argumento suelto es un error de uso", async () => {
  const { estado, error } = await correr(["resumen", "example.com"]);
  assert.equal(estado, 2);
  assert.match(error, /«resumen» no lleva argumentos sueltos/);
});

test("una web que no está: se dice cuáles hay", async () => {
  const { estado, error } = await correr(["resumen", "--web", "otra.example"]);
  assert.equal(estado, 1);
  assert.match(error, /no hay ninguna web «otra\.example» en Umami\. Están: Mi web \(example\.com\), Portafolio \(example\.org\)/);
});

test("una ruta que Umami no conoce se explica", async () => {
  const { estado, error } = await correr(["resumen", "--web", "example.org", "--desde", DESDE, "--hasta", HASTA]);
  assert.equal(estado, 1);
  assert.match(error, /Umami no conoce esa consulta \(\/websites\/w2\/pageviews\)/);
});

// --- las credenciales -----------------------------------------------------------------------------------------------------------

test("entra con usuario y contraseña y usa el token en las consultas", async () => {
  const antes = sim.registro.length;
  const { estado } = await correr(["estado"]);
  assert.equal(estado, 0);
  const pedidas = peticiones(antes);
  const login = pedidas.find((p) => p.ruta === "/api/auth/login");
  assert.equal(login.metodo, "POST");
  assert.deepEqual(JSON.parse(login.cuerpo), { username: "admin", password: CLAVE });
  const webs = pedidas.find((p) => p.ruta === "/api/websites");
  assert.match(webs.autorizacion, /^Bearer token-\d+$/);
});

test("el token se guarda a 0600 y se reutiliza en el siguiente comando", async () => {
  const casa = mkdtempSync(join(raiz, "reutiliza-"));
  const primera = await correr(["estado"], {}, { dir: casa });
  assert.equal(primera.estado, 0);
  const archivo = join(casa, "conf", "sesion.json");
  assert.equal(statSync(archivo).mode & 0o777, 0o600);
  const guardado = JSON.parse(readFileSync(archivo, "utf8"));
  assert.equal(guardado.url, sim.url);
  assert.equal(guardado.usuario, "admin");
  assert.match(guardado.token, /^token-\d+$/);
  // Ni la contraseña ni el token salen por la salida.
  assert.doesNotMatch(primera.salida, new RegExp(CLAVE));
  assert.doesNotMatch(primera.salida, /token-\d+/);

  const logins = sim.estado.logins;
  const antes = sim.registro.length;
  const segunda = await correr(["estado"], {}, { dir: casa });
  assert.equal(segunda.estado, 0);
  assert.equal(sim.estado.logins, logins, "no debería volver a entrar");
  const webs = peticiones(antes).find((p) => p.ruta === "/api/websites");
  assert.equal(webs.autorizacion, `Bearer ${guardado.token}`);
});

test("si Umami rechaza el token guardado, se entra otra vez y se repite", async () => {
  const casa = mkdtempSync(join(raiz, "revocado-"));
  assert.equal((await correr(["estado"], {}, { dir: casa })).estado, 0);
  const logins = sim.estado.logins;
  sim.revocar();
  const antes = sim.registro.length;
  const { estado, salida } = await correr(["estado"], {}, { dir: casa });
  assert.equal(estado, 0);
  assert.equal(sim.estado.logins, logins + 1);
  assert.match(salida, /Umami en http:\/\/127\.0\.0\.1:\d+\/api · con usuario y contraseña · 2 webs/);
  const pedidas = peticiones(antes);
  assert.equal(pedidas.filter((p) => p.ruta === "/api/auth/login").length, 1);
  assert.ok(pedidas.some((p) => p.ruta === "/api/websites" && p.autorizacion.startsWith("Bearer token-")));
});

test("con clave de API no entra: la manda en x-umami-api-key", async () => {
  const antes = sim.registro.length;
  const { estado, salida } = await correr(["estado", "--json"], { VISITAS_USUARIO: undefined, VISITAS_PASSWORD: undefined, VISITAS_CLAVE: CLAVE_API });
  assert.equal(estado, 0);
  const pedidas = peticiones(antes);
  assert.equal(pedidas.filter((p) => p.ruta === "/api/auth/login").length, 0);
  assert.equal(pedidas.find((p) => p.ruta === "/api/websites").clave, CLAVE_API);
  assert.equal(JSON.parse(salida).modo, "clave");
});

test("con usuario y contraseña malos: código 1, y la contraseña no se escapa", async () => {
  const { estado, error } = await correr(["sitios"], { VISITAS_PASSWORD: "otra-cosa-secreta" });
  assert.equal(estado, 1);
  assert.match(error, /Umami no acepta ese usuario y esa contraseña \(401\)/);
  assert.doesNotMatch(error, /otra-cosa-secreta/);
});

test("sin credenciales se dice qué definir", async () => {
  const { estado, error } = await correr(["sitios"], { VISITAS_USUARIO: undefined, VISITAS_PASSWORD: undefined });
  assert.equal(estado, 2);
  assert.match(error, /faltan las credenciales de Umami: el usuario y la contraseña/);
  assert.match(error, /visitas login/);
});

test("faltando la contraseña se dice cuál falta", async () => {
  const { estado, error } = await correr(["sitios"], { VISITAS_PASSWORD: undefined });
  assert.equal(estado, 2);
  assert.match(error, /la contraseña \(VISITAS_PASSWORD\)/);
});

test("lee las credenciales de config.json si está a 0600", async () => {
  const casa = mkdtempSync(join(raiz, "config-"));
  configurar(casa, { url: sim.url, usuario: "admin", password: CLAVE });
  const { estado, salida } = await correr(["estado"], { VISITAS_URL: undefined, VISITAS_USUARIO: undefined, VISITAS_PASSWORD: undefined }, { dir: casa });
  assert.equal(estado, 0);
  assert.match(salida, /con usuario y contraseña · 2 webs/);
});

test("un config.json abierto no se lee, y se dice cómo cerrarlo", async () => {
  const casa = mkdtempSync(join(raiz, "config-abierto-"));
  const archivo = configurar(casa, { url: sim.url, usuario: "admin", password: CLAVE }, 0o644);
  const { estado, error } = await correr(["estado"], { VISITAS_USUARIO: undefined, VISITAS_PASSWORD: undefined }, { dir: casa });
  assert.equal(estado, 2);
  assert.match(error, new RegExp(`permisos abiertos \\(0644\\).*chmod 600 ${archivo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
});

test("un sesion.json abierto no se lee, y se dice cómo cerrarlo", async () => {
  const casa = mkdtempSync(join(raiz, "sesion-abierto-"));
  assert.equal((await correr(["estado"], {}, { dir: casa })).estado, 0);
  const archivo = join(casa, "conf", "sesion.json");
  chmodSync(archivo, 0o644);
  const { estado, error } = await correr(["estado"], {}, { dir: casa });
  assert.equal(estado, 2);
  assert.match(error, /permisos abiertos \(0644\) y lleva el token de sesión/);
  assert.match(error, /chmod 600/);
});

test("sin VISITAS_DIR, la configuración va a XDG_CONFIG_HOME/cli-visitas", async () => {
  const casa = mkdtempSync(join(raiz, "xdg-"));
  const xdg = join(casa, "xdg");
  const { estado } = await correr(["estado"], { VISITAS_DIR: undefined, XDG_CONFIG_HOME: xdg }, { dir: casa });
  assert.equal(estado, 0);
  assert.equal(statSync(join(xdg, "cli-visitas", "sesion.json")).mode & 0o777, 0o600);
});

test("con el entorno puesto, un config.json abierto no estorba", async () => {
  const casa = mkdtempSync(join(raiz, "config-abierto-entorno-"));
  configurar(casa, { url: "https://otro.example/api", usuario: "otro", password: "otra" }, 0o644);
  const { estado } = await correr(["estado"], {}, { dir: casa });
  assert.equal(estado, 0);
});

test("visitas login arregla un config.json abierto (lo deja a 0600)", async () => {
  const casa = mkdtempSync(join(raiz, "config-arregla-"));
  const archivo = configurar(casa, { url: sim.url, usuario: "admin", password: "mala" }, 0o644);
  const { estado } = await correr(
    ["login", "--clave", "--url", sim.url],
    { VISITAS_USUARIO: undefined, VISITAS_PASSWORD: undefined, VISITAS_CLAVE: undefined },
    { dir: casa, entrada: `${CLAVE_API}\n` },
  );
  assert.equal(estado, 0);
  assert.equal(statSync(archivo).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(readFileSync(archivo, "utf8")), { url: sim.url, clave: CLAVE_API });
});

test("las variables de entorno ganan al archivo", async () => {
  const casa = mkdtempSync(join(raiz, "gana-entorno-"));
  configurar(casa, { url: sim.url, usuario: "admin", password: "del-archivo-y-mala" });
  const { estado } = await correr(["estado"], {}, { dir: casa });
  assert.equal(estado, 0);
});

test("la URL sin ruta usa /api, y una URL insegura se rechaza", async () => {
  const antes = sim.registro.length;
  const { estado } = await correr(["estado"], { VISITAS_URL: sim.url.replace(/\/api$/, "") });
  assert.equal(estado, 0);
  assert.ok(peticiones(antes).some((p) => p.ruta === "/api/websites"));

  const fea = await correr(["estado"], { VISITAS_URL: "http://umami.example.com/api" });
  assert.equal(fea.estado, 2);
  assert.match(fea.error, /tiene que ser https/);

  const rota = await correr(["estado"], { VISITAS_URL: "no-es-una-url" });
  assert.equal(rota.estado, 2);
  assert.match(rota.error, /no es una URL válida/);
});

test("no sigue redirecciones con la credencial puesta", async () => {
  const otro = await crearSimulador({ usuarios: { admin: CLAVE }, respuestas: RESPUESTAS, redirigir: ["/api/websites"] });
  try {
    const { estado, error } = await correr(["estado"], { VISITAS_URL: otro.url });
    assert.equal(estado, 3);
    assert.match(error, /redirigir a otra dirección/);
    assert.equal(otro.registro.filter((p) => p.ruta === "/otro-sitio.example/robo").length, 0);
  } finally {
    await otro.cerrar();
  }
});

test("tampoco sigue una redirección al mismo host", async () => {
  const otro = await crearSimulador({ usuarios: { admin: CLAVE }, respuestas: RESPUESTAS, redirigir: ["/api/websites"], destinoRedireccion: "/api/websites?pageSize=1" });
  try {
    const { estado, error } = await correr(["estado"], { VISITAS_URL: otro.url });
    assert.equal(estado, 3);
    assert.match(error, /redirigir a otra dirección/);
  } finally {
    await otro.cerrar();
  }
});

test("las respuestas en forma de lista también valen (un Umami que no las envuelve)", async () => {
  const otro = await crearSimulador({
    usuarios: { admin: CLAVE },
    respuestas: {
      "/api/websites": [MI_WEB], // una lista, no { data }
      "/api/websites/w1/stats": RESPUESTAS["/api/websites/w1/stats"],
      "/api/websites/w1/metrics": { data: [{ x: "chrome", y: 5 }] }, // y metrics envuelto
      "/api/websites/w1/active": { visitors: 1 },
    },
  });
  try {
    const sitios = await correr(["sitios", "--json", "--desde", DESDE, "--hasta", HASTA], { VISITAS_URL: otro.url });
    assert.equal(sitios.estado, 0);
    assert.equal(JSON.parse(sitios.salida).sitios.length, 1);
    const estado = await correr(["estado", "--json"], { VISITAS_URL: otro.url });
    assert.equal(JSON.parse(estado.salida).webs, 1);
    const metricas = await correr(["metricas", "--web", "example.com", "--tipo", "navegadores", "--json"], { VISITAS_URL: otro.url });
    assert.equal(metricas.estado, 0);
    assert.deepEqual(JSON.parse(metricas.salida).filas, [{ valor: "chrome", nombre: "Chrome", n: 5 }]);
  } finally {
    await otro.cerrar();
  }
});

test("Umami Cloud: la base /v1 y la clave en x-umami-api-key, sin entrar", async () => {
  const nube = await crearSimulador({
    rutaBase: "/v1",
    claveApi: CLAVE_API,
    respuestas: Object.fromEntries(Object.entries(RESPUESTAS).map(([ruta, documento]) => [ruta.replace(/^\/api/, "/v1"), documento])),
  });
  try {
    const { estado, salida } = await correr(["sitios", "--json"], {
      VISITAS_URL: nube.url,
      VISITAS_USUARIO: undefined,
      VISITAS_PASSWORD: undefined,
      VISITAS_CLAVE: CLAVE_API,
    });
    assert.equal(estado, 0);
    assert.equal(JSON.parse(salida).sitios.length, 2);
    assert.ok(nube.registro.length > 0 && nube.registro.every((p) => p.ruta.startsWith("/v1/")));
    assert.equal(nube.estado.logins, 0);
  } finally {
    await nube.cerrar();
  }
});

test("si no hay nada escuchando: código 3 y se explica", async () => {
  const puerto = await puertoCerrado();
  const { estado, error } = await correr(["sitios"], { VISITAS_URL: `http://127.0.0.1:${puerto}/api` });
  assert.equal(estado, 3);
  assert.match(error, new RegExp(`no pude hablar con Umami \\(http://127\\.0\\.0\\.1:${puerto}/api\\): no hay nada escuchando ahí \\(ECONNREFUSED\\)`));
});

// --- login y salir --------------------------------------------------------------------------------------------------------------

test("login --clave guarda la clave de API a 0600 y comprueba que vale", async () => {
  const casa = mkdtempSync(join(raiz, "login-clave-"));
  const { estado, salida } = await correr(["login", "--clave", "--url", sim.url], { VISITAS_URL: undefined, VISITAS_USUARIO: undefined, VISITAS_PASSWORD: undefined, VISITAS_CLAVE: undefined }, { dir: casa, entrada: `${CLAVE_API}\n` });
  assert.equal(estado, 0);
  assert.match(salida, /clave de API guardada en .*config\.json \(0600\) · Umami en .* · 2 webs/);
  const archivo = join(casa, "conf", "config.json");
  assert.equal(statSync(archivo).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(readFileSync(archivo, "utf8")), { url: sim.url, clave: CLAVE_API });
  // Y a partir de ahí, sin variables, la CLI ya funciona.
  const despues = await correr(["estado"], { VISITAS_URL: undefined, VISITAS_USUARIO: undefined, VISITAS_PASSWORD: undefined }, { dir: casa });
  assert.equal(despues.estado, 0);
});

test("login --clave borra el usuario y la contraseña que hubiera", async () => {
  const casa = mkdtempSync(join(raiz, "login-clave-limpia-"));
  configurar(casa, { url: sim.url, usuario: "admin", password: "la-de-antes" });
  const { estado } = await correr(["login", "--clave", "--url", sim.url], { VISITAS_USUARIO: undefined, VISITAS_PASSWORD: undefined, VISITAS_CLAVE: undefined }, { dir: casa, entrada: `${CLAVE_API}\n` });
  assert.equal(estado, 0);
  // La clave sustituye: ni el usuario ni la contraseña viejos se quedan al lado.
  assert.deepEqual(JSON.parse(readFileSync(join(casa, "conf", "config.json"), "utf8")), { url: sim.url, clave: CLAVE_API });
});

test("login con una clave que Umami no acepta no la guarda", async () => {
  const casa = mkdtempSync(join(raiz, "login-mala-"));
  const { estado, error } = await correr(["login", "--clave", "--url", sim.url], { VISITAS_URL: undefined, VISITAS_USUARIO: undefined, VISITAS_PASSWORD: undefined, VISITAS_CLAVE: undefined }, { dir: casa, entrada: "clave-que-no-vale\n" });
  assert.equal(estado, 1);
  assert.match(error, /no acepta esa clave de API/);
  assert.throws(() => statSync(join(casa, "conf", "config.json")));
});

test("login sin terminal guarda lo que hay en el entorno, sin preguntar", async () => {
  const casa = mkdtempSync(join(raiz, "login-entorno-"));
  const { estado, salida } = await correr(["login"], {}, { dir: casa });
  assert.equal(estado, 0);
  assert.match(salida, /credenciales guardadas en .*config\.json \(0600\) · Umami en .* · 2 webs/);
  const archivo = join(casa, "conf", "config.json");
  assert.equal(statSync(archivo).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(readFileSync(archivo, "utf8")), { url: sim.url, usuario: "admin", password: CLAVE });
});

test("login sin terminal y sin credenciales dice por dónde seguir (y no miente)", async () => {
  const casa = mkdtempSync(join(raiz, "login-sin-tty-"));
  const sinNada = await correr(["login"], { VISITAS_USUARIO: undefined, VISITAS_PASSWORD: undefined }, { dir: casa });
  assert.equal(sinNada.estado, 2);
  assert.match(sinNada.error, /sin terminal no hay dónde preguntar: pon el usuario en VISITAS_USUARIO\./);
  const sinContrasena = await correr(["login"], { VISITAS_PASSWORD: undefined }, { dir: casa });
  assert.equal(sinContrasena.estado, 2);
  assert.match(sinContrasena.error, /pon la contraseña en VISITAS_PASSWORD .*visitas login --clave/);
  assert.throws(() => statSync(join(casa, "conf", "config.json")));
});

test("salir pide --si, y con él borra el token (o dice que no había)", async () => {
  const casa = mkdtempSync(join(raiz, "salir-"));
  assert.equal((await correr(["estado"], {}, { dir: casa })).estado, 0);
  const sinSi = await correr(["salir"], {}, { dir: casa });
  assert.equal(sinSi.estado, 2);
  assert.match(sinSi.error, /repite con --si/);
  assert.ok(statSync(join(casa, "conf", "sesion.json")));
  // --simular no borra nada: no pide --si (como el resto de las CLIs), y lo enseña.
  const soloSimular = await correr(["salir", "--simular"], {}, { dir: casa });
  assert.equal(soloSimular.estado, 0);
  assert.equal(JSON.parse(soloSimular.salida).simulado, true);
  assert.equal(JSON.parse(soloSimular.salida).borraria.length, 1);
  const todoSimulado = await correr(["salir", "--simular", "--todo"], {}, { dir: casa });
  assert.equal(JSON.parse(todoSimulado.salida).borraria.length, 2);
  assert.ok(statSync(join(casa, "conf", "sesion.json")));
  const { estado, salida } = await correr(["salir", "--si"], {}, { dir: casa });
  assert.equal(estado, 0);
  assert.equal(salida, `borrado ${join(casa, "conf", "sesion.json")}\n`);
  assert.equal((await correr(["salir", "--si"], {}, { dir: casa })).salida, `no había token guardado (${join(casa, "conf", "sesion.json")})\n`);
});

test("salir --todo borra también las credenciales", async () => {
  const casa = mkdtempSync(join(raiz, "salir-todo-"));
  configurar(casa, { url: sim.url, usuario: "admin", password: CLAVE });
  const { estado, salida } = await correr(["salir", "--si", "--todo"], {}, { dir: casa });
  assert.equal(estado, 0);
  assert.match(salida, /^borrado .*sesion\.json|^no había token guardado/);
  assert.match(salida, /borrado .*config\.json/);
});

test("con --json no se escapa ningún secreto", async () => {
  const { estado, salida } = await correr(["sitios", "--json"]);
  assert.equal(estado, 0);
  assert.doesNotMatch(salida, new RegExp(CLAVE));
  assert.doesNotMatch(salida, /token-\d+/);
  assert.doesNotMatch(salida, new RegExp(CLAVE_API));
});

// --- las preguntas por la terminal (en un PTY de verdad) ----------------------------------------------------------------------

test("login interactivo: pregunta el usuario, no hace eco de la contraseña y guarda 0600", { skip: !PTY }, async () => {
  const casa = mkdtempSync(join(raiz, "pty-login-"));
  const { p, salida, cuando, fin } = enPty(casa, ["login"], { VISITAS_USUARIO: undefined, VISITAS_PASSWORD: undefined });
  await conTope(cuando(/usuario de Umami:/));
  // Las dos respuestas de una vez: la segunda no se puede perder (la terminal las manda en el mismo trozo).
  p.stdin.write(`admin\n${CLAVE}\n`);
  const estado = await fin;
  assert.equal(estado, 0, `lo que se vio: ${salida.texto}`);
  assert.match(salida.texto, /credenciales guardadas en/);
  assert.doesNotMatch(salida.texto, new RegExp(CLAVE));
  const archivo = join(casa, "conf", "config.json");
  assert.equal(statSync(archivo).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(readFileSync(archivo, "utf8")), { url: sim.url, usuario: "admin", password: CLAVE });
});

test("Ctrl-D en la contraseña cancela sin guardar nada", { skip: !PTY }, async () => {
  const casa = mkdtempSync(join(raiz, "pty-ctrl-d-"));
  const { p, salida, cuando, fin } = enPty(casa, ["login"], { VISITAS_USUARIO: undefined, VISITAS_PASSWORD: undefined });
  await conTope(cuando(/usuario de Umami:/));
  p.stdin.write("admin\n");
  await conTope(cuando(/contraseña de Umami/));
  p.stdin.write("\u0004");
  const estado = await fin;
  assert.equal(estado, 2, `lo que se vio: ${salida.texto}`);
  assert.match(salida.texto, /Ctrl-D/);
  assert.throws(() => statSync(join(casa, "conf", "config.json")));
});
