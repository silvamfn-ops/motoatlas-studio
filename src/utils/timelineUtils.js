/**
 * timelineUtils.js
 * Motor de cálculo de cronograma, autonomia e fuso horário transfronteiriço (PT / ES / Ilhas)
 */

export function parseTimeToMinutes(timeStr) {
  if (!timeStr || typeof timeStr !== 'string') return null;
  const parts = timeStr.trim().split(':');
  if (parts.length < 2) return null;
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

export function formatMinutesToTime(totalMinutes) {
  if (totalMinutes == null || Number.isNaN(totalMinutes)) return '';
  let mins = Math.round(totalMinutes) % 1440;
  if (mins < 0) mins += 1440;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function detectRegionTimezoneOffset(lat, lng) {
  if (lat == null || lng == null || Number.isNaN(lat) || Number.isNaN(lng)) return 0;

  // Açores (aprox. -32° a -24° W, 36° a 40° N) -> UTC-1 (diferença -60 min face a PT Continental)
  if (lng >= -32.5 && lng <= -24.0 && lat >= 36.0 && lat <= 40.5) {
    return -60;
  }

  // Madeira (aprox. -18° a -15.5° W, 32° a 33.5° N) -> UTC+0 (igual a PT Continental)
  if (lng >= -18.0 && lng <= -15.5 && lat >= 32.0 && lat <= 33.5) {
    return 0;
  }

  // Península Ibérica: fronteira aproximada Portugal / Espanha
  // Norte (Minho/Trás-os-Montes) até Alentejo/Algarve
  if (lat >= 36.8 && lat <= 42.3 && lng >= -9.8 && lng <= -6.1) {
    if (lat > 41.8 && lng < -8.1) return 60; // Galiza a norte do rio Minho
    if (lat > 41.15 && lng > -6.95) return 60; // Salamanca / Zamora
    if (lat <= 41.15 && lat > 39.0 && lng > -7.05) return 60; // Cáceres / Badajoz
    if (lat <= 39.0 && lat > 37.9 && lng > -7.25) return 60; // Baixo Alentejo / Huelva
    if (lat <= 37.9 && lng > -7.42) return 60; // Guadiana (Algarve / Huelva)
    return 0; // Portugal Continental
  }

  // Resto da Europa Continental (Espanha, França, etc.) -> UTC+1 (+60 min face a PT)
  if (lng > -6.1 && lng < 30.0 && lat > 35.0 && lat < 60.0) {
    return 60;
  }

  return 0;
}

/**
 * Calcula a duração mínima necessária (em minutos) para cobrir o roteiro a pé associado a uma paragem.
 */
export function getWalkItineraryMinDuration(wp, arrivalTotalMinutes) {
  const walkStops = Array.isArray(wp?.sub_itinerary) ? wp.sub_itinerary : [];
  if (walkStops.length === 0 || arrivalTotalMinutes == null) return 0;

  let latestEndMinutes = null;

  for (const stop of walkStops) {
    const startMin = parseTimeToMinutes(stop.time || stop.arrival_time);
    if (startMin == null) continue;
    const visitDur = Number(stop.duration_minutes) || 15; // margem mínima de 15 min na última visita
    const endMin = startMin + visitDur;
    if (latestEndMinutes == null || endMin > latestEndMinutes) {
      latestEndMinutes = endMin;
    }
  }

  if (latestEndMinutes == null) return 0;

  // Se o roteiro a pé terminar depois da hora de chegada, garante que a paragem dura pelo menos até lá (+10 min regresso às motas)
  const diff = latestEndMinutes - arrivalTotalMinutes;
  return diff > 0 ? diff + 10 : 0;
}

/**
 * Recalcula em cascata todas as horas de chegada e partida de uma etapa.
 */
export function recalculateStageTimeline({
  waypoints = [],
  departureTime = '09:00',
  totalDistanceKm = 0,
  totalDurationMinutes = 0,
  autoTimezone = true,
  manualTzOffsetMinutes = 0,
  bikeAutonomyKm = 280
}) {
  if (!Array.isArray(waypoints) || waypoints.length === 0) {
    return {
      waypoints: [],
      estimatedArrivalTime: departureTime,
      fuelAlerts: [],
      timezoneTransitions: []
    };
  }

  const startMins = parseTimeToMinutes(departureTime) ?? 540; // 09:00 default
  const safeTotalKm = Math.max(0, Number(totalDistanceKm) || 0);
  const safeTotalDur = Math.max(0, Number(totalDurationMinutes) || 0);

  // Ordenar pontos por km_from_start mantendo a ordem relativa em caso de empate
  const sorted = [...waypoints]
    .map((wp, idx) => ({ ...wp, _origIdx: idx }))
    .sort((a, b) => {
      const ka = Number(a.km_from_start) || 0;
      const kb = Number(b.km_from_start) || 0;
      if (ka !== kb) return ka - kb;
      return a._origIdx - b._origIdx;
    });

  let currentClockMins = startMins;
  let prevKm = 0;
  let kmSinceLastFuel = 0;
  let prevTzOffset = null;

  const fuelAlerts = [];
  const timezoneTransitions = [];

  const updatedWaypoints = sorted.map((wp, index) => {
    const wpKm = Math.max(prevKm, Number(wp.km_from_start) || 0);
    const segmentKm = Math.max(0, wpKm - prevKm);

    // Tempo de condução proporcional do troço
    let segmentDriveMins = 0;
    if (safeTotalKm > 0 && safeTotalDur > 0) {
      segmentDriveMins = Math.round((segmentKm / safeTotalKm) * safeTotalDur);
    }

    // Deteção de fuso horário
    const detectedOffset = autoTimezone
      ? detectRegionTimezoneOffset(Number(wp.lat), Number(wp.lng))
      : Number(manualTzOffsetMinutes) || 0;

    let tzDelta = 0;
    if (prevTzOffset !== null && detectedOffset !== prevTzOffset) {
      tzDelta = detectedOffset - prevTzOffset;
      timezoneTransitions.push({
        waypointId: wp.id,
        name: wp.name || `Ponto ${index + 1}`,
        deltaMinutes: tzDelta,
        newOffsetMinutes: detectedOffset
      });
    }
    prevTzOffset = detectedOffset;

    // Hora de chegada ao ponto
    const arrivalMins = currentClockMins + segmentDriveMins + tzDelta;
    const arrivalTimeStr = formatMinutesToTime(arrivalMins);

    // Duração da paragem: respeita o máximo entre stop_duration_minutes e o fim do roteiro a pé
    let stopDur = wp.is_via_point ? 0 : Math.max(0, Number(wp.stop_duration_minutes) || 0);
    const walkMinDur = getWalkItineraryMinDuration(wp, arrivalMins);
    if (walkMinDur > stopDur) {
      stopDur = walkMinDur;
    }

    const departureMins = arrivalMins + stopDur;
    const departureTimeStr = formatMinutesToTime(departureMins);

    // Controlo de autonomia de combustível
    kmSinceLastFuel += segmentKm;
    if (bikeAutonomyKm > 0 && kmSinceLastFuel >= bikeAutonomyKm * 0.85) {
      fuelAlerts.push({
        waypointId: wp.id,
        name: wp.name || `Ponto ${index + 1}`,
        kmSinceLastFuel: Math.round(kmSinceLastFuel)
      });
    }
    if (wp.category === 'fuel') {
      kmSinceLastFuel = 0;
    }

    currentClockMins = departureMins;
    prevKm = wpKm;

    const { _origIdx, ...cleanWp } = wp;
    return {
      ...cleanWp,
      arrival_time: arrivalTimeStr,
      departure_time: departureTimeStr,
      stop_duration_minutes: stopDur,
      tz_offset_minutes: detectedOffset
    };
  });

  // Tempo restante até ao destino final (caso o último waypoint não seja o km final)
  const remainingKm = Math.max(0, safeTotalKm - prevKm);
  const remainingDriveMins =
    safeTotalKm > 0 && safeTotalDur > 0
      ? Math.round((remainingKm / safeTotalKm) * safeTotalDur)
      : 0;

  const estimatedArrivalTime = formatMinutesToTime(currentClockMins + remainingDriveMins);

  return {
    waypoints: updatedWaypoints,
    estimatedArrivalTime,
    fuelAlerts,
    timezoneTransitions
  };
}
