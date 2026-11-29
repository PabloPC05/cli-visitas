# `cli-visitas`

CLI sin dependencias (Node.js >= 22) para leer las visitas que mide **Umami** en tus webs: cuántos visitantes y páginas
hay en un periodo, cómo se compara con el anterior, la serie día a día y lo más visto por tipo (páginas, orígenes,
países, navegadores, eventos…). Habla directamente con la API de Umami: **solo lectura**, no escribe nada ni toca su
administración.

Funciona igual en cualquier ordenador (Linux o macOS), con tus credenciales, sin ningún servidor intermedio.

## Inicio rápido

```sh
# 1. Las credenciales, una vez (se guardan a 0600 en ~/.config/cli-visitas/config.json)
visitas login                      # usuario y contraseña de Umami, sin eco
visitas login --clave              # o una clave de API (Umami Cloud, o un token de larga duración)

# 2. A leer
visitas sitios                     # todas las webs: totales del periodo, del anterior y quién hay ahora
visitas resumen --web ejemplo.com --desde 30d
visitas metricas --web ejemplo.com --tipo navegadores --limite 10
visitas estado                     # ¿la URL y las credenciales funcionan?
```

## Instalación

### Con Nix

```sh
nix run github:PabloPC05/cli-visitas -- sitios
nix build github:PabloPC05/cli-visitas
./result/bin/visitas --help
```

### Con Node.js (>= 22)

```sh
git clone https://github.com/PabloPC05/cli-visitas
cd cli-visitas
npm i -g .              # deja `visitas` en el PATH
# o, sin instalar nada:
node src/visitas.mjs --help
```

## Comandos

| Comando | Qué hace |
|---|---|
| `visitas sitios [--desde 7d] [--hasta F] [--json]` | todas las webs, cada una con sus totales del periodo, los del periodo anterior de la misma duración y quién hay ahora |
| `visitas resumen --web W [--desde 7d] [--hasta F] [--json]` | una web: totales, comparación y la serie |
| `visitas metricas --web W --tipo T [--desde 7d] [--hasta F] [--limite 20] [--json]` | lo más visto de una web, de más a menos |
| `visitas estado [--json]` | comprueba la URL y las credenciales (entra y lee la lista de webs) |
| `visitas login [--url U] [--usuario U] [--clave]` | guarda las credenciales a `0600` (las comprueba antes de guardarlas; lo que ya esté en el entorno o guardado se usa tal cual, así también vale sin terminal) |
| `visitas salir [--si] [--simular] [--todo]` | borra el token guardado (`--todo`, también las credenciales); `--simular` enseña qué borraría, sin `--si` y sin tocar nada |

- **`--web`** es la web por su dominio (`ejemplo.com`), su nombre o su id; las que hay salen en `visitas sitios`.
- **`--tipo`**: `paginas`, `entradas`, `salidas`, `titulos`, `origenes`, `canales`, `paises`, `regiones`, `ciudades`,
  `navegadores`, `sistemas`, `dispositivos`, `idiomas` y `eventos`. Son visitantes distintos (en eventos, las veces).
- **`--desde`**: un atajo (`24h`, `7d`, `30d`, `90d`, o cualquier `Nh`/`Nd`; `7d` = los 7 últimos días contando hoy) o
  ISO 8601 (`2026-11-01`, o con hora; sin zona, hora de `VISITAS_ZONA`). Por defecto, `7d`.
- **`--hasta`**: ISO 8601 (un día suelto cuenta entero). Por defecto, ahora.
- **`--limite`**: cuántas filas, de 1 a 500 (20 por defecto).
- `--help` en cualquier sitio (`visitas --help`, `visitas sitios --help`) y alias en inglés (`sites`, `summary`,
  `metrics`, `status`, `logout`).

La serie va por horas (periodos de hasta 2 días), por días (hasta 400) o por meses, y los huecos sin datos se rellenan
con ceros.

## Credenciales

Se buscan en este orden, y lo que esté en el entorno gana a lo guardado en el archivo:

