// ===== HUD Navigatore - logica applicazione =====
// Geocoding: Photon (basato su OpenStreetMap, gratuito, nessuna API key)
// Routing: OSRM demo server (gratuito, nessuna API key)
// NB: i server pubblici gratuiti hanno limiti d'uso. Per un uso intensivo
//     o commerciale valuta una chiave Google Maps / Mapbox a pagamento
//     da inserire al posto degli endpoint sottostanti.

const GEOCODE_URL = "https://photon.komoot.io/api/?limit=5&q=";
const ROUTE_URL = "https://router.project-osrm.org/route/v1/driving/";

const destInput = document.getElementById('destInput');
const suggestionsBox = document.getElementById('suggestions');
const startBtn = document.getElementById('startBtn');
const statusEl = document.getElementById('status');
const setupScreen = document.getElementById('setup');
const hudScreen = document.getElementById('hud');
const controls = document.getElementById('controls');
const speedVal = document.getElementById('speedVal');
const distanceVal = document.getElementById('distanceVal');
const instructionVal = document.getElementById('instructionVal');
const roadVal = document.getElementById('roadVal');
const arrowIcon = document.getElementById('arrowIcon');
const directionBox = document.getElementById('directionBox');
const mirrorBtn = document.getElementById('mirrorBtn');
const stopBtn = document.getElementById('stopBtn');

let selectedDest = null; // {lat, lon, label}
let routeSteps = [];     // lista dei maneuver OSRM
let currentStepIndex = 0;
let watchId = null;
let suggestTimer = null;
let userLat = null, userLon = null;

// Prende subito la posizione dell'utente per dare priorità ai risultati vicini
navigator.geolocation.getCurrentPosition((pos) => {
  userLat = pos.coords.latitude;
  userLon = pos.coords.longitude;
}, () => {}, { enableHighAccuracy: false, timeout: 10000 });

// ---------- Geocoding con suggerimenti ----------
destInput.addEventListener('input', () => {
  selectedDest = null;
  clearTimeout(suggestTimer);
  const q = destInput.value.trim();
  if (q.length < 3) { suggestionsBox.innerHTML = ''; return; }
  suggestTimer = setTimeout(() => fetchSuggestions(q), 400);
});

async function fetchSuggestions(q) {
  try {
    let url = GEOCODE_URL + encodeURIComponent(q);
    if (userLat !== null) url += `&lat=${userLat}&lon=${userLon}&zoom=14`;
    const res = await fetch(url);
    const data = await res.json();
    suggestionsBox.innerHTML = '';
    (data.features || []).forEach(f => {
      const p = f.properties;
      const label = [p.name, p.street, p.city, p.country].filter(Boolean).join(', ');
      const div = document.createElement('div');
      div.className = 'sugg';
      div.textContent = label;
      div.onclick = () => {
        selectedDest = { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], label };
        destInput.value = label;
        suggestionsBox.innerHTML = '';
      };
      suggestionsBox.appendChild(div);
    });
  } catch (e) {
    console.error(e);
  }
}

// ---------- Avvio navigazione ----------
startBtn.addEventListener('click', async () => {
  if (!selectedDest) {
    statusEl.textContent = 'Seleziona una destinazione dall\'elenco qui sopra prima di avviare.';
    if (!suggestionsBox.innerHTML) {
      // nessun suggerimento visibile: prova a generarli ora
      const q = destInput.value.trim();
      if (q.length >= 3) fetchSuggestions(q);
    }
    return;
  }

  statusEl.textContent = 'Attivazione GPS…';
  startBtn.disabled = true;

  navigator.geolocation.getCurrentPosition(async (pos) => {
    await calculateRoute(pos.coords.latitude, pos.coords.longitude);
  }, (err) => {
    statusEl.textContent = 'Posizione non disponibile: ' + err.message;
    startBtn.disabled = false;
  }, { enableHighAccuracy: true, timeout: 15000 });
});

async function calculateRoute(lat, lon) {
  statusEl.textContent = 'Calcolo del percorso…';
  try {
    const url = `${ROUTE_URL}${lon},${lat};${selectedDest.lon},${selectedDest.lat}?steps=true&overview=false&annotations=false&geometries=geojson&language=it`;
    const res = await fetch(url);
    const data = await res.json();
    if (data.code !== 'Ok' || !data.routes || !data.routes.length) {
      const motivi = {
        'NoRoute': 'Nessuna strada trovata tra i due punti (destinazione irraggiungibile in auto).',
        'NoSegment': 'Uno dei due punti non è vicino a una strada percorribile.',
        'InvalidQuery': 'Coordinate non valide.'
      };
      statusEl.textContent = motivi[data.code] || `Impossibile calcolare il percorso (${data.code || 'errore sconosciuto'}).`;
      startBtn.disabled = false;
      return;
    }
    routeSteps = data.routes[0].legs[0].steps;
    currentStepIndex = 0;
    enterHudMode();
    startTracking();
  } catch (e) {
    statusEl.textContent = 'Errore nel calcolo del percorso.';
    startBtn.disabled = false;
  }
}

// ---------- Modalità HUD ----------
function enterHudMode() {
  setupScreen.style.display = 'none';
  hudScreen.style.display = 'flex';
  controls.classList.remove('hidden');
  document.documentElement.requestFullscreen?.().catch(() => {});
}

