/**
 * MotoAtlas Studio v9.1.0 — Utilitários de Cronograma, Duração e Fuso Horário Automático
 */

// Polígono de alta precisão da fronteira de Portugal Continental (permite deteção offline instantânea PT vs. ES)
const PORTUGAL_MAINLAND_POLYGON = [
  [-8.88, 41.88], [-8.20, 42.15], [-7.40, 41.85], [-6.75, 41.95],
  [-6.19, 41.58], [-6.45, 41.03], [-6.85, 40.90], [-6.83, 40.25],
  [-7.02, 39.65], [-7.25, 39.02], [-7.05, 38.85], [-7.35, 38.15],
  [-7.52, 37.20], [-7.40, 37.17], [-7.95, 36.96], [-8.98, 37.02],
  [-8.85, 37.80], [-9.48, 38.70], [-9.42, 39.35], [-8.88, 40.20],
  [-8.75, 41.15], [-8.88, 41.88],
];

function isInsidePortugalMainland(lat, lng) {
  let inside = false;
  for (let i = 0, j = PORTUGAL_MAINLAND_POLYGON.length - 1; i < PORTUGAL_MAINLAND_POLYGON.length; j = i++) {
    const xi = PORTUGAL_MAINLAND_POLYGON[i][0];
    const yi = PORTUGAL_MAINLAND_POLYGON[i][1];
    const xj = PORTUGAL_MAINLAND_POLYGON[j][0];
    const yj = PORTUGAL_MAINLAND_POLYGON[j][1];
    const intersect =
      (yi > lat) !== (yj > lat) &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Deteta automaticamente o offset em minutos relativo a Portugal Continental:
 *  0 min = Portugal Continental / Madeira (WET/WEST)
 * +60 min = Espanha / Europa Central (CET/CEST)
 * -60 min = Açores (AZOT/AZOST)
 */
export function detectTimezoneOffsetMinutes(lat, lng) {
  const numLat = Number(lat);
  const numLng = Number(lng);
  if (isNaN(numLat) || isNaN(numLng) || (numLat === 0 && numLng === 0)) {
    return 0;
  }
  // Açores
  if (numLng < -24.0 && numLng > -32.0 && numLat > 36.5 && numLat < 40.0) {
    return -60;
  }
  // Portugal Continental ou Madeira
  if (
    isInsidePortugalMainland(numLat, numLng) ||
    (numLng < -15.5 && numLng > -18.0 && numLat > 32.0 && numLat < 33.5)
  ) {
    return 0;
  }
  // Espanha / Europa Central
  return 60;
}

export function resolveWaypointTimezoneOffset(wp, fallbackOffset = 0) {
  if (!wp) return fallbackOffset;
  if (wp.tz_mode === 'manual' && typeof wp.manual_tz_offset_minutes === 'number') {
    return wp.manual_tz_offset_minutes;
  }
  if (wp.latitude !== undefined && wp.longitude !== undefined && wp.latitude !== null && wp.longitude !== null) {
    return detectTimezoneOffsetMinutes(wp.latitude, wp.longitude);
  }
  return fallbackOffset;
}

export function formatMinutesToHoursAndMinutes(totalMinutes) {
  const mins = Number(totalMinutes) || 0;
  if (mins <= 0) return '0h 00m';
  const hours = Math.floor(mins / 60);
  const minutes = Math.round(mins % 60);
  if (hours === 0) return `${minutes}m`;
  return `${hours}h ${minutes.toString().padStart(2, '0')}m`;
}

export function timeStringToMinutes(timeStr) {
  if (!timeStr || typeof timeStr !== 'string' || !timeStr.includes(':')) return 510; // 08:30 default
  const [h, m] = timeStr.split(':').map(Number);
  if (isNaN(h) || isNaN(m)) return 510;
  return h * 60 + m;
}

export function minutesToTimeString(totalMinutes) {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hours = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}`;
}

export function computeDurationMinutes(startStr, endStr) {
  if (!startStr || !endStr || !startStr.includes(':') || !endStr.includes(':')) return null;
  const [h1, m1] = startStr.split(':').map(Number);
  const [h2, m2] = endStr.split(':').map(Number);
  if (isNaN(h1) || isNaN(m1) || isNaN(h2) || isNaN(m2)) return null;
  const diff = h2 * 60 + m2 - (h1 * 60 + m1);
  return diff > 0 ? diff : null;
}

/**
 * Recalcula em cascata todos os horários locais de chegada e retoma dos waypoints da etapa.
 * Deteta automaticamente passagens de fronteira (ex: Portugal -> Espanha = +1h) pelas coordenadas GPS
 * sem distorcer os tempos reais de condução nem de paragens.
 */

/**
 * Velocidades legais máximas e velocidades médias reais de cruzeiro por tipo de via (PT / ES)
 */
export const ROAD_SPEED_PROFILES = {
  fastest: {
    label: 'Autoestrada / Via Rápida',
    maxLegalKmh: 120,
    effectiveCruiseKmh: 112,
  },
  no_motorway: {
    label: 'Estrada Nacional / Regional',
    maxLegalKmh: 90,
    effectiveCruiseKmh: 82,
  },
  no_motorway_toll: {
    label: 'Nacionais / Secundárias',
    maxLegalKmh: 90,
    effectiveCruiseKmh: 76,
  },
  urban: {
    label: 'Travessia Urbana / Local',
    maxLegalKmh: 50,
    effectiveCruiseKmh: 42,
  },
};

/**
 * Classifica o tipo de via de um troço com base na velocidade média calculada (km/h) e no perfil ativo
 */
export function classifySegmentRoadType(avgSpeedKmh, routePreference = 'fastest') {
  const v = Number(avgSpeedKmh) || 0;
  if (v <= 54) {
    return { code: 'urban', icon: '🏙️', label: 'Urbano (máx. 50 km/h)', maxLegalKmh: 50 };
  }
  if (v >= 96 && routePreference === 'fastest') {
    return { code: 'motorway', icon: '🛣️', label: 'Autoestrada (máx. 120 km/h)', maxLegalKmh: 120 };
  }
  return { code: 'national', icon: '🏞️', label: 'Nacional / IC (máx. 90 km/h)', maxLegalKmh: 90 };
}

function haversineDistanceKm(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length < 2 || b.length < 2) return 0;
  const R = 6371;
  const dLat = ((b[0] - a[0]) * Math.PI) / 180;
  const dLon = ((b[1] - a[1]) * Math.PI) / 180;
  const lat1 = (a[0] * Math.PI) / 180;
  const lat2 = (b[0] * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Calcula a duração exata (em minutos) para cada par consecutivo de waypoints ao longo da polilinha,
 * utilizando as anotações reais de duração/velocidade do OSRM por segmento (que já respeitam os limites legais
 * de velocidade de cada estrada: 120 km/h em AE, 90 km/h em Nacional, 50 km/h em Urbano) ou, na ausência
 * delas (ex: GPX importado), estimando pela distância real e limite legal do tipo de via.
 */
export function computeWaypointLegMetrics({
  waypoints = [],
  segmentAnnotations = null, // { coords: [[lat,lon], ...], durationsSec: [...], distancesM: [...] }
  routePreference = 'fastest',
  totalDistanceKm = 0,
  totalRidingMinutes = 0,
}) {
  if (!Array.isArray(waypoints) || waypoints.length < 2) {
    return [];
  }

  // Caso 1: Temos anotações reais por segmento do OSRM (alta precisão por limite de velocidade de cada via)
  if (
    segmentAnnotations &&
    Array.isArray(segmentAnnotations.coords) &&
    segmentAnnotations.coords.length >= 2 &&
    Array.isArray(segmentAnnotations.durationsSec) &&
    segmentAnnotations.durationsSec.length === segmentAnnotations.coords.length - 1
  ) {
    const annCoords = segmentAnnotations.coords;
    const annDurs = segmentAnnotations.durationsSec;
    const annDists = Array.isArray(segmentAnnotations.distancesM) ? segmentAnnotations.distancesM : null;

    // Pré-calcula acumulados de tempo (segundos) e distância (km) em cada vértice da polilinha OSRM
    const cumSec = new Array(annCoords.length).fill(0);
    const cumKm = new Array(annCoords.length).fill(0);
    for (let i = 0; i < annDurs.length; i++) {
      cumSec[i + 1] = cumSec[i] + Math.max(0, Number(annDurs[i]) || 0);
      const segKm = annDists
        ? Math.max(0, (Number(annDists[i]) || 0) / 1000)
        : haversineDistanceKm(annCoords[i], annCoords[i + 1]);
      cumKm[i + 1] = cumKm[i] + segKm;
    }

    // Projeta cada waypoint no vértice mais próximo da polilinha OSRM (respeitando ordem crescente)
    let minSearchIdx = 0;
    const projectedIndices = waypoints.map((wp) => {
      const lat = Number(wp.latitude);
      const lon = Number(wp.longitude);
      if (isNaN(lat) || isNaN(lon)) return minSearchIdx;
      let bestIdx = minSearchIdx;
      let bestDist = Infinity;
      for (let i = minSearchIdx; i < annCoords.length; i++) {
        const d = haversineDistanceKm([lat, lon], annCoords[i]);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      minSearchIdx = bestIdx;
      return bestIdx;
    });

    const legs = [];
    for (let i = 1; i < waypoints.length; i++) {
      const idxA = projectedIndices[i - 1];
      const idxB = Math.max(idxA, projectedIndices[i]);
      const deltaSec = Math.max(0, cumSec[idxB] - cumSec[idxA]);
      const deltaKm = Math.max(
        0,
        cumKm[idxB] - cumKm[idxA] ||
          Math.max(0, (Number(waypoints[i].km_from_start) || 0) - (Number(waypoints[i - 1].km_from_start) || 0))
      );

      let legMins = Math.round(deltaSec / 60);
      if (deltaKm > 0.3 && legMins === 0) {
        legMins = 1;
      }
      const avgSpeedKmh = legMins > 0 ? Math.round((deltaKm / (legMins / 60)) * 10) / 10 : 0;
      const roadClass = classifySegmentRoadType(avgSpeedKmh, routePreference);

      legs.push({
        minutes: legMins,
        distanceKm: Math.round(deltaKm * 10) / 10,
        avgSpeedKmh,
        roadClass,
      });
    }
    return legs;
  }

  // Caso 2: Sem anotações OSRM (ex: GPX importado ainda sem recálculo OSRM) -> usa km reais e velocidade legal do perfil de via
  const profile = ROAD_SPEED_PROFILES[routePreference] || ROAD_SPEED_PROFILES.fastest;
  const safeTotalKm = Number(totalDistanceKm) || 0;
  const safeTotalRide = Number(totalRidingMinutes) || 0;
  const globalAvgKmh =
    safeTotalKm > 0 && safeTotalRide > 0
      ? Math.min(profile.maxLegalKmh, Math.max(40, safeTotalKm / (safeTotalRide / 60)))
      : profile.effectiveCruiseKmh;

  const legs = [];
  for (let i = 1; i < waypoints.length; i++) {
    const prevKm = Number(waypoints[i - 1].km_from_start) || 0;
    const currKm = Number(waypoints[i].km_from_start) || 0;
    const deltaKm = Math.max(0, currKm - prevKm);

    // Troços curtos (< 5 km) têm maior componente urbana; troços longos seguem a velocidade legal do perfil
    const legSpeedKmh =
      deltaKm <= 5
        ? Math.min(globalAvgKmh, ROAD_SPEED_PROFILES.urban.effectiveCruiseKmh + 8)
        : globalAvgKmh;

    const legMins = deltaKm > 0 ? Math.max(1, Math.round((deltaKm / legSpeedKmh) * 60)) : 0;
    const avgSpeedKmh = legMins > 0 ? Math.round((deltaKm / (legMins / 60)) * 10) / 10 : 0;
    const roadClass = classifySegmentRoadType(avgSpeedKmh, routePreference);

    legs.push({
      minutes: legMins,
      distanceKm: Math.round(deltaKm * 10) / 10,
      avgSpeedKmh,
      roadClass,
    });
  }
  return legs;
}

export function recalculateStageTimeline({
  startTimeStr = '08:30',
  waypoints = [],
  totalDistanceKm = 0,
  totalRidingMinutes = 0,
  legDurationsMinutes = null,
  segmentAnnotations = null,
  routePreference = 'fastest',
  maxAutonomyKm = 230,
}) {
  if (!Array.isArray(waypoints) || waypoints.length === 0) {
    return {
      updatedWaypoints: [],
      totalRidingMinutes: Number(totalRidingMinutes) || 0,
      totalStopMinutes: 0,
      totalStageMinutes: Number(totalRidingMinutes) || 0,
      borderCrossingsCount: 0,
    };
  }

  let currentRealMinutes = timeStringToMinutes(startTimeStr);
  const originTzOffset = resolveWaypointTimezoneOffset(waypoints[0], 0);
  let previousTzOffset = originTzOffset;

  let lastFuelKm = 0;
  let computedRiding = 0;
  let totalStopMinutes = 0;
  let borderCrossingsCount = 0;

  const safeTotalKm = Number(totalDistanceKm) || 0;
  const safeTotalRide = Number(totalRidingMinutes) || 0;

  // Só usa legDurationsMinutes diretos se corresponderem exatamente ao número de troços entre todos os waypoints (waypoints.length - 1)
  const hasExactLegCount =
    Array.isArray(legDurationsMinutes) && legDurationsMinutes.length === Math.max(0, waypoints.length - 1);

  const computedLegMetrics = computeWaypointLegMetrics({
    waypoints,
    segmentAnnotations,
    routePreference,
    totalDistanceKm: safeTotalKm,
    totalRidingMinutes: safeTotalRide,
  });

  const updatedWaypoints = waypoints.map((wp, index) => {
    let legMinutes = 0;
    let legAvgSpeedKmh = 0;
    let legRoadClass = null;

    if (index > 0) {
      const metric = computedLegMetrics[index - 1];
      if (segmentAnnotations && metric) {
        legMinutes = metric.minutes;
        legAvgSpeedKmh = metric.avgSpeedKmh;
        legRoadClass = metric.roadClass;
      } else if (hasExactLegCount && typeof legDurationsMinutes[index - 1] === 'number') {
        legMinutes = Math.max(0, Math.round(legDurationsMinutes[index - 1]));
        const prevKm = Number(waypoints[index - 1].km_from_start) || 0;
        const currKm = Number(wp.km_from_start) || 0;
        const deltaKm = Math.max(0, currKm - prevKm);
        legAvgSpeedKmh = legMinutes > 0 ? Math.round((deltaKm / (legMinutes / 60)) * 10) / 10 : 0;
        legRoadClass = classifySegmentRoadType(legAvgSpeedKmh, routePreference);
      } else if (metric) {
        legMinutes = metric.minutes;
        legAvgSpeedKmh = metric.avgSpeedKmh;
        legRoadClass = metric.roadClass;
      }
    }

    computedRiding += legMinutes;
    currentRealMinutes += legMinutes;

    const currentTzOffset = resolveWaypointTimezoneOffset(wp, originTzOffset);
    const relativeShiftFromOrigin = currentTzOffset - originTzOffset;
    const border_crossed = index > 0 && currentTzOffset !== previousTzOffset;
    const border_delta_minutes = currentTzOffset - previousTzOffset;
    if (border_crossed) {
      borderCrossingsCount += 1;
    }
    previousTzOffset = currentTzOffset;

    const localArrivalMinutes = currentRealMinutes + relativeShiftFromOrigin;
    const arrival_time = minutesToTimeString(localArrivalMinutes);

    // Alerta de autonomia (> maxAutonomyKm desde o início ou último abastecimento)
    const currKm = Number(wp.km_from_start) || 0;
    const kmSinceFuel = Math.round((currKm - lastFuelKm) * 10) / 10;
    const fuel_warning = kmSinceFuel > maxAutonomyKm;
    if (wp.waypoint_type === 'fuel' || index === 0) {
      lastFuelKm = currKm;
    }

    // Calcula duração mínima exigida pelo Roteiro a Pé (sub_itinerary), se existir
    let walkMinStopMins = 0;
    const walkStops = Array.isArray(wp.sub_itinerary) ? wp.sub_itinerary : [];
    if (walkStops.length > 0) {
      let earliestWalkStartLocal = null;
      let latestWalkEndLocal = null;
      for (const st of walkStops) {
        if (st && typeof st.time === 'string' && st.time.includes(':')) {
          const stStartLocal = timeStringToMinutes(st.time);
          if (earliestWalkStartLocal === null || stStartLocal < earliestWalkStartLocal) {
            earliestWalkStartLocal = stStartLocal;
          }
          const explicitEnd =
            typeof st.end_time === 'string' && st.end_time.includes(':')
              ? timeStringToMinutes(st.end_time)
              : null;
          const visitDur = Math.max(0, Number(st.duration_minutes) || (explicitEnd !== null ? 0 : 15));
          const walkNext = Math.max(0, Number(st.walk_to_next_minutes) || 0);
          const stEndLocal =
            explicitEnd !== null && explicitEnd >= stStartLocal
              ? explicitEnd + walkNext
              : stStartLocal + visitDur + walkNext;
          if (latestWalkEndLocal === null || stEndLocal > latestWalkEndLocal) {
            latestWalkEndLocal = stEndLocal;
          }
        }
      }
      if (latestWalkEndLocal !== null) {
        const hasExplicitReturnStop = walkStops.some((st) => st.type === 'return_moto' || st.end_time);
        const marginMins = hasExplicitReturnStop ? 0 : 10;
        let diff = latestWalkEndLocal - (localArrivalMinutes % 1440);
        if (diff < -720) diff += 1440;
        if (diff > 0) {
          walkMinStopMins = diff + marginMins;
        } else if (earliestWalkStartLocal !== null && latestWalkEndLocal > earliestWalkStartLocal) {
          walkMinStopMins = latestWalkEndLocal - earliestWalkStartLocal + marginMins;
        }
      }
    }

    // Pontos incluídos no traçado (is_via_point) também podem ter tempo de paragem (ex: abastecimento, almoço, estacionamento),
    // mantendo 0 min apenas quando o utilizador deixa a pausa a 0 (ex: mero desvio de estrada).
    // No Hotel / destino final, se o roteiro a pé for um serão noturno (após check-in), não inflaciona a condução da etapa.
    const isLast = index === waypoints.length - 1;
    const isEveningHotelWalk = isLast || wp.waypoint_type === 'hotel';
    const baseStopMins = Math.max(0, Number(wp.stop_duration_minutes) || 0);
    const stopMins = isEveningHotelWalk ? baseStopMins : Math.max(baseStopMins, walkMinStopMins);

    totalStopMinutes += stopMins;
    currentRealMinutes += stopMins;

    const localDepartureMinutes = localArrivalMinutes + stopMins;
    const departure_time = stopMins > 0 ? minutesToTimeString(localDepartureMinutes) : arrival_time;

    return {
      ...wp,
      tz_mode: wp.tz_mode || 'auto',
      manual_tz_offset_minutes: typeof wp.manual_tz_offset_minutes === 'number' ? wp.manual_tz_offset_minutes : currentTzOffset,
      detected_tz_offset_minutes: currentTzOffset,
      border_crossed,
      border_delta_minutes,
      stop_duration_minutes: stopMins,
      leg_duration_minutes: legMinutes,
      leg_avg_speed_kmh: legAvgSpeedKmh,
      leg_road_label: legRoadClass ? `${legRoadClass.icon} ${legRoadClass.label}` : '',
      arrival_time,
      departure_time,
      km_since_fuel: kmSinceFuel,
      fuel_warning,
    };
  });

  const finalRiding = computedRiding > 0 ? computedRiding : safeTotalRide;

  return {
    updatedWaypoints,
    totalRidingMinutes: finalRiding,
    totalStopMinutes,
    totalStageMinutes: finalRiding + totalStopMinutes,
    borderCrossingsCount,
  };
}
