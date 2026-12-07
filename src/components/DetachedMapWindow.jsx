import React, { useState, useEffect, useRef } from 'react';
import L from 'leaflet';

const CHANNEL_NAME = 'motoatlas_detached_map_v1';

const WALK_STOP_TYPES = {
  monument: { label: 'Monumento / Ficha', icon: '🏛️', color: '#7c3aed' },
  restaurant: { label: 'Restaurante (Reserva)', icon: '🍽️', color: '#d97706' },
  viewpoint: { label: 'Miradouro / Passeio', icon: '📷', color: '#0284c7' },
  coffee: { label: 'Café / Esplanada', icon: '☕', color: '#0d9488' },
  return_moto: { label: 'Regresso às Motas', icon: '🏍️', color: '#059669' },
};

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

export default function DetachedMapWindow() {
  const [mapState, setMapState] = useState(null);
  const [connected, setConnected] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');

  const mapRef = useRef(null);
  const mapInstance = useRef(null);
  const layerGroup = useRef(null);
  const markersByIdRef = useRef({});
  const channelRef = useRef(null);
  const lastFittedSigRef = useRef('');

  useEffect(() => {
    const theme = mapState?.themeMode || localStorage.getItem('ma_theme_mode') || 'light';
    const root = document.documentElement;
    let resolved = theme;
    if (theme === 'auto') {
      resolved = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    if (resolved === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [mapState?.themeMode]);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel(CHANNEL_NAME);
    channelRef.current = ch;

    ch.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'STATE_SYNC' && msg.payload) {
        setMapState(msg.payload);
        setConnected(true);
      } else if (msg.type === 'FLY_TO_WAYPOINT' && msg.payload && mapInstance.current) {
        const { id, latitude, longitude, hasWalkStops } = msg.payload;
        const targetZoom = Math.max(mapInstance.current.getZoom(), hasWalkStops ? 16 : 15);
        mapInstance.current.flyTo([latitude, longitude], targetZoom, { animate: true, duration: 0.7 });
        setTimeout(() => {
          const mk = markersByIdRef.current[id];
          if (mk) mk.openPopup();
        }, 240);
      } else if (msg.type === 'FIT_ENTIRE_STAGE' && msg.payload && mapInstance.current) {
        const { routeCoords, waypoints } = msg.payload;
        if (Array.isArray(routeCoords) && routeCoords.length > 0) {
          mapInstance.current.fitBounds(L.latLngBounds(routeCoords), { padding: [36, 36] });
        } else if (Array.isArray(waypoints) && waypoints.length > 0) {
          mapInstance.current.fitBounds(
            L.latLngBounds(waypoints.map((w) => [w.latitude, w.longitude])),
            { padding: [45, 45] }
          );
        }
      } else if (msg.type === 'CLOSE_DETACHED') {
        window.close();
      }
    };

    ch.postMessage({ type: 'DETACHED_READY' });

    const handleBeforeUnload = () => {
      try {
        ch.postMessage({ type: 'DETACHED_CLOSED' });
      } catch (e) {}
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      handleBeforeUnload();
      ch.close();
    };
  }, []);

  useEffect(() => {
    if (mapInstance.current || !mapRef.current) return;
    const map = L.map(mapRef.current, { doubleClickZoom: false }).setView([38.75, -8.5], 6);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    layerGroup.current = L.layerGroup().addTo(map);

    map.on('dblclick', (e) => {
      channelRef.current?.postMessage({
        type: 'MAP_DBLCLICK',
        payload: { lat: e.latlng.lat, lng: e.latlng.lng },
      });
    });

    mapInstance.current = map;

    const ro = new ResizeObserver(() => {
      if (mapInstance.current) mapInstance.current.invalidateSize({ animate: false });
    });
    ro.observe(mapRef.current);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!mapState || !layerGroup.current || !mapInstance.current) return;
    layerGroup.current.clearLayers();
    markersByIdRef.current = {};

    const {
      mapViewMode = 'single',
      savedStages = [],
      editingStageId = null,
      routeCoords = [],
      waypoints = [],
      selectedWaypointId = null,
      waypointCategories = {},
      previewStage = null,
      previewWaypoints = [],
      searchPreviewPin = null,
    } = mapState;

    const getCat = (k) =>
      waypointCategories[k] || { label: 'Ponto', shortLabel: 'Ponto', color: '#475569', icon: '📍' };

    if (mapViewMode === 'all') {
      const allBounds = [];
      savedStages.forEach((st, idx) => {
        const isEdited = st.id === editingStageId;
        const pts = isEdited && routeCoords.length > 0 ? routeCoords : Array.isArray(st.route_geometry) ? st.route_geometry : [];
        if (pts.length > 0) {
          const color = MULTI_STAGE_PALETTE[idx % MULTI_STAGE_PALETTE.length];
          L.polyline(pts, { color: '#FFFFFF', weight: 7, opacity: 0.75 }).addTo(layerGroup.current);
          L.polyline(pts, { color, weight: 4.5, opacity: 0.95 })
            .bindPopup(`<b>Dia ${st.day_number}: ${st.title}</b><br>${st.origin_name} → ${st.destination_name}<br>${st.estimated_distance_km} km`)
            .addTo(layerGroup.current);
          pts.forEach((p) => allBounds.push(p));

          const dayIcon = L.divIcon({
            className: '',
            html: `<div class="stage-day-badge" style="border-color:${color}">Dia ${st.day_number}</div>`,
            iconSize: [48, 22],
            iconAnchor: [24, 11],
          });
          L.marker(pts[0], { icon: dayIcon }).addTo(layerGroup.current);
        }
      });

      if (!editingStageId && routeCoords.length > 0) {
        L.polyline(routeCoords, { color: '#1E466E', weight: 4.5, dashArray: '8, 8', opacity: 0.9 }).addTo(layerGroup.current);
        routeCoords.forEach((p) => allBounds.push(p));
      }

      const sig = `all:${savedStages.length}:${editingStageId || ''}:${routeCoords.length}`;
      if (allBounds.length > 0 && lastFittedSigRef.current !== sig) {
        lastFittedSigRef.current = sig;
        mapInstance.current.fitBounds(allBounds, { padding: [40, 40] });
      }
      return;
    }

    const activePreview = Boolean(previewStage && !editingStageId);
    const displayRoute = activePreview
      ? Array.isArray(previewStage.route_geometry)
        ? previewStage.route_geometry
        : []
      : routeCoords;
    const displayWps = activePreview ? previewWaypoints : waypoints;

    if (displayRoute.length > 0) {
      L.polyline(displayRoute, { color: '#C5CCD4', weight: 8, opacity: 0.8 }).addTo(layerGroup.current);
      const poly = L.polyline(displayRoute, {
        color: activePreview ? '#2563eb' : '#1E466E',
        weight: 5,
        opacity: 0.95,
      }).addTo(layerGroup.current);

      const firstPt = displayRoute[0];
      const lastPt = displayRoute[displayRoute.length - 1];
      const sig = `single:${editingStageId || ''}:${previewStage?.id || ''}:${displayRoute.length}:${firstPt?.[0]},${firstPt?.[1]}:${lastPt?.[0]},${lastPt?.[1]}`;
      if (lastFittedSigRef.current !== sig) {
        lastFittedSigRef.current = sig;
        mapInstance.current.fitBounds(poly.getBounds(), { padding: [36, 36] });
      }
    }

    if (searchPreviewPin) {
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

    displayWps.forEach((wp) => {
      if (typeof wp.latitude !== 'number' || typeof wp.longitude !== 'number') return;
      const cfg = getCat(wp.waypoint_type);
      const isSelected = wp.id === selectedWaypointId;
      const isVia = Boolean(wp.is_via_point);
      const size = isSelected ? 34 : 28;
      const anchor = size / 2;
      const walkStops = Array.isArray(wp.sub_itinerary) ? wp.sub_itinerary : [];

      const viaCornerDot = isVia
        ? `<span style="position:absolute;top:-4px;right:-4px;width:12px;height:12px;border-radius:999px;background:#2563eb;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,0.5)"></span>`
        : '';

      const icon = L.divIcon({
        className: '',
        html: `<div class="${isSelected ? 'wp-pin-selected' : ''}" style="position:relative;background:${cfg.color};width:${size}px;height:${size}px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:${isSelected ? 16 : 14}px;border:2px solid #FFFFFF;box-shadow:0 2px 6px rgba(0,0,0,0.45);cursor:grab;">${cfg.icon}${viaCornerDot}</div>`,
        iconSize: [size, size],
        iconAnchor: [anchor, anchor],
      });

      const marker = L.marker([wp.latitude, wp.longitude], {
        icon,
        draggable: !activePreview,
        autoPan: true,
        zIndexOffset: isSelected ? 1000 : isVia ? 500 : 0,
      })
        .bindPopup(`<b>${wp.name}</b><br><span style="font-size:11px;opacity:0.8">${cfg.label}</span><br>km ${wp.km_from_start}`)
        .on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          channelRef.current?.postMessage({ type: 'SELECT_WAYPOINT', payload: { id: wp.id } });
        })
        .on('dragend', (e) => {
          const pos = e.target.getLatLng();
          channelRef.current?.postMessage({
            type: 'DRAG_WAYPOINT_END',
            payload: { id: wp.id, lat: pos.lat, lng: pos.lng },
          });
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
            html: `<div style="background:${stCfg.color};color:#fff;width:24px;height:24px;border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:12px;border:2px solid #fff;box-shadow:0 2px 5px rgba(0,0,0,0.45);">${sIdx + 1}</div>`,
            iconSize: [24, 24],
            iconAnchor: [12, 12],
          });
          L.marker([st.latitude, st.longitude], { icon: walkIcon })
            .bindPopup(`<b>🚶 ${sIdx + 1}. ${st.title}</b><br>🕒 ${st.time || '--:--'}`)
            .addTo(layerGroup.current);
        });
      }
    });
  }, [mapState]);

  async function handleDetachedSearch(e) {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    setSearchError('');
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=6&q=${encodeURIComponent(q)}`;
      const res = await fetch(url, { headers: { 'Accept-Language': 'pt-PT,pt,es,en' } });
      if (!res.ok) throw new Error('Falha na pesquisa');
      const data = await res.json();
      if (!Array.isArray(data) || data.length === 0) {
        setSearchResults([]);
        setSearchError('Nenhum local encontrado.');
      } else {
        setSearchResults(data);
      }
    } catch (err) {
      setSearchError('Erro ao pesquisar local.');
    } finally {
      setSearching(false);
    }
  }

  function handlePickResult(item) {
    const lat = parseFloat(item.lat);
    const lon = parseFloat(item.lon);
    if (isNaN(lat) || isNaN(lon)) return;
    const shortName = item.name || (item.display_name ? item.display_name.split(',')[0].trim() : 'Local pesquisado');
    const pin = { latitude: lat, longitude: lon, name: shortName, displayName: item.display_name || shortName };
    setSearchResults([]);
    if (mapInstance.current) {
      mapInstance.current.flyTo([lat, lon], 16, { animate: true, duration: 0.7 });
    }
    channelRef.current?.postMessage({ type: 'SEARCH_PIN_SELECTED', payload: pin });
  }

  function handleReattachToMain() {
    channelRef.current?.postMessage({ type: 'DETACHED_CLOSED' });
    window.close();
  }

  const categoryEntries = Object.entries(mapState?.waypointCategories || {});
  const activeTool = mapState?.activeTool || 'moto_parking';
  const activeToolMeta = (mapState?.waypointCategories || {})[activeTool] || { label: 'Ponto', color: '#475569', icon: '📍' };

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden" style={{ background: 'var(--bg)', color: 'var(--text)' }}>
      <header
        className="px-3 py-2 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 shadow-sm z-20"
        style={{ background: 'var(--surface)', borderColor: 'var(--line)' }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="px-2.5 py-1 rounded-lg text-xs font-bold text-white flex items-center gap-1.5 shrink-0"
            style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
          >
            <span>🖥️</span>
            <span>MotoAtlas • Mapa 2.º Monitor</span>
          </span>

          <span
            className="text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0"
            style={
              connected
                ? { background: 'rgba(16,185,129,0.14)', color: 'var(--good)' }
                : { background: 'rgba(245,158,11,0.14)', color: 'var(--warn)' }
            }
          >
            {connected ? '● Sincronizado' : '◌ A aguardar janela principal...'}
          </span>

          {mapState?.stageTitle && (
            <span className="text-xs font-bold truncate hidden md:inline" style={{ color: 'var(--accent-bright)' }}>
              — {mapState.stageTitle}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={handleDetachedSearch} className="relative flex items-center gap-1">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="🔎 Procurar local no mapa..."
              className="df-input px-2.5 py-1 text-xs w-48 sm:w-60"
            />
            <button
              type="submit"
              disabled={searching || !searchQuery.trim()}
              className="px-2.5 py-1 rounded-lg text-xs font-semibold text-white disabled:opacity-50"
              style={{ background: 'var(--accent)' }}
            >
              {searching ? '⏳' : 'Ir'}
            </button>

            {searchResults.length > 0 && (
              <div
                className="absolute top-full left-0 mt-1 w-80 rounded-xl border shadow-xl divide-y max-h-60 overflow-y-auto z-50 text-xs"
                style={{ background: 'var(--surface)', borderColor: 'var(--line)' }}
              >
                {searchResults.map((item, idx) => (
                  <button
                    key={item.place_id || idx}
                    type="button"
                    onClick={() => handlePickResult(item)}
                    className="w-full text-left px-3 py-2 hover:opacity-80 transition block"
                    style={{ borderColor: 'var(--line)' }}
                  >
                    <div className="font-semibold truncate">{item.name || item.display_name.split(',')[0]}</div>
                    <div className="text-[10.5px] truncate" style={{ color: 'var(--muted)' }}>
                      {item.display_name}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </form>

          {categoryEntries.length > 0 && (
            <select
              aria-label="Ferramenta de duplo clique no mapa"
              value={activeTool}
              onChange={(e) =>
                channelRef.current?.postMessage({ type: 'SET_ACTIVE_TOOL', payload: { tool: e.target.value } })
              }
              className="df-input px-2 py-1 text-xs font-semibold"
              style={{ borderColor: activeToolMeta.color }}
              title="Tipo de ponto criado ao fazer duplo clique neste mapa"
            >
              {categoryEntries.map(([k, cfg]) => (
                <option key={k} value={k}>
                  {cfg.icon} {cfg.shortLabel}
                </option>
              ))}
            </select>
          )}

          <div
            className="inline-flex p-0.5 rounded-lg border text-xs"
            style={{ background: 'var(--surface-2)', borderColor: 'var(--line)' }}
          >
            <button
              type="button"
              onClick={() =>
                channelRef.current?.postMessage({ type: 'SET_MAP_VIEW_MODE', payload: { mode: 'single' } })
              }
              className={`px-2 py-0.5 rounded-md font-semibold ${mapState?.mapViewMode !== 'all' ? 'text-white' : ''}`}
              style={mapState?.mapViewMode !== 'all' ? { background: 'var(--accent)' } : { color: 'var(--muted)' }}
            >
              📍 Etapa
            </button>
            <button
              type="button"
              onClick={() =>
                channelRef.current?.postMessage({ type: 'SET_MAP_VIEW_MODE', payload: { mode: 'all' } })
              }
              className={`px-2 py-0.5 rounded-md font-semibold ${mapState?.mapViewMode === 'all' ? 'text-white' : ''}`}
              style={mapState?.mapViewMode === 'all' ? { background: 'var(--accent)' } : { color: 'var(--muted)' }}
            >
              🗺️ Todas ({mapState?.savedStages?.length || 0})
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              lastFittedSigRef.current = '';
              if (mapState?.routeCoords?.length > 0 && mapInstance.current) {
                mapInstance.current.fitBounds(L.latLngBounds(mapState.routeCoords), { padding: [36, 36] });
              } else if (mapState?.waypoints?.length > 0 && mapInstance.current) {
                mapInstance.current.fitBounds(
                  L.latLngBounds(mapState.waypoints.map((w) => [w.latitude, w.longitude])),
                  { padding: [45, 45] }
                );
              }
            }}
            className="df-input px-2.5 py-1 text-xs font-semibold"
            title="Enquadrar toda a etapa no ecrã"
          >
            🔍 Enquadrar
          </button>

          <button
            type="button"
            onClick={handleReattachToMain}
            className="px-3 py-1 rounded-lg text-xs font-semibold text-white shadow-sm"
            style={{ background: '#059669' }}
            title="Fechar esta janela e devolver o mapa ao ecrã principal"
          >
            ↙ Devolver ao ecrã principal
          </button>
        </div>
      </header>

      {searchError && (
        <div className="px-3 py-1 text-xs font-semibold text-center" style={{ background: 'rgba(245,158,11,0.16)', color: 'var(--warn)' }}>
          ⚠️ {searchError}
        </div>
      )}

      {mapState?.searchPreviewPin && (
        <div
          className="px-3 py-1.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs shrink-0"
          style={{ background: 'rgba(245, 158, 11, 0.14)', borderColor: '#f59e0b' }}
        >
          <span className="font-bold truncate" style={{ color: 'var(--warn)' }}>
            🔎 Local selecionado: {mapState.searchPreviewPin.name}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => channelRef.current?.postMessage({ type: 'ADD_SEARCH_PIN_WAYPOINT' })}
              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-white"
              style={{ background: 'var(--accent)' }}
            >
              + Adicionar Ponto à Etapa
            </button>
            <button
              type="button"
              onClick={() => channelRef.current?.postMessage({ type: 'ADD_SEARCH_PIN_WALK' })}
              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-white"
              style={{ background: '#059669' }}
            >
              + Visita a Pé 🚶
            </button>
            <button
              type="button"
              onClick={() => channelRef.current?.postMessage({ type: 'CLEAR_SEARCH_PIN' })}
              className="df-input px-2 py-1 text-[11px] font-bold"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      <div ref={mapRef} className="flex-1 w-full h-full z-0" />
    </div>
  );
}