| Variable | Qué es |
|---|---|
| `VISITAS_URL` | la base de la API. Por defecto `http://127.0.0.1:3000/api`. Si solo das el dominio, se le añade `/api`; para Umami Cloud, la suya entera: `https://api.umami.is/v1` |
| `VISITAS_CLAVE` | una clave de API (Umami Cloud, o un token de larga duración de un Umami propio): se manda en `x-umami-api-key` y no hace falta entrar |
| `VISITAS_USUARIO` | el usuario de Umami (el admin, o uno con acceso a las webs) |
| `VISITAS_PASSWORD` | su contraseña (también vale `VISITAS_CONTRASENA`) |
| `VISITAS_ZONA` | la zona horaria de las fechas y de la serie (cualquier nombre IANA). Por defecto `Europe/Madrid` |
| `VISITAS_DIR` | la carpeta de configuración, si no quieres la de siempre (`$XDG_CONFIG_HOME/cli-visitas`, o `~/.config/cli-visitas`) |

Si no están en el entorno, se leen de `config.json` en la carpeta de configuración:

```json
{
  "url": "https://umami.ejemplo.com/api",
  "usuario": "admin",
  "password": "…"
}
```

o, con clave de API, `{ "url": "…", "clave": "…" }`. Ese archivo **solo se lee si está a `0600`**: si está más abierto,
la CLI no lo usa y dice cómo cerrarlo (`chmod 600`). `visitas login` lo escribe así.

Con usuario y contraseña, la CLI entra una vez (`POST /api/auth/login`), guarda el token hasta 12 horas en `sesion.json`
(`0600`) para no pedir la contraseña en cada comando, y lo renueva solo cuando Umami contesta `401`.

Umami Cloud: `VISITAS_URL=https://api.umami.is/v1` y `VISITAS_CLAVE` con tu clave de API (o `visitas login --clave`).

## La salida

Compacta: una línea por elemento, con el periodo delante.

```console
$ visitas sitios --desde 7d
2 webs · 2026-11-09 00:00 → 2026-11-15 18:34
ejemplo.com (Mi web) · 120 visitantes · 145 visitas · 320 páginas · rebote 43,4 % · 62 s/visita · ahora 2 · antes 100 visitantes, +20 %
ejemplo.org (Portafolio) · 5 visitantes · 0 visitas · 7 páginas
```

Y con `--json`, el documento entero (con las mismas claves en las tres lecturas):

```console
$ visitas resumen --web ejemplo.com --json | jq '.totales, .serie[0]'
{ "visitantes": 120, "visitas": 145, "paginas": 320, "rebote": 43.4, "tiempoMedio": 62 }
{ "fecha": "2026-11-09", "paginas": 45, "visitantes": 12 }
```

Códigos de salida: `0` bien, `1` lo que dijo Umami, `2` uso o credenciales, `3` red.

## Seguridad

- La contraseña y la clave **nunca** se aceptan por argumentos (van por el entorno, por el archivo `0600` o por
  `visitas login`, que pregunta sin eco), y nunca se escriben en la salida ni en los errores: los secretos se tachan
  (`[oculto]`) en cualquier mensaje.
- Solo `https://`, o `http://` contra `127.0.0.1`/`localhost` (un Umami en la misma máquina, que es lo normal en un
  servidor; si el tuyo está en la red y no tiene https, ponlo detrás de un proxy con https o de un túnel a
  `127.0.0.1`). No se sigue ninguna redirección (`redirect: "error"`), así la credencial no puede acabar en otro sitio, y
  la URL no puede llevar usuario ni contraseña dentro.
- **No hay lista blanca de hosts, a propósito**: la URL es la de *tu* Umami, en cualquier sitio, y aquí no se puede
  enumerar de antemano. Hacen el mismo trabajo una sola base por ejecución (la credencial solo va a ese origen), el
  https obligatorio, que la URL no lleve credenciales dentro y no seguir redirecciones.
- `config.json` y `sesion.json` se escriben con `0600` (de una vez, con un temporal y un `rename`), y no se leen si están
  más abiertos.
- Nada de telemetría ni de servicios de terceros: la CLI solo habla con tu Umami.
- `visitas salir --si --todo` borra el token y las credenciales guardadas.

## Pruebas

```sh
npm test        # node --test: un Umami de juguete en 127.0.0.1, sin red y sin nada real
```

El simulador (`test/simulador.mjs`) contesta como un Umami 3: el login con token, la clave de API, las webs, `stats`,
`pageviews`, `metrics` y `active`. Las pruebas comprueban las tres salidas compactas y su `--json`, las fechas y la zona,
el token guardado y reutilizado, lo que pasa cuando Umami lo rechaza, la clave de API, los errores (credenciales, red,
permisos del archivo, redirecciones) y que ningún secreto se escape por la salida.

## Licencia

MIT.
