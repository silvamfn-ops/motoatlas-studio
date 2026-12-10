import React, { useState, useEffect, useMemo } from 'react';
import { getSupabaseClient } from '../lib/supabase';

const CATEGORIES = [
  { id: 'fuel', icon: '⛽', label: 'Combustível' },
  { id: 'accommodation', icon: '🏨', label: 'Alojamento' },
  { id: 'food', icon: '🍽️', label: 'Alimentação' },
  { id: 'tolls', icon: '🛣️', label: 'Portagens / Ferries' },
  { id: 'activities', icon: '🎟️', label: 'Visitas / Bilhetes' },
  { id: 'maintenance', icon: '🔧', label: 'Preparação Mota' },
  { id: 'other', icon: '📦', label: 'Outros / Extras' },
];

const SPLIT_TYPES = [
  { id: 'per_rider', label: 'Por Mota' },
  { id: 'per_person', label: 'Por Pessoa' },
  { id: 'shared_group', label: 'Grupo (A dividir)' },
];

function formatEur(value) {
  return new Intl.NumberFormat('pt-PT', {
    style: 'currency',
    currency: 'EUR',
  }).format(Number(value) || 0);
}

export default function BudgetStudio({ tripId, tripTitle, riderProfile, onDataChanged }) {
  const supabase = getSupabaseClient();

  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  const [settings, setSettings] = useState({
    avg_consumption_l100km: riderProfile?.avgConsumptionL100 || 5.2,
    fuel_price_per_liter: 1.75,
    fuel_safety_margin_pct: 10,
    default_daily_food: 35.0,
  });

  const [items, setItems] = useState([]);
  const [stages, setStages] = useState([]);
  const [accommodations, setAccommodations] = useState([]);
  const [travelers, setTravelers] = useState([]);

  const [newItem, setNewItem] = useState({
    stage_id: '',
    category: 'food',
    title: '',
    planned_amount: '',
    split_type: 'per_person',
    paid_by_traveler_id: '',
    notes: '',
  });
  const [addingItem, setAddingItem] = useState(false);

  useEffect(() => {
    if (tripId && supabase) {
      loadBudgetData();
    }
  }, [tripId]);

  async function loadBudgetData() {
    setLoading(true);
    try {
      const [setRes, itemsRes, stRes, accRes, travRes] = await Promise.all([
        supabase.from('trip_budget_settings').select('*').eq('trip_id', tripId).maybeSingle(),
        supabase.from('trip_budget_items').select('*').eq('trip_id', tripId).order('created_at', { ascending: true }),
        supabase
          .from('stages')
          .select('id, day_number, stage_date, title, origin_name, destination_name, estimated_distance_km')
          .eq('trip_id', tripId)
          .order('day_number', { ascending: true }),
        supabase
          .from('accommodations')
          .select('id, name, check_in_date, check_out_date, total_cost')
          .eq('trip_id', tripId)
          .order('check_in_date', { ascending: true }),
        supabase
          .from('trip_travelers')
          .select('id, full_name, nickname, role, paired_rider_id')
          .eq('trip_id', tripId),
      ]);

      if (setRes.data) {
        setSettings({
          avg_consumption_l100km: Number(setRes.data.avg_consumption_l100km),
          fuel_price_per_liter: Number(setRes.data.fuel_price_per_liter),
          fuel_safety_margin_pct: Number(setRes.data.fuel_safety_margin_pct),
          default_daily_food: Number(setRes.data.default_daily_food),
        });
      } else {
        const defaultPayload = {
          trip_id: tripId,
          avg_consumption_l100km: riderProfile?.avgConsumptionL100 || 5.2,
          fuel_price_per_liter: 1.75,
          fuel_safety_margin_pct: 10,
          default_daily_food: 35.0,
        };
        const { data: created } = await supabase
          .from('trip_budget_settings')
          .insert(defaultPayload)
          .select()
          .single();
        if (created) {
          setSettings({
            avg_consumption_l100km: Number(created.avg_consumption_l100km),
            fuel_price_per_liter: Number(created.fuel_price_per_liter),
            fuel_safety_margin_pct: Number(created.fuel_safety_margin_pct),
            default_daily_food: Number(created.default_daily_food),
          });
        }
      }

      setItems(itemsRes.data || []);
      setStages(stRes.data || []);
      setAccommodations(accRes.data || []);
      setTravelers(travRes.data || []);
    } catch (err) {
      console.error('Erro ao carregar orçamento:', err);
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveSettings(e) {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const { error } = await supabase
        .from('trip_budget_settings')
        .upsert({
          trip_id: tripId,
          avg_consumption_l100km: Number(settings.avg_consumption_l100km) || 0,
          fuel_price_per_liter: Number(settings.fuel_price_per_liter) || 0,
          fuel_safety_margin_pct: parseInt(settings.fuel_safety_margin_pct, 10) || 0,
          default_daily_food: Number(settings.default_daily_food) || 0,
        });
      if (error) throw error;
      await handleSyncAutoItems(true);
    } catch (err) {
      alert('Erro ao guardar parâmetros: ' + err.message);
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleSyncAutoItems(silent = false) {
    setSyncing(true);
    try {
      const consumption = Number(settings.avg_consumption_l100km) || 0;
      const fuelPrice = Number(settings.fuel_price_per_liter) || 0;
      const marginMult = 1 + (Number(settings.fuel_safety_margin_pct) || 0) / 100;

      for (const stage of stages) {
        const km = Number(stage.estimated_distance_km) || 0;
        const liters = (km / 100) * consumption * marginMult;
        const cost = Number((liters * fuelPrice).toFixed(2));

        const existingFuel = items.find(
          (i) => i.stage_id === stage.id && i.category === 'fuel' && i.is_auto_calculated
        );

        const title = `Combustível Etapa ${stage.day_number} (${Math.round(km)} km · ~${liters.toFixed(1)} L)`;

        if (existingFuel) {
          await supabase
            .from('trip_budget_items')
            .update({ planned_amount: cost, title })
            .eq('id', existingFuel.id);
        } else if (km > 0) {
          await supabase.from('trip_budget_items').insert({
            trip_id: tripId,
            stage_id: stage.id,
            category: 'fuel',
            title,
            planned_amount: cost,
            split_type: 'per_rider',
            is_auto_calculated: true,
          });
        }
      }

      for (const acc of accommodations) {
        const cost = Number(acc.total_cost) || 0;
        if (cost <= 0) continue;

        const existingAcc = items.find((i) => i.accommodation_id === acc.id);
        const title = `Alojamento: ${acc.name}`;

        if (existingAcc) {
          await supabase
            .from('trip_budget_items')
            .update({ planned_amount: cost, title })
            .eq('id', existingAcc.id);
        } else {
          await supabase.from('trip_budget_items').insert({
            trip_id: tripId,
            accommodation_id: acc.id,
            category: 'accommodation',
            title,
            planned_amount: cost,
            split_type: 'shared_group',
            is_auto_calculated: true,
          });
        }
      }

      await loadBudgetData();
      if (onDataChanged) onDataChanged();
      if (!silent) {
        alert('Orçamento sincronizado com as etapas e alojamentos!');
      }
    } catch (err) {
      alert('Erro na sincronização: ' + err.message);
    } finally {
      setSyncing(false);
    }
  }

  async function handleGenerateDailyFood() {
    if (stages.length === 0) {
      return alert('Cria primeiro as etapas da viagem para gerar a alimentação diária.');
    }
    const dailyVal = Number(settings.default_daily_food) || 0;
    if (dailyVal <= 0) return;

    setSyncing(true);
    try {
      for (const stage of stages) {
        const alreadyHasAutoFood = items.some(
          (i) => i.stage_id === stage.id && i.category === 'food' && i.is_auto_calculated
        );
        if (!alreadyHasAutoFood) {
          await supabase.from('trip_budget_items').insert({
            trip_id: tripId,
            stage_id: stage.id,
            category: 'food',
            title: `Alimentação & Cafés · Dia ${stage.day_number}`,
            planned_amount: dailyVal,
            split_type: 'per_person',
            is_auto_calculated: true,
          });
        }
      }
      await loadBudgetData();
      if (onDataChanged) onDataChanged();
    } catch (err) {
      alert('Erro ao gerar alimentação diária: ' + err.message);
    } finally {
      setSyncing(false);
    }
  }

  async function handleAddItem(e) {
    e.preventDefault();
    if (!newItem.title.trim()) return;
    setAddingItem(true);
    try {
      const { error } = await supabase.from('trip_budget_items').insert({
        trip_id: tripId,
        stage_id: newItem.stage_id || null,
        category: newItem.category,
        title: newItem.title.trim(),
        planned_amount: Number(newItem.planned_amount) || 0,
        split_type: newItem.split_type,
        paid_by_traveler_id: newItem.paid_by_traveler_id || null,
        is_auto_calculated: false,
        notes: newItem.notes.trim() || null,
      });
      if (error) throw error;

      setNewItem({
        stage_id: newItem.stage_id,
        category: 'food',
        title: '',
        planned_amount: '',
        split_type: 'per_person',
        paid_by_traveler_id: '',
        notes: '',
      });
      await loadBudgetData();
      if (onDataChanged) onDataChanged();
    } catch (err) {
      alert('Erro ao adicionar despesa: ' + err.message);
    } finally {
      setAddingItem(false);
    }
  }

  async function handleQuickUpdateItem(itemId, patch) {
    setItems((prev) => prev.map((it) => (it.id === itemId ? { ...it, ...patch } : it)));
    await supabase.from('trip_budget_items').update(patch).eq('id', itemId);
    if (onDataChanged) onDataChanged();
  }

  async function handleDeleteItem(itemId, title) {
    if (!confirm(`Remover "${title}" do orçamento?`)) return;
    await supabase.from('trip_budget_items').delete().eq('id', itemId);
    setItems((prev) => prev.filter((it) => it.id !== itemId));
    if (onDataChanged) onDataChanged();
  }

  const summary = useMemo(() => {
    const totalPeople = Math.max(1, travelers.length);
    const totalBikes = Math.max(1, travelers.filter((t) => !t.paired_rider_id).length);
    const hasPassengers = travelers.some((t) => Boolean(t.paired_rider_id));
    const daysCount = Math.max(1, stages.length);

    let sumPerRider = 0;
    let sumPerPerson = 0;
    let sumSharedGroup = 0;
    let fuelPerBike = 0;

    const categoryTotals = {};
    for (const c of CATEGORIES) categoryTotals[c.id] = 0;

    for (const item of items) {
      const val = Number(item.planned_amount) || 0;
      if (item.category === 'fuel') fuelPerBike += val;

      let itemGroupCost = val;
      if (item.split_type === 'per_rider') {
        sumPerRider += val;
        itemGroupCost = val * totalBikes;
      } else if (item.split_type === 'per_person') {
        sumPerPerson += val;
        itemGroupCost = val * totalPeople;
      } else {
        sumSharedGroup += val;
        itemGroupCost = val;
      }

      if (categoryTotals[item.category] !== undefined) {
        categoryTotals[item.category] += itemGroupCost;
      }
    }

    const sharedPerBike = sumSharedGroup / totalBikes;
    const costSoloRider = sumPerRider + sumPerPerson + sharedPerBike;
    const costCouple = sumPerRider + sumPerPerson * 2 + sharedPerBike;
    const grandTotalGroup = sumPerRider * totalBikes + sumPerPerson * totalPeople + sumSharedGroup;

    const totalKm = stages.reduce((acc, s) => acc + (Number(s.estimated_distance_km) || 0), 0);
    const totalLitersPerBike =
      (totalKm / 100) *
      (Number(settings.avg_consumption_l100km) || 0) *
      (1 + (Number(settings.fuel_safety_margin_pct) || 0) / 100);

    return {
      totalPeople,
      totalBikes,
      hasPassengers,
      daysCount,
      costSoloRider,
      dailySoloRider: costSoloRider / daysCount,
      costCouple,
      grandTotalGroup,
      fuelPerBike,
      totalLitersPerBike,
      categoryTotals,
    };
  }, [items, stages, travelers, settings]);

  if (loading) {
    return (
      <div className="df-card p-8 text-center text-xs" style={{ color: 'var(--muted)' }}>
        A carregar dados financeiros da viagem...
      </div>
    );
  }

  const generalItems = items.filter((i) => !i.stage_id);

  return (
    <div className="space-y-5">
      {/* 1. Cartões KPI Financeiros */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="df2-stat df2-stat-bal p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
              Estimativa / Mota (Solo)
            </span>
            <span className="text-sm">🏍️</span>
          </div>
          <b className="block text-xl font-extrabold mt-0.5" style={{ color: 'var(--accent-bright)' }}>
            {formatEur(summary.costSoloRider)}
          </b>
          <div className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
            Média {formatEur(summary.dailySoloRider)} / dia
          </div>
        </div>

        <div className="df2-stat df2-stat-sav p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
              Estimativa / Casal (c/ Pendura)
            </span>
            <span className="text-sm">👥</span>
          </div>
          <b className="block text-xl font-extrabold mt-0.5" style={{ color: 'var(--gold)' }}>
            {formatEur(summary.costCouple)}
          </b>
          <div className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
            Condutor + 1 acompanhante
          </div>
        </div>

        <div className="df2-stat df2-stat-inc p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
              Total Global da Expedição
            </span>
            <span className="text-sm">💶</span>
          </div>
          <b className="block text-xl font-extrabold mt-0.5" style={{ color: 'var(--good)' }}>
            {formatEur(summary.grandTotalGroup)}
          </b>
          <div className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
            {summary.totalBikes} {summary.totalBikes === 1 ? 'mota' : 'motas'} · {summary.totalPeople}{' '}
            {summary.totalPeople === 1 ? 'pessoa' : 'pessoas'}
          </div>
        </div>

        <div className="df2-stat df2-stat-warn p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
              Combustível / Mota
            </span>
            <span className="text-sm">⛽</span>
          </div>
          <b className="block text-xl font-extrabold mt-0.5">
            {formatEur(summary.fuelPerBike)}
          </b>
          <div className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
            ~{summary.totalLitersPerBike.toFixed(1)} L estimados (c/ margem)
          </div>
        </div>
      </div>

      {/* 2. Parâmetros de Cálculo & Sincronização */}
      <form onSubmit={handleSaveSettings} className="df-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3" style={{ borderColor: 'var(--line)' }}>
          <div>
            <h2 className="text-base font-bold m-0 flex items-center gap-2">
              <span>🧮</span>
              <span>Parâmetros de Cálculo Automático ({tripTitle})</span>
            </h2>
            <p className="text-xs m-0 mt-0.5" style={{ color: 'var(--muted)' }}>
              Cruza automaticamente a quilometragem das etapas e os hotéis registados no Cofre.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={syncing}
              onClick={handleGenerateDailyFood}
              className="df-input px-3 py-2 text-xs font-semibold hover:opacity-90"
              title="Cria uma linha de alimentação base por cada dia da viagem"
            >
              🍽️ Preencher Alimentação Diária
            </button>
            <button
              type="button"
              disabled={syncing}
              onClick={() => handleSyncAutoItems(false)}
              className="px-3.5 py-2 rounded-xl text-xs font-bold text-white shadow-sm"
              style={{ background: 'linear-gradient(135deg, #1E466E, #2B5B84)' }}
            >
              {syncing ? '⏳ A sincronizar...' : '↻ Sincronizar Rota & Hotéis'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 items-end">
          <div>
            <label className="block text-[11px] font-semibold mb-1">Consumo Médio (L/100km)</label>
            <input
              type="number"
              step="0.1"
              min="1"
              max="20"
              value={settings.avg_consumption_l100km}
              onChange={(e) => setSettings({ ...settings, avg_consumption_l100km: e.target.value })}
              className="df-input w-full px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1">Preço Combustível (€/L)</label>
            <input
              type="number"
              step="0.001"
              min="0.5"
              max="5"
              value={settings.fuel_price_per_liter}
              onChange={(e) => setSettings({ ...settings, fuel_price_per_liter: e.target.value })}
              className="df-input w-full px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1">Margem Extra Km (%)</label>
            <input
              type="number"
              step="1"
              min="0"
              max="50"
              value={settings.fuel_safety_margin_pct}
              onChange={(e) => setSettings({ ...settings, fuel_safety_margin_pct: e.target.value })}
              className="df-input w-full px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1">Alimentação Base/Dia (€)</label>
            <input
              type="number"
              step="1"
              min="0"
              value={settings.default_daily_food}
              onChange={(e) => setSettings({ ...settings, default_daily_food: e.target.value })}
              className="df-input w-full px-3 py-2 text-xs font-mono"
            />
          </div>
          <button
            type="submit"
            disabled={savingSettings}
            className="py-2 px-4 rounded-xl text-xs font-bold text-white shadow-sm"
            style={{ background: 'var(--good)' }}
          >
            {savingSettings ? 'A aplicar...' : '💾 Guardar & Recalcular'}
          </button>
        </div>

        {summary.grandTotalGroup > 0 && (
          <div className="pt-2 flex flex-wrap gap-2">
            {CATEGORIES.map((cat) => {
              const catVal = summary.categoryTotals[cat.id] || 0;
              if (catVal <= 0) return null;
              const pct = Math.round((catVal / summary.grandTotalGroup) * 100);
              return (
                <span key={cat.id} className="df-pill text-[11px]">
                  <span>{cat.icon}</span>
                  <span>{cat.label}:</span>
                  <b>{formatEur(catVal)}</b>
                  <span style={{ color: 'var(--muted)' }}>({pct}%)</span>
                </span>
              );
            })}
          </div>
        )}
      </form>

      {/* 3. Adicionar Nova Despesa Manual */}
      <form onSubmit={handleAddItem} className="df-card p-5 space-y-3">
        <h3 className="text-sm font-bold m-0">➕ Adicionar Despesa Planeada</h3>
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <select
            value={newItem.stage_id}
            onChange={(e) => setNewItem({ ...newItem, stage_id: e.target.value })}
            className="df-input md:col-span-3 px-3 py-2 text-xs"
          >
            <option value="">🌍 Despesa Geral da Viagem</option>
            {stages.map((st) => (
              <option key={st.id} value={st.id}>
                Dia {st.day_number}: {st.title}
              </option>
            ))}
          </select>

          <select
            value={newItem.category}
            onChange={(e) => setNewItem({ ...newItem, category: e.target.value })}
            className="df-input md:col-span-2 px-2.5 py-2 text-xs"
          >
            {CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.icon} {c.label}
              </option>
            ))}
          </select>

          <input
            required
            placeholder="Descrição (ex.: Portagens A2 + A6 / Jantar Córdoba)"
            value={newItem.title}
            onChange={(e) => setNewItem({ ...newItem, title: e.target.value })}
            className="df-input md:col-span-3 px-3 py-2 text-xs"
          />

          <select
            value={newItem.split_type}
            onChange={(e) => setNewItem({ ...newItem, split_type: e.target.value })}
            className="df-input md:col-span-2 px-2.5 py-2 text-xs"
          >
            {SPLIT_TYPES.map((sp) => (
              <option key={sp.id} value={sp.id}>
                {sp.label}
              </option>
            ))}
          </select>

          <div className="md:col-span-2 flex gap-1.5">
            <input
              type="number"
              step="0.01"
              min="0"
              required
              placeholder="Valor (€)"
              value={newItem.planned_amount}
              onChange={(e) => setNewItem({ ...newItem, planned_amount: e.target.value })}
              className="df-input w-full px-2.5 py-2 text-xs font-mono"
            />
            <button
              type="submit"
              disabled={addingItem}
              className="px-3.5 py-2 rounded-xl text-xs font-bold text-white shrink-0"
              style={{ background: 'linear-gradient(135deg, #11253c, #1e4466)' }}
            >
              +
            </button>
          </div>
        </div>
      </form>

      {/* 4. Listagem Detalhada: Despesas Gerais + Por Etapa */}
      <div className="space-y-4">
        <BudgetGroupCard
          title="🌍 Despesas Gerais & Alojamentos"
          subtitle="Custos transversais da viagem e reservas de hotel"
          items={generalItems}
          travelers={travelers}
          onUpdateItem={handleQuickUpdateItem}
          onDeleteItem={handleDeleteItem}
        />

        {stages.map((stage) => {
          const stageItems = items.filter((i) => i.stage_id === stage.id);
          return (
            <BudgetGroupCard
              key={stage.id}
              title={`🗺️ Dia ${stage.day_number} · ${stage.title}`}
              subtitle={`${stage.origin_name || 'Partida'} → ${stage.destination_name || 'Chegada'} · ${
                stage.estimated_distance_km || 0
              } km`}
              items={stageItems}
              travelers={travelers}
              onUpdateItem={handleQuickUpdateItem}
              onDeleteItem={handleDeleteItem}
            />
          );
        })}
      </div>
    </div>
  );
}

function BudgetGroupCard({ title, subtitle, items, travelers, onUpdateItem, onDeleteItem }) {
  const subtotal = items.reduce((acc, it) => acc + (Number(it.planned_amount) || 0), 0);

  return (
    <div className="df-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5" style={{ borderColor: 'var(--line)' }}>
        <div>
          <h4 className="text-sm font-bold m-0">{title}</h4>
          <p className="text-[11px] m-0 mt-0.5" style={{ color: 'var(--muted)' }}>
            {subtitle}
          </p>
        </div>
        <span className="df-pill font-mono">
          Subtotal linhas: <b>{formatEur(subtotal)}</b>
        </span>
      </div>

      {items.length === 0 ? (
        <p className="text-xs m-0 py-2" style={{ color: 'var(--muted)' }}>
          Sem despesas registadas nesta secção.
        </p>
      ) : (
        <div className="space-y-2">
          {items.map((item) => {
            const catObj = CATEGORIES.find((c) => c.id === item.category) || CATEGORIES[6];
            return (
              <div
                key={item.id}
                className="df-input p-2.5 grid grid-cols-1 md:grid-cols-12 gap-2 items-center text-xs"
              >
                <div className="md:col-span-5 flex items-center gap-2 min-w-0">
                  <span className="text-base shrink-0" title={catObj.label}>
                    {catObj.icon}
                  </span>
                  <span className="font-semibold truncate">{item.title}</span>
                  {item.is_auto_calculated && (
                    <span
                      className="px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0"
                      style={{ background: 'var(--gold-soft)', color: 'var(--gold)' }}
                    >
                      Auto
                    </span>
                  )}
                </div>

                <div className="md:col-span-3">
                  <select
                    value={item.split_type}
                    onChange={(e) => onUpdateItem(item.id, { split_type: e.target.value })}
                    className="df-input w-full px-2 py-1 text-[11px]"
                  >
                    {SPLIT_TYPES.map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        {sp.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-2">
                  <select
                    value={item.paid_by_traveler_id || ''}
                    onChange={(e) =>
                      onUpdateItem(item.id, { paid_by_traveler_id: e.target.value || null })
                    }
                    className="df-input w-full px-2 py-1 text-[11px]"
                    title="Quem pagou / adiantou"
                  >
                    <option value="">Pago por...</option>
                    {travelers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.nickname || t.full_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-2 flex items-center justify-end gap-1.5">
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={item.planned_amount}
                    onChange={(e) =>
                      onUpdateItem(item.id, {
                        planned_amount: parseFloat(e.target.value) || 0,
                        is_auto_calculated: false,
                      })
                    }
                    className="df-input w-24 px-2 py-1 text-right text-xs font-mono font-bold"
                  />
                  <button
                    type="button"
                    onClick={() => onDeleteItem(item.id, item.title)}
                    className="px-1.5 py-1 font-bold hover:opacity-75"
                    style={{ color: 'var(--red)' }}
                    title="Apagar despesa"
                  >
                    ✕
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
