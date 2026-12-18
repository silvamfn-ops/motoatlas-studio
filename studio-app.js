// ==========================================================================
// MotoAtlas Studio — Controlador de Estado, Split-View & Mapa
// ==========================================================================

const stagesData = [
  {
    id: 1,
    day: "Dia 1",
    title: "Rinchoa → Córdoba",
    distance: 518.4,
    duration: "5h 20m",
    color: "#2563eb",
    notes: "Saída cedo pela Ponte Vasco da Gama. Paragem técnica em Zafra antes de entrar na Serra Morena.",
    waypoints: ["Rinchoa (Partida)", "Évora (Café)", "Zafra (Almoço)", "Córdoba (Hotel)"],
    coords: [
      [38.785, -9.335],
      [38.571, -7.909],
      [38.426, -6.416],
      [37.888, -4.779]
    ]
  },
  {
    id: 2,
    day: "Dia 2",
    title: "Córdoba → Granada",
    distance: 215.0,
    duration: "2h 45m",
    color: "#059669",
    notes: "Estradas nacionais pelas oliveiras de Jaén até aos miradouros de Granada.",
    waypoints: ["Córdoba", "Baena", "Alcalá la Real", "Granada"],
    coords: [
      [37.888, -4.779],
      [37.615, -4.326],
      [37.462, -3.928],
      [37.177, -3.598]
    ]
  },
  {
    id: 3,
    day: "Dia 3",
    title: "Granada → Málaga (Alpujarras)",
    distance: 192.6,
    duration: "3h 15m",
    color: "#d97706",
    notes: "Percurso técnico de montanha pelas Alpujarras e descida para a costa.",
    waypoints: ["Granada", "Lanjarón", "Órgiva", "Málaga"],
    coords: [
      [37.177, -3.598],
      [36.918, -3.481],
      [36.900, -3.424],
      [36.721, -4.421]
    ]
  }
];

let activeStageId = null;
let focusOnlyActive = false;
let map;
let stageLayers = {};

// Inicialização do Mapa Leaflet
function initMap() {
  map = L.map("map").setView([37.8, -6.5], 7);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap contributors"
  }).addTo(map);

  renderMapRoutes();
}

function renderMapRoutes() {
  Object.values(stageLayers).forEach(layer => map.removeLayer(layer));
  stageLayers = {};

  const bounds = [];

  stagesData.forEach(stage => {
    const isDimmed = activeStageId !== null && stage.id !== activeStageId;
    if (focusOnlyActive && isDimmed) return;

    const polyline = L.polyline(stage.coords, {
      color: stage.color,
      weight: stage.id === activeStageId ? 6 : 4,
      opacity: isDimmed ? 0.3 : 0.9
    }).addTo(map);

    polyline.on("click", () => openStageEditor(stage.id));
    stageLayers[stage.id] = polyline;
    bounds.push(...stage.coords);
  });

  if (bounds.length > 0) {
    map.fitBounds(bounds, { padding: [30, 30] });
  }
}

// Renderizar Lista Geral de Etapas (Modo Panorama)
function renderStageList() {
  const container = document.getElementById("stage-list-container");
  document.getElementById("stage-count").textContent = stagesData.length;
  container.innerHTML = "";

  stagesData.forEach(stage => {
    const card = document.createElement("article");
    card.className = "stage-card";
    card.style.setProperty("--stage-color", stage.color);
    card.innerHTML = `
      <div class="stage-card-top">
        <span class="stage-day-tag">${stage.day}</span>
        <span class="stage-metrics">${stage.distance} km • ${stage.duration}</span>
      </div>
      <div class="stage-card-title">${stage.title}</div>
      <p class="stage-card-desc">${stage.notes}</p>
    `;
    card.addEventListener("click", () => openStageEditor(stage.id));
    container.appendChild(card);
  });
}

