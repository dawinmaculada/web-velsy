/*
 * Velsy · Encuentra tu servicio
 * search.js — lógica del buscador y listado de resultados (/encuentra-tu-servicio/).
 * Vanilla JS, sin dependencias. Todos los datos proceden de /data/*.json.
 */
(function () {
  'use strict';

  var V = window.Velsy;

  var els = {
    form: document.getElementById('search-form'),
    qTratamiento: document.getElementById('q-tratamiento'),
    qUbicacion: document.getElementById('q-ubicacion'),
    autocompleteList: document.getElementById('autocomplete-list'),
    btnGeoloc: document.getElementById('btn-geoloc'),
    geolocMsg: document.getElementById('geoloc-msg'),
    destacadosSection: document.getElementById('destacados-section'),
    destacadosGrid: document.getElementById('destacados-grid'),
    resultsTitle: document.getElementById('results-title'),
    resultsControls: document.getElementById('results-controls'),
    btnFiltros: document.getElementById('btn-filtros'),
    filtrosPanel: document.getElementById('filtros-panel'),
    ordenSelect: document.getElementById('orden-select'),
    fTratamiento: document.getElementById('f-tratamiento'),
    fCiudad: document.getElementById('f-ciudad'),
    fCp: document.getElementById('f-cp'),
    fPrecio: document.getElementById('f-precio'),
    fValoracion: document.getElementById('f-valoracion'),
    fDisponibilidad: document.getElementById('f-disponibilidad'),
    btnLimpiarFiltros: document.getElementById('btn-limpiar-filtros'),
    stateInitial: document.getElementById('state-initial'),
    stateEmpty: document.getElementById('state-empty'),
    stateError: document.getElementById('state-error'),
    resultsGrid: document.getElementById('results-grid'),
    categoriaChips: document.getElementById('categoria-chips'),
    btnVistaLista: document.getElementById('btn-vista-lista'),
    btnVistaMapa: document.getElementById('btn-vista-mapa'),
    vistaMapa: document.getElementById('vista-mapa'),
    mapaEl: document.getElementById('results-mapa'),
    mapaLista: document.getElementById('mapa-lista'),
    mapaMsg: document.getElementById('mapa-msg'),
    mapaIrForm: document.getElementById('mapa-ir-form'),
    mapaIrInput: document.getElementById('mapa-ir-input'),
    mapaBtnUbicacion: document.getElementById('mapa-btn-ubicacion')
  };

  var DATA = { categorias: [], tratamientos: [], profesionales: [] };
  var tratamientosBySlug = {};
  var categoriasBySlug = {};

  var state = {
    tratamiento: '',
    ciudad: '',
    cp: '',
    categoria: '',
    precioMax: '',
    valoracionMin: '',
    soloDisponibilidad: false,
    orden: 'relevancia',
    vista: 'lista',
    userCoords: null
  };
  var hasSearched = false;

  // ── Vista mapa (Leaflet + OpenStreetMap, agrupación con Leaflet.markercluster) ──
  // window.L puede no existir si el CDN de Leaflet no ha cargado (sin conexión,
  // bloqueador de contenido, etc.): el botón "Mapa" se oculta y el buscador sigue
  // funcionando en modo lista. Si solo falla markercluster, los pines se pintan sin agrupar.
  var ESPANA_CENTRO = [40.2, -3.7];
  var mapInstance = null;
  var markerLayer = null;
  var markersById = {};
  var mapCandidatos = [];   // resultados filtrados (sin filtro de ubicación) que se pintan en el mapa
  var userMarker = null;
  var geocodeCache = {};

  // ── Carga de datos ───────────────────────────────────────────────────
  Promise.all([
    V.fetchJSON('data/categorias.json'),
    V.fetchJSON('data/tratamientos.json'),
    V.fetchJSON('data/profesionales.json')
  ]).then(function (results) {
    DATA.categorias = results[0];
    DATA.tratamientos = results[1];
    DATA.profesionales = results[2];
    DATA.categorias.forEach(function (c) { categoriasBySlug[c.slug] = c; });
    DATA.tratamientos.forEach(function (t) { tratamientosBySlug[t.slug] = t; });

    buildCategoriaChips();
    buildTratamientoFilterOptions();
    applyStateFromURL();
    if (!window.L) { els.btnVistaMapa.hidden = true; state.vista = 'lista'; }
    setVista(state.vista);
    renderDestacados();
    runSearch({ fromInit: true, recentrar: true });
  }).catch(function () {
    show(els.stateError);
  });

  function buildCategoriaChips() {
    els.categoriaChips.innerHTML = '';
    DATA.categorias.forEach(function (c) {
      var chip = V.h('button', {
        type: 'button', class: 'categoria-chip',
        onclick: function () {
          state.categoria = c.slug;
          hasSearched = true;
          syncURL();
          runSearch();
          V.track('filter_service', { categoria: c.slug });
        }
      }, [c.icono + ' ' + c.nombre]);
      els.categoriaChips.appendChild(chip);
    });
  }

  function buildTratamientoFilterOptions() {
    DATA.tratamientos.forEach(function (t) {
      var opt = document.createElement('option');
      opt.value = t.slug;
      opt.textContent = t.nombre;
      els.fTratamiento.appendChild(opt);
    });
  }

  // ── URL <-> estado ───────────────────────────────────────────────────
  function applyStateFromURL() {
    var params = new URLSearchParams(window.location.search);
    state.tratamiento = params.get('tratamiento') || '';
    state.ciudad = params.get('ciudad') || '';
    state.cp = params.get('cp') || '';
    state.categoria = params.get('categoria') || '';
    state.precioMax = params.get('precioMax') || '';
    state.valoracionMin = params.get('valoracion') || '';
    state.soloDisponibilidad = params.get('disponibilidad') === '1';
    state.orden = params.get('orden') || 'relevancia';
    state.vista = params.get('vista') === 'mapa' ? 'mapa' : 'lista';

    if (state.tratamiento) els.qTratamiento.value = state.tratamiento;
    if (state.ciudad) els.qUbicacion.value = state.ciudad;
    else if (state.cp) els.qUbicacion.value = state.cp;
    els.fTratamiento.value = tratamientosBySlug[state.tratamiento] ? state.tratamiento : '';
    els.fCiudad.value = state.ciudad;
    els.fCp.value = state.cp;
    els.fPrecio.value = state.precioMax;
    els.fValoracion.value = state.valoracionMin;
    els.fDisponibilidad.checked = state.soloDisponibilidad;
    els.ordenSelect.value = state.orden;

    hasSearched = !!(state.tratamiento || state.ciudad || state.cp || state.categoria ||
      state.precioMax || state.valoracionMin || state.soloDisponibilidad);
  }

  function syncURL() {
    var params = new URLSearchParams();
    if (state.tratamiento) params.set('tratamiento', state.tratamiento);
    if (state.ciudad) params.set('ciudad', state.ciudad);
    if (state.cp) params.set('cp', state.cp);
    if (state.categoria) params.set('categoria', state.categoria);
    if (state.precioMax) params.set('precioMax', state.precioMax);
    if (state.valoracionMin) params.set('valoracion', state.valoracionMin);
    if (state.soloDisponibilidad) params.set('disponibilidad', '1');
    if (state.orden && state.orden !== 'relevancia') params.set('orden', state.orden);
    if (state.vista === 'mapa') params.set('vista', 'mapa');
    var qs = params.toString();
    var newUrl = window.location.pathname + (qs ? '?' + qs : '');
    window.history.replaceState(null, '', newUrl);
  }

  // ── Autocompletado de tratamientos ──────────────────────────────────
  var acIndex = -1;
  els.qTratamiento.addEventListener('input', function () {
    var value = els.qTratamiento.value;
    if (V.normalize(value).length < 2) { closeAutocomplete(); return; }
    var matches = DATA.tratamientos.filter(function (t) {
      return V.textIncludes(t.nombre, value);
    }).slice(0, 8);
    renderAutocomplete(matches);
  });
  els.qTratamiento.addEventListener('keydown', function (e) {
    var items = els.autocompleteList.querySelectorAll('li');
    if (!items.length || els.autocompleteList.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); acIndex = Math.min(acIndex + 1, items.length - 1); highlightAutocomplete(items); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); acIndex = Math.max(acIndex - 1, 0); highlightAutocomplete(items); }
    else if (e.key === 'Enter' && acIndex >= 0) { e.preventDefault(); items[acIndex].dispatchEvent(new Event('velsy:pick')); }
    else if (e.key === 'Escape') { closeAutocomplete(); }
  });
  document.addEventListener('click', function (e) {
    if (!els.autocompleteList.contains(e.target) && e.target !== els.qTratamiento) closeAutocomplete();
  });

  function renderAutocomplete(matches) {
    els.autocompleteList.innerHTML = '';
    acIndex = -1;
    if (!matches.length) { closeAutocomplete(); return; }
    matches.forEach(function (t) {
      var li = V.h('li', { role: 'option', text: t.nombre });
      li.addEventListener('mousedown', function (e) { e.preventDefault(); selectTratamiento(t); });
      li.addEventListener('velsy:pick', function () { selectTratamiento(t); });
      els.autocompleteList.appendChild(li);
    });
    els.autocompleteList.hidden = false;
    els.qTratamiento.setAttribute('aria-expanded', 'true');
  }

  function highlightAutocomplete(items) {
    items.forEach(function (li, i) { li.setAttribute('aria-selected', i === acIndex ? 'true' : 'false'); });
    if (items[acIndex]) items[acIndex].scrollIntoView({ block: 'nearest' });
  }

  function closeAutocomplete() {
    els.autocompleteList.hidden = true;
    els.autocompleteList.innerHTML = '';
    els.qTratamiento.setAttribute('aria-expanded', 'false');
  }

  function selectTratamiento(t) {
    els.qTratamiento.value = t.nombre;
    closeAutocomplete();
    els.form.requestSubmit ? els.form.requestSubmit() : els.form.dispatchEvent(new Event('submit', { cancelable: true }));
  }

  // ── Geolocalización (solo al pulsar el botón) ───────────────────────
  els.btnGeoloc.addEventListener('click', function () {
    setGeolocMsg('Buscando tu ubicación…', '');
    V.getUserLocation().then(function (coords) {
      state.userCoords = coords;
      setGeolocMsg('Ubicación detectada. Ya puedes ordenar los resultados por cercanía.', 'is-ok');
      V.track('use_location', {});
      if (state.vista === 'mapa') centrarEnUsuario();
      else if (hasSearched) runSearch();
    }).catch(function (msg) {
      setGeolocMsg(msg, 'is-error');
    });
  });

  function setGeolocMsg(text, cls) {
    els.geolocMsg.hidden = false;
    els.geolocMsg.textContent = text;
    els.geolocMsg.className = 'geoloc-msg' + (cls ? ' ' + cls : '');
  }

  // ── Formulario principal ─────────────────────────────────────────────
  els.form.addEventListener('submit', function (e) {
    e.preventDefault();
    state.tratamiento = els.qTratamiento.value.trim();
    var ubic = els.qUbicacion.value.trim();
    if (/^\d{4,5}$/.test(ubic)) { state.cp = ubic; state.ciudad = ''; }
    else { state.ciudad = ubic; state.cp = ''; }
    els.fCiudad.value = state.ciudad;
    els.fCp.value = state.cp;
    hasSearched = true;
    syncURL();
    runSearch({ recentrar: true });
    V.track('search_service', { tratamiento: state.tratamiento, ciudad: state.ciudad, cp: state.cp });
  });

  // ── Panel de filtros ─────────────────────────────────────────────────
  els.btnFiltros.addEventListener('click', function () {
    var open = els.filtrosPanel.hidden;
    els.filtrosPanel.hidden = !open;
    els.btnFiltros.setAttribute('aria-expanded', String(open));
  });

  [els.fTratamiento, els.fCiudad, els.fCp, els.fPrecio, els.fValoracion, els.fDisponibilidad].forEach(function (el) {
    el.addEventListener('change', function () {
      if (el === els.fTratamiento) { state.tratamiento = el.value ? tratamientosBySlug[el.value].nombre : ''; els.qTratamiento.value = state.tratamiento; }
      if (el === els.fCiudad) state.ciudad = el.value.trim();
      if (el === els.fCp) state.cp = el.value.trim();
      if (el === els.fPrecio) state.precioMax = el.value;
      if (el === els.fValoracion) state.valoracionMin = el.value;
      if (el === els.fDisponibilidad) state.soloDisponibilidad = el.checked;
      hasSearched = true;
      syncURL();
      runSearch({ recentrar: el === els.fCiudad || el === els.fCp });
      V.track('filter_service', { field: el.id, value: el.value !== undefined ? el.value : el.checked });
    });
  });

  els.btnLimpiarFiltros.addEventListener('click', function () {
    state.tratamiento = ''; state.ciudad = ''; state.cp = ''; state.categoria = '';
    state.precioMax = ''; state.valoracionMin = ''; state.soloDisponibilidad = false;
    els.qTratamiento.value = ''; els.qUbicacion.value = '';
    els.fTratamiento.value = ''; els.fCiudad.value = ''; els.fCp.value = '';
    els.fPrecio.value = ''; els.fValoracion.value = ''; els.fDisponibilidad.checked = false;
    els.mapaIrInput.value = '';
    syncURL();
    runSearch({ recentrar: true });
  });

  els.ordenSelect.addEventListener('change', function () {
    if (els.ordenSelect.value === 'cercania' && !state.userCoords) {
      setGeolocMsg('Pulsa "Usar mi ubicación" para poder ordenar por cercanía.', 'is-error');
      els.ordenSelect.value = state.orden;
      return;
    }
    state.orden = els.ordenSelect.value;
    syncURL();
    runSearch();
  });

  // ── Búsqueda y filtrado ──────────────────────────────────────────────
  function cheapestServicio(p) {
    var candidatos = p.servicios;
    if (state.tratamiento) {
      var filtrados = candidatos.filter(function (s) {
        var t = tratamientosBySlug[s.tratamientoSlug];
        return V.textIncludes(s.nombre, state.tratamiento) || (t && V.textIncludes(t.nombre, state.tratamiento));
      });
      if (filtrados.length) candidatos = filtrados;
    }
    if (!candidatos.length) return null;
    // Si ninguno de los servicios tiene precio publicado, se devuelve el primero (para
    // mostrar nombre/descripción) pero NUNCA se trata como "precio 0" en filtros/orden.
    var conPrecio = candidatos.filter(function (s) { return typeof s.precioDesde === 'number'; });
    if (conPrecio.length) {
      return conPrecio.reduce(function (min, s) { return s.precioDesde < min.precioDesde ? s : min; });
    }
    return candidatos[0];
  }

  function precioNumerico(servicio) {
    return (servicio && typeof servicio.precioDesde === 'number') ? servicio.precioDesde : null;
  }

  function matchesUbicacion(p) {
    if (state.ciudad && !V.textIncludes(p.ciudad, state.ciudad) && !V.textIncludes(p.provincia, state.ciudad)) return false;
    if (state.cp && V.normalize(p.codigoPostal).indexOf(V.normalize(state.cp)) !== 0) return false;
    return true;
  }

  // opts.sinUbicacion: en la vista mapa la ciudad/CP no filtran, solo mueven el mapa;
  // lo que se lista es lo que cae dentro de la zona visible.
  function matchesFilters(p, opts) {
    if (!p.activo) return false;
    if (state.categoria && p.categoriaSlug !== state.categoria) return false;
    if (!(opts && opts.sinUbicacion) && !matchesUbicacion(p)) return false;
    if (state.valoracionMin && (!p.valoracion || !p.valoracion.numOpiniones || p.valoracion.media < parseFloat(state.valoracionMin))) return false;
    if (state.soloDisponibilidad && !(p.reserva && p.reserva.habilitada)) return false;
    if (state.precioMax) {
      var precioConocido = precioNumerico(cheapestServicio(p));
      // Sin precio publicado no se puede confirmar que entre en el presupuesto: se excluye.
      if (precioConocido === null || precioConocido > parseFloat(state.precioMax)) return false;
    }
    if (state.tratamiento) {
      var q = state.tratamiento;
      var matchTrat = p.tratamientos.some(function (slug) { var t = tratamientosBySlug[slug]; return t && V.textIncludes(t.nombre, q); });
      var matchNombre = V.textIncludes(p.nombre, q);
      var matchServicio = p.servicios.some(function (s) { return V.textIncludes(s.nombre, q) || V.textIncludes(s.descripcion, q); });
      var matchCiudad = V.textIncludes(p.ciudad, q);
      if (!matchTrat && !matchNombre && !matchServicio && !matchCiudad) return false;
    }
    return true;
  }

  function sortResults(list) {
    var orden = state.orden;
    var copy = list.slice();
    if (orden === 'valoracion') {
      copy.sort(function (a, b) { return (b.valoracion.media || 0) - (a.valoracion.media || 0); });
    } else if (orden === 'precio-asc' || orden === 'precio-desc') {
      copy.sort(function (a, b) {
        var va = precioNumerico(cheapestServicio(a)), vb = precioNumerico(cheapestServicio(b));
        // Los que no publican precio van siempre al final, sea cual sea el orden elegido.
        if (va === null && vb === null) return 0;
        if (va === null) return 1;
        if (vb === null) return -1;
        return orden === 'precio-asc' ? va - vb : vb - va;
      });
    } else if (orden === 'cercania' && state.userCoords) {
      copy.sort(function (a, b) {
        var da = V.haversineKm(state.userCoords.lat, state.userCoords.lng, a.coordenadas.lat, a.coordenadas.lng);
        var db = V.haversineKm(state.userCoords.lat, state.userCoords.lng, b.coordenadas.lat, b.coordenadas.lng);
        return (da === null ? Infinity : da) - (db === null ? Infinity : db);
      });
    } else {
      copy.sort(function (a, b) {
        // Los negocios afiliados a Velsy siempre por delante de las fichas públicas.
        var afA = V.esAfiliado(a), afB = V.esAfiliado(b);
        if (afA !== afB) return afA ? -1 : 1;
        if (a.destacado !== b.destacado) return a.destacado ? -1 : 1;
        return (b.valoracion.media || 0) - (a.valoracion.media || 0);
      });
    }
    return copy;
  }

  function runSearch(opts) {
    opts = opts || {};
    if (state.vista === 'mapa') { runSearchMapa(opts); return; }
    els.vistaMapa.hidden = true;

    if (!hasSearched) {
      show(els.stateInitial);
      hide(els.stateEmpty, els.stateError, els.resultsGrid);
      els.resultsControls.hidden = true;
      els.resultsTitle.textContent = 'Busca un servicio y descubre profesionales cerca de ti';
      els.destacadosSection.hidden = false;
      return;
    }

    els.destacadosSection.hidden = true;
    var filtered = DATA.profesionales.filter(matchesFilters);
    var sorted = sortResults(filtered);

    hide(els.stateInitial, els.stateEmpty, els.stateError);
    els.resultsControls.hidden = false;

    if (!sorted.length) {
      show(els.stateEmpty);
      els.resultsGrid.hidden = true;
      els.resultsTitle.textContent = 'Sin resultados';
      return;
    }

    els.resultsTitle.textContent = sorted.length + (sorted.length === 1 ? ' profesional encontrado' : ' profesionales encontrados');
    els.resultsGrid.innerHTML = '';
    els.resultsGrid.hidden = false;
    sorted.forEach(function (p) { els.resultsGrid.appendChild(renderCard(p)); });
  }

  // ── Vista mapa ───────────────────────────────────────────────────────
  function setVista(vista) {
    state.vista = vista === 'mapa' ? 'mapa' : 'lista';
    els.btnVistaLista.setAttribute('aria-pressed', String(state.vista === 'lista'));
    els.btnVistaMapa.setAttribute('aria-pressed', String(state.vista === 'mapa'));
  }

  els.btnVistaLista.addEventListener('click', function () {
    if (state.vista === 'lista') return;
    setVista('lista');
    syncURL();
    runSearch();
    V.track('toggle_view', { vista: 'lista' });
  });
  els.btnVistaMapa.addEventListener('click', function () {
    if (state.vista === 'mapa') return;
    setVista('mapa');
    syncURL();
    runSearch({ recentrar: true });
    V.track('toggle_view', { vista: 'mapa' });
  });

  // Buscador propio de la vista mapa: lleva el mapa a un código postal o ciudad.
  els.mapaIrForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var ubic = els.mapaIrInput.value.trim();
    if (/^\d{4,5}$/.test(ubic)) { state.cp = ubic; state.ciudad = ''; }
    else { state.ciudad = ubic; state.cp = ''; }
    els.qUbicacion.value = ubic;
    els.fCiudad.value = state.ciudad;
    els.fCp.value = state.cp;
    hasSearched = true;
    syncURL();
    runSearch({ recentrar: true });
    V.track('search_service', { ciudad: state.ciudad, cp: state.cp, vista: 'mapa' });
  });

  els.mapaBtnUbicacion.addEventListener('click', function () {
    setMapaMsg('Buscando tu ubicación…', '');
    V.getUserLocation().then(function (coords) {
      state.userCoords = coords;
      V.track('use_location', { vista: 'mapa' });
      centrarEnUsuario();
    }).catch(function (msg) {
      setMapaMsg(msg, 'is-error');
    });
  });

  function setMapaMsg(text, cls) {
    els.mapaMsg.textContent = text || '';
    els.mapaMsg.className = 'mapa-msg' + (cls ? ' ' + cls : '');
  }

  function tieneCoords(p) {
    return p.coordenadas && typeof p.coordenadas.lat === 'number' && typeof p.coordenadas.lng === 'number';
  }

  function runSearchMapa(opts) {
    if (!window.L) { els.btnVistaMapa.hidden = true; setVista('lista'); runSearch(opts); return; }

    els.destacadosSection.hidden = true;
    hide(els.stateInitial, els.stateEmpty, els.stateError, els.resultsGrid);
    els.resultsControls.hidden = false;
    els.vistaMapa.hidden = false;
    if (document.activeElement !== els.mapaIrInput) els.mapaIrInput.value = state.cp || state.ciudad;

    mapCandidatos = sortResults(DATA.profesionales.filter(function (p) {
      return tieneCoords(p) && matchesFilters(p, { sinUbicacion: true });
    }));

    var primeraVez = !mapInstance;
    ensureMap();
    pintarMarcadores();
    if (opts.recentrar || primeraVez) centrarMapa();
    actualizarListaMapa();
  }

  function ensureMap() {
    if (!mapInstance) {
      mapInstance = L.map(els.mapaEl, { scrollWheelZoom: true });
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors'
      }).addTo(mapInstance);
      markerLayer = L.markerClusterGroup
        ? L.markerClusterGroup({
            showCoverageOnHover: false,
            maxClusterRadius: 45,
            iconCreateFunction: function (cluster) {
              return L.divIcon({
                className: 'map-cluster-wrap',
                html: '<span class="map-cluster">' + cluster.getChildCount() + '</span>',
                iconSize: L.point(40, 40)
              });
            }
          })
        : L.layerGroup();
      markerLayer.addTo(mapInstance);
      mapInstance.setView(ESPANA_CENTRO, 6);
      mapInstance.on('moveend', actualizarListaMapa);
    }
    // El contenedor estaba oculto (display:none): Leaflet necesita volver a medirlo.
    mapInstance.invalidateSize();
  }

  function pintarMarcadores() {
    markerLayer.clearLayers();
    markersById = {};
    mapCandidatos.forEach(function (p) {
      var rating = V.formatRating(p.valoracion);
      var icon = L.divIcon({
        className: 'map-pin-wrap',
        html: rating.stars && V.esAfiliado(p)
          ? '<span class="map-pin map-pin-rated"><span class="map-pin-star">★</span>' + rating.text.split(' ')[0] + '</span>'
          : '<span class="map-pin map-pin-plain"></span>',
        iconSize: null
      });
      var marker = L.marker([p.coordenadas.lat, p.coordenadas.lng], { icon: icon, title: p.nombre });
      marker.bindPopup(renderMapaPopup(p, rating), { closeButton: true, minWidth: 220 });
      markerLayer.addLayer(marker);
      markersById[p.id] = marker;
    });
  }

  function encuadrar(list) {
    if (!list.length) { mapInstance.setView(ESPANA_CENTRO, 6); return; }
    if (list.length === 1) { mapInstance.setView([list[0].coordenadas.lat, list[0].coordenadas.lng], 15); return; }
    var bounds = L.latLngBounds(list.map(function (p) { return [p.coordenadas.lat, p.coordenadas.lng]; }));
    mapInstance.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
  }

  // Lleva el mapa a la ciudad/CP buscado: primero con los negocios que ya tenemos en
  // esa zona y, si no hay ninguno, preguntando a OpenStreetMap (Nominatim) dónde está.
  function centrarMapa() {
    setMapaMsg('');
    var ubic = state.cp || state.ciudad;
    if (!ubic) { encuadrar(mapCandidatos); return; }

    var locales = mapCandidatos.filter(matchesUbicacion);
    if (locales.length) { encuadrar(locales); return; }

    setMapaMsg('Buscando "' + ubic + '" en el mapa…', '');
    var pedido = ubic;
    geocodificar(state.cp, state.ciudad).then(function (c) {
      if (state.vista !== 'mapa' || (state.cp || state.ciudad) !== pedido) return; // búsqueda ya cambiada
      if (c) {
        setMapaMsg('');
        mapInstance.setView([c.lat, c.lng], state.cp ? 14 : 12);
      } else {
        setMapaMsg('No hemos encontrado "' + ubic + '". Mueve el mapa o prueba con otro código postal.', 'is-error');
      }
    });
  }

  function geocodificar(cp, ciudad) {
    if (cp && cp.length === 4) cp = '0' + cp; // p. ej. 8001 -> 08001
    var key = (cp || '') + '|' + (ciudad || '');
    if (Object.prototype.hasOwnProperty.call(geocodeCache, key)) return Promise.resolve(geocodeCache[key]);
    var params = new URLSearchParams({ format: 'json', limit: '1', countrycodes: 'es', 'accept-language': 'es' });
    if (cp) params.set('postalcode', cp); else params.set('q', ciudad);
    return fetch('https://nominatim.openstreetmap.org/search?' + params.toString())
      .then(function (r) { return r.ok ? r.json() : []; })
      .then(function (res) {
        var c = (res && res[0]) ? { lat: parseFloat(res[0].lat), lng: parseFloat(res[0].lon) } : null;
        geocodeCache[key] = c;
        return c;
      })
      .catch(function () { return null; });
  }

  function centrarEnUsuario() {
    if (!mapInstance || !state.userCoords) return;
    var ll = [state.userCoords.lat, state.userCoords.lng];
    if (userMarker) userMarker.setLatLng(ll);
    else {
      userMarker = L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#2a7de1', fillOpacity: 1 })
        .bindTooltip('Estás aquí').addTo(mapInstance);
    }
    setMapaMsg('');
    mapInstance.setView(ll, 14);
  }

  function actualizarListaMapa() {
    if (!mapInstance || state.vista !== 'mapa') return;
    var bounds = mapInstance.getBounds();
    var visibles = mapCandidatos.filter(function (p) {
      return bounds.contains([p.coordenadas.lat, p.coordenadas.lng]);
    });

    els.resultsTitle.textContent = visibles.length
      ? visibles.length + (visibles.length === 1 ? ' profesional en esta zona' : ' profesionales en esta zona')
      : 'Ningún profesional en esta zona';

    els.mapaLista.innerHTML = '';
    if (!visibles.length) {
      els.mapaLista.appendChild(V.h('div', { class: 'mapa-lista-vacia' }, [
        V.h('p', {}, [mapCandidatos.length
          ? 'No hay negocios en la zona que estás viendo. Aleja o mueve el mapa para ver más.'
          : 'Ningún profesional coincide con estos filtros.']),
        mapCandidatos.length
          ? V.h('button', { type: 'button', class: 'btn btn-ghost', onclick: function () { encuadrar(mapCandidatos); } }, ['Ver todos en el mapa'])
          : null
      ]));
      return;
    }
    visibles.forEach(function (p) { els.mapaLista.appendChild(renderMiniCard(p)); });
  }

  // Al pasar por una tarjeta de la lista se resalta su pin (o el grupo que lo contiene).
  function resaltarPin(p, on) {
    var m = markersById[p.id];
    if (!m) return;
    var visible = markerLayer.getVisibleParent ? markerLayer.getVisibleParent(m) : m;
    var el = visible && visible.getElement && visible.getElement();
    if (el) el.classList.toggle('is-activo', on);
  }

  function renderMiniCard(p) {
    var categoria = categoriasBySlug[p.categoriaSlug];
    var perfilUrl = '/encuentra-tu-servicio/' + encodeURIComponent(p.slug) + '/';
    var afiliado = V.esAfiliado(p);
    var rating = V.formatRating(p.valoracion);
    var servicio = cheapestServicio(p);
    var fallback = V.avatarDataUri(p.nombre, { variant: 'cover', size: 160 });

    var tieneReservaOnline = afiliado && !!(p.reserva && p.reserva.habilitada);

    var extra = [];
    if (afiliado) {
      if (rating.stars) extra.push(V.h('span', { class: 'mini-card-rating' }, ['★ ' + rating.text]));
      var precio = servicio ? V.formatPrice(servicio.precioDesde) : null;
      if (precio) extra.push(V.h('span', { class: 'mini-card-price' }, [precio]));
    } else {
      extra.push(V.h('span', {}, ['Ficha con información pública']));
    }

    function trackPerfil() { V.track('view_professional', { professionalId: p.id, slug: p.slug, vista: 'mapa' }); }

    var acciones = [
      V.h('a', { class: 'btn btn-ghost', href: perfilUrl, onclick: trackPerfil }, ['Ver perfil'])
    ];
    if (tieneReservaOnline) {
      acciones.push(V.h('button', {
        type: 'button', class: 'btn btn-gold',
        onclick: function () {
          window.VelsyBooking.iniciarReserva({ professionalId: p.id, serviceId: servicio ? servicio.tratamientoSlug : null }, p)
            .then(function (r) {
              if (r.status === 'not_available') {
                V.toast('Reserva online próximamente. Entra en el perfil para ver el teléfono y contactar directamente.');
              }
            });
        }
      }, ['Reservar online']));
    }

    return V.h('article', {
      class: 'mini-card',
      onmouseenter: function () { resaltarPin(p, true); },
      onmouseleave: function () { resaltarPin(p, false); },
      onfocusin: function () { resaltarPin(p, true); },
      onfocusout: function () { resaltarPin(p, false); }
    }, [
      V.h('a', { class: 'mini-card-img', href: perfilUrl, tabindex: '-1', 'aria-hidden': 'true', onclick: trackPerfil }, [
        V.h('img', {
          src: p.imagenes.portada || p.imagenes.logo || fallback, alt: '', loading: 'lazy',
          style: p.imagenes.portada && p.imagenes.enfoque ? ('object-position:' + p.imagenes.enfoque) : null,
          onerror: function (e) { if (e.target.src !== fallback) e.target.src = fallback; }
        }, [])
      ]),
      V.h('div', { class: 'mini-card-body' }, [
        V.h('h3', {}, [V.h('a', { href: perfilUrl, onclick: trackPerfil }, [p.nombre])]),
        V.h('p', { class: 'mini-card-meta' }, [(categoria ? categoria.nombre : '') + ' · ' + p.ciudad]),
        extra.length ? V.h('p', { class: 'mini-card-extra' }, extra) : null
      ]),
      V.h('div', { class: 'mini-card-actions' }, acciones)
    ]);
  }

  function renderMapaPopup(p, rating) {
    var perfilUrl = '/encuentra-tu-servicio/' + encodeURIComponent(p.slug) + '/';
    var categoria = categoriasBySlug[p.categoriaSlug];
    return V.h('div', { class: 'map-popup' }, [
      V.h('h4', {}, [p.nombre]),
      V.h('p', { class: 'map-popup-meta' }, [(categoria ? categoria.nombre : '') + ' · ' + p.ciudad]),
      V.esAfiliado(p) ? V.h('p', { class: 'map-popup-rating' }, [
        rating.stars ? V.h('span', { class: 'stars' }, [rating.stars]) : null,
        rating.text
      ]) : null,
      V.h('a', { class: 'btn btn-gold', href: perfilUrl }, ['Ver perfil'])
    ]);
  }

  function renderDestacados() {
    var destacados = DATA.profesionales.filter(function (p) { return p.activo && p.destacado; });
    if (!destacados.length) { els.destacadosSection.hidden = true; return; }
    els.destacadosGrid.innerHTML = '';
    destacados.forEach(function (p) { els.destacadosGrid.appendChild(renderCard(p)); });
  }

  // ── Renderizado de tarjeta (sin innerHTML con datos externos) ───────
  function renderCard(p) {
    var categoria = categoriasBySlug[p.categoriaSlug];
    var servicio = cheapestServicio(p) || p.servicios[0] || null;
    var rating = V.formatRating(p.valoracion);
    var perfilUrl = '/encuentra-tu-servicio/' + encodeURIComponent(p.slug) + '/';

    var badges = [];
    if (p.destacado) badges.push(V.h('span', { class: 'badge badge-destacado' }, ['★ Destacado']));
    if (p.esDemo) badges.push(V.h('span', { class: 'badge badge-demo' }, ['Demo']));

    // Todas las tarjetas recortan la imagen igual (misma caja, mismo encuadre) para
    // que el grid de resultados se vea simétrico, sea cual sea la proporción de la foto.
    var mediaImg = V.h('img', {
      src: p.imagenes.portada || V.avatarDataUri(p.nombre, { variant: 'cover', size: 400 }),
      alt: '', loading: 'lazy',
      style: p.imagenes.enfoque ? ('object-position:' + p.imagenes.enfoque) : null,
      onerror: function (e) { e.target.src = V.avatarDataUri(p.nombre, { variant: 'cover', size: 400 }); }
    }, []);
    var media = V.h('a', {
      class: 'prof-card-media',
      href: perfilUrl, 'aria-label': 'Ver perfil de ' + p.nombre
    }, [
      mediaImg,
      V.h('div', { class: 'prof-badges' }, badges)
    ]);

    var logoImg = V.h('img', {
      class: 'prof-logo',
      src: p.imagenes.logo || V.avatarDataUri(p.nombre, { size: 80 }),
      alt: '', loading: 'lazy'
    }, []);
    V.withImageFallback(logoImg, p.nombre, 'logo');

    var head = V.h('div', { class: 'prof-card-head' }, [
      logoImg,
      V.h('div', {}, [
        V.h('h3', {}, [V.h('a', { href: perfilUrl }, [p.nombre])]),
        V.h('p', { class: 'prof-cat' }, [(categoria ? categoria.nombre : '') + ' · ' + p.ciudad])
      ])
    ]);

    var afiliado = V.esAfiliado(p);
    var body = [head];
    if (afiliado && p.verificado) body.push(V.h('p', { class: 'prof-verificado' }, ['✓ Verificado']));
    if (afiliado) {
      body.push(V.h('p', { class: 'prof-rating' }, [
        rating.stars ? V.h('span', { class: 'stars' }, [rating.stars]) : null,
        rating.text
      ]));
    } else {
      body.push(V.h('p', { class: 'prof-no-afiliado' }, ['Ficha con información pública']));
    }
    if (servicio) body.push(V.h('p', { class: 'prof-service' }, [servicio.nombre]));
    if (servicio && afiliado) body.push(V.h('p', { class: 'prof-price' }, [V.formatPrice(servicio.precioDesde) || 'Precio a consultar']));

    var tieneReservaOnline = afiliado && !!(p.reserva && p.reserva.habilitada);
    var telHref = !afiliado ? V.safeTelHref(p.contacto && p.contacto.telefono) : null;
    var btnReservar = !afiliado
      ? (telHref
          ? V.h('a', {
              class: 'btn btn-gold', href: telHref,
              onclick: function () { V.track('click_phone', { professionalId: p.id }); }
            }, ['Llamar para reservar'])
          : null)
      : tieneReservaOnline
      ? V.h('button', {
          type: 'button', class: 'btn btn-gold',
          onclick: function () {
            window.VelsyBooking.iniciarReserva({ professionalId: p.id, serviceId: servicio ? servicio.tratamientoSlug : null }, p)
              .then(function (r) {
                if (r.status === 'not_available') {
                  V.toast('Reserva online próximamente. Entra en el perfil para ver el teléfono y contactar directamente.');
                }
              });
          }
        }, ['Reservar'])
      : V.h('span', { class: 'perfil-gratuito-label' }, ['Perfil gratuito']);

    var btnVerPerfil = V.h('a', {
      class: 'btn btn-ghost', href: perfilUrl,
      onclick: function () { V.track('view_professional', { professionalId: p.id, slug: p.slug }); }
    }, ['Ver perfil']);

    body.push(V.h('div', { class: 'prof-cta-row' }, [btnVerPerfil, btnReservar]));

    return V.h('article', { class: 'prof-card' }, [media, V.h('div', { class: 'prof-card-body' }, body)]);
  }

  function show(el) { el.hidden = false; }
  function hide() { Array.prototype.forEach.call(arguments, function (el) { el.hidden = true; }); }
})();
