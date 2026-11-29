// Los nombres de Umami en español: sus tipos de lista, y lo que guarda como código (navegadores, dispositivos, canales,
// países e idiomas). Los valores crudos son los que da la API; aquí solo se les pone nombre para leerlos.

/** Cada lista de la CLI con el `type` que pide la API de Umami. */
export const TIPOS = {
  paginas: "path",
  entradas: "entry",
  salidas: "exit",
  titulos: "title",
  origenes: "referrer",
  canales: "channel",
  paises: "country",
  regiones: "region",
  ciudades: "city",
  navegadores: "browser",
  sistemas: "os",
  dispositivos: "device",
  idiomas: "language",
  eventos: "event",
};

const NAVEGADORES = {
  chrome: "Chrome", crios: "Chrome (iOS)", "chromium-webview": "App de Android", firefox: "Firefox", fxios: "Firefox (iOS)",
  safari: "Safari", ios: "Safari (iOS)", "ios-webview": "App de iOS", edge: "Edge", "edge-chromium": "Edge", "edge-ios": "Edge (iOS)",
  opera: "Opera", "opera-mini": "Opera Mini", samsung: "Samsung Internet", android: "Navegador de Android", facebook: "Facebook",
  instagram: "Instagram", yandexbrowser: "Yandex", silk: "Silk", miui: "MIUI", ie: "Internet Explorer", searchbot: "Buscador (robot)",
};
const DISPOSITIVOS = { desktop: "Ordenador", laptop: "Portátil", mobile: "Móvil", tablet: "Tableta" };
const CANALES = {
  direct: "Directo", referral: "Enlaces de otras webs", organicSearch: "Buscadores", paidSearch: "Buscadores (anuncios)",
  organicSocial: "Redes sociales", paidSocial: "Redes sociales (anuncios)", email: "Correo", sms: "SMS",
  organicShopping: "Tiendas", paidShopping: "Tiendas (anuncios)", organicVideo: "Vídeo", paidVideo: "Vídeo (anuncios)",
  display: "Anuncios", affiliate: "Afiliados", paidUnknown: "Anuncios",
};

const paises = new Intl.DisplayNames(["es"], { type: "region" });
const idiomas = new Intl.DisplayNames(["es"], { type: "language" });

const deIntl = (dn, v) => {
  try {
    return dn.of(v) || v;
  } catch {
    return v;
  }
};

/** El nombre claro de un valor de Umami (o el valor, si no hay uno mejor). */
export function nombreDe(tipo, v) {
  if (tipo === "navegadores") return NAVEGADORES[v] ?? v;
  if (tipo === "dispositivos") return DISPOSITIVOS[v] ?? v;
  if (tipo === "canales") return CANALES[v] ?? v;
  if (tipo === "paises") return /^[A-Z]{2}$/.test(v) ? deIntl(paises, v) : v;
  if (tipo === "idiomas") return deIntl(idiomas, v);
  return v;
}

/** Sin acentos y en minúsculas: para buscar una web por su nombre o su dominio. */
export const sinAcentos = (s) =>
  String(s)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

/** Un dominio sin esquema, sin «www.» y sin ruta: para comparar. */
export const dominio = (s) => sinAcentos(s).replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
