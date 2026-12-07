#!/usr/bin/env node
/*
 * Velsy · Generador de fichas estáticas + sitemap
 *
 * Uso (desde la carpeta raíz del proyecto):   node herramientas/generar-fichas.js
 *
 * Qué hace:
 *  1. Por cada profesional activo de encuentra-tu-servicio/data/profesionales.json
 *     (salvo los de demostración) crea encuentra-tu-servicio/{slug}/index.html:
 *     la misma plantilla de perfil/index.html pero con el título, la descripción,
 *     los datos estructurados (schema.org) y el contenido ya escritos en el HTML,
 *     para que Google los lea sin tener que ejecutar JavaScript. Al cargar, perfil.js
 *     vuelve a pintar la ficha encima igual que siempre (fotos, mapa, reservas…).
 *  2. Borra las carpetas de fichas que ya no existen o se han desactivado
 *     (solo las que creó este script, nunca otras carpetas).
 *  3. Regenera sitemap.xml en la raíz con las páginas fijas del sitio + todas las fichas.
 *     La fecha <lastmod> de una ficha solo cambia cuando su contenido cambia.
 *
 * Hay que volver a ejecutarlo cada vez que se cambie profesionales.json (o
 * perfil/index.html) y después subir a Hostinger las carpetas de fichas y sitemap.xml.
 * Ver encuentra-tu-servicio/README-MANTENIMIENTO.md.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..');
const MKT = path.join(RAIZ, 'encuentra-tu-servicio');
const DOMINIO = 'https://velsy.es';
const MARCA_GENERADA = '<meta name="generator" content="velsy-generar-fichas" />';
const HOY = new Date().toISOString().slice(0, 10);

// Páginas fijas del sitio que también van en el sitemap.
const PAGINAS_FIJAS = [
  { loc: '/', changefreq: 'weekly', priority: '1.0' },
  { loc: '/clinicaestetica/', changefreq: 'weekly', priority: '0.8' },
  { loc: '/osteopatia/', changefreq: 'weekly', priority: '0.8' },
  { loc: '/peluqueria/', changefreq: 'weekly', priority: '0.8' },
  { loc: '/encuentra-tu-servicio/', changefreq: 'weekly', priority: '0.9' }
];

const DIAS = [['lun', 'Lunes', 'Monday'], ['mar', 'Martes', 'Tuesday'], ['mie', 'Miércoles', 'Wednesday'],
  ['jue', 'Jueves', 'Thursday'], ['vie', 'Viernes', 'Friday'], ['sab', 'Sábado', 'Saturday'], ['dom', 'Domingo', 'Sunday']];

const TIPO_SCHEMA = {
  estetica: 'BeautySalon',
  peluqueria: 'HairSalon',
  'masajes-bienestar': 'HealthAndBeautyBusiness',
  osteopatia: 'MedicalBusiness',
  fisioterapia: 'MedicalBusiness'
};

// ── Utilidades ─────────────────────────────────────────────────────────
function leerJSON(rel) { return JSON.parse(fs.readFileSync(path.join(MKT, rel), 'utf8')); }

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function recortar(s, max) {
  s = String(s).replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const corte = s.slice(0, max - 1);
  return corte.slice(0, corte.lastIndexOf(' ') > 40 ? corte.lastIndexOf(' ') : corte.length).replace(/[,;:.\s]+$/, '') + '…';
}

function esAfiliado(p) { return p.afiliado !== false; }

function urlFicha(p) { return DOMINIO + '/encuentra-tu-servicio/' + encodeURIComponent(p.slug) + '/'; }

function assetUrl(rel) {
  if (!rel) return null;
  if (/^https?:\/\//i.test(rel)) return rel;
  return '/encuentra-tu-servicio/' + rel.split('/').map(encodeURIComponent).join('/');
}

function telHref(tel) {
  if (!tel || typeof tel !== 'string') return null;
  const d = tel.replace(/[^\d+]/g, '');
  return d ? 'tel:' + d : null;
}

function safeWeb(url) {
  try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.href : null; } catch (e) { return null; }
}

function precioTexto(n) { return typeof n === 'number' ? 'Desde ' + String(n).replace('.', ',') + ' €' : null; }

function haversineKm(a, b) {
  const R = 6371, rad = x => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function tieneCoords(p) { return p.coordenadas && typeof p.coordenadas.lat === 'number' && typeof p.coordenadas.lng === 'number'; }

// "10:30–14:00, 15:00–19:30" -> [['10:30','14:00'],['15:00','19:30']]; null si no es un horario.
function parsearTramos(valor) {
  if (!valor || typeof valor !== 'string') return null;
  const tramos = valor.split(',').map(t => t.trim().match(/^(\d{1,2}):(\d{2})\s*[–-]\s*(\d{1,2}):(\d{2})$/));
  if (!tramos.length || tramos.some(m => !m)) return null;
  const hh = (h, m) => h.padStart(2, '0') + ':' + m;
  return tramos.map(m => [hh(m[1], m[2]), hh(m[3], m[4])]);
}

// ── Contenido de cada ficha ────────────────────────────────────────────
function metaDescripcion(p, categoria) {
  const cat = categoria ? categoria.nombre.toLowerCase() : 'negocio';
  const servicios = [...new Set(p.servicios.map(s => s.nombre))].slice(0, 3).join(', ');
  let txt = p.nombre + ': ' + cat + ' en ' + p.ciudad + (p.codigoPostal ? ' (' + p.codigoPostal + ')' : '') + '. ';
  txt += esAfiliado(p) ? p.descripcion + ' ' : 'Dirección, teléfono, horario y servicios. ';
  if (servicios) txt += 'Servicios: ' + servicios + '.';
  return recortar(txt, 158);
}

function schemaLD(p, categoria) {
  const s = {
    '@context': 'https://schema.org',
    '@type': TIPO_SCHEMA[p.categoriaSlug] || 'LocalBusiness',
    '@id': urlFicha(p) + '#negocio',
    name: p.nombre,
    description: p.descripcion,
    address: {
      '@type': 'PostalAddress',
      streetAddress: p.direccion,
      addressLocality: p.ciudad,
      addressRegion: p.provincia,
      postalCode: p.codigoPostal,
      addressCountry: 'ES'
    }
  };
  if (tieneCoords(p)) s.geo = { '@type': 'GeoCoordinates', latitude: p.coordenadas.lat, longitude: p.coordenadas.lng };
  if (p.contacto && p.contacto.telefono) s.telephone = p.contacto.telefono;
  const web = p.contacto && safeWeb(p.contacto.web);
  if (web) s.url = web;
  const img = assetUrl(p.imagenes && (p.imagenes.portada || p.imagenes.logo));
  if (img) s.image = DOMINIO + img;

  const horas = [];
  DIAS.forEach(([k, , en]) => {
    const tramos = parsearTramos(p.horario && p.horario[k]);
    if (tramos) tramos.forEach(([o, c]) => horas.push({ '@type': 'OpeningHoursSpecification', dayOfWeek: en, opens: o, closes: c }));
  });
  if (horas.length) s.openingHoursSpecification = horas;

  if (esAfiliado(p) && p.valoracion && p.valoracion.numOpiniones) {
    s.aggregateRating = { '@type': 'AggregateRating', ratingValue: p.valoracion.media, reviewCount: p.valoracion.numOpiniones };
  }
  // Evita que un "</script>" dentro de un texto cierre la etiqueta antes de tiempo.
  return JSON.stringify(s).replace(/</g, '\\u003c');
}

function breadcrumbLD(p) {
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Inicio', item: DOMINIO + '/' },
      { '@type': 'ListItem', position: 2, name: 'Encuentra tu servicio', item: DOMINIO + '/encuentra-tu-servicio/' },
      { '@type': 'ListItem', position: 3, name: p.nombre, item: urlFicha(p) }
    ]
  }).replace(/</g, '\\u003c');
}

function htmlServicios(p) {
  if (!p.servicios.length) return '<p>Este profesional todavía no ha publicado servicios.</p>';
  const af = esAfiliado(p);
  return p.servicios.map(s => {
    const desc = s.descripcion ? '<p>' + esc(s.descripcion + (s.duracionMin ? ' · ' + s.duracionMin + ' min' : '')) + '</p>' : '';
    const precio = af ? '<div style="display:flex;align-items:center;gap:.8rem"><span class="servicio-precio">' +
      esc(precioTexto(s.precioDesde) || 'Precio a consultar') + '</span></div>' : '';
    return '<div class="servicio-item"><div class="servicio-info"><h3>' + esc(s.nombre) + '</h3>' + desc + '</div>' + precio + '</div>';
  }).join('\n              ');
}

function htmlInfo(p) {
  const li = ['<li>📍 ' + esc(p.direccion + ', ' + p.ciudad + ' (' + p.codigoPostal + ')') + '</li>'];
  const tel = p.contacto && telHref(p.contacto.telefono);
  if (tel) li.push('<li>📞 <a href="' + esc(tel) + '">' + esc(p.contacto.telefono) + '</a></li>');
  const web = p.contacto && safeWeb(p.contacto.web);
  if (web) li.push('<li>🌐 <a href="' + esc(web) + '" target="_blank" rel="noopener noreferrer">' + esc(web.replace(/^https?:\/\//, '')) + '</a></li>');
  return li.join('\n              ');
}

function htmlHorario(p) {
  return DIAS.map(([k, nombre]) => {
    const v = p.horario && p.horario[k] ? p.horario[k] : 'Cerrado';
    return '<li><span>' + nombre + '</span><span>' + esc(v) + '</span></li>';
  }).join('\n              ');
}

// "Otros negocios cerca": enlaces internos a las fichas más próximas (a 15 km
// como mucho), con preferencia por las de la misma categoría. Ayuda a Google a
// descubrir todas las fichas y da a cada página contenido propio.
function cercanos(p, todos, n) {
  if (!tieneCoords(p)) return [];
  const otros = todos.filter(o => o !== p && tieneCoords(o))
    .map(o => ({ o, km: haversineKm(p.coordenadas, o.coordenadas) }))
    .filter(x => x.km <= 15)
    // Por cercanía, pero los de la misma categoría cuentan como si estuvieran a la mitad de distancia.
    .sort((a, b) => peso(a) - peso(b));
  function peso(x) { return x.o.categoriaSlug === p.categoriaSlug ? x.km / 2 : x.km; }
  return otros.slice(0, n);
}

function htmlCercanos(p, todos, categoriasBySlug) {
  const lista = cercanos(p, todos, 6);
  if (!lista.length) return '';
  const items = lista.map(({ o, km }) => {
    const cat = categoriasBySlug[o.categoriaSlug];
    const dist = km < 0.05 ? 'muy cerca' : km < 1 ? Math.round(km * 1000) + ' m' : km.toFixed(1).replace('.', ',') + ' km';
    return '<li><a href="/encuentra-tu-servicio/' + encodeURIComponent(o.slug) + '/">' + esc(o.nombre) + '</a>' +
      '<span>' + esc((cat ? cat.nombre : '') + ' · ' + dist) + '</span></li>';
  }).join('\n            ');
  return '\n      <section class="cercanos" id="cercanos">\n        <h2>Otros negocios cerca</h2>\n        <ul class="cercanos-list">\n            ' +
    items + '\n        </ul>\n      </section>\n';
}

// ── Montaje de la página a partir de la plantilla ──────────────────────
function reemplazar(html, re, valor, nombre) {
  if (!re.test(html)) throw new Error('No encuentro "' + nombre + '" en perfil/index.html: ¿ha cambiado la plantilla?');
  // valor puede ser texto fijo o una función que recibe los grupos capturados
  // (así un "$" dentro de los datos nunca se interpreta como patrón).
  return html.replace(re, (m, ...g) => typeof valor === 'function' ? valor(...g) : valor);
}

function generarFicha(plantilla, p, todos, categoriasBySlug) {
  const categoria = categoriasBySlug[p.categoriaSlug];
  const titulo = p.nombre + ' · ' + (categoria ? categoria.nombre : '') + ' en ' + p.ciudad + ' | velsy';
  const desc = metaDescripcion(p, categoria);
  const url = urlFicha(p);
  const af = esAfiliado(p);
  const rating = p.valoracion && p.valoracion.numOpiniones
    ? (() => { const m = Math.round(p.valoracion.media * 10) / 10, f = Math.round(m);
        return '★★★★★'.slice(0, f) + '☆☆☆☆☆'.slice(0, 5 - f) + ' ' + m.toFixed(1) + ' (' + p.valoracion.numOpiniones +
          (p.valoracion.numOpiniones === 1 ? ' opinión' : ' opiniones') + ')'; })()
    : 'Sin valoraciones todavía';
  const imagen = assetUrl(p.imagenes && (p.imagenes.portada || p.imagenes.logo));
  const logo = assetUrl(p.imagenes && p.imagenes.logo);

  let h = plantilla;
  h = reemplazar(h, /<title id="page-title">[^<]*<\/title>/, '<title id="page-title">' + esc(titulo) + '</title>', 'title');
  h = reemplazar(h, /(<meta id="meta-description" name="description" content=")[^"]*(")/, (a, b) => a + esc(desc) + b, 'meta description');
  h = reemplazar(h, /(<link id="link-canonical" rel="canonical" href=")[^"]*(")/, (a, b) => a + esc(url) + b, 'canonical');
  h = reemplazar(h, /(<meta id="meta-og-title" property="og:title" content=")[^"]*(")/, (a, b) => a + esc(titulo) + b, 'og:title');
  h = reemplazar(h, /(<meta id="meta-og-description" property="og:description" content=")[^"]*(")/, (a, b) => a + esc(desc) + b, 'og:description');
  h = reemplazar(h, /(<meta id="meta-og-url" property="og:url" content=")[^"]*(" \/>)/,
    (a, b) => a + esc(url) + b + (imagen ? '\n  <meta property="og:image" content="' + esc(DOMINIO + imagen) + '" />' : ''), 'og:url');
  h = reemplazar(h, /(<meta charset="UTF-8" \/>)/, (a) => a + '\n  ' + MARCA_GENERADA, 'charset');
  h = reemplazar(h, /(\n<\/head>)/, (a) =>
    '\n  <script type="application/ld+json" id="schema-negocio">' + schemaLD(p, categoria) + '</script>' +
    '\n  <script type="application/ld+json">' + breadcrumbLD(p) + '</script>' + a, '</head>');

  h = reemplazar(h, /(<span aria-current="page" id="breadcrumb-current">)[^<]*(<\/span>)/, (a, b) => a + esc(p.nombre) + b, 'breadcrumb');
  // El contenido ya viene escrito: no hay "Cargando…" y la ficha se ve desde el principio.
  h = reemplazar(h, /<div id="state-loading" class="state-block">/, '<div id="state-loading" class="state-block" hidden>', 'state-loading');
  h = reemplazar(h, /<main id="profile-content" hidden>/, '<main id="profile-content" data-estatico="1">', 'profile-content');
  h = reemplazar(h, /<img id="profile-logo" class="profile-logo" alt="" loading="lazy" \/>/,
    '<img id="profile-logo" class="profile-logo" alt="' + esc('Logo de ' + p.nombre) + '"' + (logo ? ' src="' + esc(logo) + '"' : '') + ' loading="lazy" />', 'logo');
  h = reemplazar(h, /<h1 class="serif" id="profile-nombre"><\/h1>/, '<h1 class="serif" id="profile-nombre">' + esc(p.nombre) + '</h1>', 'h1');
  h = reemplazar(h, /<span id="profile-verificado" hidden class="prof-verificado">/,
    '<span id="profile-verificado"' + (af && p.verificado ? '' : ' hidden') + ' class="prof-verificado">', 'verificado');
  h = reemplazar(h, /<span id="profile-rating"><\/span>/, af ? '<span id="profile-rating">' + esc(rating) + '</span>' : '<span id="profile-rating" hidden></span>', 'rating');
  h = reemplazar(h, /<span id="profile-ubicacion"><\/span>/,
    '<span id="profile-ubicacion">📍 ' + esc(p.ciudad + (p.provincia && p.provincia !== p.ciudad ? ' (' + p.provincia + ')' : '')) + '</span>', 'ubicacion');
  h = reemplazar(h, /<p class="descripcion" id="profile-descripcion"><\/p>/, '<p class="descripcion" id="profile-descripcion">' + esc(p.descripcion) + '</p>', 'descripcion');
  h = reemplazar(h, /<div id="servicios-list"><\/div>/, '<div id="servicios-list">\n              ' + htmlServicios(p) + '\n            </div>', 'servicios');
  h = reemplazar(h, /<ul class="info-list" id="info-list"><\/ul>/, '<ul class="info-list" id="info-list">\n              ' + htmlInfo(p) + '\n            </ul>', 'info');
  h = reemplazar(h, /<ul class="horario-list" id="horario-list"><\/ul>/, '<ul class="horario-list" id="horario-list">\n              ' + htmlHorario(p) + '\n            </ul>', 'horario');
  if (!af) h = reemplazar(h, /<p id="aviso-no-afiliado" class="aviso-no-afiliado" hidden>/, '<p id="aviso-no-afiliado" class="aviso-no-afiliado">', 'aviso');
  h = reemplazar(h, /(\n    <\/main>)/, (a) => htmlCercanos(p, todos, categoriasBySlug) + a, '</main>');
  return h;
}

// ── Sitemap ────────────────────────────────────────────────────────────
function lastmodsAnteriores() {
  const previo = {};
  const f = path.join(RAIZ, 'sitemap.xml');
  if (!fs.existsSync(f)) return previo;
  const xml = fs.readFileSync(f, 'utf8');
  const re = /<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g;
  let m;
  while ((m = re.exec(xml))) previo[m[1]] = m[2];
  return previo;
}

function escribirSitemap(entradas) {
  const urls = entradas.map(e =>
    '  <url>\n    <loc>' + esc(e.loc) + '</loc>\n    <lastmod>' + e.lastmod + '</lastmod>\n' +
    '    <changefreq>' + e.changefreq + '</changefreq>\n    <priority>' + e.priority + '</priority>\n  </url>'
  ).join('\n\n');
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<!-- Generado por herramientas/generar-fichas.js: no editar a mano, vuelve a ejecutar el script. -->\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n\n' + urls + '\n\n</urlset>\n';
  fs.writeFileSync(path.join(RAIZ, 'sitemap.xml'), xml);
}

// ── Principal ──────────────────────────────────────────────────────────
function main() {
  const profesionales = leerJSON('data/profesionales.json');
  const categorias = leerJSON('data/categorias.json');
  const categoriasBySlug = Object.fromEntries(categorias.map(c => [c.slug, c]));
  const plantilla = fs.readFileSync(path.join(MKT, 'perfil', 'index.html'), 'utf8').replace(/\r\n/g, '\n');

  const publicables = profesionales.filter(p => p.activo && !p.esDemo);
  const reservadas = new Set(fs.readdirSync(MKT).filter(n => fs.statSync(path.join(MKT, n)).isDirectory()));
  const previo = lastmodsAnteriores();
  const entradasFichas = [];
  let nuevas = 0, cambiadas = 0, iguales = 0;

  publicables.forEach(p => {
    if (!/^[a-z0-9-]+$/.test(p.slug)) throw new Error('Slug no válido: "' + p.slug + '" (solo minúsculas, números y guiones)');
    const dir = path.join(MKT, p.slug);
    const archivo = path.join(dir, 'index.html');
    if (reservadas.has(p.slug) && !esCarpetaGenerada(dir)) {
      throw new Error('El slug "' + p.slug + '" choca con una carpeta del proyecto (encuentra-tu-servicio/' + p.slug + '/). Cámbialo en profesionales.json.');
    }
    const html = generarFicha(plantilla, p, publicables, categoriasBySlug).replace(/\n/g, '\r\n');
    const antes = fs.existsSync(archivo) ? fs.readFileSync(archivo, 'utf8') : null;
    const loc = urlFicha(p);
    let lastmod = previo[loc] || HOY;
    if (antes === null) { nuevas++; lastmod = HOY; }
    else if (antes !== html) { cambiadas++; lastmod = HOY; }
    else iguales++;
    if (antes !== html) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(archivo, html); }
    entradasFichas.push({ loc, lastmod, changefreq: 'monthly', priority: esAfiliado(p) ? '0.7' : '0.5' });
  });

  // Fichas que ya no se publican: se borra su carpeta (solo si la creó este script).
  const vigentes = new Set(publicables.map(p => p.slug));
  const borradas = [];
  fs.readdirSync(MKT).forEach(n => {
    const dir = path.join(MKT, n);
    if (!vigentes.has(n) && fs.statSync(dir).isDirectory() && esCarpetaGenerada(dir)) {
      fs.rmSync(dir, { recursive: true });
      borradas.push(n);
    }
  });

  const fijas = PAGINAS_FIJAS.map(f => {
    const loc = DOMINIO + f.loc;
    return Object.assign({ loc, lastmod: previo[loc] || HOY }, f, { loc });
  });
  escribirSitemap(fijas.concat(entradasFichas));

  console.log('Fichas: ' + publicables.length + ' (' + nuevas + ' nuevas, ' + cambiadas + ' modificadas, ' + iguales + ' sin cambios)');
  if (borradas.length) console.log('Carpetas borradas (fichas retiradas): ' + borradas.join(', '));
  console.log('sitemap.xml: ' + (fijas.length + entradasFichas.length) + ' direcciones');
  if (nuevas || cambiadas || borradas.length) {
    console.log('\nSube a Hostinger: sitemap.xml y las carpetas de las fichas nuevas o modificadas' +
      (borradas.length ? ', y borra allí las carpetas retiradas.' : '.'));
  }
}

// Una carpeta es "nuestra" si solo contiene un index.html con la marca del generador.
function esCarpetaGenerada(dir) {
  try {
    const items = fs.readdirSync(dir);
    if (items.length !== 1 || items[0] !== 'index.html') return false;
    return fs.readFileSync(path.join(dir, 'index.html'), 'utf8').includes(MARCA_GENERADA);
  } catch (e) { return false; }
}

main();
