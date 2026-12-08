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
export function recalculateStageTimeline({
  startTimeStr = '08:30',
  waypoints = [],
  totalDistanceKm = 0,
  totalRidingMinutes = 0,
  legDurationsMinutes = null,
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

  const updatedWaypoints = waypoints.map((wp, index) => {
    let legMinutes = 0;

    if (index > 0) {
      if (Array.isArray(legDurationsMinutes) && typeof legDurationsMinutes[index - 1] === 'number') {
        legMinutes = Math.max(0, Math.round(legDurationsMinutes[index - 1]));
      } else {
        const prevKm = Number(waypoints[index - 1].km_from_start) || 0;
        const currKm = Number(wp.km_from_start) || 0;
        const deltaKm = Math.max(0, currKm - prevKm);

        if (safeTotalKm > 0 && safeTotalRide > 0) {
          legMinutes = Math.round((deltaKm / safeTotalKm) * safeTotalRide);
        } else if (deltaKm > 0) {
          // Estimativa conservadora de 68 km/h em estrada nacional/serra
          legMinutes = Math.round((deltaKm / 68) * 60);
        }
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
    if (walkStops.length > 0 && !wp.is_via_point) {
      let latestWalkEndLocal = null;
      for (const st of walkStops) {
        if (st && typeof st.time === 'string' && st.time.includes(':')) {
          const stStartLocal = timeStringToMinutes(st.time);
          const visitDur = Math.max(10, Number(st.duration_minutes) || 15);
          const stEndLocal = stStartLocal + visitDur;
          if (latestWalkEndLocal === null || stEndLocal > latestWalkEndLocal) {
            latestWalkEndLocal = stEndLocal;
          }
        }
      }
      if (latestWalkEndLocal !== null) {
        // Normaliza caso o passeio passe da meia-noite ou esteja no mesmo dia
        let diff = latestWalkEndLocal - (localArrivalMinutes % 1440);
        if (diff < -720) diff += 1440;
        if (diff > 0) {
          walkMinStopMins = diff + 10; // +10 min de margem de regresso às motas
        }
      }
    }

    // Pontos de passagem (via points) e o destino final não acumulam tempo de paragem intermédia (exceto se houver circuito a pé explícito)
    const isLast = index === waypoints.length - 1;
    const baseStopMins = wp.is_via_point ? 0 : Math.max(0, Number(wp.stop_duration_minutes) || 0);
    const stopMins = wp.is_via_point ? 0 : isLast && walkMinStopMins === 0 ? 0 : Math.max(baseStopMins, walkMinStopMins);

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