// Abrir Editor para uma Etapa Específica
function openStageEditor(stageId) {
  activeStageId = stageId;
  const stage = stagesData.find(s => s.id === stageId);
  if (!stage) return;

  document.getElementById("view-stage-list").classList.add("hidden");
  document.getElementById("view-stage-editor").classList.remove("hidden");

  document.getElementById("editor-stage-heading").textContent = `Editar — ${stage.day}`;
  document.getElementById("input-stage-title").value = stage.title;
  document.getElementById("input-stage-dist").value = stage.distance;
  document.getElementById("input-stage-time").value = stage.duration;
  document.getElementById("input-stage-notes").value = stage.notes;

  // Mostrar alerta de autonomia se > 300km
  const alertBox = document.getElementById("autonomy-alert");
  alertBox.style.display = stage.distance > 300 ? "block" : "none";

  // Waypoints
  const wpList = document.getElementById("editor-waypoints-list");
  wpList.innerHTML = stage.waypoints
    .map((wp, idx) => `<li class="wp-item"><span>${idx + 1}. ${wp}</span></li>`)
    .join("");

  // Preencher Gaveta Retrátil com as restantes etapas
  renderOtherStagesDrawer(stageId);

  // Ativar controlo de filtro no mapa
  const btnFocus = document.getElementById("btn-filter-active");
  btnFocus.disabled = false;

  renderMapRoutes();
}

// Preencher a Aba Retrátil de Outras Etapas
function renderOtherStagesDrawer(currentId) {
  const others = stagesData.filter(s => s.id !== currentId);
  document.getElementById("other-stages-count").textContent = others.length;

  const list = document.getElementById("drawer-other-stages-list");
  list.innerHTML = "";

  others.forEach(stage => {
    const item = document.createElement("div");
    item.className = "mini-stage-item";
    item.style.setProperty("--stage-color", stage.color);
    item.innerHTML = `
      <span><strong>${stage.day}:</strong> ${stage.title}</span>
      <span class="stage-metrics">${stage.distance} km</span>
    `;
    item.addEventListener("click", () => openStageEditor(stage.id));
    list.appendChild(item);
  });
}

// Fechar Editor e Voltar à Lista
function closeStageEditor() {
  activeStageId = null;
  focusOnlyActive = false;
  document.getElementById("view-stage-editor").classList.add("hidden");
  document.getElementById("view-stage-list").classList.remove("hidden");

  const btnFocus = document.getElementById("btn-filter-active");
  btnFocus.disabled = true;
  btnFocus.classList.remove("active");
  document.getElementById("btn-filter-all").classList.add("active");

  renderStageList();
  renderMapRoutes();
}

// Eventos de Interface
document.addEventListener("DOMContentLoaded", () => {
  initMap();
  renderStageList();

  document.getElementById("btn-close-editor").addEventListener("click", closeStageEditor);

  document.getElementById("btn-save-stage").addEventListener("click", () => {
    const stage = stagesData.find(s => s.id === activeStageId);
    if (stage) {
      stage.title = document.getElementById("input-stage-title").value;
      stage.distance = parseFloat(document.getElementById("input-stage-dist").value) || stage.distance;
      stage.duration = document.getElementById("input-stage-time").value;
      stage.notes = document.getElementById("input-stage-notes").value;
    }
    closeStageEditor();
  });

  // Alternar Gaveta Retrátil (Accordion)
  const drawer = document.getElementById("other-stages-drawer");
  const toggleBtn = document.getElementById("btn-toggle-drawer");
  toggleBtn.addEventListener("click", () => {
    const isCollapsed = drawer.classList.toggle("collapsed");
    toggleBtn.setAttribute("aria-expanded", String(!isCollapsed));
  });

  // Filtros do Mapa
  document.getElementById("btn-filter-all").addEventListener("click", (e) => {
    focusOnlyActive = false;
    e.target.classList.add("active");
    document.getElementById("btn-filter-active").classList.remove("active");
    renderMapRoutes();
  });

  document.getElementById("btn-filter-active").addEventListener("click", (e) => {
    if (activeStageId === null) return;
    focusOnlyActive = true;
    e.target.classList.add("active");
    document.getElementById("btn-filter-all").classList.remove("active");
    renderMapRoutes();
  });

  document.getElementById("btn-fit-bounds").addEventListener("click", renderMapRoutes);
});