function exitHudMode() {
  setupScreen.style.display = 'flex';
  hudScreen.style.display = 'none';
  controls.classList.add('hidden');
  startBtn.disabled = false;
  statusEl.textContent = '';
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  if (document.fullscreenElement) document.exitFullscreen?.();
}

stopBtn.addEventListener('click', exitHudMode);

mirrorBtn.addEventListener('click', () => {
  hudScreen.classList.toggle('mirrored');
});

// ---------- Tracciamento GPS ----------
function startTracking() {
  watchId = navigator.geolocation.watchPosition(onPosition, (err) => {
    console.error(err);
  }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 10000 });
}

function onPosition(pos) {
  const { latitude, longitude, speed } = pos.coords;

  // Velocità: usa quella del GPS se disponibile (m/s -> km/h), altrimenti 0
  const kmh = (speed !== null && speed >= 0) ? Math.round(speed * 3.6) : 0;
  speedVal.textContent = kmh;

  updateCurrentStep(latitude, longitude);
}

function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat/2)**2 + Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLon/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

function updateCurrentStep(lat, lon) {
  if (!routeSteps.length) return;

  if (currentStepIndex >= routeSteps.length) {
    showArrived();
    return;
  }

  const step = routeSteps[currentStepIndex];
  const maneuverLoc = step.maneuver.location; // [lon, lat]
  const distToManeuver = haversine(lat, lon, maneuverLoc[1], maneuverLoc[0]);

  // Se siamo molto vicini alla manovra, passa allo step successivo
  if (distToManeuver < 25 && currentStepIndex < routeSteps.length - 1) {
    currentStepIndex++;
    renderStep(routeSteps[currentStepIndex], null);
    return;
  }
  if (distToManeuver < 25 && currentStepIndex === routeSteps.length - 1) {
    showArrived();
    return;
  }

  renderStep(step, distToManeuver);
}

function renderStep(step, distOverride) {
  const dist = distOverride !== null ? distOverride : step.distance;
  distanceVal.textContent = formatDistance(dist);
  instructionVal.textContent = buildInstructionText(step);
  roadVal.textContent = step.name ? step.name : '';
  setArrow(step.maneuver.type, step.maneuver.modifier);
  directionBox.style.display = 'flex';
}

function showArrived() {
  directionBox.innerHTML = '<div class="arrived">🏁 Sei arrivato a destinazione</div>';
}

function formatDistance(m) {
  if (m < 1000) return Math.round(m / 10) * 10 + ' m';
  return (m / 1000).toFixed(1).replace('.', ',') + ' km';
}

function buildInstructionText(step) {
  const m = step.maneuver;
  const map = {
    'turn-left': 'Svolta a sinistra',
    'turn-right': 'Svolta a destra',
    'turn-straight': 'Prosegui dritto',
    'turn-slight left': 'Tieni la sinistra',
    'turn-slight right': 'Tieni la destra',
    'turn-sharp left': 'Svolta decisa a sinistra',
    'turn-sharp right': 'Svolta decisa a destra',
    'turn-uturn': 'Inverti il senso di marcia',
    'new name': 'Prosegui dritto',
    'depart': 'Parti e prosegui dritto',
    'arrive': 'Sei arrivato a destinazione',
    'roundabout': 'Entra nella rotonda',
    'rotary': 'Entra nella rotonda',
    'merge': 'Immettiti',
    'fork': 'Tieni la direzione indicata',
    'end of road': 'Fine strada, svolta'
  };
  const key = m.modifier ? `${m.type}-${m.modifier}` : m.type;
  return map[key] || map[m.type] || 'Prosegui dritto';
}

function setArrow(type, modifier) {
  // frecce SVG semplici in base al tipo di manovra
  const arrows = {
    straight: 'M12 19V5 M5 12l7-7 7 7',
    left: 'M19 12H5 M12 5l-7 7 7 7',
    right: 'M5 12h14 M12 5l7 7-7 7',
    slightLeft: 'M12 19V9 M6 13l6-6 4 4',
    slightRight: 'M12 19V9 M18 13l-6-6-4 4',
    uturn: 'M7 10V7a5 5 0 0 1 10 0v6a3 3 0 0 1-3 3H9 M9 13l-3 3 3 3'
  };
  let path = arrows.straight;
  if (type === 'turn' || type === 'end of road' || type === 'fork') {
    if (modifier === 'left') path = arrows.left;
    else if (modifier === 'right') path = arrows.right;
    else if (modifier === 'slight left') path = arrows.slightLeft;
    else if (modifier === 'slight right') path = arrows.slightRight;
    else if (modifier === 'sharp left') path = arrows.left;
    else if (modifier === 'sharp right') path = arrows.right;
    else if (modifier === 'uturn') path = arrows.uturn;
  } else if (type === 'roundabout' || type === 'rotary') {
    path = arrows.right;
  }
  const paths = path.split(' M').map((p, i) => i === 0 ? p : 'M' + p);
  arrowIcon.innerHTML = paths.map(p => `<path d="${p}"/>`).join('');
}

// ---------- Service worker (funzionamento offline della shell) ----------
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}
