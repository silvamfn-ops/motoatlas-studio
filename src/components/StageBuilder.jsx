import React, { useState, useEffect, useRef } from 'react';
import L from 'leaflet';
import JSZip from 'jszip';
import { getSupabaseClient } from '../lib/supabase';
import {
  formatMinutesToHoursAndMinutes,
  computeDurationMinutes,
  recalculateStageTimeline,
  detectTimezoneOffsetMinutes,
  resolveWaypointTimezoneOffset,
} from '../utils/timelineUtils';

const DEFAULT_WAYPOINT_CATEGORIES = {
  moto_parking: { label: 'Estacionamento / Visita a Pé', shortLabel: 'Estac. / A Pé', color: '#059669', icon: '🅿️', isCustom: false },
  fuel: { label: 'Combustível', shortLabel: 'Combustível', color: '#2B5B84', icon: '⛽', isCustom: false },
  restaurant: { label: 'Restaurante / Almoço', shortLabel: 'Restaurante', color: '#d97706', icon: '🍽️', isCustom: false },
  coffee_stop: { label: 'Paragem / Café', shortLabel: 'Café', color: '#0d9488', icon: '☕', isCustom: false },
  toll: { label: 'Portagem / Scut', shortLabel: 'Portagem', color: '#b45309', icon: '🛣️', isCustom: false },
  workshop: { label: 'Oficina / Pneus', shortLabel: 'Oficina', color: '#991b1b', icon: '🔧', isCustom: false },
  hotel: { label: 'Hotel / Pernoita', shortLabel: 'Hotel', color: '#6d28d9', icon: '🏨', isCustom: false },
  viewpoint: { label: 'Miradouro', shortLabel: 'Miradouro', color: '#4f46e5', icon: '📷', isCustom: false },
  zbe_warning: { label: 'Alerta ZBE / Radar', shortLabel: 'Alerta ZBE', color: '#dc2626', icon: '⚠️', isCustom: false },
  meeting_point: { label: 'Encontro / Referência', shortLabel: 'Encontro', color: '#475569', icon: '📍', isCustom: false },
};

const QUICK_EMOJI_CHOICES = [
  '📍', '⛽', '🅿️', '🍽️', '☕', '🏨', '📷', '⚠️', '🛣️', '🔧',
  '🏛️', '🏰', '⛰️', '🌊', '🏖️', '🌉', '🛒', '🏥', '🚔', '📸',
  '🏁', '🧭', '🏕️', '🍷', '🥐', '🔋', '🚦', '🛂', '⛴️', '🌲',
];

const QUICK_COLOR_CHOICES = [
  '#2B5B84', '#059669', '#d97706', '#0d9488', '#7c3aed',
  '#dc2626', '#4f46e5', '#db2777', '#0284c7', '#475569',
];

const STORAGE_CATEGORIES_KEY = 'ma_custom_waypoint_categories_v1';

function loadWaypointCategories() {
  try {
    const raw = localStorage.getItem(STORAGE_CATEGORIES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
        return parsed;
      }
    }
  } catch (e) {}
  return { ...DEFAULT_WAYPOINT_CATEGORIES };
}

const WALK_STOP_TYPES = {
  parking_start: { label: 'Ponto de Partida / Estac.', icon: '🅿️', color: '#1E466E' },
  monument: { label: 'Monumento / Convento / Ficha', icon: '🏛️', color: '#7c3aed' },
  restaurant: { label: 'Restaurante / Almoço', icon: '🍽️', color: '#d97706' },
  viewpoint: { label: 'Praça / Miradouro / Passeio', icon: '📷', color: '#0284c7' },
  coffee: { label: 'Café / Esplanada / Tapas', icon: '☕', color: '#0d9488' },
  return_moto: { label: 'Regresso às Motas', icon: '🏍️', color: '#059669' },
};

function inferWalkStopTypeFromText(title = '', notes = '') {
  const txt = `${title} ${notes}`.toLowerCase();
  if (txt.includes('regresso às motas') || txt.includes('fim do roteiro')) return 'return_moto';
  if (txt.includes('ponto de partida') || txt.includes('estacionamento') || txt.includes('parque junto')) return 'parking_start';
  if (txt.includes('café') || txt.includes('esplanada') || txt.includes('tapas') || txt.includes('refresco')) return 'coffee';
  if (txt.includes('almoço') || txt.includes('jantar') || txt.includes('restaurante')) return 'restaurant';
  if (txt.includes('plaza') || txt.includes('praça') || txt.includes('miradouro') || txt.includes('passeio') || txt.includes('trajeto')) return 'viewpoint';
  return 'monument';
}

/**
 * Analisa texto colado de um Cronograma Detalhado a Pé (ex.: gerado por IA / Google Maps / PDF editorial)
 * e converte automaticamente em passos estruturados do Roteiro a Pé, incluindo introdução narrativa.
 */
function parseDetailedWalkItineraryText(rawText) {
  if (!rawText || typeof rawText !== 'string') return { stops: [], headerRange: null, introTitle: '', introText: '' };

  // 1. Normaliza quebras de PDF onde hora e minutos ficam em linhas separadas (ex.: "20\n00 O Guadalquivir")
  // ou onde horas vêm coladas em 4 dígitos sem dois pontos (ex.: "1930 Primeiros Passos")
  const rawLines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/clicar para abrir o painel lateral/i.test(l));

  const mergedLines = [];
  for (let i = 0; i < rawLines.length; i++) {
    const cur = rawLines[i];
    const nxt = rawLines[i + 1] || '';
    if (/^([01]?\d|2[0-3])$/.test(cur) && /^([0-5]\d)(\s+.*)?$/.test(nxt)) {
      const m = nxt.match(/^([0-5]\d)(\s+.*)?$/);
      const hh = cur.padStart(2, '0');
      const mm = m[1];
      const rest = (m[2] || '').trim();
      mergedLines.push(rest ? `${hh}:${mm} ${rest}` : `${hh}:${mm}`);
      i += 1;
      continue;
    }
    const compactMatch = cur.match(/^[-•*]?\s*([01]\d|2[0-3])([0-5]\d)\s+(.+)$/);
    if (compactMatch) {
      mergedLines.push(`${compactMatch[1]}:${compactMatch[2]} ${compactMatch[3].trim()}`);
      continue;
    }
    mergedLines.push(cur);
  }

  let headerRange = null;
  const headerMatch = rawText.match(/Cronograma\s+Detalhado\s*\((\d{1,2}:\d{2})\s*[–-]\s*(\d{1,2}:\d{2})\)/i);
  if (headerMatch) {
    headerRange = { start: headerMatch[1].padStart(5, '0'), end: headerMatch[2].padStart(5, '0') };
  }

  // Regex 1: "- 13:39 – 13:50 | Paragem 1: Convento de Santa Clara"
  const pipeStepRegex = /^[-•*]?\s*(\d{1,2}:\d{2})\s*[–-]\s*(\d{1,2}:\d{2})\s*\|\s*(.+)$/;
  // Regex 2 (Editorial): "21:00 - 22:30 Jantar e Descontração" ou "19:30 Primeiros Passos em Córdoba"
  const editorialStepRegex = /^[-•*]?\s*(\d{1,2}:\d{2})(?:\s*[–-]\s*(\d{1,2}:\d{2}))?\s+([^0-9\s].+)$/;

  function matchAnyStep(line) {
    const m1 = line.match(pipeStepRegex);
    if (m1) {
      return {
        startTime: m1[1].padStart(5, '0'),
        endTime: m1[2].padStart(5, '0'),
        rawTitle: m1[3].trim(),
        isEditorial: false,
      };
    }
    const m2 = line.match(editorialStepRegex);
    if (m2) {
      return {
        startTime: m2[1].padStart(5, '0'),
        endTime: m2[2] ? m2[2].padStart(5, '0') : '',
        rawTitle: m2[3].trim(),
        isEditorial: true,
      };
    }
    return null;
  }

  const parsedStops = [];
  const introBuffer = [];
  let pendingPlaceCard = null;
  let seenFirstStep = false;

  for (let i = 0; i < mergedLines.length; i++) {
    const line = mergedLines[i];
    if (/^Cronograma\s+Detalhado/i.test(line)) continue;

    const step = matchAnyStep(line);
    if (step) {
      seenFirstStep = true;
      const startTime = step.startTime;
      const endTime = step.endTime;
      let rawTitle = step.rawTitle.replace(/^Paragem\s*\d+\s*:\s*/i, '').trim();

      let subtitleTag = '';
      if (i + 1 < mergedLines.length) {
        const nextL = mergedLines[i + 1].replace(/^[-•*]\s*/, '').trim();
        if (nextL.startsWith('(') && !matchAnyStep(mergedLines[i + 1])) {
          subtitleTag = nextL.replace(/^\(/, '').replace(/\)$/, '').trim();
          i += 1;
        }
      }

      const detailLines = [];
      let visitDurationMins = endTime ? computeDurationMinutes(startTime, endTime) || 15 : 0;
      let walkNextLabel = '';
      let walkNextMins = 0;

      while (i + 1 < mergedLines.length) {
        const peek = mergedLines[i + 1];
        if (matchAnyStep(peek)) break;

        const isBullet = /^[-•*]/.test(peek);
        if (!isBullet && !step.isEditorial) {
          const afterPeek = mergedLines[i + 2] || '';
          const looksLikePlaceHeader =
            /stars rating/i.test(afterPeek) ||
            /^\d\.\d$/.test(afterPeek) ||
            /^[🏨📍⛪🏛️🍽️☕📷]/.test(afterPeek) ||
            (i + 2 < mergedLines.length && Boolean(matchAnyStep(mergedLines[i + 3] || '')));
          if (looksLikePlaceHeader) break;
        }

        // Ignora bullets isolados "•" que resultam da cópia de PDFs
        if (/^[•*-]$/.test(peek)) {
          i += 1;
          continue;
        }

        const cleanDetail = peek.replace(/^[-•*]\s*/, '').trim();
        if (cleanDetail) {
          const durMatch = cleanDetail.match(/(?:Visita|Pausa)\s*\((\d+)\s*min\)/i);
          if (durMatch) {
            visitDurationMins = Math.max(1, parseInt(durMatch[1], 10));
          }

          if (/^Partida/i.test(cleanDetail)) {
            const walkMatch = cleanDetail.match(/\(([^)]*(?:metros|minuto|pé|passo)[^)]*)\)/i);
            if (walkMatch) {
              walkNextLabel = walkMatch[1].trim();
              const wm = walkMatch[1].match(/(\d+)\s*min/i);
              if (wm) walkNextMins = parseInt(wm[1], 10);
            }
          }

          detailLines.push(cleanDetail);
        }
        i += 1;
      }

      const fullTitle = subtitleTag ? `${rawTitle} (${subtitleTag})` : rawTitle;
      const notesJoined = detailLines.join('\n');
      const inferredType = inferWalkStopTypeFromText(fullTitle, notesJoined);

      parsedStops.push({
        id: crypto.randomUUID(),
        time: startTime,
        end_time: endTime,
        duration_minutes: visitDurationMins,
        walk_to_next_label: walkNextLabel,
        walk_to_next_minutes: walkNextMins,
        type: inferredType,
        title: fullTitle,
        place_badge: pendingPlaceCard ? pendingPlaceCard.badge : '',
        poi_id: '',
        reservation_ref: walkNextLabel ? `🚶 ${walkNextLabel}` : '',
        notes: notesJoined,
        latitude: null,
        longitude: null,
      });

      pendingPlaceCard = null;
    } else if (!seenFirstStep) {
      // Texto introdutório antes do primeiro bloco horário (ex.: "FINAL DE DIA EM CÓRDOBA...")
      introBuffer.push(line.replace(/^[-•*]\s*/, ''));
    } else if (!/^[-•*]/.test(line)) {
      if (!pendingPlaceCard) {
        pendingPlaceCard = { name: line, rating: '', category: '', hours: '', badge: '' };
      } else if (/stars rating/i.test(line) || /^\d\.\d$/.test(line)) {
        const rMatch = line.match(/(\d\.\d)/);
        if (rMatch) pendingPlaceCard.rating = `${rMatch[1]} ★`;
      } else if (/Open|Closed|Opens|Closes/i.test(line)) {
        pendingPlaceCard.hours = line;
      } else if (!pendingPlaceCard.category) {
        pendingPlaceCard.category = line;
      }
      const parts = [pendingPlaceCard.rating, pendingPlaceCard.category, pendingPlaceCard.hours].filter(Boolean);
      pendingPlaceCard.badge = parts.join(' · ');
    }
  }

  // Infere automaticamente end_time e duration_minutes quando um bloco editorial só indicou a hora de início
  for (let idx = 0; idx < parsedStops.length; idx++) {
    const cur = parsedStops[idx];
    const nxt = parsedStops[idx + 1];
    if (!cur.end_time && nxt && nxt.time) {
      cur.end_time = nxt.time;
      const span = computeDurationMinutes(cur.time, nxt.time);
      if (span !== null && span > 0) cur.duration_minutes = span;
    } else if (!cur.end_time && cur.duration_minutes > 0) {
      const [sh, sm] = cur.time.split(':').map(Number);
      if (!isNaN(sh) && !isNaN(sm)) {
        const tot = (sh * 60 + sm + cur.duration_minutes) % 1440;
        cur.end_time = `${Math.floor(tot / 60).toString().padStart(2, '0')}:${(tot % 60).toString().padStart(2, '0')}`;
      }
    }
  }

  const introTitle = introBuffer.length > 0 ? introBuffer[0] : '';
  const introText = introBuffer.join(' ');

  return { stops: parsedStops, headerRange, introTitle, introText };
}

const MULTI_STAGE_PALETTE = [
  '#1E466E',
  '#059669',
  '#D97706',
  '#7C3AED',
  '#DC2626',
  '#0284C7',
  '#DB2777',
  '#4F46E5',
  '#0D9488',
  '#EA580C',
];

function haversineKm([lat1, lon1], [lat2, lon2]) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function computeTotalRouteKm(coords) {
  if (!Array.isArray(coords) || coords.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    total += haversineKm(coords[i - 1], coords[i]);
  }
  return Math.round(total * 10) / 10;
}

function computeKmFromStart(coords, lat, lon) {
  if (!Array.isArray(coords) || coords.length === 0) return 0;

  let minDist = Infinity;
  let closestIdx = 0;
  coords.forEach((pt, idx) => {
    const d = haversineKm(pt, [lat, lon]);
    if (d < minDist) {
      minDist = d;
      closestIdx = idx;
    }
  });

  let kmFromStart = 0;
  for (let i = 1; i <= closestIdx; i++) {
    kmFromStart += haversineKm(coords[i - 1], coords[i]);
  }
  return Math.round(kmFromStart * 10) / 10;
}



function parseKmlString(kmlText) {
  const xml = new DOMParser().parseFromString(kmlText, 'text/xml');
  const coordsNodes = Array.from(xml.querySelectorAll('LineString coordinates'));
  const routePoints = [];

  coordsNodes.forEach((node) => {
    const pairs = node.textContent.trim().split(/\s+/);
    pairs.forEach((pair) => {
      const parts = pair.split(',');
      if (parts.length >= 2) {
        const lon = parseFloat(parts[0]);
        const lat = parseFloat(parts[1]);
        if (!isNaN(lat) && !isNaN(lon)) {
          routePoints.push([lat, lon]);
        }
      }
    });
  });

  const placemarks = Array.from(xml.querySelectorAll('Placemark'));
  const extractedPins = [];
  placemarks.forEach((pm) => {
    const pointNode = pm.querySelector('Point coordinates');
    if (pointNode) {
      const name = pm.querySelector('name')?.textContent?.trim() || 'Ponto KMZ';
      const desc = pm.querySelector('description')?.textContent?.trim() || '';
      const parts = pointNode.textContent.trim().split(',');
      if (parts.length >= 2) {
        const lon = parseFloat(parts[0]);
        const lat = parseFloat(parts[1]);
        if (!isNaN(lat) && !isNaN(lon)) {
          extractedPins.push({
            name,
            notes: desc.replace(/<[^>]*>?/gm, '').slice(0, 120),
            latitude: lat,
            longitude: lon,
          });
        }
      }
    }
  });

  return { routePoints, extractedPins };
}

