// Un Umami de juguete en 127.0.0.1 para las pruebas de cli-visitas: el login con token, la clave de API y las cuatro
// lecturas de la API de Umami 3 (webs, stats, pageviews, metrics y active), con documentos inventados. Sin red y sin
// nada real: escucha en un puerto libre de la máquina y muere con la prueba.
//
// Lo que se le pide queda en `registro` (método, ruta, query y la credencial que llegó), para poder comprobar qué
// manda la CLI. Y revisa los parámetros como Umami (400 con los `issues` de zod si no valen), para que la CLI tenga que
// contar lo que dice el servicio.

import { createServer } from "node:http";

/** Los `type` que admite /metrics en Umami 3. */
const TIPOS = new Set([
  "path",
  "entry",
  "exit",
  "title",
  "referrer",
  "channel",
  "country",
  "region",
  "city",
  "browser",
  "os",
  "device",
  "language",
  "event",
]);
/** Las unidades de la serie. */
const UNIDADES = new Set(["hour", "day", "month", "year"]);
const esNumero = (valor) => /^\d+$/.test(String(valor ?? ""));

/**
 * Arranca el simulador.
 *
 * - `respuestas`: por ruta exacta (`/api/websites`, `/api/websites/w1/stats`…), el documento que se contesta; lo que no
 *   esté, 404. Un valor `{ estado, cuerpo }` contesta ese estado (para probar los 403 y los 500).
 * - `redirigir`: rutas que contestan 302 a `destinoRedireccion` (para probar que la CLI no sigue redirecciones con la
 *   credencial puesta, ni a otro host ni al mismo).
 * - `rutaBase`: dónde cuelga la API (`/api` en un Umami propio, `/v1` en Umami Cloud).
 * - `validar`: revisar los parámetros y contestar 400 como Umami (`false` para un servicio que no valide nada).
 */
export function crearSimulador({
  usuarios = { admin: "clave-de-juguete" },
  claveApi = "clave-api-de-juguete",
  respuestas = {},
  redirigir = [],
  destinoRedireccion = "https://otro-sitio.example/robo",
  rutaBase = "/api",
  validar = true,
} = {}) {
  const registro = [];
  const estado = { logins: 0, consultas: 0 };
  const tokens = new Set();
  let siguiente = 0;

  /** Lo que Umami contestaría (400 con `issues` de zod) a unos parámetros que no valen. */
  function revisar(url) {
    const q = url.searchParams;
    const fallos = [];
    const malo = (campo, mensaje) => fallos.push({ path: [campo], message: mensaje });
    for (const campo of ["startAt", "endAt", "pageSize"]) {
      if (q.has(campo) && !esNumero(q.get(campo))) malo(campo, `Expected number, received "${q.get(campo)}"`);
    }
    if (q.has("type") && !TIPOS.has(q.get("type"))) malo("type", `Invalid enum value: "${q.get("type")}"`);
    if (q.has("unit") && !UNIDADES.has(q.get("unit"))) malo("unit", `Invalid enum value: "${q.get("unit")}"`);
    if (q.has("limit")) {
      const n = Number(q.get("limit"));
      if (!esNumero(q.get("limit")) || n < 1 || n > 500) malo("limit", `Expected 1..500, received "${q.get("limit")}"`);
    }
    return fallos;
  }

  const servidor = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://simulador");
    const trozos = [];
    req.on("data", (t) => trozos.push(t));
    req.on("end", () => {
      const cuerpo = Buffer.concat(trozos).toString("utf8");
      const autorizacion = req.headers.authorization ?? "";
      const clave = req.headers["x-umami-api-key"] ?? "";
      registro.push({ metodo: req.method, ruta: url.pathname, query: url.searchParams, autorizacion, clave, cuerpo });
      const contestar = (codigo, datos, cabeceras = {}) => {
        const texto = JSON.stringify(datos);
        res.writeHead(codigo, { "content-type": "application/json", "content-length": Buffer.byteLength(texto), ...cabeceras });
        res.end(texto);
      };
      const conIssues = (issues) => contestar(400, { error: { name: "ZodError", issues } });

      // Entrar con usuario y contraseña.
      if (url.pathname === `${rutaBase}/auth/login`) {
        if (req.method !== "POST") return contestar(405, { error: "solo POST" });
        let datos = {};
        try {
          datos = JSON.parse(cuerpo || "{}");
        } catch {
          return contestar(400, { error: "cuerpo no válido" });
        }
        if (validar && (typeof datos.username !== "string" || typeof datos.password !== "string")) {
          return conIssues([
            { path: ["username"], message: "Expected string, received undefined" },
            { path: ["password"], message: "Expected string, received undefined" },
          ]);
        }
        if (!Object.hasOwn(usuarios, datos.username) || usuarios[datos.username] !== datos.password) {
          return contestar(401, { error: "Invalid credentials" });
        }
        estado.logins += 1;
        const token = `token-${++siguiente}`;
        tokens.add(token);
        return contestar(200, { token, user: { username: datos.username } });
      }

      // Lo demás es de lectura y pide sesión (o clave de API).
      const deSesion = autorizacion.startsWith("Bearer ") && tokens.has(autorizacion.slice(7));
      if (!deSesion && (!claveApi || clave !== claveApi)) return contestar(401, { error: "Unauthorized" });
      estado.consultas += 1;

      if (redirigir.includes(url.pathname)) {
        res.writeHead(302, { location: destinoRedireccion });
        return res.end();
      }
      if (validar) {
        const fallos = revisar(url);
        if (fallos.length) return conIssues(fallos);
      }
      if (!Object.hasOwn(respuestas, url.pathname)) return contestar(404, { error: `no está ${url.pathname}` });
      const documento = respuestas[url.pathname];
      if (documento && typeof documento === "object" && "estado" in documento) return contestar(documento.estado, documento.cuerpo);
      return contestar(200, typeof documento === "function" ? documento({ url, autorizacion, clave }) : documento);
    });
  });

  return new Promise((listo, fallo) => {
    servidor.on("error", fallo);
    servidor.listen(0, "127.0.0.1", () => {
      const puerto = servidor.address().port;
      listo({
        url: `http://127.0.0.1:${puerto}${rutaBase}`,
        puerto,
        registro,
        estado,
        /** Los tokens que valen ahora (para revocarlos desde una prueba). */
        tokens,
        /** Deja de valer todo token dado: la CLI tendrá que volver a entrar. */
        revocar: () => {
          tokens.clear();
          return true;
        },
        /** El último token que dio (para comprobar que se guarda y se reutiliza). */
        ultimoToken: () => [...tokens].at(-1) ?? null,
        cerrar: () =>
          new Promise((cerrado) => {
            servidor.closeAllConnections?.();
            servidor.close(() => cerrado());
          }),
      });
    });
  });
}
