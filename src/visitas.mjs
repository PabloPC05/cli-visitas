#!/usr/bin/env node
// La CLI `visitas`: las visitas de tus webs, que mide Umami, en solo lectura.
//
//   visitas sitios                              las webs con sus totales y quién hay ahora
//   visitas resumen --web ejemplo.com --desde 30d  una web: totales, comparación y la serie
//   visitas metricas --web ejemplo.com --tipo paginas
//   visitas estado / visitas login / visitas salir
//
// Habla directamente con la API de Umami (la de cualquier Umami 3, o la de Umami Cloud con su clave), sin pasar por
// ningún servidor de nadie. Las credenciales van por variables de entorno o por la carpeta de configuración (0600);
// ver README.md y `visitas --help`.

import { ejecutar } from "./lib/principal.mjs";

await ejecutar();