export default function StageBuilder({
  tripId,
  tripTitle = '',
  summaryLevel = 'detailed',
  riderProfile = null,
  idealRefuelKm = 230,
  totalBikeRangeKm = 290,
  onOpenGarage = null,
  onDataChanged,
}) {
  const supabase = getSupabaseClient();
  const mapRef = useRef(null);
  const mapInstance = useRef(null);
  const layerGroup = useRef(null);
  const markersByIdRef = useRef({});
  const wpItemRefs = useRef({});
  const skipFitBoundsOnceRef = useRef(false);

  const [waypointCategories, setWaypointCategories] = useState(() => loadWaypointCategories());
  const waypointCategoriesRef = useRef(waypointCategories);

  const [isMarkerBarExpanded, setIsMarkerBarExpanded] = useState(false);
  const [showCategoryManager, setShowCategoryManager] = useState(false);
  const [newCatForm, setNewCatForm] = useState({
    label: '',
    icon: '📍',
    color: '#2B5B84',
  });

  const [activeTool, setActiveTool] = useState(() => {
    const cats = loadWaypointCategories();
    return Object.keys(cats)[0] || 'moto_parking';
  });
  const activeToolRef = useRef(activeTool);

  // Tracado ativo (pode conter desvios OSRM) + Tracado base original persistido na BD
  const [routeCoords, setRouteCoords] = useState([]);
  const routeCoordsRef = useRef([]);
  const [baseRouteCoords, setBaseRouteCoords] = useState([]);

  // Pilha de snapshots para o botao "Desfazer alteracao de rota"
  const [routeHistory, setRouteHistory] = useState([]);

  const [waypoints, setWaypoints] = useState([]);
  const [selectedWaypointId, setSelectedWaypointId] = useState(null);
  const selectedWaypointIdRef = useRef(null);

  const [mapClickTarget, setMapClickTarget] = useState('moto');
  const mapClickTargetRef = useRef('moto');

  const [recalculatingRoute, setRecalculatingRoute] = useState(false);
  const [autoRecalcOnToggle, setAutoRecalcOnToggle] = useState(true);
  const autoRecalcOnToggleRef = useRef(true);
  const recalcFnRef = useRef(null);

  function isDefaultMandatoryStopType(wpType) {
    // Pontos puramente informativos (radar/ZBE ou portagem) ficam apenas como marcador;
    // paragens reais (estacionamento motas, combustível, restaurante, hotel, oficina, café, miradouro, ponto de encontro)
    // são automaticamente passagem obrigatória na rota.
    return wpType !== 'zbe_warning' && wpType !== 'toll';
  }
  const [routePreference, setRoutePreference] = useState('fastest');
  const routeHoverHandleRef = useRef(null);
  const isDraggingRouteHandleRef = useRef(false);

  const [tripPois, setTripPois] = useState([]);
  const [savedStages, setSavedStages] = useState([]);
  const [editingStageId, setEditingStageId] = useState(null);
  const [previewStage, setPreviewStage] = useState(null);
  const [previewWaypoints, setPreviewWaypoints] = useState([]);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadingEdit, setLoadingEdit] = useState(false);
  const [printingStageId, setPrintingStageId] = useState(null);
  const [statusMsg, setStatusMsg] = useState(null);

  const [mapViewMode, setMapViewMode] = useState('all');
  const [isFormDrawerOpen, setIsFormDrawerOpen] = useState(false);
  const [isMapDetached, setIsMapDetached] = useState(false);
  const [hasSecondMonitor, setHasSecondMonitor] = useState(() => {
    try {
      return typeof window !== 'undefined' && Boolean(window.screen && window.screen.isExtended);
    } catch (e) {
      return false;
    }
  });
  const detachedWinRef = useRef(null);
  const mapChannelRef = useRef(null);
  const [showBuilderCard, setShowBuilderCard] = useState(true);
  const [showStageDetailsSection, setShowStageDetailsSection] = useState(true);
  const [showStageIntroQuickBox, setShowStageIntroQuickBox] = useState(false);
  const [showSavedListCard, setShowSavedListCard] = useState(true);
  const stageCoverInputRef = useRef(null);
  const [searchingStageCover, setSearchingStageCover] = useState(false);
  const [stageCoverError, setStageCoverError] = useState(false);
  const [stageDepartureTime, setStageDepartureTime] = useState('08:30');
  const [legDurationsMinutes, setLegDurationsMinutes] = useState(null);
  const [routeAnnotations, setRouteAnnotations] = useState(null);

  // Pesquisa de locais / monumentos / moradas no mapa (Nominatim)
  const [mapSearchQuery, setMapSearchQuery] = useState('');
  const [mapSearchResults, setMapSearchResults] = useState([]);
  const [mapSearching, setMapSearching] = useState(false);
  const [mapSearchError, setMapSearchError] = useState('');
  const [searchPreviewPin, setSearchPreviewPin] = useState(null);
  const [nearbyFuelStations, setNearbyFuelStations] = useState([]);
  const [searchingFuelStations, setSearchingFuelStations] = useState(false);
  const [fuelSearchError, setFuelSearchError] = useState('');
  const [acknowledgedFuelKey, setAcknowledgedFuelKey] = useState('');

  // Drag-and-drop para reordenar passos do Roteiro a Pé pelo talão numérico
  const [draggedWalkStopIdx, setDraggedWalkStopIdx] = useState(null);
  const [dragOverWalkStopIdx, setDragOverWalkStopIdx] = useState(null);
  const [showWalkImportBox, setShowWalkImportBox] = useState(false);
  const [walkImportRawText, setWalkImportRawText] = useState('');
  const [walkImportAlignToArrival, setWalkImportAlignToArrival] = useState(false);

  const [form, setForm] = useState({
    day_number: 1,
    stage_date: '',
    title: '',
    origin_name: '',
    destination_name: '',
    estimated_distance_km: 0,
    estimated_duration_minutes: 0,
    traffic_zbe_alerts: '',
    editorial_narrative: '',
    hero_photo_url: '',
    road_type: 'motorcycle',
  });

  const isWalkingStage = form.road_type === 'walking';

  function handleStageModeChange(nextMode) {
    if (nextMode === 'walking') {
      setForm((prev) => ({
        ...prev,
        road_type: 'walking',
        estimated_distance_km: 0,
        estimated_duration_minutes: 0,
        destination_name: prev.destination_name || prev.origin_name,
      }));
      setRouteCoords([]);
      setBaseRouteCoords([]);
      setLegDurationsMinutes(null);
      setActiveTool('moto_parking');
      if (waypoints.length > 0) {
        const targetId = selectedWaypointId || waypoints[0].id;
        setSelectedWaypointId(targetId);
        setMapClickTarget('walk');
      }
    } else {
      setForm((prev) => ({
        ...prev,
        road_type: 'motorcycle',
      }));
      setMapClickTarget('moto');
    }
  }

  useEffect(() => {
    waypointCategoriesRef.current = waypointCategories;
    try {
      localStorage.setItem(STORAGE_CATEGORIES_KEY, JSON.stringify(waypointCategories));
    } catch (e) {}
  }, [waypointCategories]);

  useEffect(() => {
    activeToolRef.current = activeTool;
  }, [activeTool]);

  useEffect(() => {
    autoRecalcOnToggleRef.current = autoRecalcOnToggle;
  }, [autoRecalcOnToggle]);

  useEffect(() => {
    routeCoordsRef.current = routeCoords;
  }, [routeCoords]);

  useEffect(() => {
    selectedWaypointIdRef.current = selectedWaypointId;
    if (!selectedWaypointId) {
      setMapClickTarget('moto');
    }
  }, [selectedWaypointId]);

  const stageRoadTypeRef = useRef(form.road_type);
  useEffect(() => {
    stageRoadTypeRef.current = form.road_type;
  }, [form.road_type]);

  useEffect(() => {
    mapClickTargetRef.current = mapClickTarget;
  }, [mapClickTarget]);

  useEffect(() => {
    if (tripId) {
      cancelEditing(false);
      loadSavedStages();
      loadTripPois();
    }
  }, [tripId]);

  function pushRouteSnapshot(
    customRoute = routeCoords,
    customWps = waypoints,
    customKm = form.estimated_distance_km,
    customDur = form.estimated_duration_minutes
  ) {
    setRouteHistory((prev) => [
      ...prev.slice(-14),
      {
        routeCoords: JSON.parse(JSON.stringify(customRoute)),
        waypoints: JSON.parse(JSON.stringify(customWps)),
        estimated_distance_km: customKm,
        estimated_duration_minutes: customDur,
      },
    ]);
  }

  function handleUndoRouteChange() {
    if (routeHistory.length === 0) return;
    const previous = routeHistory[routeHistory.length - 1];
    setRouteHistory((prev) => prev.slice(0, -1));

    skipFitBoundsOnceRef.current = true;
    setRouteCoords(previous.routeCoords);
    setWaypoints(previous.waypoints);
    setForm((prev) => ({
      ...prev,
      estimated_distance_km: previous.estimated_distance_km,
      estimated_duration_minutes: previous.estimated_duration_minutes,
    }));
    setStatusMsg({
      type: 'success',
      text: 'Alteração de rota desfeita (estado anterior reposto).',
    });
  }

  function getCategoryMeta(typeKey) {
    const cats = waypointCategoriesRef.current;
    return (
      cats[typeKey] ||
      DEFAULT_WAYPOINT_CATEGORIES[typeKey] || {
        label: typeKey || 'Ponto',
        shortLabel: typeKey || 'Ponto',
        color: '#475569',
        icon: '📍',
      }
    );
  }

  function handleAddCategory(e) {
    e.preventDefault();
    const cleanLabel = newCatForm.label.trim();
    if (!cleanLabel) return;

    const slugBase = cleanLabel
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
    const key = `${slugBase || 'cat'}_${Date.now().toString(36).slice(-4)}`;

    const updated = {
      ...waypointCategories,
      [key]: {
        label: cleanLabel,
        shortLabel: cleanLabel.length > 15 ? cleanLabel.slice(0, 14) + '…' : cleanLabel,
        icon: newCatForm.icon || '📍',
        color: newCatForm.color || '#2B5B84',
        isCustom: true,
      },
    };
    setWaypointCategories(updated);
    setActiveTool(key);
    setMapClickTarget('moto');
    setNewCatForm({ label: '', icon: '📍', color: '#2B5B84' });
  }

  function handleDeleteCategory(keyToRemove) {
    const keys = Object.keys(waypointCategories);
    if (keys.length <= 1) {
      return alert('Tem de existir pelo menos uma categoria ativa.');
    }
    const catName = waypointCategories[keyToRemove]?.label || keyToRemove;
    if (!confirm(`Apagar a categoria "${catName}" da barra de ferramentas?`)) return;

    const updated = { ...waypointCategories };
    delete updated[keyToRemove];
    setWaypointCategories(updated);

    if (activeTool === keyToRemove) {
      setActiveTool(Object.keys(updated)[0]);
    }
  }

  function handleRestoreDefaultCategories() {
    if (!confirm('Repor todas as categorias predefinidas originais?')) return;
    setWaypointCategories({ ...DEFAULT_WAYPOINT_CATEGORIES });
    setActiveTool('moto_parking');
  }

  async function handleMapSearch(e) {
    if (e) e.preventDefault();
    const q = mapSearchQuery.trim();
    if (!q) return;
    setMapSearching(true);
    setMapSearchError('');
    setMapSearchResults([]);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&addressdetails=1&q=${encodeURIComponent(q)}`;
      const res = await fetch(url, {
        headers: {
          'Accept-Language': 'pt-PT,pt,es,en',
        },
      });
      if (!res.ok) throw new Error('Falha na pesquisa geográfica');
      const data = await res.json();
      if (!Array.isArray(data) || data.length === 0) {
        setMapSearchError('Nenhum local encontrado. Tenta incluir a cidade ou país (ex.: "Alcázar de los Duques de Feria, Zafra").');
      } else {
        setMapSearchResults(data);
        const top = data[0];
        const lat = parseFloat(top.lat);
        const lon = parseFloat(top.lon);
        const shortName = top.name || (top.display_name ? top.display_name.split(',')[0].trim() : q);
        if (!isNaN(lat) && !isNaN(lon)) {
          setSearchPreviewPin({
            name: shortName,
            displayName: top.display_name || shortName,
            latitude: lat,
            longitude: lon,
          });
          if (mapInstance.current) {
            mapInstance.current.setView([lat, lon], 16);
          }
        }
      }
    } catch (err) {
      setMapSearchError('Erro ao pesquisar no mapa: ' + (err.message || 'tenta novamente'));
    } finally {
      setMapSearching(false);
    }
  }

  function handleSelectSearchResult(item) {
    const lat = parseFloat(item.lat);
    const lon = parseFloat(item.lon);
    if (isNaN(lat) || isNaN(lon)) return;
    const shortName = item.name || (item.display_name ? item.display_name.split(',')[0].trim() : mapSearchQuery.trim());
    setSearchPreviewPin({
      name: shortName,
      displayName: item.display_name || shortName,
      latitude: lat,
      longitude: lon,
    });
    setMapSearchResults([]);
    if (mapInstance.current) {
      mapInstance.current.setView([lat, lon], 16);
    }
  }

  function handleAddSearchPinAsWaypoint() {
    if (!searchPreviewPin) return;
    const isWalkDay = form.road_type === 'walking';
    const effectiveTool = isWalkDay ? 'moto_parking' : activeTool;
    const kmFromStart = isWalkDay
      ? 0
      : computeKmFromStart(routeCoords, searchPreviewPin.latitude, searchPreviewPin.longitude);
    const newId = crypto.randomUUID();
    skipFitBoundsOnceRef.current = true;
    setSelectedWaypointId(newId);
    if (isWalkDay) {
      setMapClickTarget('walk');
    }
    const autoVia = !isWalkDay && isDefaultMandatoryStopType(effectiveTool);
    const nextList = [
      ...waypoints,
      {
        id: newId,
        name: searchPreviewPin.name,
        waypoint_type: effectiveTool,
        latitude: searchPreviewPin.latitude,
        longitude: searchPreviewPin.longitude,
        km_from_start: kmFromStart,
        arrival_time: isWalkDay ? '09:30' : '',
        departure_time: isWalkDay ? '18:30' : '',
        stop_duration_minutes: isWalkDay
          ? 480
          : effectiveTool === 'moto_parking'
          ? 120
          : effectiveTool === 'restaurant'
          ? 75
          : effectiveTool === 'fuel' || effectiveTool === 'coffee_stop'
          ? 20
          : effectiveTool === 'viewpoint'
          ? 15
          : 0,
        is_via_point: autoVia,
        tz_mode: 'auto',
        detected_tz_offset_minutes: detectTimezoneOffsetMinutes(
          searchPreviewPin.latitude,
          searchPreviewPin.longitude
        ),
        manual_tz_offset_minutes: detectTimezoneOffsetMinutes(
          searchPreviewPin.latitude,
          searchPreviewPin.longitude
        ),
        sub_itinerary: [],
        notes: searchPreviewPin.displayName !== searchPreviewPin.name ? searchPreviewPin.displayName : '',
      },
    ].sort((a, b) => (Number(a.km_from_start) || 0) - (Number(b.km_from_start) || 0));

    const cascadedList = !isWalkDay ? applyCascadeToWaypoints(nextList) : nextList;
    setWaypoints(cascadedList);

    if (
      autoVia &&
      autoRecalcOnToggleRef.current &&
      (baseRouteCoords.length >= 2 || routeCoords.length >= 2 || (form.origin_name && form.destination_name))
    ) {
      pushRouteSnapshot(routeCoords, waypoints, form.estimated_distance_km, form.estimated_duration_minutes);
      recalculateRoadWithViaPoints(cascadedList, false);
    }
    setStatusMsg({
      type: 'success',
      text: `Ponto "${searchPreviewPin.name}" adicionado à etapa!`,
    });
    setSearchPreviewPin(null);
    setMapSearchResults([]);
  }

  function handleAddSearchPinAsWalkStop() {
    if (!searchPreviewPin) return;
    let targetWpId = selectedWaypointId;
    if (!targetWpId && waypoints.length > 0) {
      targetWpId = waypoints[0].id;
      setSelectedWaypointId(targetWpId);
    }
    if (!targetWpId) {
      const baseId = crypto.randomUUID();
      const isWalkDay = form.road_type === 'walking';
      const newStop = {
        id: crypto.randomUUID(),
        time: isWalkDay ? '10:00' : '12:15',
        type: 'monument',
        title: searchPreviewPin.name,
        poi_id: '',
        reservation_ref: '',
        notes: searchPreviewPin.displayName !== searchPreviewPin.name ? searchPreviewPin.displayName : '',
        latitude: searchPreviewPin.latitude,
        longitude: searchPreviewPin.longitude,
      };
      skipFitBoundsOnceRef.current = true;
      setSelectedWaypointId(baseId);
      setWaypoints((prev) => [
        ...prev,
        {
          id: baseId,
          name: isWalkDay ? `Base a Pé (${searchPreviewPin.name})` : `Estacionamento (${searchPreviewPin.name})`,
          waypoint_type: 'moto_parking',
          latitude: searchPreviewPin.latitude,
          longitude: searchPreviewPin.longitude,
          km_from_start: isWalkDay
            ? 0
            : computeKmFromStart(routeCoords, searchPreviewPin.latitude, searchPreviewPin.longitude),
          arrival_time: isWalkDay ? '09:30' : '12:00',
          departure_time: isWalkDay ? '18:30' : '15:00',
          stop_duration_minutes: isWalkDay ? 480 : 120,
          is_via_point: false,
          tz_mode: 'auto',
          detected_tz_offset_minutes: detectTimezoneOffsetMinutes(
            searchPreviewPin.latitude,
            searchPreviewPin.longitude
          ),
          manual_tz_offset_minutes: detectTimezoneOffsetMinutes(
            searchPreviewPin.latitude,
            searchPreviewPin.longitude
          ),
          sub_itinerary: [newStop],
          notes: '',
        },
      ]);
    } else {
      skipFitBoundsOnceRef.current = true;
      setWaypoints((prev) =>
        prev.map((w) => {
          if (w.id !== targetWpId) return w;
          const currentList = Array.isArray(w.sub_itinerary) ? w.sub_itinerary : [];
          const newStop = {
            id: crypto.randomUUID(),
            time: w.arrival_time || '12:15',
            type: 'monument',
            title: searchPreviewPin.name,
            poi_id: '',
            reservation_ref: '',
            notes: searchPreviewPin.displayName !== searchPreviewPin.name ? searchPreviewPin.displayName : '',
            latitude: searchPreviewPin.latitude,
            longitude: searchPreviewPin.longitude,
          };
          return {
            ...w,
            sub_itinerary: [...currentList, newStop],
          };
        })
      );
    }
    setStatusMsg({
      type: 'success',
      text: `"${searchPreviewPin.name}" adicionado ao Circuito a Pé!`,
    });
    setSearchPreviewPin(null);
    setMapSearchResults([]);
  }

  function getCoordinateAtKm(coords, targetKm) {
    if (!Array.isArray(coords) || coords.length === 0) return null;
    if (coords.length === 1 || targetKm <= 0) return coords[0];
    let acc = 0;
    for (let i = 1; i < coords.length; i++) {
      const seg = haversineKm(coords[i - 1], coords[i]);
      if (acc + seg >= targetKm) {
        const ratio = seg > 0 ? (targetKm - acc) / seg : 0;
        const lat = coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * ratio;
        const lon = coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * ratio;
        return [lat, lon];
      }
      acc += seg;
    }
    return coords[coords.length - 1];
  }

  async function handleSearchFuelStationsAtCriticalZone(targetKmOnStage) {
    setSearchingFuelStations(true);
    setFuelSearchError('');
    setNearbyFuelStations([]);
    try {
      let centerPt = getCoordinateAtKm(routeCoords, targetKmOnStage);
      if (!centerPt && waypoints.length > 0) {
        const closestWp = waypoints.reduce((best, curr) =>
          Math.abs((Number(curr.km_from_start) || 0) - targetKmOnStage) <
          Math.abs((Number(best.km_from_start) || 0) - targetKmOnStage)
            ? curr
            : best
        );
        centerPt = [closestWp.latitude, closestWp.longitude];
      }
      if (!centerPt && form.destination_name) {
        centerPt = await geocodePlaceName(form.destination_name);
      }
      if (!centerPt) {
        setFuelSearchError('Importa um traçado GPX/KMZ ou marca pontos no mapa para localizar postos na zona.');
        return;
      }

      const [lat, lon] = centerPt;
      const radiusMeters = 14000; // 14 km em redor do km ideal de abastecimento
      const overpassQuery = `[out:json][timeout:15];(node["amenity"="fuel"](around:${radiusMeters},${lat},${lon});way["amenity"="fuel"](around:${radiusMeters},${lat},${lon}););out center 12;`;
      const res = await fetch('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        body: overpassQuery,
      });
      if (!res.ok) throw new Error('Falha ao consultar postos de combustível');
      const data = await res.json();
      const elements = Array.isArray(data.elements) ? data.elements : [];

      const parsed = elements
        .map((el) => {
          const stLat = el.lat ?? el.center?.lat;
          const stLon = el.lon ?? el.center?.lon;
          if (typeof stLat !== 'number' || typeof stLon !== 'number') return null;
          const tags = el.tags || {};
          const brand = tags.brand || tags.operator || '';
          const rawName = tags.name || brand || 'Posto de Combustível';
          const displayTitle =
            brand && !rawName.toLowerCase().includes(brand.toLowerCase())
              ? `${brand} — ${rawName}`
              : rawName;
          const locality = tags['addr:city'] || tags['addr:town'] || tags['addr:village'] || '';
          const kmAlongRoute =
            routeCoords.length > 0
              ? computeKmFromStart(routeCoords, stLat, stLon)
              : Math.round(targetKmOnStage * 10) / 10;
          const distFromIdealKm = Math.round(haversineKm(centerPt, [stLat, stLon]) * 10) / 10;
          return {
            id: `${el.type}_${el.id}`,
            name: displayTitle,
            locality,
            latitude: stLat,
            longitude: stLon,
            kmAlongRoute,
            distFromIdealKm,
          };
        })
        .filter(Boolean)
        .sort((a, b) => a.distFromIdealKm - b.distFromIdealKm)
        .slice(0, 8);

      if (parsed.length === 0) {
        setFuelSearchError('Não foram encontrados postos num raio de 14 km desse ponto. Tenta pesquisar manualmente na barra do mapa.');
      } else {
        setNearbyFuelStations(parsed);
        if (mapInstance.current) {
          mapInstance.current.flyTo([lat, lon], 12, { animate: true, duration: 0.75 });
        }
      }
    } catch (err) {
      setFuelSearchError('Não foi possível obter os postos de combustível neste momento.');
    } finally {
      setSearchingFuelStations(false);
    }
  }

  function handleAddSuggestedFuelStation(station) {
    const newId = crypto.randomUUID();
    const stageKm = Number(form.estimated_distance_km) || 0;
    let kmPos =
      routeCoords.length > 0
        ? computeKmFromStart(routeCoords, station.latitude, station.longitude)
        : station.kmAlongRoute;
    if (stageKm > 0 && kmPos > stageKm) {
      kmPos = Math.round(Math.max(0, stageKm - 0.5) * 10) / 10;
    }
    skipFitBoundsOnceRef.current = true;
    setSelectedWaypointId(newId);
    setWaypoints((prev) => {
      const next = [
        ...prev,
        {
          id: newId,
          name: `⛽ ${station.name}${station.locality ? ` (${station.locality})` : ''}`,
          waypoint_type: 'fuel',
          latitude: station.latitude,
          longitude: station.longitude,
          km_from_start: kmPos,
          arrival_time: '',
          departure_time: '',
          stop_duration_minutes: 20,
          is_via_point: true,
          tz_mode: 'auto',
          detected_tz_offset_minutes: detectTimezoneOffsetMinutes(station.latitude, station.longitude),
          manual_tz_offset_minutes: detectTimezoneOffsetMinutes(station.latitude, station.longitude),
          sub_itinerary: [],
          notes: `Abastecimento planeado (~${kmPos} km desde a partida).`,
        },
      ].sort((a, b) => (Number(a.km_from_start) || 0) - (Number(b.km_from_start) || 0));
      const cascaded = applyCascadeToWaypoints(next);
      if (autoRecalcOnToggleRef.current && routeCoordsRef.current.length >= 2 && recalcFnRef.current) {
        setTimeout(() => {
          recalcFnRef.current(cascaded, true);
        }, 0);
      }
      return cascaded;
    });
    setNearbyFuelStations([]);
    setFuelSearchError('');
    setStatusMsg({
      type: 'success',
      text: `Posto "${station.name}" adicionado ao km ${kmPos} e autonomia recalculada!`,
    });
  }

  async function geocodePlaceName(placeName) {
    if (!placeName || !placeName.trim()) return null;
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(
        placeName.trim()
      )}`;
      const res = await fetch(url, {
        headers: { 'Accept-Language': 'pt-PT,pt,es,en' },
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        return [parseFloat(data[0].lat), parseFloat(data[0].lon)];
      }
    } catch (e) {}
    return null;
  }

  // Recalcula o percurso por estrada (OSRM) passando pelos pontos obrigatorios e respeitando o perfil de via escolhido
  async function recalculateRoadWithViaPoints(
    currentWaypointsList = waypoints,
    saveSnapshotBefore = true,
    overridePreference = null
  ) {
    const activePref = overridePreference || routePreference;
    const viaWps = [...currentWaypointsList]
      .filter((w) => Boolean(w.is_via_point))
      .sort((a, b) => (Number(a.km_from_start) || 0) - (Number(b.km_from_start) || 0));

    // Apenas repoe o GPX/KMZ original se nao houver pontos obrigatorios E o perfil estiver no modo padrao ('fastest') sem override
    if (viaWps.length === 0 && baseRouteCoords.length >= 2 && activePref === 'fastest' && !overridePreference) {
      if (saveSnapshotBefore) {
        pushRouteSnapshot(routeCoords, waypoints, form.estimated_distance_km, form.estimated_duration_minutes);
      }
      const restoredKm = computeTotalRouteKm(baseRouteCoords);
      const restoredDur = Math.round((restoredKm / 68) * 60);
      skipFitBoundsOnceRef.current = true;
      setRouteCoords(baseRouteCoords);
      setForm((prev) => ({
        ...prev,
        estimated_distance_km: restoredKm,
        estimated_duration_minutes: restoredDur,
      }));
      setWaypoints(
        currentWaypointsList
          .map((w) => ({
            ...w,
            km_from_start: computeKmFromStart(baseRouteCoords, w.latitude, w.longitude),
          }))
          .sort((a, b) => a.km_from_start - b.km_from_start)
      );
      setStatusMsg({
        type: 'success',
        text: `Traçado base original reposto (${restoredKm} km).`,
      });
      return;
    }

    let startPt = null;
    let endPt = null;

    const referenceLine = baseRouteCoords.length >= 2 ? baseRouteCoords : routeCoords;
    if (referenceLine.length >= 2) {
      startPt = referenceLine[0];
      endPt = referenceLine[referenceLine.length - 1];
    } else {
      setRecalculatingRoute(true);
      setStatusMsg({ type: 'info', text: 'A localizar partida e chegada para calcular percurso...' });
      startPt = await geocodePlaceName(form.origin_name);
      endPt = await geocodePlaceName(form.destination_name);
    }

    if (!startPt || !endPt) {
      setRecalculatingRoute(false);
      setStatusMsg({
        type: 'error',
        text: 'Importa um GPX/KMZ ou preenche Partida e Chegada válidas antes de recalcular o traçado.',
      });
      return;
    }

    const orderedPoints = [
      startPt,
      ...viaWps.map((w) => [w.latitude, w.longitude]),
      endPt,
    ];

    const coordString = orderedPoints
      .map(([lat, lon]) => `${lon.toFixed(6)},${lat.toFixed(6)}`)
      .join(';');

    const excludeParam =
      activePref === 'no_motorway'
        ? '&exclude=motorway'
        : activePref === 'no_motorway_toll'
        ? '&exclude=motorway,toll'
        : '';

    const prefLabel =
      activePref === 'no_motorway'
        ? 'Evitar Autoestradas'
        : activePref === 'no_motorway_toll'
        ? 'Nacionais (Sem AE nem Portagens)'
        : 'Rápido / Com Autoestrada';

    setRecalculatingRoute(true);
    setStatusMsg(null);

    try {
      const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${coordString}?overview=full&geometries=geojson&annotations=duration,distance${excludeParam}`;
      const response = await fetch(osrmUrl);
      if (!response.ok) {
        throw new Error(`Servidor de rotas respondeu com erro (${response.status})`);
      }
      const data = await response.json();
      if (data.code !== 'Ok' || !data.routes || data.routes.length === 0) {
        throw new Error('Não foi possível encontrar estrada entre os pontos selecionados.');
      }

      if (saveSnapshotBefore) {
        pushRouteSnapshot(routeCoords, waypoints, form.estimated_distance_km, form.estimated_duration_minutes);
      }

      const bestRoute = data.routes[0];
      const rawCoords = bestRoute.geometry.coordinates.map(([lon, lat]) => [lat, lon]);
      const step = Math.max(1, Math.floor(rawCoords.length / 550));
      const simplified = rawCoords.filter((_, i) => i % step === 0 || i === rawCoords.length - 1);

      const newKm = Math.round((bestRoute.distance / 1000) * 10) / 10;
      const newMinutes = Math.round(bestRoute.duration / 60);
      const osrmLegsMins = Array.isArray(bestRoute.legs)
        ? bestRoute.legs.map((leg) => Math.round((leg.duration || 0) / 60))
        : null;

      // Extrai anotações reais segmento-a-segmento (duração em segundos e distância em metros conforme limite de velocidade de cada estrada)
      let extractedAnnotations = null;
      if (Array.isArray(bestRoute.legs)) {
        const allDurs = [];
        const allDists = [];
        for (const leg of bestRoute.legs) {
          if (leg.annotation && Array.isArray(leg.annotation.duration)) {
            allDurs.push(...leg.annotation.duration);
            if (Array.isArray(leg.annotation.distance)) {
              allDists.push(...leg.annotation.distance);
            }
          }
        }
        if (allDurs.length === rawCoords.length - 1) {
          extractedAnnotations = {
            coords: rawCoords,
            durationsSec: allDurs,
            distancesM: allDists.length === allDurs.length ? allDists : null,
          };
        }
      }

      skipFitBoundsOnceRef.current = true;
      setRouteCoords(simplified);
      setLegDurationsMinutes(osrmLegsMins);
      setRouteAnnotations(extractedAnnotations);
      setForm((prev) => ({
        ...prev,
        estimated_distance_km: newKm,
        estimated_duration_minutes: newMinutes,
      }));

      const reorderedWps = currentWaypointsList
        .map((w) => ({
          ...w,
          km_from_start: computeKmFromStart(simplified, w.latitude, w.longitude),
        }))
        .sort((a, b) => a.km_from_start - b.km_from_start);

      const cascadedRes = recalculateStageTimeline({
        startTimeStr: stageDepartureTime,
        waypoints: reorderedWps,
        totalDistanceKm: newKm,
        totalRidingMinutes: newMinutes,
        legDurationsMinutes: osrmLegsMins,
        segmentAnnotations: extractedAnnotations,
        routePreference: activePref,
        maxAutonomyKm: idealRefuelKm,
      });
      setWaypoints(cascadedRes.updatedWaypoints);

      setStatusMsg({
        type: 'success',
        text:
          viaWps.length > 0
            ? `Percurso [${prefLabel}] recalculado por ${viaWps.length} ponto(s) de passagem: ${newKm} km (${Math.floor(
                newMinutes / 60
              )}h ${newMinutes % 60}m).`
            : `Percurso [${prefLabel}] calculado: ${newKm} km (${Math.floor(newMinutes / 60)}h ${
                newMinutes % 60
              }m).`,
      });
    } catch (err) {
      setStatusMsg({
        type: 'error',
        text: `Erro ao recalcular estrada: ${err.message}`,
      });
    } finally {
      setRecalculatingRoute(false);
    }
  }
  recalcFnRef.current = recalculateRoadWithViaPoints;

  function handleRubberBandRouteDrag(droppedLatLng) {
    const coords = routeCoordsRef.current;
    const kmPos = computeKmFromStart(coords, droppedLatLng.lat, droppedLatLng.lng);
    const prevSnapshot = {
      routeCoords: coords,
      waypoints,
      km: form.estimated_distance_km,
      dur: form.estimated_duration_minutes,
    };

    const viaCount = waypoints.filter((w) => w.is_via_point).length + 1;
    const newViaId = crypto.randomUUID();
    const newViaWp = {
      id: newViaId,
      name: `Desvio na Rota #${viaCount}`,
      waypoint_type: 'via_point',
      latitude: droppedLatLng.lat,
      longitude: droppedLatLng.lng,
      km_from_start: kmPos,
      arrival_time: '',
      departure_time: '',
      stop_duration_minutes: 0,
      is_via_point: true,
      tz_mode: 'auto',
      detected_tz_offset_minutes: detectTimezoneOffsetMinutes(droppedLatLng.lat, droppedLatLng.lng),
      manual_tz_offset_minutes: detectTimezoneOffsetMinutes(droppedLatLng.lat, droppedLatLng.lng),
      sub_itinerary: [],
      notes: 'Ponto de passagem criado ao arrastar o traçado no mapa.',
    };

    skipFitBoundsOnceRef.current = true;
    const updatedList = [...waypoints, newViaWp].sort(
      (a, b) => (Number(a.km_from_start) || 0) - (Number(b.km_from_start) || 0)
    );
    setWaypoints(updatedList);
    pushRouteSnapshot(prevSnapshot.routeCoords, prevSnapshot.waypoints, prevSnapshot.km, prevSnapshot.dur);
    recalculateRoadWithViaPoints(updatedList, false);
  }

  function handleRestoreOriginalRoute() {
    if (baseRouteCoords.length === 0) return;
    pushRouteSnapshot(routeCoords, waypoints, form.estimated_distance_km, form.estimated_duration_minutes);

    const roundedKm = computeTotalRouteKm(baseRouteCoords);
    skipFitBoundsOnceRef.current = true;
    setRouteCoords(baseRouteCoords);
    setLegDurationsMinutes(null);
    setRouteAnnotations(null);
    setForm((prev) => ({
      ...prev,
      estimated_distance_km: roundedKm,
      estimated_duration_minutes: Math.round((roundedKm / 68) * 60),
    }));
    setWaypoints((prev) =>
      prev
        .map((w) => ({
          ...w,
          is_via_point: false,
          km_from_start: computeKmFromStart(baseRouteCoords, w.latitude, w.longitude),
        }))
        .sort((a, b) => a.km_from_start - b.km_from_start)
    );
    setStatusMsg({ type: 'success', text: `Traçado base original reposto (${roundedKm} km).` });
  }

  function handleToggleViaPoint(wpId, nextVal) {
    skipFitBoundsOnceRef.current = true;
    const prevSnapshot = {
      routeCoords,
      waypoints,
      km: form.estimated_distance_km,
      dur: form.estimated_duration_minutes,
    };

    const updatedList = waypoints.map((w) => (w.id === wpId ? { ...w, is_via_point: nextVal } : w));
    setWaypoints(updatedList);

    if (autoRecalcOnToggle && (baseRouteCoords.length >= 2 || routeCoords.length >= 2 || (form.origin_name && form.destination_name))) {
      pushRouteSnapshot(prevSnapshot.routeCoords, prevSnapshot.waypoints, prevSnapshot.km, prevSnapshot.dur);
      recalculateRoadWithViaPoints(updatedList, false);
    }
  }

  async function loadTripPois() {
    const { data } = await supabase
      .from('pois')
      .select('id, name, city, latitude, longitude, scheduled_time')
      .eq('trip_id', tripId)
      .order('name', { ascending: true });
    setTripPois(data || []);
  }

  async function loadSavedStages() {
    const { data, error } = await supabase
      .from('stages')
      .select('*')
      .eq('trip_id', tripId)
      .order('day_number', { ascending: true });

    if (!error && data) {
      setSavedStages(data);
      if (!editingStageId) {
        setForm((prev) => ({
          ...prev,
          day_number: data.length > 0 ? Math.max(...data.map((s) => s.day_number)) + 1 : 1,
        }));
      }
    }
  }

  function handleSelectWaypoint(wp, { zoomMap = true, scrollList = true } = {}) {
    setSelectedWaypointId(wp.id);

    if (zoomMap && isMapDetached && mapChannelRef.current) {
      const hasWalkStops = Array.isArray(wp.sub_itinerary) && wp.sub_itinerary.length > 0;
      mapChannelRef.current.postMessage({
        type: 'FLY_TO_WAYPOINT',
        payload: { id: wp.id, latitude: wp.latitude, longitude: wp.longitude, hasWalkStops },
      });
    }

    if (zoomMap && mapInstance.current) {
      if (mapViewMode !== 'single') {
        skipFitBoundsOnceRef.current = true;
        setMapViewMode('single');
      }
      const hasWalkStops = Array.isArray(wp.sub_itinerary) && wp.sub_itinerary.length > 0;
      const targetZoom = Math.max(mapInstance.current.getZoom(), hasWalkStops ? 16 : 15);
      mapInstance.current.flyTo([wp.latitude, wp.longitude], targetZoom, {
        animate: true,
        duration: 0.75,
      });
      setTimeout(() => {
        const marker = markersByIdRef.current[wp.id];
        if (marker) marker.openPopup();
      }, 220);
    }

    if (scrollList) {
      setTimeout(() => {
        const rowEl = wpItemRefs.current[wp.id];
        if (rowEl && typeof rowEl.scrollIntoView === 'function') {
          rowEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }, 60);
    }
  }

  function handleDragWaypointEnd(wpId, newLatLng) {
    const coords = routeCoordsRef.current;
    const updatedKm = computeKmFromStart(coords, newLatLng.lat, newLatLng.lng);

    const prevSnapshot = {
      routeCoords,
      waypoints,
      km: form.estimated_distance_km,
      dur: form.estimated_duration_minutes,
    };

    skipFitBoundsOnceRef.current = true;
    setSelectedWaypointId(wpId);
    const updatedList = waypoints
      .map((w) =>
        w.id === wpId
          ? {
              ...w,
              latitude: newLatLng.lat,
              longitude: newLatLng.lng,
              km_from_start: updatedKm,
              detected_tz_offset_minutes: detectTimezoneOffsetMinutes(newLatLng.lat, newLatLng.lng),
            }
          : w
      )
      .sort((a, b) => a.km_from_start - b.km_from_start);

    setWaypoints(updatedList);

    const draggedWp = updatedList.find((w) => w.id === wpId);
    if (draggedWp?.is_via_point && autoRecalcOnToggle) {
      pushRouteSnapshot(prevSnapshot.routeCoords, prevSnapshot.waypoints, prevSnapshot.km, prevSnapshot.dur);
      recalculateRoadWithViaPoints(updatedList, false);
    }

    setTimeout(() => {
      const rowEl = wpItemRefs.current[wpId];
      if (rowEl && typeof rowEl.scrollIntoView === 'function') {
        rowEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }, 80);
  }

  function handleFitEntireStage() {
    if (isMapDetached && mapChannelRef.current) {
      setSelectedWaypointId(null);
      setMapClickTarget('moto');
      mapChannelRef.current.postMessage({
        type: 'FIT_ENTIRE_STAGE',
        payload: { routeCoords, waypoints },
      });
      return;
    }
    if (!mapInstance.current) return;
    setSelectedWaypointId(null);
    setMapClickTarget('moto');
    if (searchPreviewPin && mapViewMode === 'single') {
      const previewIcon = L.divIcon({
        className: '',
        html: `<div style="background:#f59e0b;color:#111827;border:2px solid #ffffff;border-radius:999px;padding:3px 9px;font-size:11px;font-weight:800;box-shadow:0 3px 10px rgba(0,0,0,0.45);white-space:nowrap;transform:translate(-50%,-100%);">🔎 ${searchPreviewPin.name}</div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      L.marker([searchPreviewPin.latitude, searchPreviewPin.longitude], { icon: previewIcon, zIndexOffset: 1000 })
        .bindPopup(`<b>🔎 ${searchPreviewPin.name}</b><br><small>${searchPreviewPin.displayName}</small>`)
        .addTo(layerGroup.current);
    }

    if (routeCoords.length > 0) {
      const bounds = L.latLngBounds(routeCoords);
      mapInstance.current.fitBounds(bounds, { padding: [30, 30] });
    } else if (waypoints.length > 0) {
      const bounds = L.latLngBounds(waypoints.map((w) => [w.latitude, w.longitude]));
      mapInstance.current.fitBounds(bounds, { padding: [40, 40] });
    }
  }

  function syncWaypointWithWalkItinerary(wp) {
    const list = Array.isArray(wp.sub_itinerary) ? wp.sub_itinerary : [];
    if (list.length === 0 || !wp.arrival_time || !wp.arrival_time.includes(':')) return wp;
    const [ah, am] = wp.arrival_time.split(':').map(Number);
    if (isNaN(ah) || isNaN(am)) return wp;
    const arrMins = ah * 60 + am;

    let earliestStart = null;
    let latestEnd = null;
    for (const st of list) {
      if (st && typeof st.time === 'string' && st.time.includes(':')) {
        const [sh, sm] = st.time.split(':').map(Number);
        if (!isNaN(sh) && !isNaN(sm)) {
          const startM = sh * 60 + sm;
          if (earliestStart === null || startM < earliestStart) earliestStart = startM;
          let endM = null;
          if (typeof st.end_time === 'string' && st.end_time.includes(':')) {
            const [eh, em] = st.end_time.split(':').map(Number);
            if (!isNaN(eh) && !isNaN(em)) endM = eh * 60 + em;
          }
          const dur = Math.max(0, Number(st.duration_minutes) || (endM !== null ? 0 : 15));
          const walkNext = Math.max(0, Number(st.walk_to_next_minutes) || 0);
          const computedEnd = endM !== null && endM >= startM ? endM + walkNext : startM + dur + walkNext;
          if (latestEnd === null || computedEnd > latestEnd) latestEnd = computedEnd;
        }
      }
    }
    if (latestEnd === null) return wp;

    const hasExplicitReturn = list.some((st) => st.type === 'return_moto' || st.end_time);
    const marginMins = hasExplicitReturn ? 0 : 10;

    let neededStop = latestEnd - arrMins;
    if (neededStop < -720) neededStop += 1440;
    if (neededStop <= 0 && earliestStart !== null && latestEnd > earliestStart) {
      neededStop = latestEnd - earliestStart;
    }
    if (neededStop > 0) {
      neededStop += marginMins;
      const currentStop = Math.max(0, Number(wp.stop_duration_minutes) || 0);
      const nextStop = Math.max(currentStop, neededStop);
      const totalDep = (arrMins + nextStop) % 1440;
      const nextDepStr = `${Math.floor(totalDep / 60).toString().padStart(2, '0')}:${(totalDep % 60)
        .toString()
        .padStart(2, '0')}`;
      return {
        ...wp,
        stop_duration_minutes: nextStop,
        departure_time: nextDepStr,
      };
    }
    return wp;
  }

  function handleImportDetailedWalkItinerary(wpId, replaceExisting = true) {
    const parsed = parseDetailedWalkItineraryText(walkImportRawText);
    if (!parsed.stops || parsed.stops.length === 0) {
      setStatusMsg({
        type: 'error',
        text: 'Não foram detetados blocos horários válidos no texto colado (ex.: "13:30 – 13:35 | Ponto de Partida: ...").',
      });
      return;
    }

    skipFitBoundsOnceRef.current = true;
    setWaypoints((prev) => {
      const mapped = prev.map((w) => {
        if (w.id !== wpId) return w;
        let stopsToApply = parsed.stops.map((st, i) => ({
          ...st,
          latitude: w.latitude ? Number(w.latitude) + 0.00045 * (i + 1) : null,
          longitude: w.longitude ? Number(w.longitude) + 0.00045 * (i + 1) : null,
        }));

        // Opcional: desloca todos os horários do cronograma colado para começarem exatamente à hora de chegada das motas
        if (walkImportAlignToArrival && w.arrival_time && w.arrival_time.includes(':') && stopsToApply[0]?.time) {
          const [ah, am] = w.arrival_time.split(':').map(Number);
          const [fh, fm] = stopsToApply[0].time.split(':').map(Number);
          if (!isNaN(ah) && !isNaN(am) && !isNaN(fh) && !isNaN(fm)) {
            const delta = ah * 60 + am - (fh * 60 + fm);
            const shiftTimeStr = (tStr) => {
              if (!tStr || !tStr.includes(':')) return tStr;
              const [h, m] = tStr.split(':').map(Number);
              if (isNaN(h) || isNaN(m)) return tStr;
              const tot = (((h * 60 + m + delta) % 1440) + 1440) % 1440;
              return `${Math.floor(tot / 60).toString().padStart(2, '0')}:${(tot % 60).toString().padStart(2, '0')}`;
            };
            stopsToApply = stopsToApply.map((st) => ({
              ...st,
              time: shiftTimeStr(st.time),
              end_time: shiftTimeStr(st.end_time),
            }));
          }
        }

        const existingList = Array.isArray(w.sub_itinerary) ? w.sub_itinerary : [];
        const finalWalkList = replaceExisting ? stopsToApply : [...existingList, ...stopsToApply];

        // Calcula duração total da paragem das motas pelo intervalo início -> fim do cronograma a pé
        let explicitTotalStop = null;
        if (finalWalkList.length > 0 && finalWalkList[0].time) {
          const lastSt = finalWalkList[finalWalkList.length - 1];
          const lastEnd = lastSt.end_time || lastSt.time;
          const span = computeDurationMinutes(finalWalkList[0].time, lastEnd);
          if (span !== null && span > 0) {
            explicitTotalStop = span;
          }
        }

        const existingNotes = (w.notes || '').trim();
        const introToAttach = (parsed.introText || '').trim();
        const mergedNotes =
          introToAttach && !existingNotes.includes(introToAttach.slice(0, 40))
            ? existingNotes
              ? `${existingNotes}\n\n${introToAttach}`
              : introToAttach
            : existingNotes;

        // No Hotel / destino final da etapa, o serão a pé decorre após o check-in sem alterar a hora de chegada das motas
        const isHotelOrEnd = w.waypoint_type === 'hotel';

        return syncWaypointWithWalkItinerary({
          ...w,
          notes: mergedNotes,
          stop_duration_minutes: isHotelOrEnd
            ? w.stop_duration_minutes
            : explicitTotalStop !== null
            ? explicitTotalStop
            : w.stop_duration_minutes,
          sub_itinerary: finalWalkList,
        });
      });

      return applyCascadeToWaypoints(mapped);
    });

    setShowWalkImportBox(false);
    setWalkImportRawText('');
    setStatusMsg({
      type: 'success',
      text: `✅ ${parsed.stops.length} passo(s) importados para o Roteiro a Pé e cronograma da etapa atualizado!`,
    });
  }

  function applyCascadeToWaypoints(nextList, customStartTime = stageDepartureTime) {
    if (form.road_type === 'walking' || !Array.isArray(nextList) || nextList.length === 0) {
      return nextList;
    }
    const res = recalculateStageTimeline({
      startTimeStr: customStartTime,
      waypoints: nextList,
      totalDistanceKm: form.estimated_distance_km,
      totalRidingMinutes: form.estimated_duration_minutes,
      legDurationsMinutes,
      segmentAnnotations: routeAnnotations,
      routePreference,
      maxAutonomyKm: idealRefuelKm,
    });
    return res.updatedWaypoints;
  }

  function addWalkStopToWaypoint(wpId, customStop = null) {
    skipFitBoundsOnceRef.current = true;
    setWaypoints((prev) => {
      const mapped = prev.map((w) => {
        if (w.id !== wpId) return w;
        const currentList = Array.isArray(w.sub_itinerary) ? w.sub_itinerary : [];
        const defaultTime =
          currentList.length === 0
            ? w.arrival_time || '12:15'
            : currentList[currentList.length - 1].time || w.arrival_time || '13:00';

        const newStop = customStop || {
          id: crypto.randomUUID(),
          time: defaultTime,
          type: 'monument',
          title: `Visita #${currentList.length + 1}`,
          poi_id: '',
          reservation_ref: '',
          notes: '',
          latitude: w.latitude + 0.0006 * (currentList.length + 1),
          longitude: w.longitude + 0.0006 * (currentList.length + 1),
        };

        return syncWaypointWithWalkItinerary({
          ...w,
          sub_itinerary: [...currentList, newStop],
        });
      });
      return applyCascadeToWaypoints(mapped);
    });
  }

  function updateWalkStop(wpId, stopId, patch) {
    skipFitBoundsOnceRef.current = true;
    setWaypoints((prev) => {
      const mapped = prev.map((w) => {
        if (w.id !== wpId) return w;
        const updated = (w.sub_itinerary || []).map((s) => {
          if (s.id !== stopId) return s;
          const merged = { ...s, ...patch };
          // Sincroniza hora fim e duração automaticamente quando um deles é editado
          if (patch.time !== undefined && merged.duration_minutes && !patch.end_time) {
            const [sh, sm] = merged.time.split(':').map(Number);
            if (!isNaN(sh) && !isNaN(sm)) {
              const tot = (sh * 60 + sm + Number(merged.duration_minutes)) % 1440;
              merged.end_time = `${Math.floor(tot / 60).toString().padStart(2, '0')}:${(tot % 60)
                .toString()
                .padStart(2, '0')}`;
            }
          } else if (patch.end_time !== undefined && merged.time) {
            const diff = computeDurationMinutes(merged.time, patch.end_time);
            if (diff !== null) merged.duration_minutes = diff;
          } else if (patch.duration_minutes !== undefined && merged.time) {
            const [sh, sm] = merged.time.split(':').map(Number);
            if (!isNaN(sh) && !isNaN(sm)) {
              const tot = (sh * 60 + sm + Math.max(0, Number(patch.duration_minutes) || 0)) % 1440;
              merged.end_time = `${Math.floor(tot / 60).toString().padStart(2, '0')}:${(tot % 60)
                .toString()
                .padStart(2, '0')}`;
            }
          }
          return merged;
        });
        const nextWp = { ...w, sub_itinerary: updated };
        const affectsTime =
          patch.time !== undefined || patch.end_time !== undefined || patch.duration_minutes !== undefined;
        return affectsTime ? syncWaypointWithWalkItinerary(nextWp) : nextWp;
      });
      const affectsTime =
        patch.time !== undefined || patch.end_time !== undefined || patch.duration_minutes !== undefined;
      return affectsTime ? applyCascadeToWaypoints(mapped) : mapped;
    });
  }

  function reorderWalkStops(wpId, fromIdx, toIdx) {
    if (fromIdx === null || toIdx === null || fromIdx === toIdx) return;
    skipFitBoundsOnceRef.current = true;
    setWaypoints((prev) =>
      prev.map((w) => {
        if (w.id !== wpId) return w;
        const list = [...(w.sub_itinerary || [])];
        if (fromIdx < 0 || fromIdx >= list.length || toIdx < 0 || toIdx >= list.length) return w;
        const [moved] = list.splice(fromIdx, 1);
        list.splice(toIdx, 0, moved);
        return { ...w, sub_itinerary: list };
      })
    );
  }

  function removeWalkStop(wpId, stopId) {
    skipFitBoundsOnceRef.current = true;
    setWaypoints((prev) =>
      prev.map((w) => {
        if (w.id !== wpId) return w;
        return {
          ...w,
          sub_itinerary: (w.sub_itinerary || []).filter((s) => s.id !== stopId),
        };
      })
    );
  }

  function importPoiIntoWalkStop(wpId, poiId) {
    const poi = tripPois.find((p) => p.id === poiId);
    if (!poi) return;
    addWalkStopToWaypoint(wpId, {
      id: crypto.randomUUID(),
      time: poi.scheduled_time ? poi.scheduled_time.slice(0, 5) : '12:15',
      type: 'monument',
      title: poi.name,
      poi_id: poi.id,
      reservation_ref: '',
      notes: poi.city || '',
      latitude: poi.latitude || null,
      longitude: poi.longitude || null,
    });
  }

  function addWaypointAtCoords(lat, lng) {
    if (mapClickTargetRef.current === 'walk' && selectedWaypointIdRef.current) {
      const targetWpId = selectedWaypointIdRef.current;
      skipFitBoundsOnceRef.current = true;
      setWaypoints((prev) =>
        prev.map((w) => {
          if (w.id !== targetWpId) return w;
          const currentList = Array.isArray(w.sub_itinerary) ? w.sub_itinerary : [];
          const newStop = {
            id: crypto.randomUUID(),
            time: w.arrival_time || '12:15',
            type: 'monument',
            title: `Local a pé #${currentList.length + 1}`,
            poi_id: '',
            reservation_ref: '',
            notes: '',
            latitude: lat,
            longitude: lng,
          };
          return {
            ...w,
            sub_itinerary: [...currentList, newStop],
          };
        })
      );
      return;
    }

    const tool = activeToolRef.current;
    const coords = routeCoordsRef.current;
    const kmFromStart = computeKmFromStart(coords, lat, lng);
    const isWalkDay = stageRoadTypeRef.current === 'walking';
    const effectiveTool = isWalkDay ? 'moto_parking' : tool;
    const effectiveCfg = getCategoryMeta(effectiveTool);
    const newId = crypto.randomUUID();
    skipFitBoundsOnceRef.current = true;
    setSelectedWaypointId(newId);
    if (isWalkDay) {
      setMapClickTarget('walk');
    }
    const autoVia = !isWalkDay && isDefaultMandatoryStopType(effectiveTool);
    setWaypoints((prev) => {
      const nextList = [
        ...prev,
        {
          id: newId,
          name: isWalkDay
            ? `Ponto de Partida a Pé #${prev.length + 1}`
            : effectiveTool === 'moto_parking'
            ? `Estacionamento Motas #${prev.length + 1}`
            : `${effectiveCfg.shortLabel} #${prev.length + 1}`,
          waypoint_type: effectiveTool,
          latitude: lat,
          longitude: lng,
          km_from_start: isWalkDay ? 0 : kmFromStart,
          arrival_time: isWalkDay ? '09:30' : '',
          departure_time: isWalkDay ? '18:30' : '',
          stop_duration_minutes: isWalkDay
            ? 480
            : effectiveTool === 'moto_parking'
            ? 120
            : effectiveTool === 'restaurant'
            ? 75
            : effectiveTool === 'fuel' || effectiveTool === 'coffee_stop'
            ? 20
            : effectiveTool === 'viewpoint'
            ? 15
            : 0,
          is_via_point: autoVia,
          tz_mode: 'auto',
          detected_tz_offset_minutes: detectTimezoneOffsetMinutes(lat, lng),
          manual_tz_offset_minutes: detectTimezoneOffsetMinutes(lat, lng),
          sub_itinerary: [],
          notes: '',
        },
      ].sort((a, b) => (Number(a.km_from_start) || 0) - (Number(b.km_from_start) || 0));

      const cascadedList = !isWalkDay ? applyCascadeToWaypoints(nextList) : nextList;
      if (autoVia && autoRecalcOnToggleRef.current && coords.length >= 2 && recalcFnRef.current) {
        setTimeout(() => {
          recalcFnRef.current(cascadedList, true);
        }, 0);
      }
      return cascadedList;
    });
  }

  function handleDetachMapWindow() {
    if (typeof BroadcastChannel === 'undefined') {
      setStatusMsg({
        type: 'info',
        text: 'Este navegador não suporta sincronização multi-janela. O mapa mantém-se integrado aqui.',
      });
      return;
    }

    // Se já estiver aberta, foca a janela existente
    if (detachedWinRef.current && !detachedWinRef.current.closed) {
      detachedWinRef.current.focus();
      setIsMapDetached(true);
      return;
    }

    const url = new URL(window.location.href);
    url.searchParams.set('detachedMap', '1');

    // Tenta posicionar automaticamente no monitor horizontal à direita se o ambiente tiver 2 monitores
    const isExtended = Boolean(window.screen && window.screen.isExtended);
    const availLeft = typeof window.screen?.availLeft === 'number' ? window.screen.availLeft : 0;
    const screenW = window.screen?.availWidth || 1280;
    const screenH = window.screen?.availHeight || 800;

    // Se o monitor atual for vertical (altura > largura), tenta abrir à direita dele
    const isCurrentVertical = window.innerHeight > window.innerWidth;
    const targetLeft = isCurrentVertical ? availLeft + screenW : availLeft + 80;
    const targetTop = 40;
    const popupFeatures = `popup=yes,width=1280,height=${Math.min(900, screenH - 60)},left=${targetLeft},top=${targetTop},resizable=yes,scrollbars=no`;

    const popup = window.open(url.toString(), 'MotoAtlasDetachedMap', popupFeatures);
    if (!popup || popup.closed || typeof popup.closed === 'undefined') {
      // Fallback seguro: se o popup for bloqueado ou não houver 2.º monitor, mantém tudo no ecrã atual
      setIsMapDetached(false);
      setStatusMsg({
        type: 'info',
        text: 'A janela externa não foi aberta (pop-up bloqueado ou ecrã único). O mapa continua a funcionar normalmente aqui.',
      });
      return;
    }

    detachedWinRef.current = popup;
    setIsMapDetached(true);
    setStatusMsg({
      type: 'success',
      text: isExtended
        ? 'Mapa destacado! Arrasta ou maximiza a janela no monitor horizontal (sincronização em tempo real ativa).'
        : 'Mapa aberto em janela separada! Se só tiveres 1 monitor, clica em "↙ Voltar Mapa Aqui" a qualquer momento.',
    });
  }

  function handleReattachMapWindow() {
    try {
      mapChannelRef.current?.postMessage({ type: 'CLOSE_DETACHED' });
      if (detachedWinRef.current && !detachedWinRef.current.closed) {
        detachedWinRef.current.close();
      }
    } catch (e) {}
    detachedWinRef.current = null;
    setIsMapDetached(false);
  }

  // Detetar ligação/desligação de 2.º monitor (Screen Details / isExtended)
  useEffect(() => {
    const checkScreens = () => {
      try {
        setHasSecondMonitor(Boolean(window.screen && window.screen.isExtended));
      } catch (e) {
        setHasSecondMonitor(false);
      }
    };
    checkScreens();
    window.addEventListener('resize', checkScreens);
    return () => window.removeEventListener('resize', checkScreens);
  }, []);

  // Canal de sincronização bidirecional entre janela principal e janela destacada
  const latestStateForSyncRef = useRef({});
  latestStateForSyncRef.current = {
    themeMode: localStorage.getItem('ma_theme_mode') || 'light',
    mapViewMode,
    savedStages,
    editingStageId,
    routeCoords,
    waypoints,
    selectedWaypointId,
    waypointCategories,
    previewStage,
    previewWaypoints,
    searchPreviewPin,
    activeTool,
    stageTitle: form.title ? `Dia ${form.day_number} — ${form.title}` : `Dia ${form.day_number}`,
  };

  const handlersForSyncRef = useRef({});
  handlersForSyncRef.current = {
    addWaypointAtCoords,
    handleSelectWaypoint,
    handleDragWaypointEnd,
    handleAddSearchPinAsWaypoint,
    handleAddSearchPinAsWalkStop,
  };

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel('motoatlas_detached_map_v1');
    mapChannelRef.current = ch;

    ch.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'DETACHED_READY') {
        setIsMapDetached(true);
        ch.postMessage({ type: 'STATE_SYNC', payload: latestStateForSyncRef.current });
      } else if (msg.type === 'DETACHED_CLOSED') {
        detachedWinRef.current = null;
        setIsMapDetached(false);
      } else if (msg.type === 'MAP_DBLCLICK' && msg.payload) {
        handlersForSyncRef.current.addWaypointAtCoords(msg.payload.lat, msg.payload.lng);
      } else if (msg.type === 'SELECT_WAYPOINT' && msg.payload) {
        const wp = latestStateForSyncRef.current.waypoints.find((w) => w.id === msg.payload.id);
        if (wp) {
          handlersForSyncRef.current.handleSelectWaypoint(wp, { zoomMap: false, scrollList: true });
        }
      } else if (msg.type === 'DRAG_WAYPOINT_END' && msg.payload) {
        handlersForSyncRef.current.handleDragWaypointEnd(msg.payload.id, {
          lat: msg.payload.lat,
          lng: msg.payload.lng,
        });
      } else if (msg.type === 'SET_ACTIVE_TOOL' && msg.payload?.tool) {
        setMapClickTarget('moto');
        setActiveTool(msg.payload.tool);
      } else if (msg.type === 'SET_MAP_VIEW_MODE' && msg.payload?.mode) {
        setMapViewMode(msg.payload.mode);
      } else if (msg.type === 'SEARCH_PIN_SELECTED' && msg.payload) {
        setSearchPreviewPin(msg.payload);
      } else if (msg.type === 'ADD_SEARCH_PIN_WAYPOINT') {
        handlersForSyncRef.current.handleAddSearchPinAsWaypoint();
      } else if (msg.type === 'ADD_SEARCH_PIN_WALK') {
        handlersForSyncRef.current.handleAddSearchPinAsWalkStop();
      } else if (msg.type === 'CLEAR_SEARCH_PIN') {
        setSearchPreviewPin(null);
      }
    };

    // Vigilância caso a janela externa seja fechada abruptamente (ex.: Alt+F4 ou crash)
    const watchdog = setInterval(() => {
      if (detachedWinRef.current && detachedWinRef.current.closed) {
        detachedWinRef.current = null;
        setIsMapDetached(false);
      }
    }, 1200);

    const closeOnMainUnload = () => {
      try {
        ch.postMessage({ type: 'CLOSE_DETACHED' });
      } catch (e) {}
    };
    window.addEventListener('beforeunload', closeOnMainUnload);

    return () => {
      clearInterval(watchdog);
      window.removeEventListener('beforeunload', closeOnMainUnload);
      ch.close();
    };
  }, []);

  // Enviar atualizações de estado para o mapa no 2.º monitor sempre que algo muda
  useEffect(() => {
    if (!isMapDetached || !mapChannelRef.current) return;
    mapChannelRef.current.postMessage({
      type: 'STATE_SYNC',
      payload: latestStateForSyncRef.current,
    });
  }, [
    isMapDetached,
    mapViewMode,
    savedStages,
    editingStageId,
    routeCoords,
    waypoints,
    selectedWaypointId,
    waypointCategories,
    previewStage,
    previewWaypoints,
    searchPreviewPin,
    activeTool,
    form.title,
    form.day_number,
  ]);

  // Limpar instância do Leaflet quando o mapa é destacado e reinicializar quando regressa
  useEffect(() => {
    if (isMapDetached && mapInstance.current) {
      try {
        mapInstance.current.remove();
      } catch (e) {}
      mapInstance.current = null;
      layerGroup.current = null;
    }
  }, [isMapDetached]);

  useEffect(() => {
    if (isMapDetached) return;
    if (mapInstance.current || !mapRef.current) return;
    const map = L.map(mapRef.current, { doubleClickZoom: false }).setView([38.75, -8.5], 6);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    layerGroup.current = L.layerGroup().addTo(map);

    map.on('dblclick', (e) => {
      if (mapClickTargetRef.current === 'walk' && selectedWaypointIdRef.current) {
        const targetWpId = selectedWaypointIdRef.current;
        skipFitBoundsOnceRef.current = true;
        setWaypoints((prev) =>
          prev.map((w) => {
            if (w.id !== targetWpId) return w;
            const currentList = Array.isArray(w.sub_itinerary) ? w.sub_itinerary : [];
            const newStop = {
              id: crypto.randomUUID(),
              time: w.arrival_time || '12:15',
              type: 'monument',
              title: `Local a pé #${currentList.length + 1}`,
              poi_id: '',
              reservation_ref: '',
              notes: '',
              latitude: e.latlng.lat,
              longitude: e.latlng.lng,
            };
            return {
              ...w,
              sub_itinerary: [...currentList, newStop],
            };
          })
        );
        return;
      }

      const tool = activeToolRef.current;
      const coords = routeCoordsRef.current;
      const kmFromStart = computeKmFromStart(coords, e.latlng.lat, e.latlng.lng);
      const cfg = getCategoryMeta(tool);

      const isWalkDay = stageRoadTypeRef.current === 'walking';
      const effectiveTool = isWalkDay ? 'moto_parking' : tool;
      const effectiveCfg = getCategoryMeta(effectiveTool);
      const newId = crypto.randomUUID();
      skipFitBoundsOnceRef.current = true;
      setSelectedWaypointId(newId);
      if (isWalkDay) {
        setMapClickTarget('walk');
      }
      const autoVia = !isWalkDay && isDefaultMandatoryStopType(effectiveTool);
      setWaypoints((prev) => {
        const nextList = [
          ...prev,
          {
            id: newId,
            name: isWalkDay
              ? `Ponto de Partida a Pé #${prev.length + 1}`
              : effectiveTool === 'moto_parking'
              ? `Estacionamento Motas #${prev.length + 1}`
              : `${effectiveCfg.shortLabel} #${prev.length + 1}`,
            waypoint_type: effectiveTool,
            latitude: e.latlng.lat,
            longitude: e.latlng.lng,
            km_from_start: isWalkDay ? 0 : kmFromStart,
            arrival_time: isWalkDay ? '09:30' : '',
            departure_time: isWalkDay ? '18:30' : '',
            stop_duration_minutes: isWalkDay
              ? 480
              : effectiveTool === 'moto_parking'
              ? 120
              : effectiveTool === 'restaurant'
              ? 75
              : effectiveTool === 'fuel' || effectiveTool === 'coffee_stop'
              ? 20
              : effectiveTool === 'viewpoint'
              ? 15
              : 0,
            is_via_point: autoVia,
            tz_mode: 'auto',
            detected_tz_offset_minutes: detectTimezoneOffsetMinutes(e.latlng.lat, e.latlng.lng),
            manual_tz_offset_minutes: detectTimezoneOffsetMinutes(e.latlng.lat, e.latlng.lng),
            sub_itinerary: [],
            notes: '',
          },
        ].sort((a, b) => (Number(a.km_from_start) || 0) - (Number(b.km_from_start) || 0));

        const cascadedList = !isWalkDay ? applyCascadeToWaypoints(nextList) : nextList;
        if (autoVia && autoRecalcOnToggleRef.current && coords.length >= 2 && recalcFnRef.current) {
          setTimeout(() => {
            recalcFnRef.current(cascadedList, true);
          }, 0);
        }
        return cascadedList;
      });
    });

    mapInstance.current = map;

    const ro = new ResizeObserver(() => {
      if (mapInstance.current) mapInstance.current.invalidateSize({ animate: false });
    });
    ro.observe(mapRef.current);
    return () => ro.disconnect();
  }, [showBuilderCard, isMapDetached]);

  useEffect(() => {
    if (!mapInstance.current) return;
    const t1 = setTimeout(() => {
      if (mapInstance.current) mapInstance.current.invalidateSize({ animate: false });
    }, 60);
    const t2 = setTimeout(() => {
      if (mapInstance.current) mapInstance.current.invalidateSize({ animate: false });
    }, 260);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [showSavedListCard, showStageDetailsSection, summaryLevel, isFormDrawerOpen]);

  useEffect(() => {
    if (!layerGroup.current || !mapInstance.current) return;
    layerGroup.current.clearLayers();
    markersByIdRef.current = {};

    if (mapViewMode === 'all') {
      const allBounds = [];

      savedStages.forEach((st, idx) => {
        const isEditedCurrently = st.id === editingStageId;
        const pts = isEditedCurrently && routeCoords.length > 0
          ? routeCoords
          : Array.isArray(st.route_geometry)
          ? st.route_geometry
          : [];
        const isWalkSt = st.road_type === 'walking' || (Number(st.estimated_distance_km) === 0 && pts.length === 0);

        if (pts.length > 0) {
          const color = MULTI_STAGE_PALETTE[idx % MULTI_STAGE_PALETTE.length];
          L.polyline(pts, { color: '#FFFFFF', weight: 7, opacity: 0.75 }).addTo(layerGroup.current);
          L.polyline(pts, { color, weight: 5, opacity: 0.95 })
            .bindPopup(
              `<b>Dia ${st.day_number}: ${st.title}</b><br>${st.origin_name} → ${st.destination_name}<br>${st.estimated_distance_km} km`
            )
            .on('click', () => handlePreviewStage(st))
            .addTo(layerGroup.current);

          pts.forEach((p) => allBounds.push(p));

          const startPt = pts[0];
          const dayIcon = L.divIcon({
            className: '',
            html: `<div class="stage-day-badge" style="border-color:${color}">Dia ${st.day_number}</div>`,
            iconSize: [48, 22],
            iconAnchor: [24, 11],
          });
          L.marker(startPt, { icon: dayIcon })
            .bindPopup(`<b>Dia ${st.day_number}: ${st.title}</b><br>Partida: ${st.origin_name}`)
            .addTo(layerGroup.current);

          if (idx === savedStages.length - 1) {
            const endPt = pts[pts.length - 1];
            const endIcon = L.divIcon({
              className: '',
              html: `<div class="stage-day-badge" style="background:#059669;border-color:#ffffff">🏁 Fim</div>`,
              iconSize: [52, 22],
              iconAnchor: [26, 11],
            });
            L.marker(endPt, { icon: endIcon })
              .bindPopup(`<b>Destino Final:</b> ${st.destination_name}`)
              .addTo(layerGroup.current);
          }
        }
      });

      if (!editingStageId && routeCoords.length > 0) {
        L.polyline(routeCoords, { color: '#1E466E', weight: 4.5, dashArray: '8, 8', opacity: 0.9 })
          .bindPopup('<b>Nova etapa (por guardar)</b>')
          .addTo(layerGroup.current);
        routeCoords.forEach((p) => allBounds.push(p));
      }

      if (allBounds.length > 0) {
        mapInstance.current.fitBounds(allBounds, { padding: [35, 35] });
      }
      return;
    }

    const activePreview = Boolean(previewStage && !editingStageId);
    const displayRouteCoords = activePreview
      ? Array.isArray(previewStage.route_geometry)
        ? previewStage.route_geometry
        : []
      : routeCoords;
    const displayWaypoints = activePreview ? previewWaypoints : waypoints;

    if (displayRouteCoords.length > 0) {
      L.polyline(displayRouteCoords, { color: '#C5CCD4', weight: 8, opacity: 0.8 }).addTo(layerGroup.current);
      const poly = L.polyline(displayRouteCoords, {
        color: activePreview ? '#2563eb' : '#1E466E',
        weight: 5,
        opacity: 0.95,
      }).addTo(layerGroup.current);

      // Arrastar o percurso diretamente no mapa (estilo Google Maps rubber-banding)
      if (!activePreview && isFormDrawerOpen && !isWalkingStage) {
        const hoverIcon = L.divIcon({
          className: '',
          html: `<div style="width:16px;height:16px;border-radius:999px;background:#ffffff;border:3.5px solid #2563eb;box-shadow:0 2px 8px rgba(0,0,0,0.45);cursor:grab;" title="Arrasta para desviar o percurso para outra estrada"></div>`,
          iconSize: [16, 16],
          iconAnchor: [8, 8],
        });

        const hoverHandle = L.marker(displayRouteCoords[0], {
          icon: hoverIcon,
          draggable: true,
          zIndexOffset: 900,
          opacity: 0,
        }).addTo(layerGroup.current);
        routeHoverHandleRef.current = hoverHandle;

        let previewRubberLine = null;

        poly.on('mousemove', (e) => {
          if (isDraggingRouteHandleRef.current) return;
          hoverHandle.setLatLng(e.latlng);
          hoverHandle.setOpacity(1);
        });

        poly.on('mouseout', () => {
          if (!isDraggingRouteHandleRef.current) {
            setTimeout(() => {
              if (!isDraggingRouteHandleRef.current && routeHoverHandleRef.current) {
                routeHoverHandleRef.current.setOpacity(0);
              }
            }, 350);
          }
        });

        hoverHandle.on('dragstart', (e) => {
          isDraggingRouteHandleRef.current = true;
          const startPos = e.target.getLatLng();
          previewRubberLine = L.polyline([startPos, startPos], {
            color: '#2563eb',
            weight: 3,
            dashArray: '6, 6',
            opacity: 0.85,
          }).addTo(layerGroup.current);
        });

        hoverHandle.on('drag', (e) => {
          if (previewRubberLine) {
            const pts = previewRubberLine.getLatLngs();
            previewRubberLine.setLatLngs([pts[0], e.target.getLatLng()]);
          }
        });

        hoverHandle.on('dragend', (e) => {
          isDraggingRouteHandleRef.current = false;
          if (previewRubberLine) {
            layerGroup.current.removeLayer(previewRubberLine);
            previewRubberLine = null;
          }
          const finalPos = e.target.getLatLng();
          hoverHandle.setOpacity(0);
          handleRubberBandRouteDrag(finalPos);
        });
      }

      if (!skipFitBoundsOnceRef.current) {
        mapInstance.current.fitBounds(poly.getBounds(), { padding: [30, 30] });
      }
    } else if (activePreview && displayWaypoints.length > 0 && !skipFitBoundsOnceRef.current) {
      const wpPts = displayWaypoints
        .filter((w) => typeof w.latitude === 'number' && typeof w.longitude === 'number')
        .map((w) => [w.latitude, w.longitude]);
      if (wpPts.length === 1) {
        mapInstance.current.setView(wpPts[0], 15);
      } else if (wpPts.length > 1) {
        mapInstance.current.fitBounds(wpPts, { padding: [40, 40] });
      }
    }
    skipFitBoundsOnceRef.current = false;

    displayWaypoints.forEach((wp) => {
      const cfg = getCategoryMeta(wp.waypoint_type);
      const isSelected = wp.id === selectedWaypointId;
      const isVia = Boolean(wp.is_via_point);
      const size = isSelected ? 34 : 28;
      const anchor = size / 2;
      const walkStops = Array.isArray(wp.sub_itinerary) ? wp.sub_itinerary : [];

      const timeRangeLabel =
        wp.arrival_time || wp.departure_time
          ? `<br><span style="color:#059669;font-weight:700">🕒 ${wp.arrival_time || '--:--'} → ${wp.departure_time || '--:--'}</span>`
          : '';
      const walkCountLabel =
        walkStops.length > 0 ? `<br>🚶 ${walkStops.length} paragem(ns) a pé` : '';
      const viaBadgePopup = isVia
        ? `<br><span style="color:#2563eb;font-weight:700">🛣️ Passagem obrigatória na rota</span>`
        : `<br><span style="opacity:0.75">📌 Apenas marcador (sem desvio)</span>`;

      const viaCornerDot = isVia
        ? `<span style="position:absolute;top:-4px;right:-4px;width:12px;height:12px;border-radius:999px;background:#2563eb;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,0.5)" title="Incluído no recálculo do traçado"></span>`
        : '';

      const icon = L.divIcon({
        className: '',
        html: `<div class="${isSelected ? 'wp-pin-selected' : ''}" style="position:relative;background:${cfg.color};width:${size}px;height:${size}px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:${isSelected ? 16 : 14}px;border:2px solid #FFFFFF;box-shadow:0 2px 6px rgba(0,0,0,0.45);cursor:grab;">${cfg.icon}${viaCornerDot}</div>`,
        iconSize: [size, size],
        iconAnchor: [anchor, anchor],
      });

      const marker = L.marker([wp.latitude, wp.longitude], {
        icon,
        draggable: true,
        autoPan: true,
        zIndexOffset: isSelected ? 1000 : isVia ? 500 : 0,
      })
        .bindPopup(`<b>${wp.name}</b><br><span style="font-size:11px;opacity:0.8">${cfg.label}</span><br>km ${wp.km_from_start}${viaBadgePopup}${timeRangeLabel}${walkCountLabel}`)
        .on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          skipFitBoundsOnceRef.current = true;
          handleSelectWaypoint(wp, { zoomMap: false, scrollList: true });
        })
        .on('dragstart', () => {
          skipFitBoundsOnceRef.current = true;
          setSelectedWaypointId(wp.id);
        })
        .on('drag', (e) => {
          const pos = e.target.getLatLng();
          const liveKm = computeKmFromStart(routeCoordsRef.current, pos.lat, pos.lng);
          e.target.setPopupContent(`<b>${wp.name}</b><br>km ${liveKm}`);
          if (!e.target.isPopupOpen()) e.target.openPopup();
        })
        .on('dragend', (e) => {
          const pos = e.target.getLatLng();
          handleDragWaypointEnd(wp.id, pos);
        })
        .addTo(layerGroup.current);

      markersByIdRef.current[wp.id] = marker;
      if (isSelected) {
        marker.openPopup();
      }

      const geoWalkStops = walkStops.filter(
        (s) => typeof s.latitude === 'number' && typeof s.longitude === 'number' && !isNaN(s.latitude) && !isNaN(s.longitude)
      );

      if (geoWalkStops.length > 0) {
        const walkLoopPoints = [
          [wp.latitude, wp.longitude],
          ...geoWalkStops.map((s) => [s.latitude, s.longitude]),
          [wp.latitude, wp.longitude],
        ];

        L.polyline(walkLoopPoints, {
          color: '#f59e0b',
          weight: isSelected ? 3.5 : 2.5,
          dashArray: '6, 7',
          opacity: isSelected ? 0.95 : 0.65,
        }).addTo(layerGroup.current);

        geoWalkStops.forEach((st, sIdx) => {
          const stCfg = WALK_STOP_TYPES[st.type] || WALK_STOP_TYPES.monument;
          const walkIcon = L.divIcon({
            className: '',
            html: `<div style="background:${stCfg.color};color:#fff;width:24px;height:24px;border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:12px;border:2px solid #fff;box-shadow:0 2px 5px rgba(0,0,0,0.45);cursor:grab;" title="${st.time || ''} ${st.title}">${sIdx + 1}</div>`,
            iconSize: [24, 24],
            iconAnchor: [12, 12],
          });

          L.marker([st.latitude, st.longitude], {
            icon: walkIcon,
            draggable: true,
          })
            .bindPopup(
              `<b>🚶 ${sIdx + 1}. ${st.title}</b><br>🕒 ${st.time || '--:--'}${
                st.reservation_ref ? `<br>🎟️ Ref: ${st.reservation_ref}` : ''
              }`
            )
            .on('click', (e) => {
              L.DomEvent.stopPropagation(e);
              setSelectedWaypointId(wp.id);
            })
            .on('dragend', (e) => {
              const pos = e.target.getLatLng();
              updateWalkStop(wp.id, st.id, { latitude: pos.lat, longitude: pos.lng });
            })
            .addTo(layerGroup.current);
        });
      }
    });
  }, [routeCoords, waypoints, mapViewMode, savedStages, editingStageId, previewStage, previewWaypoints, selectedWaypointId, waypointCategories, searchPreviewPin, isFormDrawerOpen, isWalkingStage]);

  function applyExtractedRoute(pts, fileName, extractedPins = []) {
    if (pts.length === 0) {
      alert('O ficheiro não contém pontos de rota válidos.');
      return;
    }
    const step = Math.max(1, Math.floor(pts.length / 400));
    const simplified = pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
    let totalKm = 0;
    for (let i = 1; i < pts.length; i++) {
      totalKm += haversineKm(pts[i - 1], pts[i]);
    }
    const roundedKm = Math.round(totalKm * 10) / 10;
    const cleanTitle = fileName.replace(/\.(gpx|kmz|kml)$/i, '');

    if (routeCoords.length > 0) {
      pushRouteSnapshot(routeCoords, waypoints, form.estimated_distance_km, form.estimated_duration_minutes);
    }

    setSelectedWaypointId(null);
    setMapViewMode('single');
    setRouteCoords(simplified);
    setBaseRouteCoords(simplified);
    setForm((prev) => ({
      ...prev,
      title: prev.title || cleanTitle,
      origin_name: prev.origin_name || 'Partida',
      destination_name: prev.destination_name || 'Chegada',
      estimated_distance_km: roundedKm,
      estimated_duration_minutes: Math.round((roundedKm / 68) * 60),
    }));

    if (extractedPins.length > 0) {
      const newWps = extractedPins.map((pin) => {
        const kmFromStart = computeKmFromStart(simplified, pin.latitude, pin.longitude);

        const lowerName = pin.name.toLowerCase();
        let wpType = 'meeting_point';
        if (lowerName.includes('parque') || lowerName.includes('estacion') || lowerName.includes('visita')) wpType = 'moto_parking';
        else if (lowerName.includes('gas') || lowerName.includes('combust') || lowerName.includes('repsol') || lowerName.includes('galp') || lowerName.includes('cepsa') || lowerName.includes('bp')) wpType = 'fuel';
        else if (lowerName.includes('restaurante') || lowerName.includes('almo') || lowerName.includes('jantar') || lowerName.includes('tasca')) wpType = 'restaurant';
        else if (lowerName.includes('portag') || lowerName.includes('peaje') || lowerName.includes('scut')) wpType = 'toll';
        else if (lowerName.includes('oficina') || lowerName.includes('pneu') || lowerName.includes('honda') || lowerName.includes('mecan')) wpType = 'workshop';
        else if (lowerName.includes('hotel') || lowerName.includes('aloj') || lowerName.includes('pousada') || lowerName.includes('hostel')) wpType = 'hotel';
        else if (lowerName.includes('zbe') || lowerName.includes('alerta') || lowerName.includes('radar')) wpType = 'zbe_warning';
        else if (lowerName.includes('caf') || lowerName.includes('pastelaria')) wpType = 'coffee_stop';
        else if (lowerName.includes('miradouro') || lowerName.includes('vista')) wpType = 'viewpoint';

        return {
          id: crypto.randomUUID(),
          name: pin.name,
          waypoint_type: wpType,
          latitude: pin.latitude,
          longitude: pin.longitude,
          km_from_start: kmFromStart,
          arrival_time: '',
          departure_time: '',
          is_via_point: false,
          tz_mode: 'auto',
          detected_tz_offset_minutes: detectTimezoneOffsetMinutes(pin.latitude, pin.longitude),
          manual_tz_offset_minutes: detectTimezoneOffsetMinutes(pin.latitude, pin.longitude),
          sub_itinerary: [],
          notes: pin.notes,
        };
      });
      setWaypoints((prev) => [...prev, ...newWps].sort((a, b) => a.km_from_start - b.km_from_start));
    }
  }

  async function handleRouteFileUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsFormDrawerOpen(true);
    setShowBuilderCard(true);
    const lower = file.name.toLowerCase();

    try {
      if (lower.endsWith('.gpx')) {
        const text = await file.text();
        const xml = new DOMParser().parseFromString(text, 'text/xml');
        const pts = Array.from(xml.querySelectorAll('trkpt, rtept')).map((p) => [
          parseFloat(p.getAttribute('lat')),
          parseFloat(p.getAttribute('lon')),
        ]);
        applyExtractedRoute(pts, file.name);
      } else if (lower.endsWith('.kml')) {
        const text = await file.text();
        const { routePoints, extractedPins } = parseKmlString(text);
        applyExtractedRoute(routePoints, file.name, extractedPins);
      } else if (lower.endsWith('.kmz')) {
        const arrayBuffer = await file.arrayBuffer();
        const zip = await JSZip.loadAsync(arrayBuffer);
        const kmlFileName = Object.keys(zip.files).find((name) => name.toLowerCase().endsWith('.kml'));
        if (!kmlFileName) {
          return alert('O ficheiro KMZ não contém nenhum mapa KML válido no interior.');
        }
        const kmlText = await zip.files[kmlFileName].async('text');
        const { routePoints, extractedPins } = parseKmlString(kmlText);
        applyExtractedRoute(routePoints, file.name, extractedPins);
      } else {
        alert('Formato não suportado. Escolhe .GPX, .KMZ ou .KML.');
      }
    } catch (err) {
      alert('Erro ao ler ficheiro de rota: ' + err.message);
    } finally {
      e.target.value = '';
    }
  }

  function clearPreviewStage() {
    setPreviewStage(null);
    setPreviewWaypoints([]);
    if (!editingStageId && !isFormDrawerOpen) {
      setMapViewMode('all');
    }
  }

  async function handlePreviewStage(stage) {
    if (editingStageId === stage.id) return;
    if (previewStage?.id === stage.id) {
      clearPreviewStage();
      return;
    }

    setLoadingPreview(true);
    setShowBuilderCard(true);
    setIsFormDrawerOpen(false);
    setMapViewMode('single');
    setSelectedWaypointId(null);

    try {
      const { data: wpsData, error } = await supabase
        .from('route_waypoints')
        .select('*')
        .eq('stage_id', stage.id)
        .order('km_from_start', { ascending: true });

      if (error) throw error;

      skipFitBoundsOnceRef.current = false;
      setPreviewStage(stage);
      setPreviewWaypoints(
        (wpsData || []).map((w) => ({
          ...w,
          sub_itinerary: Array.isArray(w.sub_itinerary) ? w.sub_itinerary : [],
        }))
      );
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      console.error('Erro ao carregar pré-visualização da etapa:', err);
    } finally {
      setLoadingPreview(false);
    }
  }

  function escapeHtmlForPrint(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function handlePrintStagePdf(stage, activeEditingWaypoints = null) {
    if (!stage) return;
    setPrintingStageId(stage.id || 'current');
    setStatusMsg(null);
    try {
      let rawWps = Array.isArray(activeEditingWaypoints) ? activeEditingWaypoints : null;
      if (!rawWps) {
        if (editingStageId === stage.id && waypoints.length > 0) {
          rawWps = waypoints;
        } else {
          const { data: wpsData, error: wpErr } = await supabase
            .from('route_waypoints')
            .select('*')
            .eq('stage_id', stage.id)
            .order('km_from_start', { ascending: true });
          if (wpErr) throw wpErr;
          rawWps = wpsData || [];
        }
      }

      const isWalkDay =
        stage.road_type === 'walking' ||
        (Number(stage.estimated_distance_km) === 0 && (!Array.isArray(stage.route_geometry) || stage.route_geometry.length === 0));

      const sortedWps = [...rawWps].sort(
        (a, b) => (Number(a.km_from_start) || 0) - (Number(b.km_from_start) || 0)
      );

      // Recalcula a timeline se houver pontos mas ainda não tiverem horários/troços calculados
      let computedWps = sortedWps;
      let totalStopMins = 0;
      let borderCount = 0;
      if (!isWalkDay && sortedWps.length > 0) {
        const startT = sortedWps[0]?.departure_time || sortedWps[0]?.arrival_time || stageDepartureTime || '08:30';
        const timelineRes = recalculateStageTimeline({
          startTimeStr: startT,
          waypoints: sortedWps,
          totalDistanceKm: Number(stage.estimated_distance_km) || 0,
          totalRidingMinutes: Number(stage.estimated_duration_minutes) || 0,
          routePreference: 'fastest',
          maxAutonomyKm: idealRefuelKm || 230,
        });
        computedWps = timelineRes.updatedWaypoints;
        totalStopMins = timelineRes.totalStopMinutes;
        borderCount = timelineRes.borderCrossingsCount;
      } else {
        totalStopMins = sortedWps.reduce(
          (acc, w, i) => (i === sortedWps.length - 1 ? acc : acc + (Number(w.stop_duration_minutes) || 0)),
          0
        );
      }

      const rideMins = Number(stage.estimated_duration_minutes) || 0;
      const totalDayMins = rideMins + totalStopMins;
      const firstDep = computedWps[0]?.departure_time || computedWps[0]?.arrival_time || '';
      const lastArr = computedWps.length > 0 ? computedWps[computedWps.length - 1]?.arrival_time || '' : '';

      const formattedDate = stage.stage_date
        ? new Date(`${stage.stage_date}T00:00:00`).toLocaleDateString('pt-PT', {
            weekday: 'long',
            day: '2-digit',
            month: 'long',
            year: 'numeric',
          })
        : '';

      const bikeSummaryHtml =
        !isWalkDay && riderProfile && (riderProfile.modelName || riderProfile.tankLiters)
          ? `<div class="meta-pill">🏍️ <b>${escapeHtmlForPrint(riderProfile.modelName || 'Mota')}</b>${
              idealRefuelKm ? ` · Autonomia ideal: <b>${idealRefuelKm} km</b>` : ''
            }</div>`
          : '';

      const narrativeHtml = (stage.editorial_narrative || '').trim()
        ? `<div class="narrative-box">
            <div class="section-kicker">📖 Apresentação da Etapa</div>
            <div class="narrative-text">${escapeHtmlForPrint(stage.editorial_narrative.trim()).replace(/\n/g, '<br/>')}</div>
          </div>`
        : '';

      const alertsHtml = (stage.traffic_zbe_alerts || '').trim()
        ? `<div class="alert-box">
            <strong>⚠️ Alertas de Trânsito / ZBE / Fronteira:</strong>
            <span>${escapeHtmlForPrint(stage.traffic_zbe_alerts.trim()).replace(/\n/g, '<br/>')}</span>
          </div>`
        : '';

      const waypointsHtml =
        computedWps.length === 0
          ? `<p class="empty-msg">Esta etapa ainda não tem paragens ou pontos de passagem registados.</p>`
          : computedWps
              .map((wp, idx) => {
                const cat = getCategoryMeta(wp.waypoint_type);
                const walkList = Array.isArray(wp.sub_itinerary) ? wp.sub_itinerary : [];
                const isFuel = wp.waypoint_type === 'fuel';
                const tzCode =
                  resolveWaypointTimezoneOffset(wp) === 60
                    ? 'ES +1h'
                    : resolveWaypointTimezoneOffset(wp) === -60
                    ? 'AZ -1h'
                    : 'PT';

                const timeWindow =
                  wp.arrival_time && wp.departure_time && wp.arrival_time !== wp.departure_time
                    ? `${wp.arrival_time} → ${wp.departure_time}`
                    : wp.arrival_time || wp.departure_time || '--:--';

                const walkSubHtml =
                  walkList.length > 0
                    ? `<div class="walk-block">
                        <div class="walk-header">🚶 Roteiro a Pé &amp; Visitas (${walkList.length} ${
                        walkList.length === 1 ? 'passo' : 'passos'
                      })</div>
                        <div class="walk-list">
                          ${walkList
                            .map((st, sIdx) => {
                              const wType = WALK_STOP_TYPES[st.type] || WALK_STOP_TYPES.monument;
                              const timeSpan = st.end_time ? `${st.time || '--:--'} – ${st.end_time}` : st.time || '--:--';
                              const durTag =
                                Number(st.duration_minutes) > 0 ? ` · ${st.duration_minutes} min` : '';
                              return `<div class="walk-item">
                                <div class="walk-item-top">
                                  <span class="walk-num">${sIdx + 1}</span>
                                  <span class="walk-time">${escapeHtmlForPrint(timeSpan)}${escapeHtmlForPrint(durTag)}</span>
                                  <span class="walk-type">${wType.icon} ${escapeHtmlForPrint(wType.label)}</span>
                                </div>
                                <div class="walk-title">${escapeHtmlForPrint(st.title || 'Paragem a pé')}</div>
                                ${
                                  st.place_badge
                                    ? `<div class="walk-badge">${escapeHtmlForPrint(st.place_badge)}</div>`
                                    : ''
                                }
                                ${
                                  st.walk_to_next_label
                                    ? `<div class="walk-next">👣 Deslocação seguinte: ${escapeHtmlForPrint(
                                        st.walk_to_next_label
                                      )}</div>`
                                    : ''
                                }
                                ${
                                  st.notes
                                    ? `<div class="walk-notes">${escapeHtmlForPrint(st.notes).replace(
                                        /\n/g,
                                        '<br/>'
                                      )}</div>`
                                    : ''
                                }
                              </div>`;
                            })
                            .join('')}
                        </div>
                      </div>`
                    : '';

                return `<div class="wp-card ${isFuel ? 'wp-fuel' : ''}">
                  <div class="wp-header">
                    <div class="wp-title-row">
                      <span class="wp-index" style="background:${cat.color}">${idx + 1}</span>
                      <span class="wp-icon">${cat.icon}</span>
                      <span class="wp-name">${escapeHtmlForPrint(wp.name)}</span>
                      <span class="wp-cat">${escapeHtmlForPrint(cat.shortLabel || cat.label)}</span>
                    </div>
                    <div class="wp-metrics">
                      ${!isWalkDay ? `<span class="wp-km">km ${Number(wp.km_from_start) || 0}</span>` : ''}
                      <span class="wp-time">🕒 ${escapeHtmlForPrint(timeWindow)}</span>
                      ${
                        Number(wp.stop_duration_minutes) > 0
                          ? `<span class="wp-stop">⏸️ ${escapeHtmlForPrint(
                              formatMinutesToHoursAndMinutes(wp.stop_duration_minutes)
                            )}</span>`
                          : ''
                      }
                    </div>
                  </div>
                  <div class="wp-submeta">
                    ${
                      wp.is_via_point && !isWalkDay
                        ? `<span class="tag tag-blue">🛣️ Na rota</span>`
                        : !isWalkDay
                        ? `<span class="tag">📌 Marcador</span>`
                        : ''
                    }
                    ${
                      wp.leg_road_label && idx > 0 && !isWalkDay
                        ? `<span class="tag">${escapeHtmlForPrint(wp.leg_road_label)} (${wp.leg_avg_speed_kmh} km/h)</span>`
                        : ''
                    }
                    ${
                      wp.border_crossed
                        ? `<span class="tag tag-amber">🌍 Fronteira (${
                            wp.border_delta_minutes > 0 ? '+1h' : '-1h'
                          } · ${tzCode})</span>`
                        : ''
                    }
                    ${
                      wp.fuel_warning && !isWalkDay
                        ? `<span class="tag tag-red">⛽ ${wp.km_since_fuel} km desde último abastecimento!</span>`
                        : ''
                    }
                    <span class="tag">GPS: ${Number(wp.latitude).toFixed(5)}, ${Number(wp.longitude).toFixed(5)}</span>
                  </div>
                  ${
                    (wp.notes || '').trim()
                      ? `<div class="wp-notes">${escapeHtmlForPrint(wp.notes.trim()).replace(/\n/g, '<br/>')}</div>`
                      : ''
                  }
                  ${walkSubHtml}
                </div>`;
              })
              .join('');

      const htmlDoc = `<!DOCTYPE html>
<html lang="pt-PT">
<head>
  <meta charset="UTF-8" />
  <title>Roadbook — Dia ${stage.day_number}: ${escapeHtmlForPrint(stage.title)}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm 14mm 16mm 14mm; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Arial, sans-serif;
      color: #0f172a;
      background: #ffffff;
      margin: 0;
      padding: 0;
      font-size: 11pt;
      line-height: 1.45;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .print-toolbar {
      background: #1E466E;
      color: #fff;
      padding: 10px 18px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 13px;
    }
    .print-toolbar button {
      background: #10b981;
      color: #fff;
      border: none;
      padding: 7px 14px;
      border-radius: 6px;
      font-weight: 700;
      cursor: pointer;
      font-size: 13px;
    }
    @media print {
      .print-toolbar { display: none !important; }
    }
    .page-wrap { max-width: 820px; margin: 0 auto; padding: 18px 22px; }
    @media print { .page-wrap { max-width: 100%; padding: 0; } }
    .hero {
      border-bottom: 2.5px solid #1E466E;
      padding-bottom: 12px;
      margin-bottom: 14px;
    }
    .brand-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 9.5pt;
      color: #475569;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      font-weight: 700;
      margin-bottom: 4px;
    }
    h1 {
      font-size: 18pt;
      margin: 2px 0 4px 0;
      color: #0f172a;
      line-height: 1.2;
    }
    .route-line {
      font-size: 11pt;
      color: #1E466E;
      font-weight: 600;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-top: 12px;
    }
    .kpi-box {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 8px 10px;
    }
    .kpi-label { font-size: 8.5pt; color: #64748b; text-transform: uppercase; font-weight: 700; }
    .kpi-val { font-size: 12.5pt; font-weight: 800; color: #0f172a; margin-top: 2px; }
    .meta-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 10px;
    }
    .meta-pill {
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      color: #1e3a8a;
      border-radius: 999px;
      padding: 3px 10px;
      font-size: 9pt;
    }
    .narrative-box {
      background: #f8fafc;
      border-left: 4px solid #1E466E;
      padding: 10px 14px;
      border-radius: 0 8px 8px 0;
      margin-bottom: 14px;
    }
    .section-kicker {
      font-size: 9pt;
      font-weight: 800;
      text-transform: uppercase;
      color: #1E466E;
      margin-bottom: 4px;
    }
    .narrative-text { font-size: 10pt; color: #1e293b; }
    .alert-box {
      background: #fef2f2;
      border: 1px solid #fecaca;
      border-left: 4px solid #dc2626;
      color: #7f1d1d;
      padding: 8px 12px;
      border-radius: 6px;
      font-size: 9.5pt;
      margin-bottom: 14px;
    }
    .section-title {
      font-size: 12pt;
      font-weight: 800;
      color: #0f172a;
      margin: 14px 0 8px 0;
      padding-bottom: 4px;
      border-bottom: 1px solid #e2e8f0;
    }
    .wp-card {
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 10px 12px;
      margin-bottom: 10px;
      background: #ffffff;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .wp-fuel {
      border-color: #93c5fd;
      background: #f8fbff;
    }
    .wp-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 8px;
    }
    .wp-title-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .wp-index {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 20px;
      height: 20px;
      border-radius: 999px;
      color: #fff;
      font-size: 9pt;
      font-weight: 800;
    }
    .wp-icon { font-size: 12pt; }
    .wp-name { font-size: 11pt; font-weight: 800; color: #0f172a; }
    .wp-cat {
      font-size: 8.5pt;
      background: #f1f5f9;
      color: #334155;
      padding: 1px 7px;
      border-radius: 999px;
      font-weight: 600;
    }
    .wp-metrics {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 9.5pt;
      font-weight: 700;
      white-space: nowrap;
    }
    .wp-km { color: #1E466E; font-family: monospace; }
    .wp-time { color: #047857; font-family: monospace; }
    .wp-stop { color: #b45309; }
    .wp-submeta {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      margin-top: 6px;
    }
    .tag {
      font-size: 8.5pt;
      padding: 1px 6px;
      border-radius: 4px;
      background: #f1f5f9;
      color: #475569;
    }
    .tag-blue { background: #dbeafe; color: #1e40af; font-weight: 600; }
    .tag-amber { background: #fef3c7; color: #92400e; font-weight: 600; }
    .tag-red { background: #fee2e2; color: #991b1b; font-weight: 700; }
    .wp-notes {
      margin-top: 6px;
      padding-top: 6px;
      border-top: 1px dashed #e2e8f0;
      font-size: 9.5pt;
      color: #334155;
    }
    .walk-block {
      margin-top: 8px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 8px 10px;
    }
    .walk-header {
      font-size: 9.5pt;
      font-weight: 800;
      color: #1E466E;
      margin-bottom: 6px;
    }
    .walk-item {
      border-left: 2.5px solid #6ba5d8;
      padding-left: 8px;
      margin-bottom: 7px;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .walk-item:last-child { margin-bottom: 0; }
    .walk-item-top { display: flex; align-items: center; gap: 6px; font-size: 8.5pt; }
    .walk-num {
      background: #1E466E;
      color: #fff;
      font-weight: 700;
      border-radius: 4px;
      padding: 0 5px;
    }
    .walk-time { font-family: monospace; font-weight: 700; color: #047857; }
    .walk-type { color: #475569; font-weight: 600; }
    .walk-title { font-size: 9.5pt; font-weight: 700; color: #0f172a; margin-top: 1px; }
    .walk-badge { font-size: 8pt; color: #1d4ed8; }
    .walk-next { font-size: 8.5pt; color: #0369a1; font-weight: 600; margin-top: 1px; }
    .walk-notes { font-size: 9pt; color: #334155; margin-top: 2px; }
    .footer-note {
      margin-top: 16px;
      padding-top: 8px;
      border-top: 1px solid #cbd5e1;
      font-size: 8.5pt;
      color: #64748b;
      display: flex;
      justify-content: space-between;
    }
  </style>
</head>
<body>
  <div class="print-toolbar">
    <span>📄 Pré-visualização de Impressão A4 — <b>MotoAtlas Studio</b></span>
    <button onclick="window.print()">🖨️ Imprimir / Guardar PDF</button>
  </div>
  <div class="page-wrap">
    <div class="hero">
      <div class="brand-row">
        <span>🏍️ MotoAtlas Studio · Plano do Dia</span>
        <span>${escapeHtmlForPrint(tripTitle || 'Roteiro de Mototurismo')}${formattedDate ? ` · ${escapeHtmlForPrint(formattedDate)}` : ''}</span>
      </div>
      <h1>Dia ${stage.day_number} — ${escapeHtmlForPrint(stage.title)}</h1>
      <div class="route-line">
        ${
          isWalkDay || stage.origin_name === stage.destination_name
            ? `🥾 Dia a Pé / Exploração Local: ${escapeHtmlForPrint(stage.origin_name)}`
            : `📍 ${escapeHtmlForPrint(stage.origin_name)} → ${escapeHtmlForPrint(stage.destination_name)}`
        }
      </div>

      <div class="kpi-grid">
        <div class="kpi-box">
          <div class="kpi-label">${isWalkDay ? 'Modalidade' : 'Distância Etapa'}</div>
          <div class="kpi-val">${isWalkDay ? '🥾 Dia a Pé' : `${Number(stage.estimated_distance_km) || 0} km`}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">${isWalkDay ? 'Visitas' : 'Condução'}</div>
          <div class="kpi-val">${isWalkDay ? `${computedWps.length} locais` : formatMinutesToHoursAndMinutes(rideMins)}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">Paragens &amp; Pausas</div>
          <div class="kpi-val">${formatMinutesToHoursAndMinutes(totalStopMins)}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">Janela Horária</div>
          <div class="kpi-val">${
            firstDep && lastArr
              ? `${escapeHtmlForPrint(firstDep)} → ${escapeHtmlForPrint(lastArr)}`
              : isWalkDay
              ? 'Livre'
              : formatMinutesToHoursAndMinutes(totalDayMins)
          }</div>
        </div>
      </div>

      <div class="meta-bar">
        ${bikeSummaryHtml}
        <div class="meta-pill">📍 <b>${computedWps.length}</b> pontos planeados</div>
        ${borderCount > 0 ? `<div class="meta-pill">🌍 <b>${borderCount}</b> mudança(s) de fuso horário</div>` : ''}
      </div>
    </div>

    ${narrativeHtml}
    ${alertsHtml}

    <div class="section-title">🗺️ Cronograma Detalhado &amp; Paragens</div>
    ${waypointsHtml}

    <div class="footer-note">
      <span>Gerado por MotoAtlas Studio</span>
      <span>Emitido em ${new Date().toLocaleDateString('pt-PT')}</span>
    </div>
  </div>
  <script>
    window.addEventListener('load', function () {
      setTimeout(function () { window.print(); }, 250);
    });
  </script>
</body>
</html>`;

      const printWin = window.open('', '_blank', 'width=940,height=840');
      if (!printWin) {
        setStatusMsg({
          type: 'error',
          text: 'O navegador bloqueou a janela de impressão. Permite pop-ups para este site e tenta novamente.',
        });
        return;
      }
      printWin.document.open();
      printWin.document.write(htmlDoc);
      printWin.document.close();
    } catch (err) {
      setStatusMsg({
        type: 'error',
        text: `Erro ao preparar o PDF da etapa: ${err.message || err}`,
      });
    } finally {
      setPrintingStageId(null);
    }
  }

  async function handleEditStage(stage) {
    clearPreviewStage();
    setLoadingEdit(true);
    setStatusMsg(null);
    setStageCoverError(false);
    setSelectedWaypointId(null);
    setMapClickTarget('moto');
    setShowBuilderCard(true);
    setMapViewMode('single');
    setRouteHistory([]);
    try {
      const { data: wpsData, error: wpErr } = await supabase
        .from('route_waypoints')
        .select('*')
        .eq('stage_id', stage.id)
        .order('km_from_start', { ascending: true });

      if (wpErr) throw wpErr;

      setEditingStageId(stage.id);
      setIsFormDrawerOpen(true);
      setShowStageDetailsSection(false);
      setShowStageIntroQuickBox(true);
      const loadedRoadType =
        stage.road_type ||
        (Number(stage.estimated_distance_km) === 0 && (!Array.isArray(stage.route_geometry) || stage.route_geometry.length === 0)
          ? 'walking'
          : 'motorcycle');
      setForm({
        day_number: stage.day_number ?? 1,
        stage_date: stage.stage_date || '',
        title: stage.title || '',
        origin_name: stage.origin_name || '',
        destination_name: stage.destination_name || '',
        estimated_distance_km: stage.estimated_distance_km ?? 0,
        estimated_duration_minutes: stage.estimated_duration_minutes ?? 0,
        traffic_zbe_alerts: stage.traffic_zbe_alerts || '',
        editorial_narrative: stage.editorial_narrative || '',
        hero_photo_url: stage.hero_photo_url || '',
        road_type: loadedRoadType,
      });

      const activeGeom = Array.isArray(stage.route_geometry) ? stage.route_geometry : [];
      const pureBaseGeom =
        Array.isArray(stage.base_route_geometry) && stage.base_route_geometry.length >= 2
          ? stage.base_route_geometry
          : activeGeom;

      setRouteCoords(activeGeom);
      setBaseRouteCoords(pureBaseGeom);
      setLegDurationsMinutes(null);
      const loadedWps = (wpsData || []).map((w) => {
        const inferredStop =
          typeof w.stop_duration_minutes === 'number'
            ? w.stop_duration_minutes
            : computeDurationMinutes(w.arrival_time, w.departure_time) || 0;
        return {
          id: w.id || crypto.randomUUID(),
          name: w.name,
          waypoint_type: w.waypoint_type,
          latitude: w.latitude,
          longitude: w.longitude,
          km_from_start: w.km_from_start,
          arrival_time: w.arrival_time || '',
          departure_time: w.departure_time || '',
          stop_duration_minutes: inferredStop,
          is_via_point: Boolean(w.is_via_point),
          tz_mode: w.tz_mode || 'auto',
          detected_tz_offset_minutes: detectTimezoneOffsetMinutes(w.latitude, w.longitude),
          manual_tz_offset_minutes:
            typeof w.manual_tz_offset_minutes === 'number'
              ? w.manual_tz_offset_minutes
              : detectTimezoneOffsetMinutes(w.latitude, w.longitude),
          sub_itinerary: Array.isArray(w.sub_itinerary) ? w.sub_itinerary : [],
          notes: w.notes || '',
        };
      });
      if (loadedWps.length > 0 && (loadedWps[0].departure_time || loadedWps[0].arrival_time)) {
        setStageDepartureTime(loadedWps[0].departure_time || loadedWps[0].arrival_time);
      } else {
        setStageDepartureTime('08:30');
      }
      // Recalcula alertas de autonomia dos pontos carregados com base nos km ideais atuais da mota
      let runningFuelKm = 0;
      const syncedWps = loadedWps.map((wp, idx) => {
        const currKm = Number(wp.km_from_start) || 0;
        const kmSinceFuel = Math.round((currKm - runningFuelKm) * 10) / 10;
        const fuel_warning = kmSinceFuel > idealRefuelKm;
        if (wp.waypoint_type === 'fuel' || idx === 0) {
          runningFuelKm = currKm;
        }
        return {
          ...wp,
          km_since_fuel: kmSinceFuel,
          fuel_warning,
        };
      });
      setNearbyFuelStations([]);
      setFuelSearchError('');
      setAcknowledgedFuelKey('');
      setWaypoints(syncedWps);

      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      alert('Erro ao abrir etapa para edição: ' + err.message);
    } finally {
      setLoadingEdit(false);
    }
  }

  function startCreatingNewStage() {
    clearPreviewStage();
    setEditingStageId(null);
    setIsFormDrawerOpen(true);
    setShowBuilderCard(true);
    setShowStageDetailsSection(true);
    setShowStageIntroQuickBox(false);
    setSelectedWaypointId(null);
    setMapClickTarget('moto');
    setMapViewMode('single');
    setRouteCoords([]);
    setBaseRouteCoords([]);
    setRouteHistory([]);
    setLegDurationsMinutes(null);
    setRouteAnnotations(null);
    setStageDepartureTime('08:30');
    setWaypoints([]);
    setNearbyFuelStations([]);
    setFuelSearchError('');
    setAcknowledgedFuelKey('');
    setStatusMsg(null);
    setStageCoverError(false);

    const sorted = [...savedStages].sort((a, b) => (a.day_number || 0) - (b.day_number || 0));
    const lastStage = sorted.length > 0 ? sorted[sorted.length - 1] : null;
    const nextDay = lastStage ? (Number(lastStage.day_number) || 0) + 1 : 1;
    let nextDate = '';
    if (lastStage?.stage_date) {
      const dt = new Date(`${lastStage.stage_date}T12:00:00`);
      if (!Number.isNaN(dt.getTime())) {
        dt.setDate(dt.getDate() + 1);
        nextDate = dt.toISOString().slice(0, 10);
      }
    }

    setForm({
      day_number: nextDay,
      stage_date: nextDate,
      title: '',
      origin_name: lastStage?.destination_name || '',
      destination_name: '',
      estimated_distance_km: 0,
      estimated_duration_minutes: 0,
      traffic_zbe_alerts: '',
      editorial_narrative: '',
      hero_photo_url: '',
      road_type: 'motorcycle',
    });
  }

  function cancelEditing(resetDay = true) {
    clearPreviewStage();
    setEditingStageId(null);
    setIsFormDrawerOpen(false);
    setMapViewMode('all');
    setShowStageDetailsSection(true);
    setShowStageIntroQuickBox(false);
    setSelectedWaypointId(null);
    setMapClickTarget('moto');
    setRouteCoords([]);
    setBaseRouteCoords([]);
    setRouteHistory([]);
    setLegDurationsMinutes(null);
    setRouteAnnotations(null);
    setStageDepartureTime('08:30');
    setWaypoints([]);
    setStatusMsg(null);
    setStageCoverError(false);
    setForm({
      day_number: resetDay && savedStages.length > 0 ? Math.max(...savedStages.map((s) => s.day_number)) + 1 : 1,
      stage_date: '',
      title: '',
      origin_name: '',
      destination_name: '',
      estimated_distance_km: 0,
      estimated_duration_minutes: 0,
      traffic_zbe_alerts: '',
      editorial_narrative: '',
      hero_photo_url: '',
      road_type: 'motorcycle',
    });
  }

  function updateWaypointField(id, patch) {
    skipFitBoundsOnceRef.current = true;
    setWaypoints((prev) => {
      const mapped = prev.map((w) => (w.id === id ? { ...w, ...patch } : w));
      const affectsSchedule =
        patch.stop_duration_minutes !== undefined ||
        patch.departure_time !== undefined ||
        patch.arrival_time !== undefined ||
        patch.is_via_point !== undefined ||
        patch.tz_mode !== undefined ||
        patch.manual_tz_offset_minutes !== undefined;
      const cascaded = affectsSchedule ? applyCascadeToWaypoints(mapped) : mapped;
      if (patch.waypoint_type !== undefined || patch.km_from_start !== undefined) {
        let lastFuelKm = 0;
        return cascaded.map((wp, idx) => {
          const currKm = Number(wp.km_from_start) || 0;
          const kmSinceFuel = Math.round((currKm - lastFuelKm) * 10) / 10;
          const fuel_warning = kmSinceFuel > idealRefuelKm;
          if (wp.waypoint_type === 'fuel' || idx === 0) {
            lastFuelKm = currKm;
          }
          return { ...wp, km_since_fuel: kmSinceFuel, fuel_warning };
        });
      }
      return cascaded;
    });
  }

  async function handleSave(e) {
    e.preventDefault();
    if (!tripId) {
      setStatusMsg({ type: 'error', text: 'Seleciona ou cria uma viagem primeiro.' });
      return;
    }

    setSaving(true);
    setStatusMsg(null);

    try {
      const effectiveBase =
        baseRouteCoords.length > 0 ? baseRouteCoords : routeCoords.length > 0 ? routeCoords : null;

      const isWalk = form.road_type === 'walking';
      const payload = {
        trip_id: tripId,
        day_number: Number(form.day_number) || 1,
        stage_date: form.stage_date || null,
        title: form.title.trim(),
        origin_name: form.origin_name.trim(),
        destination_name: (form.destination_name.trim() || form.origin_name.trim()),
        estimated_distance_km: isWalk ? 0 : Number(form.estimated_distance_km) || 0,
        estimated_duration_minutes: isWalk ? 0 : Number(form.estimated_duration_minutes) || 0,
        route_geometry: !isWalk && routeCoords.length > 0 ? routeCoords : null,
        base_route_geometry: !isWalk ? effectiveBase : null,
        traffic_zbe_alerts: form.traffic_zbe_alerts.trim() || null,
        editorial_narrative: (form.editorial_narrative || '').trim() || null,
        hero_photo_url: (form.hero_photo_url || '').trim() || null,
        road_type: form.road_type || 'motorcycle',
      };

      let targetStageId = editingStageId;

      if (editingStageId) {
        const { error: updErr } = await supabase
          .from('stages')
          .update(payload)
          .eq('id', editingStageId);
        if (updErr) {
          if (updErr.message && updErr.message.includes('base_route_geometry')) {
            throw new Error(
              'Executa o ficheiro "supabase-migration-v9.0.0.sql" no SQL Editor do Supabase para criar a coluna base_route_geometry.'
            );
          }
          throw updErr;
        }

        const { error: delWpErr } = await supabase
          .from('route_waypoints')
          .delete()
          .eq('stage_id', editingStageId);
        if (delWpErr) throw delWpErr;
      } else {
        const { data: stage, error } = await supabase
          .from('stages')
          .insert([payload])
          .select()
          .single();
        if (error) {
          if (error.message && error.message.includes('base_route_geometry')) {
            throw new Error(
              'Executa o ficheiro "supabase-migration-v9.0.0.sql" no SQL Editor do Supabase para criar a coluna base_route_geometry.'
            );
          }
          throw error;
        }
        targetStageId = stage.id;
      }

      const finalWaypointsToSave =
        !isWalk && waypoints.length > 0 ? applyCascadeToWaypoints(waypoints, stageDepartureTime) : waypoints;

      if (finalWaypointsToSave.length > 0 && targetStageId) {
        const wpRows = finalWaypointsToSave.map((w, idx) => ({
          stage_id: targetStageId,
          order_index: idx + 1,
          name: w.name,
          waypoint_type: w.waypoint_type,
          latitude: w.latitude,
          longitude: w.longitude,
          km_from_start: w.km_from_start,
          arrival_time: w.arrival_time || null,
          departure_time: w.departure_time || null,
          stop_duration_minutes: Math.max(0, Number(w.stop_duration_minutes) || 0),
          is_via_point: Boolean(w.is_via_point),
          tz_mode: w.tz_mode || 'auto',
          manual_tz_offset_minutes: resolveWaypointTimezoneOffset(w),
          sub_itinerary: Array.isArray(w.sub_itinerary) ? w.sub_itinerary : [],
          notes: w.notes || null,
        }));

        let { error: wpErr } = await supabase.from('route_waypoints').insert(wpRows);
        if (
          wpErr &&
          wpErr.message &&
          (wpErr.message.includes('tz_mode') ||
            wpErr.message.includes('manual_tz_offset_minutes') ||
            wpErr.message.includes('stop_duration_minutes'))
        ) {
          const fallbackRows = wpRows.map(
            ({ tz_mode, manual_tz_offset_minutes, stop_duration_minutes, ...rest }) => rest
          );
          const retry = await supabase.from('route_waypoints').insert(fallbackRows);
          wpErr = retry.error;
        }
        if (wpErr) {
          if (
            wpErr.message &&
            (wpErr.message.includes('sub_itinerary') ||
              wpErr.message.includes('arrival_time') ||
              wpErr.message.includes('is_via_point') ||
              wpErr.message.includes('waypoint_type_check'))
          ) {
            throw new Error(
              'Executa o ficheiro "supabase-migration-v9.0.0.sql" no SQL Editor do Supabase para atualizar as colunas e categorias.'
            );
          }
          throw wpErr;
        }
      }

      const wasEditing = Boolean(editingStageId);
      setEditingStageId(null);
      setIsFormDrawerOpen(false);
      setMapViewMode('all');
      setShowStageDetailsSection(true);
      setShowStageIntroQuickBox(false);
      setSelectedWaypointId(null);
      setMapClickTarget('moto');
      setRouteCoords([]);
      setBaseRouteCoords([]);
      setRouteHistory([]);
      setWaypoints([]);

      const { data: refreshed } = await supabase
        .from('stages')
        .select('*')
        .eq('trip_id', tripId)
        .order('day_number', { ascending: true });

      const nextDay = refreshed && refreshed.length > 0 ? Math.max(...refreshed.map((s) => s.day_number)) + 1 : 1;
      setSavedStages(refreshed || []);
      if (onDataChanged) onDataChanged();

      setForm({
        day_number: nextDay,
        stage_date: '',
        title: '',
        origin_name: '',
        destination_name: '',
        estimated_distance_km: 0,
        estimated_duration_minutes: 0,
        traffic_zbe_alerts: '',
        editorial_narrative: '',
        hero_photo_url: '',
        road_type: 'motorcycle',
      });

      setStatusMsg({
        type: 'success',
        text: wasEditing
          ? `Alterações na etapa "${payload.title}" guardadas com sucesso!`
          : `Etapa "${payload.title}" guardada com sucesso!`,
      });
    } catch (err) {
      console.error('Erro detalhado ao guardar etapa:', err);
      setStatusMsg({
        type: 'error',
        text: `Erro ao guardar: ${err.message || JSON.stringify(err)}`,
      });
    } finally {
      setSaving(false);
    }
  }

  function handleStageCoverUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxW = 1200;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressed = canvas.toDataURL('image/jpeg', 0.82);
        setStageCoverError(false);
        setForm((prev) => ({ ...prev, hero_photo_url: compressed }));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  async function handleAutoFetchStageCover() {
    const query = (form.destination_name || form.title || form.origin_name || '').trim();
    if (!query) {
      alert('Indica primeiro o destino ou título da etapa para procurar uma foto de capa.');
      return;
    }
    setSearchingStageCover(true);
    setStageCoverError(false);
    try {
      const searchUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
        query
      )}&gsrnamespace=6&gsrlimit=6&prop=imageinfo&iiprop=url&iiurlwidth=1200&format=json&origin=*`;
      const res = await fetch(searchUrl);
      const data = await res.json();
      const pages = Object.values(data?.query?.pages || {});
      const valid = pages.find((p) => {
        const u = p?.imageinfo?.[0]?.thumburl || '';
        return /\.(jpe?g|png|webp)$/i.test(u) && !/map|plan|diagram|logo|flag|coat_of_arms/i.test(u);
      });
      if (valid) {
        setForm((prev) => ({ ...prev, hero_photo_url: valid.imageinfo[0].thumburl }));
      } else {
        alert('Não foi encontrada fotografia automática na Wikimedia para este destino. Podes colar um URL ou carregar uma foto local.');
      }
    } catch {
      alert('Erro ao pesquisar imagem na Wikimedia.');
    } finally {
      setSearchingStageCover(false);
    }
  }

  async function handleDeleteStage(stage) {
    if (!confirm(`Remover a etapa "${stage.title}"?`)) return;
    const { error } = await supabase.from('stages').delete().eq('id', stage.id);
    if (error) alert('Erro ao remover: ' + error.message);
    else {
      if (editingStageId === stage.id) cancelEditing();
      if (previewStage?.id === stage.id) clearPreviewStage();
      loadSavedStages();
      if (onDataChanged) onDataChanged();
    }
  }

  const selectedWaypoint = waypoints.find((w) => w.id === selectedWaypointId) || null;
  const activeToolMeta = getCategoryMeta(activeTool);
  const categoryEntries = Object.entries(waypointCategories);
  const viaPointsCount = waypoints.filter((w) => Boolean(w.is_via_point)).length;

  return (
    <div className={showSavedListCard ? 'space-y-5' : 'flex flex-col min-h-[calc(100vh-140px)] pb-14 space-y-4'}>
      <div
        className={`df-card ${showSavedListCard ? 'p-6' : 'p-5 flex-1 flex flex-col'}`}
        style={editingStageId ? { borderColor: 'var(--accent-bright)' } : undefined}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowBuilderCard(!showBuilderCard)}
              className="flex items-center gap-2 text-left"
            >
              <h2 className="text-lg font-bold m-0">
                {editingStageId
                  ? `✎ Editar Etapa — Dia ${form.day_number}`
                  : isFormDrawerOpen
                  ? `➕ Criar Nova Etapa — Dia ${form.day_number}`
                  : '🌍 Panorama da Viagem & Mapa Global'}
              </h2>
              <span className="text-xs" style={{ color: 'var(--muted)' }}>
                {showBuilderCard ? '▴' : '▾'}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex p-0.5 rounded-xl border text-xs"
              style={{ background: 'var(--surface-2)', borderColor: 'var(--line)' }}
              role="group"
              aria-label="Modo de visualização do mapa"
            >
              <button
                type="button"
                onClick={() => {
                  clearPreviewStage();
                  setMapViewMode('all');
                }}
                className={`px-3 py-1 rounded-lg font-semibold transition ${
                  mapViewMode === 'all' ? 'text-white' : ''
                }`}
                style={
                  mapViewMode === 'all'
                    ? { background: 'var(--accent)' }
                    : { color: 'var(--muted)' }
                }
              >
                🗺️ Todas as etapas ({savedStages.length})
              </button>
              <button
                type="button"
                onClick={() => setMapViewMode('single')}
                className={`px-3 py-1 rounded-lg font-semibold transition ${
                  mapViewMode === 'single' ? 'text-white' : ''
                }`}
                style={
                  mapViewMode === 'single'
                    ? { background: 'var(--accent)' }
                    : { color: 'var(--muted)' }
                }
              >
                📍 Etapa ativa
              </button>
            </div>

            {!isMapDetached ? (
              <button
                type="button"
                onClick={handleDetachMapWindow}
                className="df-input px-2.5 py-1.5 text-xs font-semibold hidden lg:inline-flex items-center gap-1.5 hover:opacity-90"
                style={
                  hasSecondMonitor
                    ? { borderColor: 'var(--accent-bright)', color: 'var(--accent-bright)' }
                    : undefined
                }
                title={
                  hasSecondMonitor
                    ? '2.º monitor detetado! Abre o mapa numa janela independente para arrastares para o monitor horizontal'
                    : 'Abrir o mapa numa janela separada (ideal se ligares um 2.º monitor)'
                }
              >
                <span>↗</span>
                <span>{hasSecondMonitor ? 'Mapa 2.º Monitor' : 'Destacar Mapa'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleReattachMapWindow}
                className="px-2.5 py-1.5 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5 shadow-sm"
                style={{ background: '#059669' }}
                title="Fechar a janela do 2.º monitor e repor o mapa aqui"
              >
                <span>↙</span>
                <span>Voltar Mapa Aqui</span>
              </button>
            )}

            {isFormDrawerOpen ? (
              <button
                type="button"
                onClick={() => cancelEditing()}
                className="df-input px-2.5 py-1.5 text-xs font-semibold"
                title="Fechar editor e regressar ao panorama global da viagem"
              >
                ✕ Fechar Editor
              </button>
            ) : (
              <button
                type="button"
                onClick={startCreatingNewStage}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold text-white shadow-sm inline-flex items-center gap-1.5"
                style={{ background: '#059669' }}
              >
                <span>➕</span>
                <span>Nova Etapa</span>
              </button>
            )}

            <label
              className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-white shadow-sm"
              style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
            >
              <span>📂</span>
              <span>{editingStageId ? 'Substituir GPX/KMZ' : 'Importar GPX / KMZ'}</span>
              <input type="file" accept=".gpx,.kmz,.kml" onChange={handleRouteFileUpload} className="hidden" />
            </label>
          </div>
        </div>

        {statusMsg && !isFormDrawerOpen && (
          <div
            className="mt-3 p-3 rounded-xl text-xs font-medium border flex items-center justify-between gap-2"
            style={
              statusMsg.type === 'success'
                ? { background: 'rgba(16,185,129,0.12)', borderColor: 'var(--good)', color: 'var(--good)' }
                : statusMsg.type === 'info'
                ? { background: 'rgba(107,165,216,0.12)', borderColor: 'var(--accent-bright)', color: 'var(--accent-bright)' }
                : { background: 'rgba(239,68,68,0.12)', borderColor: 'var(--red)', color: 'var(--red)' }
            }
          >
            <span>
              {statusMsg.type === 'success' ? '✅ ' : statusMsg.type === 'info' ? '⏳ ' : '⚠️ '}
              {statusMsg.text}
            </span>
            <button type="button" onClick={() => setStatusMsg(null)} className="font-bold px-1">
              ✕
            </button>
          </div>
        )}

        {showBuilderCard && (
          <div
            className={`grid grid-cols-1 lg:grid-cols-12 gap-5 mt-4 pt-4 border-t ${
              !showSavedListCard ? 'flex-1' : ''
            }`}
            style={{ borderColor: 'var(--line)' }}
          >
            {isFormDrawerOpen && (
            <form
              onSubmit={handleSave}
              className={`${isMapDetached ? 'lg:col-span-12' : 'lg:col-span-5'} ${
                !showSavedListCard ? 'flex flex-col justify-between gap-3' : 'space-y-3.5'
              }`}
            >
              {statusMsg && (
                <div
                  className="p-3 rounded-xl text-xs font-medium border"
                  style={
                    statusMsg.type === 'success'
                      ? { background: 'rgba(16,185,129,0.12)', borderColor: 'var(--good)', color: 'var(--good)' }
                      : statusMsg.type === 'info'
                      ? { background: 'rgba(107,165,216,0.12)', borderColor: 'var(--accent-bright)', color: 'var(--accent-bright)' }
                      : { background: 'rgba(239,68,68,0.12)', borderColor: 'var(--red)', color: 'var(--red)' }
                  }
                >
                  {statusMsg.type === 'success' ? '✅ ' : statusMsg.type === 'info' ? '⏳ ' : '⚠️ '}
                  {statusMsg.text}
                </div>
              )}

              {/* Bloco Retrátil dos Dados Gerais da Etapa (Recolhido automaticamente ao editar para libertar espaço) */}
              <div
                className="rounded-xl border overflow-hidden"
                style={{ background: 'var(--surface-2)', borderColor: 'var(--line)' }}
              >
                <div className="w-full px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setShowStageDetailsSection(!showStageDetailsSection)}
                    className="min-w-0 flex-1 flex items-center gap-1.5 text-left hover:opacity-90 transition"
                    title={showStageDetailsSection ? 'Recolher dados gerais da etapa' : 'Expandir dados gerais (Título, Data, Partida/Chegada, Km)'}
                  >
                    <span className="shrink-0">{isWalkingStage ? '🥾' : '🏍️'}</span>
                    <span className="font-bold truncate">
                      Dia {form.day_number}
                      {form.title ? ` — ${form.title}` : ' (Dados Gerais da Etapa)'}
                    </span>
                    {!showStageDetailsSection && !isWalkingStage && Number(form.estimated_distance_km) > 0 && (
                      <span
                        className="shrink-0 text-[10.5px] font-mono px-1.5 py-0.5 rounded"
                        style={{ background: 'var(--surface)', color: 'var(--accent-bright)' }}
                      >
                        {form.estimated_distance_km} km · {formatMinutesToHoursAndMinutes(form.estimated_duration_minutes)}
                      </span>
                    )}
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {!showStageDetailsSection && (
                      <button
                        type="button"
                        onClick={() => setShowStageIntroQuickBox(!showStageIntroQuickBox)}
                        className="df-input px-2 py-0.5 text-[10.5px] font-semibold flex items-center gap-1"
                        style={
                          showStageIntroQuickBox || (form.editorial_narrative || '').trim()
                            ? { borderColor: 'var(--accent-bright)', color: 'var(--accent-bright)' }
                            : undefined
                        }
                        title="Editar o texto introdutório deste dia para o roteiro impresso e MotoAtlas Tour"
                      >
                        <span>📝</span>
                        <span>{(form.editorial_narrative || '').trim() ? 'Intro Dia ✓' : '+ Intro Dia'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowStageDetailsSection(!showStageDetailsSection)}
                      className="text-[11px] font-semibold"
                      style={{ color: 'var(--accent-bright)' }}
                    >
                      {showStageDetailsSection ? '▴ Recolher' : '▾ Dados'}
                    </button>
                  </div>
                </div>

                {!showStageDetailsSection && showStageIntroQuickBox && (
                  <div className="p-3 pt-2 border-t space-y-1.5" style={{ background: 'var(--surface)', borderColor: 'var(--line)' }}>
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-semibold flex items-center gap-1" style={{ color: 'var(--accent-bright)' }}>
                        <span>📝</span>
                        <span>Texto Introdutório do Dia {form.day_number} (Roteiro &amp; Tour)</span>
                      </label>
                      <span className="text-[10px] font-mono" style={{ color: 'var(--muted)' }}>
                        {(form.editorial_narrative || '').trim()
                          ? `${(form.editorial_narrative || '').trim().split(/\s+/).length} palavras`
                          : '0 palavras'}
                      </span>
                    </div>
                    <textarea
                      rows={3}
                      placeholder="Escreve ou edita aqui a crónica introdutória deste dia para o roteiro impresso e MotoAtlas Tour..."
                      value={form.editorial_narrative}
                      onChange={(e) => setForm({ ...form, editorial_narrative: e.target.value })}
                      className="df-input w-full px-2.5 py-1.5 text-xs leading-relaxed"
                    />
                  </div>
                )}

                {showStageDetailsSection && (
                  <div className="p-3 pt-2 border-t space-y-2.5" style={{ background: 'var(--surface)', borderColor: 'var(--line)' }}>
                    {/* Seletor de Modo do Dia: Mota vs. Totalmente a Pe */}
                    <div
                      className="grid grid-cols-2 gap-1 p-1 rounded-xl border text-xs"
                      style={{ background: 'var(--surface-2)', borderColor: 'var(--line)' }}
                      role="group"
                      aria-label="Tipo de dia da etapa"
                    >
                      <button
                        type="button"
                        onClick={() => handleStageModeChange('motorcycle')}
                        className={`py-1 px-2 rounded-lg font-semibold transition flex items-center justify-center gap-1.5 ${
                          !isWalkingStage ? 'text-white shadow-sm' : ''
                        }`}
                        style={!isWalkingStage ? { background: 'var(--accent)' } : { color: 'var(--muted)' }}
                      >
                        <span>🏍️</span>
                        <span>Etapa de Mota</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStageModeChange('walking')}
                        className={`py-1 px-2 rounded-lg font-semibold transition flex items-center justify-center gap-1.5 ${
                          isWalkingStage ? 'text-white shadow-sm' : ''
                        }`}
                        style={isWalkingStage ? { background: '#059669' } : { color: 'var(--muted)' }}
                      >
                        <span>🥾</span>
                        <span>Dia a Pé / Sem Mota</span>
                      </button>
                    </div>

                    {isWalkingStage && (
                      <div
                        className="px-2.5 py-1.5 rounded-xl text-[11px] border leading-relaxed"
                        style={{ background: 'rgba(16, 185, 129, 0.1)', borderColor: 'var(--good)', color: 'var(--good)' }}
                      >
                        <b>🥾 Modo Dia a Pé ativo:</b> Condução a 0 km. Marca no mapa o ponto de partida (ex.: Hotel/Centro) e adiciona todas as visitas, monumentos e restaurantes no <b>Roteiro a Pé</b>.
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[11px] font-semibold mb-0.5">Dia Nº *</label>
                        <input
                          type="number"
                          min="1"
                          required
                          value={form.day_number}
                          onChange={(e) => setForm({ ...form, day_number: e.target.value })}
                          className="df-input w-full px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div className="col-span-2">
                        <label className="block text-[11px] font-semibold mb-0.5">Data</label>
                        <input
                          type="date"
                          value={form.stage_date}
                          onChange={(e) => setForm({ ...form, stage_date: e.target.value })}
                          className="df-input w-full px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold mb-0.5">Título da Etapa *</label>
                      <input
                        required
                        placeholder="Ex.: Etapa 1 - Lisboa a Zafra"
                        value={form.title}
                        onChange={(e) => setForm({ ...form, title: e.target.value })}
                        className="df-input w-full px-2.5 py-1.5 text-xs"
                      />
                    </div>

                    {isWalkingStage ? (
                      <div>
                        <label className="block text-[11px] font-semibold mb-0.5">Cidade / Zona Base *</label>
                        <input
                          required
                          placeholder="Ex.: Centro Histórico de Córdoba"
                          value={form.origin_name}
                          onChange={(e) =>
                            setForm({ ...form, origin_name: e.target.value, destination_name: e.target.value })
                          }
                          className="df-input w-full px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-semibold mb-0.5">Partida *</label>
                          <input
                            required
                            placeholder="Ex.: Lisboa"
                            value={form.origin_name}
                            onChange={(e) => setForm({ ...form, origin_name: e.target.value })}
                            className="df-input w-full px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold mb-0.5">Chegada *</label>
                          <input
                            required
                            placeholder="Ex.: Zafra"
                            value={form.destination_name}
                            onChange={(e) => setForm({ ...form, destination_name: e.target.value })}
                            className="df-input w-full px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      </div>
                    )}

                    {!isWalkingStage && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-semibold mb-0.5">Distância (km)</label>
                        <input
                          type="number"
                          step="0.1"
                          value={form.estimated_distance_km}
                          onChange={(e) => setForm({ ...form, estimated_distance_km: e.target.value })}
                          className="df-input w-full px-2.5 py-1.5 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold mb-0.5">Duração Condução</label>
                        <div className="flex items-center gap-1">
                          <div className="relative flex-1">
                            <input
                              type="number"
                              min={0}
                              max={23}
                              aria-label="Horas de condução"
                              value={Math.floor((Number(form.estimated_duration_minutes) || 0) / 60)}
                              onChange={(e) => {
                                const h = Math.max(0, parseInt(e.target.value, 10) || 0);
                                const m = Math.round((Number(form.estimated_duration_minutes) || 0) % 60);
                                setForm({ ...form, estimated_duration_minutes: h * 60 + m });
                              }}
                              className="df-input w-full pl-2 pr-5 py-1.5 text-xs font-mono text-right"
                            />
                            <span
                              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] font-semibold pointer-events-none"
                              style={{ color: 'var(--muted)' }}
                            >
                              h
                            </span>
                          </div>
                          <span className="font-bold text-xs" style={{ color: 'var(--muted)' }}>
                            :
                          </span>
                          <div className="relative flex-1">
                            <input
                              type="number"
                              min={0}
                              max={59}
                              step={5}
                              aria-label="Minutos de condução"
                              value={Math.round((Number(form.estimated_duration_minutes) || 0) % 60)
                                .toString()
                                .padStart(2, '0')}
                              onChange={(e) => {
                                const h = Math.floor((Number(form.estimated_duration_minutes) || 0) / 60);
                                const m = Math.min(59, Math.max(0, parseInt(e.target.value, 10) || 0));
                                setForm({ ...form, estimated_duration_minutes: h * 60 + m });
                              }}
                              className="df-input w-full pl-2 pr-6 py-1.5 text-xs font-mono text-right"
                            />
                            <span
                              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] font-semibold pointer-events-none"
                              style={{ color: 'var(--muted)' }}
                            >
                              m
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                    )}

                    <div>
                      <label className="block text-[11px] font-semibold mb-0.5">
                        {isWalkingStage ? 'Notas Gerais do Dia a Pé' : 'Alertas ZBE / Trânsito'}
                      </label>
                      <input
                        placeholder="Ex.: ZBE ativa no centro de Granada"
                        value={form.traffic_zbe_alerts}
                        onChange={(e) => setForm({ ...form, traffic_zbe_alerts: e.target.value })}
                        className="df-input w-full px-2.5 py-1.5 text-xs"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-0.5">
                        <label className="text-[11px] font-semibold flex items-center gap-1">
                          <span>📝</span>
                          <span>Texto Introdutório do Dia (Roteiro &amp; Tour)</span>
                        </label>
                        <span className="text-[10px] font-mono" style={{ color: 'var(--muted)' }}>
                          {(form.editorial_narrative || '').trim()
                            ? `${(form.editorial_narrative || '').trim().split(/\s+/).length} palavras`
                            : '0 palavras'}
                        </span>
                      </div>
                      <textarea
                        rows={4}
                        placeholder="Crónica de abertura desta etapa para o roteiro impresso e MotoAtlas Tour (ex.: enquadramento da região, estradas emblemáticas, o que esperar ao longo do dia)..."
                        value={form.editorial_narrative}
                        onChange={(e) => setForm({ ...form, editorial_narrative: e.target.value })}
                        className="df-input w-full px-2.5 py-1.5 text-xs leading-relaxed"
                      />
                    </div>

                    {/* Capa Visual da Etapa (Sincronizada com MotoAtlas Road & Roteiro) */}
                    <div className="pt-1 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <label className="text-[11px] font-semibold flex items-center gap-1">
                          <span>🖼️</span>
                          <span>Imagem de Capa da Etapa</span>
                        </label>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={searchingStageCover}
                            onClick={handleAutoFetchStageCover}
                            className="df-input px-2 py-0.5 text-[11px] font-semibold hover:opacity-90"
                            title="Sugerir fotografia do destino via Wikimedia Commons"
                          >
                            {searchingStageCover ? '⏳ A procurar...' : '✨ Sugerir Foto'}
                          </button>
                          <button
                            type="button"
                            onClick={() => stageCoverInputRef.current?.click()}
                            className="df-input px-2 py-0.5 text-[11px] font-semibold hover:opacity-90"
                            title="Carregar fotografia do computador"
                          >
                            📁 Carregar
                          </button>
                          {form.hero_photo_url && (
                            <button
                              type="button"
                              onClick={() => {
                                setForm({ ...form, hero_photo_url: '' });
                                setStageCoverError(false);
                              }}
                              className="df-input px-1.5 py-0.5 text-[11px] font-bold"
                              style={{ color: 'var(--red)' }}
                              title="Remover imagem de capa"
                            >
                              ✕
                            </button>
                          )}
                          <input
                            ref={stageCoverInputRef}
                            type="file"
                            accept="image/*"
                            onChange={handleStageCoverUpload}
                            className="hidden"
                          />
                        </div>
                      </div>

                      <input
                        type="text"
                        placeholder="URL da imagem de capa (ex.: Mesquita de Córdoba, Ronda...) ou carrega ficheiro"
                        value={form.hero_photo_url}
                        onChange={(e) => {
                          setStageCoverError(false);
                          setForm({ ...form, hero_photo_url: e.target.value });
                        }}
                        className="df-input w-full px-2.5 py-1.5 text-xs"
                      />

                      {form.hero_photo_url && !stageCoverError && (
                        <div
                          className="relative h-36 rounded-xl overflow-hidden border"
                          style={{ borderColor: 'var(--line)' }}
                        >
                          <img
                            src={form.hero_photo_url}
                            alt={form.title || `Dia ${form.day_number}`}
                            onError={() => setStageCoverError(true)}
                            className="w-full h-full object-cover block"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent pointer-events-none" />
                          <span
                            className="absolute top-2 left-2 px-2.5 py-0.5 rounded-full text-[10.5px] font-extrabold tracking-wider uppercase shadow"
                            style={{
                              backgroundColor: '#12263d',
                              color: '#f5b942',
                              border: '1px solid rgba(245, 185, 66, 0.5)',
                            }}
                          >
                            Dia {form.day_number}
                          </span>
                          <div className="absolute bottom-2 left-2.5 right-2.5 text-white font-bold text-xs truncate">
                            {form.title || `${form.origin_name || 'Partida'} → ${form.destination_name || 'Destino'}`}
                          </div>
                        </div>
                      )}
                      {stageCoverError && (
                        <p className="text-[11px] m-0" style={{ color: 'var(--red)' }}>
                          ⚠️ Não foi possível pré-visualizar este link. Tenta "Sugerir Foto" ou carrega uma imagem local.
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Monitor Inteligente de Autonomia: só exibe aviso quando existe efetivamente um troço sem abastecimento acima dos km ideais */}
              {!isWalkingStage && (() => {
                const stageKm = Number(form.estimated_distance_km) || 0;
                const maxWpKm = waypoints.reduce((m, w) => Math.max(m, Number(w.km_from_start) || 0), 0);
                const effectiveEndKm = Math.max(stageKm, maxWpKm);
                if (effectiveEndKm === 0) return null;

                const fuelStops = [...waypoints]
                  .filter((w) => w.waypoint_type === 'fuel')
                  .sort((a, b) => (Number(a.km_from_start) || 0) - (Number(b.km_from_start) || 0));

                // Verifica todos os troços contínuos sem abastecimento (0 -> 1º posto -> 2º posto -> fim da etapa)
                const checkpoints = [
                  { km: 0, label: form.origin_name || 'Partida' },
                  ...fuelStops.map((f) => ({ km: Number(f.km_from_start) || 0, label: f.name })),
                  { km: effectiveEndKm, label: form.destination_name || 'Chegada' },
                ];

                let longestDryLeg = 0;
                let criticalRefuelKm = null;
                let criticalLegStartKm = 0;
                let criticalLegEndKm = effectiveEndKm;

                for (let i = 1; i < checkpoints.length; i++) {
                  const legDist = Math.round((checkpoints[i].km - checkpoints[i - 1].km) * 10) / 10;
                  if (legDist > longestDryLeg) {
                    longestDryLeg = legDist;
                  }
                  if (legDist > idealRefuelKm && criticalRefuelKm === null) {
                    criticalLegStartKm = checkpoints[i - 1].km;
                    criticalLegEndKm = checkpoints[i].km;
                    criticalRefuelKm = Math.round((checkpoints[i - 1].km + idealRefuelKm) * 10) / 10;
                  }
                }

                // Se todos os troços entre partida, postos ⛽ e chegada estão dentro do limite ideal, não emite qualquer aviso
                if (criticalRefuelKm === null) return null;

                const alertSignature = `${editingStageId || 'new'}_${fuelStops.length}_${criticalRefuelKm}_${longestDryLeg}`;
                if (acknowledgedFuelKey === alertSignature) return null;

                const exceedsTotalTank = longestDryLeg > totalBikeRangeKm;

                return (
                  <div
                    className="p-3 rounded-xl border space-y-2 text-xs"
                    style={{
                      background: exceedsTotalTank ? 'rgba(239, 68, 68, 0.12)' : 'rgba(245, 158, 11, 0.12)',
                      borderColor: exceedsTotalTank ? 'var(--red)' : '#f59e0b',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div
                        className="flex items-center gap-1.5 font-bold"
                        style={{ color: exceedsTotalTank ? 'var(--red)' : 'var(--warn)' }}
                      >
                        <span>⚠️</span>
                        <span>
                          {exceedsTotalTank
                            ? `Autonomia excedida! Troço de ${longestDryLeg} km sem abastecer (Máx. depósito: ${totalBikeRangeKm} km)`
                            : `Abastecimento necessário! Troço de ${longestDryLeg} km sem abastecer (Ideal: ${idealRefuelKm} km)`}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {onOpenGarage && (
                          <button
                            type="button"
                            onClick={onOpenGarage}
                            className="text-[10.5px] underline font-semibold"
                            style={{ color: 'var(--accent-bright)' }}
                          >
                            🏍️ Mota
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setAcknowledgedFuelKey(alertSignature)}
                          className="df-input px-2 py-0.5 text-[10.5px] font-semibold"
                          title="Dispensar este aviso nesta sessão de edição"
                        >
                          ✕ Dispensar
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <p className="text-[11px] m-0 leading-relaxed" style={{ color: 'var(--text)' }}>
                        Entre o <b>km {criticalLegStartKm}</b> e o <b>km {criticalLegEndKm}</b> percorres <b>{longestDryLeg} km</b> sem paragem ⛽. Atinges o limite ideal por volta do <b>km {criticalRefuelKm}</b>
                        {riderProfile?.reserveKm ? ` (antes dos ${riderProfile.reserveKm} km de reserva)` : ''}.
                      </p>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={searchingFuelStations}
                          onClick={() => handleSearchFuelStationsAtCriticalZone(criticalRefuelKm)}
                          className="px-3 py-1.5 rounded-lg text-[11px] font-semibold text-white shadow-sm disabled:opacity-50"
                          style={{ background: '#d97706' }}
                        >
                          {searchingFuelStations
                            ? '⏳ A procurar postos na zona...'
                            : `⛽ Procurar Postos perto do km ${criticalRefuelKm}`}
                        </button>
                      </div>

                      {fuelSearchError && (
                        <div className="text-[11px] font-medium" style={{ color: 'var(--warn)' }}>
                          {fuelSearchError}
                        </div>
                      )}

                      {nearbyFuelStations.length > 0 && (
                        <div
                          className="rounded-lg border divide-y max-h-48 overflow-y-auto"
                          style={{ background: 'var(--surface)', borderColor: 'var(--line)' }}
                        >
                          {nearbyFuelStations.map((st) => (
                            <div
                              key={st.id}
                              className="p-2 flex items-center justify-between gap-2 text-[11px]"
                              style={{ borderColor: 'var(--line)' }}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="font-bold truncate">⛽ {st.name}</div>
                                <div style={{ color: 'var(--muted)' }}>
                                  {st.locality ? `${st.locality} • ` : ''}
                                  ~km {st.kmAlongRoute} da etapa ({st.distFromIdealKm} km do ponto ideal)
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleAddSuggestedFuelStation(st)}
                                className="px-2.5 py-1 rounded-lg font-semibold text-white shrink-0"
                                style={{ background: '#059669' }}
                              >
                                + Adicionar ⛽
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Lista de Pontos da Etapa + Controlo de Tracado + Desfazer */}
              {(waypoints.length > 0 || routeHistory.length > 0 || baseRouteCoords.length > 0) && (
                <div className={!showSavedListCard ? 'flex-1 flex flex-col min-h-0 space-y-1.5' : 'space-y-1.5'}>
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]" style={{ color: 'var(--muted)' }}>
                    <span className="font-semibold">
                      Paragens &amp; Pontos ({waypoints.length}) ·{' '}
                      <span style={{ color: viaPointsCount > 0 ? 'var(--accent-bright)' : 'var(--muted)' }}>
                        🛣️ {viaPointsCount} na rota
                      </span>
                    </span>
                    <div className="flex items-center gap-2">
                      {selectedWaypointId && (
                        <button
                          type="button"
                          onClick={handleFitEntireStage}
                          className="font-semibold underline"
                          style={{ color: 'var(--accent-bright)' }}
                        >
                          Ver rota toda
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Barra de controlo do recalculo de estrada, Desfazer e Reposicao Base */}
                  <div
                    className="px-2.5 py-2 rounded-xl border space-y-1.5 text-[11px]"
                    style={{ background: 'var(--surface-2)', borderColor: 'var(--line)' }}
                  >
                    {!isWalkingStage && (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <label className="font-semibold flex items-center gap-1" style={{ color: 'var(--muted)' }}>
                          <span>🧭 Perfil de Estrada:</span>
                        </label>
                        <select
                          value={routePreference}
                          disabled={recalculatingRoute}
                          onChange={(e) => {
                            const nextPref = e.target.value;
                            setRoutePreference(nextPref);
                            if (routeCoords.length >= 2 || baseRouteCoords.length >= 2 || (form.origin_name && form.destination_name)) {
                              recalculateRoadWithViaPoints(waypoints, true, nextPref);
                            }
                          }}
                          className="df-input px-2 py-1 text-[11px] font-semibold"
                        >
                          <option value="fastest">🛣️ Rápido (Com Autoestrada)</option>
                          <option value="no_motorway">🏞️ Evitar Autoestradas</option>
                          <option value="no_motorway_toll">⛰️ Nacionais (Sem AE nem Portagens)</option>
                        </select>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={autoRecalcOnToggle}
                            onChange={(e) => setAutoRecalcOnToggle(e.target.checked)}
                          />
                          <span>Recalcular ao marcar/arrastar 🛣️</span>
                        </label>

                        <button
                          type="button"
                          disabled={recalculatingRoute}
                          onClick={() => recalculateRoadWithViaPoints(waypoints, true)}
                          className="px-2.5 py-1 rounded-lg text-[10.5px] font-semibold text-white disabled:opacity-50"
                          style={{ background: 'var(--accent)' }}
                          title="Recalcular estrada passando pelos pontos de passagem e perfil selecionado"
                        >
                          {recalculatingRoute ? '⏳...' : '🛣️ Recalcular agora'}
                        </button>
                      </div>

                      {routeCoords.length > 0 && (
                        <div className="text-[10.5px]" style={{ color: 'var(--muted)' }}>
                          💡 Dica: Passa o rato sobre a linha azul no mapa e <b>arrasta o círculo branco</b> para desviar o percurso para qualquer via.
                        </div>
                      )}
                    </div>
                    )}

                    {(routeHistory.length > 0 || baseRouteCoords.length > 0) && (
                      <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t" style={{ borderColor: 'var(--line)' }}>
                        <button
                          type="button"
                          disabled={routeHistory.length === 0}
                          onClick={handleUndoRouteChange}
                          className="df-input px-2.5 py-1 text-[10.5px] font-semibold flex items-center gap-1 disabled:opacity-40"
                          style={
                            routeHistory.length > 0
                              ? { borderColor: 'var(--warn)', color: 'var(--warn)' }
                              : undefined
                          }
                          title="Reverter a última alteração feita ao traçado"
                        >
                          <span>↶ Desfazer alteração ({routeHistory.length})</span>
                        </button>

                        {baseRouteCoords.length > 0 && (
                          <button
                            type="button"
                            onClick={handleRestoreOriginalRoute}
                            className="df-input px-2.5 py-1 text-[10.5px] font-semibold"
                            title="Repor traçado base original importado do GPX/KMZ (sem desvios)"
                          >
                            ↺ Traçado Base Original
                          </button>
                        )}
                      </div>
                    )}

                    {/* Cronograma Inteligente (Plano do Dia em Cascata) */}
                    {waypoints.length > 0 && (() => {
                      const totalStopMins = waypoints.reduce(
                        (acc, w, i) =>
                          i === waypoints.length - 1
                            ? acc
                            : acc + (Number(w.stop_duration_minutes) || 0),
                        0
                      );
                      const rideMins = Number(form.estimated_duration_minutes) || 0;
                      return (
                        <div
                          className="pt-1.5 border-t space-y-1.5"
                          style={{ borderColor: 'var(--line)' }}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex items-center gap-1.5">
                              {editingStageId && (
                                <button
                                  type="button"
                                  disabled={printingStageId === editingStageId}
                                  onClick={() =>
                                    handlePrintStagePdf(
                                      {
                                        id: editingStageId,
                                        ...form,
                                        route_geometry: routeCoords,
                                      },
                                      waypoints
                                    )
                                  }
                                  className="df-input px-2 py-0.5 text-[10.5px] font-semibold flex items-center gap-1"
                                  title="Imprimir / Guardar PDF do Plano do Dia desta etapa"
                                >
                                  <span>{printingStageId === editingStageId ? '⏳' : '📄'}</span>
                                  <span>PDF</span>
                                </button>
                              )}
                              <span className="font-semibold" style={{ color: 'var(--muted)' }}>
                                🕒 Partida:
                              </span>
                              <input
                                type="time"
                                value={stageDepartureTime}
                                onChange={(e) => setStageDepartureTime(e.target.value)}
                                className="df-input px-2 py-0.5 text-[11px] font-mono font-bold"
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                skipFitBoundsOnceRef.current = true;
                                const res = recalculateStageTimeline({
                                  startTimeStr: stageDepartureTime,
                                  waypoints,
                                  totalDistanceKm: form.estimated_distance_km,
                                  totalRidingMinutes: form.estimated_duration_minutes,
                                  legDurationsMinutes,
                                  segmentAnnotations: routeAnnotations,
                                  routePreference,
                                  maxAutonomyKm: idealRefuelKm,
                                });
                                setWaypoints(res.updatedWaypoints);
                                const borderNote =
                                  res.borderCrossingsCount > 0
                                    ? ` · 🌍 ${res.borderCrossingsCount} mudança(ns) de fuso horário aplicada(s)`
                                    : '';
                                setStatusMsg({
                                  type: 'success',
                                  text: `Plano do Dia recalculado: Condução ${formatMinutesToHoursAndMinutes(
                                    res.totalRidingMinutes
                                  )} + Paragens ${formatMinutesToHoursAndMinutes(
                                    res.totalStopMinutes
                                  )} = Total ${formatMinutesToHoursAndMinutes(res.totalStageMinutes)}${borderNote}.`,
                                });
                              }}
                              className="px-2.5 py-1 rounded-lg text-[10.5px] font-semibold text-white"
                              style={{ background: '#059669' }}
                              title="Calcula automaticamente as horas de chegada e saída de todos os pontos a partir da hora de partida e dos tempos de paragem"
                            >
                              ⚡ Calcular Plano do Dia
                            </button>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                            <span>
                              🏍️ Condução: <b>{formatMinutesToHoursAndMinutes(rideMins)}</b>
                            </span>
                            <span>
                              ☕ Paragens: <b>{formatMinutesToHoursAndMinutes(totalStopMins)}</b>
                            </span>
                            <span style={{ color: 'var(--good)' }}>
                              ⏱️ Total: <b>{formatMinutesToHoursAndMinutes(rideMins + totalStopMins)}</b>
                            </span>
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  {waypoints.length > 0 && (
                    <div
                      className={`space-y-1.5 overflow-y-auto pr-1 ${
                        !showSavedListCard ? 'flex-1 min-h-[180px] max-h-[55vh]' : 'max-h-[340px]'
                      }`}
                    >
                      {waypoints.map((w, idx) => {
                        const isSelected = w.id === selectedWaypointId;
                        const isVia = Boolean(w.is_via_point);
                        const walkCount = Array.isArray(w.sub_itinerary) ? w.sub_itinerary.length : 0;
                        const wpCfg = getCategoryMeta(w.waypoint_type);
                        return (
                          <div
                            key={w.id}
                            ref={(el) => {
                              wpItemRefs.current[w.id] = el;
                            }}
                            onClick={() => handleSelectWaypoint(w, { zoomMap: true, scrollList: false })}
                            className="df-input p-2 flex items-center gap-1.5 text-xs cursor-pointer transition"
                            style={
                              isSelected
                                ? {
                                    borderColor: 'var(--accent-bright)',
                                    borderWidth: '2px',
                                    background: 'var(--surface-hover)',
                                    boxShadow: '0 0 0 2px rgba(107, 165, 216, 0.25)',
                                  }
                                : undefined
                            }
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleViaPoint(w.id, !isVia);
                              }}
                              title={
                                isVia
                                  ? 'Incluído no recálculo da estrada (clica para manter apenas como marcador)'
                                  : 'Apenas marcador (clica para obrigar o traçado da estrada a passar aqui)'
                              }
                              className="w-7 h-7 rounded-lg flex items-center justify-center text-xs shrink-0 border transition"
                              style={
                                isVia
                                  ? {
                                      background: '#2563eb',
                                      borderColor: '#60a5fa',
                                      color: '#ffffff',
                                      boxShadow: '0 1px 4px rgba(37, 99, 235, 0.45)',
                                    }
                                  : {
                                      background: 'var(--surface)',
                                      borderColor: 'var(--line)',
                                      color: 'var(--muted)',
                                      opacity: 0.72,
                                    }
                              }
                            >
                              {isVia ? '🛣️' : '📌'}
                            </button>

                            <select
                              aria-label="Categoria e ícone do ponto"
                              title={`Categoria: ${wpCfg.label}`}
                              value={w.waypoint_type}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => {
                                e.stopPropagation();
                                updateWaypointField(w.id, { waypoint_type: e.target.value });
                              }}
                              className="df-input px-1.5 py-1 text-[11px] font-semibold shrink-0 cursor-pointer"
                              style={{ borderColor: wpCfg.color }}
                            >
                              {!waypointCategories[w.waypoint_type] && (
                                <option value={w.waypoint_type}>
                                  {wpCfg.icon} {wpCfg.shortLabel}
                                </option>
                              )}
                              {categoryEntries.map(([k, cfg]) => (
                                <option key={k} value={k}>
                                  {cfg.icon} {cfg.shortLabel}
                                </option>
                              ))}
                            </select>

                            <div className="flex-1 min-w-0">
                              <input
                                value={w.name}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSelectWaypoint(w, { zoomMap: true, scrollList: false });
                                }}
                                onChange={(e) => updateWaypointField(w.id, { name: e.target.value })}
                                className="bg-transparent border-b border-transparent focus:border-current w-full outline-none font-medium"
                              />
                              {(w.arrival_time || w.departure_time || walkCount > 0 || isVia) && (
                                <div className="text-[10.5px] flex flex-wrap items-center gap-1.5 mt-0.5" style={{ color: 'var(--good)' }}>
                                  {isVia && (
                                    <span style={{ color: 'var(--accent-bright)' }} className="font-semibold">
                                      Na rota
                                    </span>
                                  )}
                                  {(w.arrival_time || w.departure_time) && (
                                    <span>
                                      🕒 {w.arrival_time || '--:--'} → {w.departure_time || '--:--'}
                                    </span>
                                  )}
                                  {w.border_crossed && (
                                    <span
                                      className="font-bold px-1.5 py-0.2 rounded"
                                      style={{
                                        background: 'rgba(107, 165, 216, 0.18)',
                                        color: 'var(--accent-bright)',
                                      }}
                                      title="Fronteira / Mudança de fuso horário detetada automaticamente"
                                    >
                                      🌍 {w.border_delta_minutes > 0 ? `+${w.border_delta_minutes / 60}h` : `${w.border_delta_minutes / 60}h`} ({resolveWaypointTimezoneOffset(w) === 60 ? 'ES' : resolveWaypointTimezoneOffset(w) === -60 ? 'AZ' : 'PT'})
                                    </span>
                                  )}
                                  {Number(w.stop_duration_minutes) > 0 && (
                                    <span style={{ color: 'var(--warn)' }}>
                                      • ⏸️ {formatMinutesToHoursAndMinutes(w.stop_duration_minutes)}
                                    </span>
                                  )}
                                  {w.leg_road_label && idx > 0 && (
                                    <span
                                      style={{ color: 'var(--muted)' }}
                                      title={`Velocidade média estimada no troço: ${w.leg_avg_speed_kmh || '--'} km/h`}
                                    >
                                      • {w.leg_road_label} ({w.leg_avg_speed_kmh} km/h)
                                    </span>
                                  )}
                                  {w.fuel_warning && (
                                    <span style={{ color: 'var(--red)' }} className="font-bold">
                                      • ⛽ {w.km_since_fuel ? `${w.km_since_fuel}km` : `>${idealRefuelKm}km`} (Abastecer!)
                                    </span>
                                  )}
                                  {walkCount > 0 && <span>• 🚶 {walkCount} a pé</span>}
                                  {(w.notes || '').trim() && (
                                    <span style={{ color: 'var(--accent-bright)' }} title={w.notes}>
                                      • 📝 Nota
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                            <span className="font-mono shrink-0 text-[11px]" style={{ color: isSelected ? 'var(--accent-bright)' : 'var(--muted)' }}>
                              km {w.km_from_start}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (selectedWaypointId === w.id) setSelectedWaypointId(null);
                                skipFitBoundsOnceRef.current = true;
                                const prevSnapshot = {
                                  routeCoords,
                                  waypoints,
                                  km: form.estimated_distance_km,
                                  dur: form.estimated_duration_minutes,
                                };
                                const nextList = waypoints.filter((x) => x.id !== w.id);
                                setWaypoints(nextList);
                                if (w.is_via_point && autoRecalcOnToggle) {
                                  pushRouteSnapshot(
                                    prevSnapshot.routeCoords,
                                    prevSnapshot.waypoints,
                                    prevSnapshot.km,
                                    prevSnapshot.dur
                                  );
                                  recalculateRoadWithViaPoints(nextList, false);
                                }
                              }}
                              style={{ color: 'var(--red)' }}
                              className="px-1 font-bold"
                              title="Remover ponto (recalcula automaticamente se estava na rota)"
                            >
                              ✕
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Painel Detalhado do Ponto Selecionado + Circuito Pedonal */}
              {selectedWaypoint && (
                <div
                  className="p-3.5 rounded-xl border space-y-3"
                  style={{ background: 'var(--surface-2)', borderColor: 'var(--accent-bright)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold" style={{ color: 'var(--accent-bright)' }}>
                      ⚙️ Configurar Paragem &amp; Roteiro a Pé
                    </span>
                    <select
                      value={selectedWaypoint.waypoint_type}
                      onChange={(e) => updateWaypointField(selectedWaypoint.id, { waypoint_type: e.target.value })}
                      className="df-input px-2 py-1 text-[11px] font-semibold"
                    >
                      {!waypointCategories[selectedWaypoint.waypoint_type] && (
                        <option value={selectedWaypoint.waypoint_type}>
                          {getCategoryMeta(selectedWaypoint.waypoint_type).icon}{' '}
                          {getCategoryMeta(selectedWaypoint.waypoint_type).label}
                        </option>
                      )}
                      {categoryEntries.map(([k, cfg]) => (
                        <option key={k} value={k}>
                          {cfg.icon} {cfg.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <label
                    className="flex items-center justify-between gap-2 p-2 rounded-lg border text-xs cursor-pointer"
                    style={{
                      background: selectedWaypoint.is_via_point ? 'rgba(37, 99, 235, 0.14)' : 'var(--surface)',
                      borderColor: selectedWaypoint.is_via_point ? '#3b82f6' : 'var(--line)',
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedWaypoint.is_via_point)}
                        onChange={(e) => handleToggleViaPoint(selectedWaypoint.id, e.target.checked)}
                      />
                      <div>
                        <div className="font-semibold">
                          {selectedWaypoint.is_via_point
                            ? '🛣️ Incluir no recálculo do traçado da estrada'
                            : '📌 Manter apenas como marcador no mapa'}
                        </div>
                        <div className="text-[10.5px]" style={{ color: 'var(--muted)' }}>
                          {selectedWaypoint.is_via_point
                            ? 'A estrada e os km da etapa desviam para passar neste ponto.'
                            : 'Não altera a estrada nem a distância da etapa.'}
                        </div>
                      </div>
                    </div>
                  </label>

                  <div className="grid grid-cols-3 gap-2 items-end">
                    <div>
                      <label className="block text-[10.5px] font-semibold mb-0.5" style={{ color: 'var(--muted)' }}>
                        Chegada Motas
                      </label>
                      <input
                        type="time"
                        value={selectedWaypoint.arrival_time || ''}
                        onChange={(e) => {
                          const newArr = e.target.value;
                          const patch = { arrival_time: newArr };
                          const computedStop = computeDurationMinutes(newArr, selectedWaypoint.departure_time);
                          if (computedStop !== null) {
                            patch.stop_duration_minutes = computedStop;
                          }
                          updateWaypointField(selectedWaypoint.id, patch);
                        }}
                        className="df-input w-full px-2 py-1.5 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10.5px] font-semibold mb-0.5" style={{ color: 'var(--muted)' }}>
                        Retoma Viagem
                      </label>
                      <input
                        type="time"
                        value={selectedWaypoint.departure_time || ''}
                        onChange={(e) => {
                          const newDep = e.target.value;
                          const patch = { departure_time: newDep };
                          const computedStop = computeDurationMinutes(selectedWaypoint.arrival_time, newDep);
                          if (computedStop !== null) {
                            patch.stop_duration_minutes = computedStop;
                          }
                          updateWaypointField(selectedWaypoint.id, patch);
                        }}
                        className="df-input w-full px-2 py-1.5 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10.5px] font-semibold mb-0.5" style={{ color: 'var(--muted)' }}>
                        Pausa (min)
                      </label>
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          min={0}
                          max={720}
                          step={5}
                          value={selectedWaypoint.stop_duration_minutes ?? 0}
                          onChange={(e) => {
                            const mins = Math.max(0, parseInt(e.target.value, 10) || 0);
                            const patch = { stop_duration_minutes: mins };
                            if (selectedWaypoint.arrival_time && selectedWaypoint.arrival_time.includes(':')) {
                              const [ah, am] = selectedWaypoint.arrival_time.split(':').map(Number);
                              if (!isNaN(ah) && !isNaN(am)) {
                                const total = (ah * 60 + am + mins) % 1440;
                                patch.departure_time = `${Math.floor(total / 60)
                                  .toString()
                                  .padStart(2, '0')}:${(total % 60).toString().padStart(2, '0')}`;
                              }
                            }
                            updateWaypointField(selectedWaypoint.id, patch);
                          }}
                          className="df-input w-full px-2 py-1.5 text-xs font-mono text-right"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Fuso Horário / Fronteira (Automático GPS ou Manual) */}
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[11px]"
                    style={{ background: 'var(--surface)', borderColor: 'var(--line)' }}
                  >
                    <div className="flex items-center gap-1.5">
                      <span>🌍</span>
                      <span className="font-semibold" style={{ color: 'var(--muted)' }}>
                        Fuso Horário:
                      </span>
                      <span className="font-bold" style={{ color: 'var(--accent-bright)' }}>
                        {resolveWaypointTimezoneOffset(selectedWaypoint) === 60
                          ? 'Espanha (+1h)'
                          : resolveWaypointTimezoneOffset(selectedWaypoint) === -60
                          ? 'Açores (-1h)'
                          : 'Portugal (0h)'}
                      </span>
                    </div>
                    <select
                      aria-label="Modo de fuso horário do ponto"
                      value={
                        selectedWaypoint.tz_mode === 'manual'
                          ? `manual_${selectedWaypoint.manual_tz_offset_minutes ?? 0}`
                          : 'auto'
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === 'auto') {
                          const det = detectTimezoneOffsetMinutes(
                            selectedWaypoint.latitude,
                            selectedWaypoint.longitude
                          );
                          updateWaypointField(selectedWaypoint.id, {
                            tz_mode: 'auto',
                            detected_tz_offset_minutes: det,
                            manual_tz_offset_minutes: det,
                          });
                        } else {
                          const offset = parseInt(val.replace('manual_', ''), 10) || 0;
                          updateWaypointField(selectedWaypoint.id, {
                            tz_mode: 'manual',
                            manual_tz_offset_minutes: offset,
                          });
                        }
                      }}
                      className="df-input px-2 py-1 text-[10.5px] font-semibold cursor-pointer"
                    >
                      <option value="auto">
                        🤖 Automático GPS ({detectTimezoneOffsetMinutes(selectedWaypoint.latitude, selectedWaypoint.longitude) === 60 ? 'ES +1h' : detectTimezoneOffsetMinutes(selectedWaypoint.latitude, selectedWaypoint.longitude) === -60 ? 'AZ -1h' : 'PT 0h'})
                      </option>
                      <option value="manual_0">🇵🇹 Manual: Portugal (0h)</option>
                      <option value="manual_60">🇪🇸 Manual: Espanha (+1h)</option>
                      <option value="manual_-60">🏝️ Manual: Açores (-1h)</option>
                    </select>
                  </div>

                  {/* Texto / Descrição do Ponto para Roteiro Impresso e MotoAtlas Tour */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-semibold flex items-center gap-1">
                        <span>📝</span>
                        <span>Descrição / Nota do Ponto (Roteiro &amp; Tour)</span>
                      </label>
                      <span className="text-[10px] font-mono" style={{ color: 'var(--muted)' }}>
                        {(selectedWaypoint.notes || '').trim()
                          ? `${(selectedWaypoint.notes || '').trim().split(/\s+/).length} palavras`
                          : 'Opcional'}
                      </span>
                    </div>
                    <textarea
                      rows={2}
                      placeholder="Texto descritivo, dicas de estacionamento, história local ou recomendações sobre este ponto para o roteiro impresso e Tour..."
                      value={selectedWaypoint.notes || ''}
                      onChange={(e) => updateWaypointField(selectedWaypoint.id, { notes: e.target.value })}
                      className="df-input w-full px-2.5 py-1.5 text-xs leading-relaxed"
                    />
                  </div>

                  <div className="pt-2 border-t space-y-2" style={{ borderColor: 'var(--line)' }}>
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-[11px] font-bold">
                        🚶 Roteiro a Pé ({(selectedWaypoint.sub_itinerary || []).length})
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setShowWalkImportBox((v) => !v)}
                          className={`px-2 py-1 rounded-lg text-[11px] font-semibold border transition ${
                            showWalkImportBox ? 'text-white' : ''
                          }`}
                          style={
                            showWalkImportBox
                              ? { background: '#7c3aed', borderColor: '#8b5cf6' }
                              : { background: 'var(--surface)', borderColor: 'var(--line)', color: 'var(--text)' }
                          }
                          title="Cola um cronograma detalhado a pé (com horários, duração das visitas, notas e distâncias a pé) para preencher tudo automaticamente"
                        >
                          📋 Colar Cronograma
                        </button>
                        <button
                          type="button"
                          onClick={() => setMapClickTarget(mapClickTarget === 'walk' ? 'moto' : 'walk')}
                          className={`px-2 py-1 rounded-lg text-[11px] font-semibold border transition ${
                            mapClickTarget === 'walk' ? 'text-white' : ''
                          }`}
                          style={
                            mapClickTarget === 'walk'
                              ? { background: '#d97706', borderColor: '#f59e0b' }
                              : { background: 'var(--surface)', borderColor: 'var(--line)', color: 'var(--text)' }
                          }
                          title="Ativa para marcar paragens a pé fazendo duplo clique diretamente no mapa da cidade"
                        >
                          {mapClickTarget === 'walk' ? '🎯 Duplo clique no mapa...' : '🗺️ Marcar no mapa'}
                        </button>
                        <button
                          type="button"
                          onClick={() => addWalkStopToWaypoint(selectedWaypoint.id)}
                          className="px-2 py-1 rounded-lg text-[11px] font-semibold text-white"
                          style={{ background: 'var(--accent)' }}
                        >
                          + Passo
                        </button>
                      </div>
                    </div>

                    {showWalkImportBox && (
                      <div
                        className="p-2.5 rounded-xl border space-y-2 text-[11px]"
                        style={{ background: 'var(--surface)', borderColor: '#8b5cf6' }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold" style={{ color: 'var(--accent-bright)' }}>
                            📋 Importar Cronograma Detalhado a Pé
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowWalkImportBox(false)}
                            className="text-xs font-bold px-1"
                            style={{ color: 'var(--muted)' }}
                          >
                            ✕
                          </button>
                        </div>
                        <p className="m-0 leading-relaxed" style={{ color: 'var(--muted)' }}>
                          Cola abaixo o texto completo do itinerário a pé (com intervalos horários <code>13:30 – 13:35</code>, visitas, notas e deslocações). O sistema limpa automaticamente o texto e cria cada passo com horários, durações e notas.
                        </p>
                        <textarea
                          rows={5}
                          value={walkImportRawText}
                          onChange={(e) => setWalkImportRawText(e.target.value)}
                          placeholder={`Exemplo:
- 13:30 – 13:35 | Ponto de Partida: Estacionamento junto ao Parador
  - Chegada: 13:30...
- 13:39 – 13:50 | Paragem 1: Convento de Santa Clara
  - Visita (11 min): ...`}
                          className="df-input w-full p-2 text-[11px] font-mono leading-snug"
                        />
                        {walkImportRawText.trim() && (() => {
                          const preview = parseDetailedWalkItineraryText(walkImportRawText);
                          return (
                            <div
                              className="px-2 py-1.5 rounded-lg text-[10.5px] flex items-center justify-between"
                              style={{ background: 'rgba(16, 185, 129, 0.12)', color: 'var(--good)' }}
                            >
                              <span>
                                ✨ Detetados <b>{preview.stops.length} passo(s)</b>
                                {preview.headerRange ? ` (${preview.headerRange.start} – ${preview.headerRange.end})` : ''}
                              </span>
                            </div>
                          );
                        })()}
                        <label className="flex items-center gap-2 cursor-pointer text-[10.5px]" style={{ color: 'var(--text)' }}>
                          <input
                            type="checkbox"
                            checked={walkImportAlignToArrival}
                            onChange={(e) => setWalkImportAlignToArrival(e.target.checked)}
                          />
                          <span>
                            Ajustar horários automaticamente à hora de chegada das motas ({selectedWaypoint.arrival_time || '--:--'})
                          </span>
                        </label>
                        <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                          {(selectedWaypoint.sub_itinerary || []).length > 0 && (
                            <button
                              type="button"
                              onClick={() => handleImportDetailedWalkItinerary(selectedWaypoint.id, false)}
                              className="df-input px-2.5 py-1 text-[11px] font-semibold"
                            >
                              + Acrescentar aos existentes
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleImportDetailedWalkItinerary(selectedWaypoint.id, true)}
                            className="px-3 py-1 rounded-lg text-[11px] font-semibold text-white"
                            style={{ background: '#059669' }}
                          >
                            ✅ Aplicar ao Roteiro a Pé
                          </button>
                        </div>
                      </div>
                    )}

                    {tripPois.length > 0 && (
                      <select
                        value=""
                        onChange={(e) => {
                          if (e.target.value) importPoiIntoWalkStop(selectedWaypoint.id, e.target.value);
                        }}
                        className="df-input w-full px-2.5 py-1.5 text-[11px]"
                      >
                        <option value="">🏛️ Importar Ficha Cultural já criada...</option>
                        {tripPois.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.city})
                          </option>
                        ))}
                      </select>
                    )}

                    {(selectedWaypoint.sub_itinerary || []).length === 0 ? (
                      <p className="text-[11px] m-0" style={{ color: 'var(--muted)' }}>
                        Adiciona visitas, monumentos ou o almoço reservado entre a chegada e o regresso às motas.
                      </p>
                    ) : (
                      <div
                        className={`space-y-2 overflow-y-auto pr-1 ${
                          !showSavedListCard ? 'max-h-[45vh]' : 'max-h-[320px]'
                        }`}
                      >
                        {(selectedWaypoint.sub_itinerary || []).length > 1 && (
                          <div className="text-[10px] flex items-center gap-1 px-0.5" style={{ color: 'var(--muted)' }}>
                            <span>↕️ Arrasta o número do talão para reordenar o circuito a pé</span>
                          </div>
                        )}
                        {(selectedWaypoint.sub_itinerary || []).map((st, idx) => {
                          const isBeingDragged = draggedWalkStopIdx === idx;
                          const isDropTarget = dragOverWalkStopIdx === idx && draggedWalkStopIdx !== null && draggedWalkStopIdx !== idx;
                          return (
                          <div
                            key={st.id}
                            onDragOver={(e) => {
                              e.preventDefault();
                              if (draggedWalkStopIdx !== null && dragOverWalkStopIdx !== idx) {
                                setDragOverWalkStopIdx(idx);
                              }
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              if (draggedWalkStopIdx !== null && draggedWalkStopIdx !== idx) {
                                reorderWalkStops(selectedWaypoint.id, draggedWalkStopIdx, idx);
                              }
                              setDraggedWalkStopIdx(null);
                              setDragOverWalkStopIdx(null);
                            }}
                            className="p-2 rounded-lg border space-y-1.5 text-xs transition-all"
                            style={{
                              background: 'var(--surface)',
                              borderColor: isDropTarget ? 'var(--accent-bright)' : 'var(--line)',
                              borderWidth: isDropTarget ? '2px' : '1px',
                              opacity: isBeingDragged ? 0.45 : 1,
                              boxShadow: isDropTarget ? '0 0 0 2px rgba(107, 165, 216, 0.25)' : undefined,
                            }}
                          >
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                draggable
                                onDragStart={(e) => {
                                  setDraggedWalkStopIdx(idx);
                                  e.dataTransfer.effectAllowed = 'move';
                                  e.dataTransfer.setData('text/plain', String(idx));
                                }}
                                onDragEnd={() => {
                                  setDraggedWalkStopIdx(null);
                                  setDragOverWalkStopIdx(null);
                                }}
                                title="Arrasta este talão para alterar a ordem da visita"
                                className="px-1.5 h-6 rounded-md flex items-center justify-center gap-0.5 text-[10px] font-bold text-white shrink-0 cursor-grab active:cursor-grabbing select-none shadow-sm hover:brightness-110"
                                style={{ background: (WALK_STOP_TYPES[st.type] || WALK_STOP_TYPES.monument).color }}
                              >
                                <span className="opacity-75 text-[9px] leading-none">⋮⋮</span>
                                <span>{idx + 1}</span>
                              </span>
                              <input
                                type="time"
                                title="Hora de início"
                                value={st.time || ''}
                                onChange={(e) => updateWalkStop(selectedWaypoint.id, st.id, { time: e.target.value })}
                                className="df-input px-1.5 py-1 text-[11px] font-mono w-[78px]"
                              />
                              <span className="text-[10px]" style={{ color: 'var(--muted)' }}>→</span>
                              <input
                                type="time"
                                title="Hora de fim"
                                value={st.end_time || ''}
                                onChange={(e) => updateWalkStop(selectedWaypoint.id, st.id, { end_time: e.target.value })}
                                className="df-input px-1.5 py-1 text-[11px] font-mono w-[78px]"
                              />
                              <div className="flex items-center gap-0.5" title="Duração da visita/pausa (minutos)">
                                <input
                                  type="number"
                                  min={0}
                                  max={480}
                                  value={st.duration_minutes ?? ''}
                                  placeholder="min"
                                  onChange={(e) =>
                                    updateWalkStop(selectedWaypoint.id, st.id, {
                                      duration_minutes: e.target.value === '' ? 0 : Math.max(0, parseInt(e.target.value, 10) || 0),
                                    })
                                  }
                                  className="df-input px-1 py-1 text-[11px] font-mono w-[46px] text-right"
                                />
                                <span className="text-[10px]" style={{ color: 'var(--muted)' }}>m</span>
                              </div>
                              <select
                                value={st.type || 'monument'}
                                onChange={(e) => updateWalkStop(selectedWaypoint.id, st.id, { type: e.target.value })}
                                className="df-input px-1.5 py-1 text-[11px] flex-1 min-w-[115px]"
                              >
                                {Object.entries(WALK_STOP_TYPES).map(([tk, tcfg]) => (
                                  <option key={tk} value={tk}>
                                    {tcfg.icon} {tcfg.label}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => removeWalkStop(selectedWaypoint.id, st.id)}
                                style={{ color: 'var(--red)' }}
                                className="font-bold px-1 ml-auto"
                                title="Remover passo a pé"
                              >
                                ✕
                              </button>
                            </div>
                            {st.place_badge && (
                              <div
                                className="text-[10px] px-2 py-0.5 rounded font-medium truncate"
                                style={{ background: 'rgba(107, 165, 216, 0.12)', color: 'var(--accent-bright)' }}
                              >
                                {st.place_badge}
                              </div>
                            )}
                            <input
                              placeholder="Nome do local / monumento / restaurante..."
                              value={st.title || ''}
                              onChange={(e) => updateWalkStop(selectedWaypoint.id, st.id, { title: e.target.value })}
                              className="df-input w-full px-2 py-1 text-xs font-semibold"
                            />
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              <input
                                placeholder="Ref. Reserva / Etiqueta rápida..."
                                value={st.reservation_ref || ''}
                                onChange={(e) =>
                                  updateWalkStop(selectedWaypoint.id, st.id, { reservation_ref: e.target.value })
                                }
                                className="df-input w-full px-2 py-1 text-[11px]"
                              />
                              <input
                                placeholder="Deslocação a pé seguinte (ex.: 250 m, 4 min)..."
                                value={st.walk_to_next_label || ''}
                                onChange={(e) =>
                                  updateWalkStop(selectedWaypoint.id, st.id, { walk_to_next_label: e.target.value })
                                }
                                className="df-input w-full px-2 py-1 text-[11px]"
                              />
                            </div>
                            <textarea
                              rows={st.notes && st.notes.includes('\n') ? 3 : 2}
                              placeholder="Descrição detalhada (chegada, detalhes da visita, dicas, partida)..."
                              value={st.notes || ''}
                              onChange={(e) => updateWalkStop(selectedWaypoint.id, st.id, { notes: e.target.value })}
                              className="df-input w-full px-2 py-1 text-[11px] leading-snug"
                            />
                          </div>
                          );
                        })}
                      </div>
                    )}

                    {selectedWaypoint.departure_time && (selectedWaypoint.sub_itinerary || []).length > 0 && (
                      <div
                        className="text-[11px] font-semibold flex items-center justify-between px-2 py-1 rounded-lg"
                        style={{ background: 'rgba(16,185,129,0.1)', color: 'var(--good)' }}
                      >
                        <span>🏍️ Regresso às motas &amp; partida</span>
                        <span className="font-mono">{selectedWaypoint.departure_time}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={saving}
                className="w-full py-2.5 rounded-xl text-sm font-semibold text-white shadow transition disabled:opacity-50"
                style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
              >
                {saving
                  ? 'A guardar...'
                  : editingStageId
                  ? '💾 Guardar Alterações da Etapa'
                  : '💾 Guardar Nova Etapa'}
              </button>
            </form>
            )}

            {isMapDetached ? (
              <div
                className="lg:col-span-12 p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 text-xs"
                style={{ background: 'rgba(107, 165, 216, 0.1)', borderColor: 'var(--accent-bright)' }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-lg">🖥️</span>
                  <div>
                    <div className="font-bold" style={{ color: 'var(--accent-bright)' }}>
                      Mapa ativo no 2.º monitor (sincronização em tempo real)
                    </div>
                    <div style={{ color: 'var(--muted)' }}>
                      A lista de paragens ocupa agora 100% da largura deste monitor vertical. Se fechares a outra janela, o mapa regressa aqui automaticamente.
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => detachedWinRef.current?.focus()}
                    className="df-input px-3 py-1.5 font-semibold"
                  >
                    👁️ Focar janela do mapa
                  </button>
                  <button
                    type="button"
                    onClick={handleReattachMapWindow}
                    className="px-3 py-1.5 rounded-lg font-semibold text-white"
                    style={{ background: '#059669' }}
                  >
                    ↙ Devolver mapa a este ecrã
                  </button>
                </div>
              </div>
            ) : (
            /* Painel do Mapa com Barra Expansivel & Gestor de Categorias */
            <div className={`${isFormDrawerOpen ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-2 flex flex-col`}>
              <div
                className="p-2 rounded-xl border space-y-2"
                style={{ background: 'var(--surface-2)', borderColor: 'var(--line)' }}
              >
                {!isFormDrawerOpen ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold" style={{ color: 'var(--accent-bright)' }}>
                        🗺️ {savedStages.length > 0 ? 'Etapas da viagem no mapa:' : 'Viagem ainda sem etapas criadas'}
                      </span>
                      {savedStages.map((st, idx) => {
                        const c = MULTI_STAGE_PALETTE[idx % MULTI_STAGE_PALETTE.length];
                        const isSelectedPrev = previewStage?.id === st.id;
                        return (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => handlePreviewStage(st)}
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border font-medium transition hover:opacity-90"
                            style={
                              isSelectedPrev
                                ? { background: 'rgba(107, 165, 216, 0.2)', borderColor: 'var(--accent-bright)', color: 'var(--accent-bright)' }
                                : { background: 'var(--surface)', borderColor: 'var(--line)' }
                            }
                            title={`Focar Dia ${st.day_number}: ${st.title}`}
                          >
                            <i
                              style={{
                                display: 'inline-block',
                                width: '9px',
                                height: '9px',
                                borderRadius: '99px',
                                background: c,
                              }}
                            />
                            Dia {st.day_number}
                          </button>
                        );
                      })}
                    </div>
                    <span className="text-[11px]" style={{ color: 'var(--muted)' }}>
                      Clica num dia para focar no mapa ou usa <b>➕ Nova Etapa</b> / <b>✎ Editar</b> abaixo.
                    </span>
                  </div>
                ) : mapViewMode === 'single' ? (
                  <>
                    {/* Barra de Pesquisa Rapida de Locais / Monumentos no Mapa */}
                    <div className="space-y-1.5 pb-2 border-b" style={{ borderColor: 'var(--line)' }}>
                      <form onSubmit={handleMapSearch} className="flex items-center gap-1.5">
                        <div className="relative flex-1 min-w-0">
                          <input
                            type="text"
                            value={mapSearchQuery}
                            onChange={(e) => {
                              setMapSearchQuery(e.target.value);
                              if (mapSearchError) setMapSearchError('');
                            }}
                            placeholder="🔎 Procurar local ou monumento (ex.: Alcázar de los Duques de Feria Zafra)..."
                            aria-label="Procurar local ou monumento no mapa"
                            className="df-input w-full pl-3 pr-7 py-1.5 text-xs"
                          />
                          {(mapSearchQuery || searchPreviewPin || mapSearchResults.length > 0) && (
                            <button
                              type="button"
                              onClick={() => {
                                setMapSearchQuery('');
                                setMapSearchResults([]);
                                setMapSearchError('');
                                setSearchPreviewPin(null);
                              }}
                              title="Limpar pesquisa"
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-xs font-bold opacity-70 hover:opacity-100"
                              style={{ color: 'var(--muted)' }}
                            >
                              ✕
                            </button>
                          )}
                        </div>
                        <button
                          type="submit"
                          disabled={mapSearching || !mapSearchQuery.trim()}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white shrink-0 disabled:opacity-50"
                          style={{ background: 'var(--accent)' }}
                        >
                          {mapSearching ? '⏳...' : 'Procurar'}
                        </button>
                      </form>

                      {mapSearchError && (
                        <div className="text-[11px] font-medium px-1" style={{ color: 'var(--warn)' }}>
                          ⚠️ {mapSearchError}
                        </div>
                      )}

                      {mapSearchResults.length > 0 && (
                        <div
                          className="rounded-lg border divide-y max-h-40 overflow-y-auto text-xs"
                          style={{ background: 'var(--surface)', borderColor: 'var(--line)' }}
                        >
                          {mapSearchResults.map((item, idx) => (
                            <button
                              key={`${item.place_id || idx}`}
                              type="button"
                              onClick={() => handleSelectSearchResult(item)}
                              className="w-full text-left px-2.5 py-1.5 hover:opacity-85 transition flex items-start gap-2"
                              style={{ borderColor: 'var(--line)' }}
                            >
                              <span className="shrink-0 mt-0.5">📍</span>
                              <span className="min-w-0 flex-1">
                                <span className="font-semibold block truncate">
                                  {item.name || item.display_name.split(',')[0]}
                                </span>
                                <span className="text-[10.5px] block truncate" style={{ color: 'var(--muted)' }}>
                                  {item.display_name}
                                </span>
                              </span>
                            </button>
                          ))}
                        </div>
                      )}

                      {searchPreviewPin && (
                        <div
                          className="p-2 rounded-lg border flex flex-wrap items-center justify-between gap-2 text-xs"
                          style={{
                            background: 'rgba(245, 158, 11, 0.12)',
                            borderColor: '#f59e0b',
                          }}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-bold truncate" style={{ color: 'var(--warn)' }}>
                              🔎 {searchPreviewPin.name}
                            </div>
                            <div className="text-[10.5px] truncate" style={{ color: 'var(--muted)' }}>
                              {searchPreviewPin.displayName}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={handleAddSearchPinAsWaypoint}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-white"
                              style={{ background: 'var(--accent)' }}
                              title="Adicionar este local como ponto/paragem da etapa"
                            >
                              + Ponto ({isWalkingStage ? 'Base' : activeToolMeta.shortLabel})
                            </button>
                            <button
                              type="button"
                              onClick={handleAddSearchPinAsWalkStop}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-white"
                              style={{ background: '#059669' }}
                              title="Adicionar este local como visita no Circuito a Pé"
                            >
                              + Visita a Pé 🚶
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs font-semibold pl-1 shrink-0" style={{ color: 'var(--muted)' }}>
                          📍 Marcar:
                        </span>

                        <select
                          aria-label="Selecionar tipo de ponto a marcar no mapa"
                          value={activeTool}
                          onChange={(e) => {
                            setMapClickTarget('moto');
                            setActiveTool(e.target.value);
                          }}
                          className="df-input px-2.5 py-1 text-xs font-bold cursor-pointer"
                          style={{
                            borderColor: mapClickTarget === 'moto' ? activeToolMeta.color : 'var(--line)',
                            color: 'var(--text)',
                          }}
                        >
                          {categoryEntries.map(([k, cfg]) => (
                            <option key={k} value={k}>
                              {cfg.icon} {cfg.label}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          onClick={() => {
                            const next = !isMarkerBarExpanded;
                            setIsMarkerBarExpanded(next);
                            if (!next) setShowCategoryManager(false);
                          }}
                          className="df-input px-2.5 py-1 text-xs font-semibold flex items-center gap-1 hover:opacity-85 shrink-0"
                          title={isMarkerBarExpanded ? 'Recolher barra de categorias' : 'Expandir todas as categorias e gerir ícones'}
                        >
                          <span>{isMarkerBarExpanded ? '▴ Recolher' : `▾ Categorias (${categoryEntries.length})`}</span>
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {routeHistory.length > 0 && (
                          <button
                            type="button"
                            onClick={handleUndoRouteChange}
                            className="df-input px-2.5 py-1 text-xs font-semibold hover:opacity-85"
                            style={{ borderColor: 'var(--warn)', color: 'var(--warn)' }}
                            title="Desfazer a última alteração de rota"
                          >
                            ↶ Desfazer
                          </button>
                        )}
                        {(selectedWaypointId || routeCoords.length > 0) && (
                          <button
                            type="button"
                            onClick={handleFitEntireStage}
                            className="df-input px-2.5 py-1 text-xs font-semibold hover:opacity-85"
                            title="Enquadrar toda a etapa no mapa"
                          >
                            🔍 Ver etapa toda
                          </button>
                        )}
                      </div>
                    </div>

                    {isMarkerBarExpanded && (
                      <div className="pt-2 border-t space-y-2.5" style={{ borderColor: 'var(--line)' }}>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {categoryEntries.map(([k, cfg]) => {
                            const selected = activeTool === k && mapClickTarget === 'moto';
                            return (
                              <div
                                key={k}
                                className={`inline-flex items-center rounded-lg text-xs font-medium border transition overflow-hidden ${
                                  selected ? 'text-white font-semibold shadow-sm' : ''
                                }`}
                                style={
                                  selected
                                    ? { background: cfg.color, borderColor: cfg.color }
                                    : { background: 'var(--surface)', borderColor: 'var(--line)', color: 'var(--text)' }
                                }
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMapClickTarget('moto');
                                    setActiveTool(k);
                                  }}
                                  className="px-2 py-1 flex items-center gap-1"
                                  title={`Selecionar ferramenta: ${cfg.label}`}
                                >
                                  <span>{cfg.icon}</span>
                                  <span>{cfg.shortLabel}</span>
                                </button>
                                {showCategoryManager && categoryEntries.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteCategory(k)}
                                    title={`Apagar categoria "${cfg.label}"`}
                                    className="px-1.5 py-1 text-[10px] font-bold hover:bg-black/20 border-l"
                                    style={{
                                      borderColor: selected ? 'rgba(255,255,255,0.3)' : 'var(--line)',
                                      color: selected ? '#ffffff' : 'var(--red)',
                                    }}
                                  >
                                    ✕
                                  </button>
                                )}
                              </div>
                            );
                          })}

                          <button
                            type="button"
                            onClick={() => setShowCategoryManager(!showCategoryManager)}
                            className="df-input px-2.5 py-1 text-xs font-semibold flex items-center gap-1"
                            style={
                              showCategoryManager
                                ? { borderColor: 'var(--accent-bright)', color: 'var(--accent-bright)' }
                                : undefined
                            }
                          >
                            <span>{showCategoryManager ? '✓ Fechar gestão' : '➕ Gerir / Nova'}</span>
                          </button>
                        </div>

                        {showCategoryManager && (
                          <div
                            className="p-3 rounded-xl border space-y-2.5"
                            style={{ background: 'var(--surface)', borderColor: 'var(--line)' }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold">
                                ➕ Nova Categoria de Ponto
                              </span>
                              <button
                                type="button"
                                onClick={handleRestoreDefaultCategories}
                                className="text-[11px] underline"
                                style={{ color: 'var(--muted)' }}
                              >
                                Repor categorias originais
                              </button>
                            </div>

                            <form onSubmit={handleAddCategory} className="space-y-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className="w-8 h-8 rounded-lg flex items-center justify-center text-base border shrink-0"
                                  style={{ background: newCatForm.color, borderColor: '#fff' }}
                                >
                                  {newCatForm.icon}
                                </span>
                                <input
                                  required
                                  placeholder="Nome da categoria (ex.: Miradouro Secreto, Ferry, Camping)"
                                  value={newCatForm.label}
                                  onChange={(e) => setNewCatForm({ ...newCatForm, label: e.target.value })}
                                  className="df-input px-2.5 py-1.5 text-xs flex-1 min-w-[180px]"
                                />
                                <button
                                  type="submit"
                                  className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white shrink-0"
                                  style={{ background: 'var(--accent)' }}
                                >
                                  + Adicionar
                                </button>
                              </div>

                              <div className="flex flex-wrap items-center gap-1">
                                <span className="text-[10.5px] font-semibold mr-1" style={{ color: 'var(--muted)' }}>
                                  Ícone:
                                </span>
                                {QUICK_EMOJI_CHOICES.map((em) => (
                                  <button
                                    key={em}
                                    type="button"
                                    onClick={() => setNewCatForm({ ...newCatForm, icon: em })}
                                    className={`w-6 h-6 rounded text-xs flex items-center justify-center border ${
                                      newCatForm.icon === em ? 'scale-110 font-bold' : 'opacity-80 hover:opacity-100'
                                    }`}
                                    style={
                                      newCatForm.icon === em
                                        ? { borderColor: 'var(--accent-bright)', background: 'var(--surface-hover)' }
                                        : { borderColor: 'transparent' }
                                    }
                                  >
                                    {em}
                                  </button>
                                ))}
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[10.5px] font-semibold mr-1" style={{ color: 'var(--muted)' }}>
                                  Cor do alfinete:
                                </span>
                                {QUICK_COLOR_CHOICES.map((hex) => (
                                  <button
                                    key={hex}
                                    type="button"
                                    onClick={() => setNewCatForm({ ...newCatForm, color: hex })}
                                    className="w-5 h-5 rounded-full border-2 transition"
                                    style={{
                                      background: hex,
                                      borderColor: newCatForm.color === hex ? '#ffffff' : 'transparent',
                                      transform: newCatForm.color === hex ? 'scale(1.18)' : 'scale(1)',
                                    }}
                                    aria-label={`Cor ${hex}`}
                                  />
                                ))}
                              </div>
                            </form>

                            <p className="text-[10.5px] m-0" style={{ color: 'var(--muted)' }}>
                              Dica: Enquanto este painel está aberto, clica no <b>✕</b> ao lado de qualquer categoria acima para a apagar.
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 px-1 text-xs">
                    <span className="font-semibold" style={{ color: 'var(--accent-bright)' }}>
                      🗺️ Vista panorâmica da viagem:
                    </span>
                    {savedStages.map((st, idx) => {
                      const c = MULTI_STAGE_PALETTE[idx % MULTI_STAGE_PALETTE.length];
                      return (
                        <span key={st.id} className="inline-flex items-center gap-1 font-medium">
                          <i
                            style={{
                              display: 'inline-block',
                              width: '10px',
                              height: '10px',
                              borderRadius: '99px',
                              background: c,
                            }}
                          />
                          Dia {st.day_number}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>

              {mapClickTarget === 'walk' && selectedWaypoint && (
                <div
                  className="px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between border"
                  style={{ background: 'rgba(217, 119, 6, 0.14)', borderColor: '#f59e0b', color: 'var(--warn)' }}
                >
                  <span>
                    🚶 Modo Circuito a Pé ativo: faz duplo clique no mapa para marcar visitas/restaurante a partir de "{selectedWaypoint.name}"
                  </span>
                  <button
                    type="button"
                    onClick={() => setMapClickTarget('moto')}
                    className="underline font-bold ml-2 shrink-0"
                  >
                    Concluir
                  </button>
                </div>
              )}

              {previewStage && !editingStageId && (
                <div
                  className="px-3 py-2 rounded-xl text-xs font-semibold flex flex-wrap items-center justify-between gap-2 border"
                  style={{
                    background: 'rgba(107, 165, 216, 0.14)',
                    borderColor: 'var(--accent-bright)',
                  }}
                >
                  <span className="truncate">
                    👁️ Pré-visualização:{' '}
                    <b>
                      Dia {previewStage.day_number} — {previewStage.title}
                    </b>{' '}
                    ({previewStage.road_type === 'walking' || Number(previewStage.estimated_distance_km) === 0
                      ? '🥾 Dia a Pé'
                      : `${previewStage.estimated_distance_km} km`})
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleEditStage(previewStage)}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-white"
                      style={{ background: 'var(--accent)' }}
                    >
                      ✎ Editar esta etapa
                    </button>
                    <button
                      type="button"
                      onClick={clearPreviewStage}
                      className="df-input px-2 py-1 text-[11px] font-bold"
                      title="Fechar pré-visualização"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              )}

              <div
                ref={mapRef}
                className="w-full rounded-xl border z-0 flex-1"
                style={{
                  borderColor: 'var(--line)',
                  minHeight: showSavedListCard ? '540px' : 'calc(100vh - 280px)',
                }}
              ></div>
            </div>
            )}
          </div>
        )}
      </div>

      {/* Lista de Etapas Guardadas (ancorada no fundo do monitor quando recolhida) */}
      <div
        className={
          showSavedListCard
            ? 'df-card p-5 space-y-3'
            : 'fixed bottom-0 left-0 right-0 z-40 px-4 py-2.5 border-t shadow-lg backdrop-blur-md'
        }
        style={
          !showSavedListCard
            ? { background: 'var(--surface)', borderColor: 'var(--line)' }
            : undefined
        }
      >
        <div className={`flex justify-between items-center ${!showSavedListCard ? 'max-w-7xl mx-auto' : ''}`}>
          <button
            type="button"
            onClick={() => setShowSavedListCard(!showSavedListCard)}
            className="flex items-center gap-2 text-left"
            title={
              showSavedListCard
                ? 'Recolher lista de etapas para o fundo do ecrã e expandir o mapa/editor'
                : 'Expandir lista completa de etapas guardadas'
            }
          >
            <h3 className={`${showSavedListCard ? 'text-base' : 'text-sm'} font-bold m-0`}>
              📋 Etapas Guardadas nesta Viagem
            </h3>
            <span className="df-pill">{savedStages.length}</span>
            <span className="text-xs font-semibold" style={{ color: 'var(--accent-bright)' }}>
              {showSavedListCard ? '▾ Recolher para o fundo' : '▴ Expandir lista'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => startCreatingNewStage()}
            className="px-3 py-1 rounded-lg text-xs font-semibold text-white"
            style={{ background: '#059669' }}
          >
            ➕ Nova Etapa
          </button>
        </div>

        {showSavedListCard && (
          savedStages.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--muted)' }}>
              Ainda não existem etapas guardadas nesta viagem.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {savedStages.map((st, idx) => {
                const isBeingEdited = editingStageId === st.id;
                const isBeingPreviewed = previewStage?.id === st.id && !editingStageId;
                const stageColor = MULTI_STAGE_PALETTE[idx % MULTI_STAGE_PALETTE.length];
                const isWalk =
                  st.road_type === 'walking' ||
                  (Number(st.estimated_distance_km) === 0 && (!Array.isArray(st.route_geometry) || st.route_geometry.length === 0));
                const hasCover = Boolean((st.hero_photo_url || '').trim());

                return (
                  <div
                    key={st.id}
                    onClick={() => handlePreviewStage(st)}
                    title={
                      isBeingPreviewed
                        ? 'Clica para fechar a pré-visualização no mapa'
                        : 'Clica para pré-visualizar o percurso desta etapa no mapa'
                    }
                    className="df-input rounded-2xl overflow-hidden flex flex-col justify-between text-xs transition-all cursor-pointer hover:shadow-lg group"
                    style={
                      isBeingEdited || isBeingPreviewed
                        ? {
                            borderColor: '#f5b942',
                            borderWidth: '2px',
                            boxShadow: isBeingPreviewed ? '0 0 0 3px rgba(245, 185, 66, 0.22)' : undefined,
                          }
                        : undefined
                    }
                  >
                    <div>
                      {/* Imagem de Capa no Topo (Estética Editorial) */}
                      <div className="relative h-36 w-full overflow-hidden bg-slate-900">
                        {hasCover ? (
                          <img
                            src={st.hero_photo_url}
                            alt={st.title}
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                            className="w-full h-full object-cover block transition-transform duration-300 group-hover:scale-105"
                          />
                        ) : (
                          <div
                            className="w-full h-full flex flex-col items-center justify-center gap-1"
                            style={{
                              background: 'linear-gradient(135deg, #12263d 0%, #1e3a5f 60%, #2b5b84 100%)',
                              color: '#cbd5e1',
                            }}
                          >
                            <span className="text-2xl opacity-85">{isWalk ? '🥾' : '🏍️'}</span>
                            <span className="text-[11px] font-medium opacity-70">Sem capa definida</span>
                          </div>
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent pointer-events-none" />

                        {/* Badge Dourado/Escuro do Número do Dia */}
                        <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                          <span
                            className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold tracking-wider uppercase shadow-md inline-flex items-center gap-1.5"
                            style={{
                              backgroundColor: '#12263d',
                              color: '#f5b942',
                              border: '1px solid rgba(245, 185, 66, 0.55)',
                            }}
                          >
                            <span
                              style={{
                                display: 'inline-block',
                                width: '7px',
                                height: '7px',
                                borderRadius: '99px',
                                background: stageColor,
                              }}
                            />
                            Dia {st.day_number}
                          </span>
                          {isBeingPreviewed && (
                            <span
                              className="px-2 py-0.5 rounded-full text-[10px] font-bold shadow"
                              style={{ backgroundColor: '#1E466E', color: '#ffffff' }}
                            >
                              👁️ No mapa
                            </span>
                          )}
                        </div>

                        {st.stage_date && (
                          <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-md text-[10.5px] font-semibold bg-black/60 text-white backdrop-blur-sm">
                            {st.stage_date}
                          </span>
                        )}

                        <div className="absolute bottom-2.5 left-3 right-3">
                          <h4 className="text-white font-bold text-sm leading-snug truncate m-0 drop-shadow">
                            {st.title}
                          </h4>
                        </div>
                      </div>

                      {/* Resumo Limpo Abaixo */}
                      <div className="p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold truncate" style={{ color: 'var(--text)' }}>
                            {isWalk || st.origin_name === st.destination_name
                              ? `📍 ${st.origin_name}`
                              : `${st.origin_name} → ${st.destination_name}`}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold" style={{ color: 'var(--accent-bright)' }}>
                          {isWalk ? (
                            <span>🥾 Dia a Pé / Exploração Urbana</span>
                          ) : (
                            <>
                              <span>🛣️ {st.estimated_distance_km} km</span>
                              {Number(st.estimated_duration_minutes) > 0 && (
                                <span>• ⏱️ {formatMinutesToHoursAndMinutes(st.estimated_duration_minutes)}</span>
                              )}
                            </>
                          )}
                          {st.editorial_narrative && (
                            <span
                              title="Esta etapa já tem texto introdutório redigido"
                              className="text-[10px] px-1.5 py-0.2 rounded font-semibold"
                              style={{ background: 'rgba(16,185,129,0.14)', color: 'var(--good)' }}
                            >
                              📝 Intro
                            </span>
                          )}
                        </div>

                        {st.editorial_narrative && (
                          <p
                            className="text-[11px] leading-relaxed m-0 line-clamp-2"
                            style={{ color: 'var(--muted)' }}
                          >
                            {st.editorial_narrative}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Barra de Ações */}
                    <div
                      className="px-3.5 py-2.5 flex items-center justify-end gap-1.5 border-t"
                      style={{ borderColor: 'var(--line)', background: 'var(--surface-2)' }}
                    >
                      <button
                        type="button"
                        disabled={printingStageId === st.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          handlePrintStagePdf(st);
                        }}
                        title="Imprimir / Guardar PDF do Plano do Dia desta etapa"
                        className="df-input px-2 py-1 rounded-lg font-semibold transition flex items-center gap-1 hover:opacity-90"
                      >
                        <span>{printingStageId === st.id ? '⏳' : '📄'}</span>
                        <span>PDF</span>
                      </button>
                      <button
                        type="button"
                        disabled={loadingEdit}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleEditStage(st);
                        }}
                        className="px-2.5 py-1 rounded-lg font-semibold text-white transition hover:opacity-95"
                        style={{ background: 'var(--accent)' }}
                      >
                        ✎ Editar
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteStage(st);
                        }}
                        title="Remover etapa"
                        className="p-1 font-bold hover:opacity-80"
                        style={{ color: 'var(--red)' }}
                      >
                        🗑️
                      </button>
                    </div>
                  </div>
                );              })}
            </div>
          )
        )}
      </div>
    </div>
  );
}
