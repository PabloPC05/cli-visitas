# Para agentes

`cli-visitas` lee, en solo lectura, las visitas de tus webs en **Umami** (autoalojado o Cloud). Sin dependencias,
Node.js >= 22, habla directamente con la API de Umami.

## Cómo se usa

```sh
visitas sitios [--desde 7d] [--hasta F] [--json]                        todas las webs: totales, anteriores y quién hay ahora
visitas resumen --web W [--desde 7d] [--hasta F] [--json]               una web: totales, comparación y la serie
visitas metricas --web W --tipo T [--limite 20] [--json]                lo más visto de una web, de más a menos
visitas estado [--json]                                                 ¿la URL y las credenciales valen?
visitas login [--url U] [--usuario U] [--clave]                         guarda las credenciales (0600)
visitas salir [--si] [--todo]                                           borra el token guardado
```

- Para leer datos de forma estable usa **`--json`**: las claves son las de siempre (`{ periodo, periodoAnterior,
  sitios }`, `{ sitio, periodo, periodoAnterior, totales, anterior, serie }`, `{ sitio, periodo, tipo, filas }`).
  La salida compacta es para leerla, no para analizarla.
- `--web` acepta dominio (`ejemplo.com`), nombre o id. `--tipo`: `paginas`, `entradas`, `salidas`, `titulos`,
  `origenes`, `canales`, `paises`, `regiones`, `ciudades`, `navegadores`, `sistemas`, `dispositivos`, `idiomas`,
  `eventos`.
- `--desde` acepta atajos (`24h`, `7d`, `30d`, `90d`, `Nh`, `Nd`) o ISO 8601; `--hasta`, ISO 8601. Sin zona, la hora es
  de `VISITAS_ZONA` (`Europe/Madrid` por defecto).
- Códigos de salida: `0` bien, `1` lo que dijo Umami (credenciales que no valen, web que no está…), `2` uso o
  credenciales ausentes, `3` red. `--simular` nunca pide `--si` (no toca nada); `--si` solo lo pide `salir`.
- Nada de esto escribe en Umami: no hay `--si` ni `--simular` salvo en `salir`, que solo toca archivos locales.

## Credenciales

Del entorno (`VISITAS_URL`, `VISITAS_CLAVE`, `VISITAS_USUARIO`, `VISITAS_PASSWORD`) o de
`~/.config/cli-visitas/config.json` a `0600` (o `VISITAS_DIR`). Sin terminal, `visitas login` guarda lo que haya en el
entorno (`VISITAS_USUARIO` y `VISITAS_PASSWORD`) o la clave que le llegue por stdin (`--clave`). El token de sesión se guarda 12 h en `sesion.json`
(`0600`) y se renueva solo ante un `401`. Nunca aceptes ni pases la contraseña por argumentos, y no la imprimas: los
errores ya tachan los secretos con `[oculto]`.

Si necesitas apuntar a otro Umami (por ejemplo, un simulador), `VISITAS_URL=http://127.0.0.1:PUERTO/api`.

## Si vas a cambiarla

- **Mismos nombres de comando, mismas opciones y las mismas claves de `--json`**: hay agentes y guiones que dependen de
  ellas. Si algo tiene que cambiar, dilo en el PR.
- Español en el código, los comentarios, la ayuda y los mensajes.
- Sin dependencias. Node.js >= 22 y nada más: `fetch` para el HTTP y `node:fs` para los archivos.
- Las pruebas van contra `test/simulador.mjs`, un Umami de juguete en `127.0.0.1`: **nunca** contra un Umami real.
  `npm test` (`node --test`).
- Nada de datos personales en código, pruebas ni ejemplos: dominios inventados (`ejemplo.com`), cuentas de juguete.
- Los archivos con credenciales se escriben siempre `0600` y no se leen si están más abiertos.
