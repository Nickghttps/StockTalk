// Painel explicativo do StockTalk: regras simples sobre produtos e
// movimentações (sem IA), virando frases em português claro —
// "vai acabar em 4 dias", "parado há 63 dias, R$ 480 presos".
//
// Regras (contrato do MVP):
// - Ritmo de saída = vendas (saída com motivo "venda") dos últimos
//   30 dias / 30.
// - "Vai acabar em X dias": saldo > 0, ritmo > 0 e dias <= 14.
// - Abaixo do mínimo: saldo <= mínimo (mínimo > 0).
// - Sem estoque: saldo = 0.
// - Parado: sem venda há >= 45 dias (ou nunca vendeu e cadastrado há
//   >= 45 dias) e saldo > 0; valor preso = saldo x custo.
// - Vencendo: validade em até 30 dias (ou já vencida) e saldo > 0.
// - Mais vendidos: top 5 dos últimos 30 dias.
// - Sugestão de compra: cobrir 14 dias no ritmo ou 2x o mínimo,
//   o maior, descontando o saldo atual, arredondado para cima.

import { fmtMoney, fmtNum } from './messages.js';

const DAY = 24 * 3600 * 1000;
const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const round3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000;

const isSale = (m) =>
  m.type === 'saida' && String(m.reason || '').trim().toLowerCase() === 'venda';

const plural = (n, singular, pluralForm) => (n === 1 ? singular : pluralForm);

function expiryInfo(expiresAt, nowTs) {
  if (!expiresAt) return null;
  const [y, mo, d] = String(expiresAt).slice(0, 10).split('-').map(Number);
  if (!y || !mo || !d) return null;
  const expiryTs = Date.UTC(y, mo - 1, d);
  const today = new Date(nowTs);
  const todayTs = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return { days: Math.round((expiryTs - todayTs) / DAY), dateLabel: `${String(d).padStart(2, '0')}/${String(mo).padStart(2, '0')}/${y}` };
}

export function buildDashboard(products, movements, nowTs = Date.now()) {
  const since30 = nowTs - 30 * DAY;

  // Vendas por produto: últimos 30 dias e última venda de sempre.
  const sold30 = new Map();
  const lastSaleAt = new Map();
  for (const m of movements) {
    if (!isSale(m)) continue;
    if (m.createdAt >= since30) {
      sold30.set(m.productId, (sold30.get(m.productId) || 0) + Math.abs(m.delta));
    }
    if (!lastSaleAt.has(m.productId) || m.createdAt > lastSaleAt.get(m.productId)) {
      lastSaleAt.set(m.productId, m.createdAt);
    }
  }

  const alerts = [];
  const lowStock = [];
  let totalUnits = 0;
  let stockValueCost = 0;
  let stockValueSale = 0;
  let outOfStockCount = 0;
  let expiringCount = 0;
  let staleCount = 0;

  const action = (product) => ({ label: 'Ver produto', href: `/app#produto-${product.id}` });

  for (const p of products) {
    const qty = Number(p.quantity) || 0;
    totalUnits += qty;
    stockValueCost += qty * (Number(p.costPrice) || 0);
    stockValueSale += qty * (Number(p.salePrice) || 0);

    const unitsSold30d = round3(sold30.get(p.id) || 0);
    const dailyRate = unitsSold30d / 30;
    const weeklyRate = round3(dailyRate * 7);
    const daysLeft = qty > 0 && dailyRate > 0 ? qty / dailyRate : null;
    const runningOut = daysLeft != null && daysLeft <= 14;
    const belowMin = p.minStock > 0 && qty <= p.minStock;
    const outOfStock = qty === 0;
    if (outOfStock) outOfStockCount += 1;

    // ---- tá acabando (lista de reposição) ----
    if (outOfStock || belowMin || runningOut) {
      const target = Math.max(dailyRate * 14, (Number(p.minStock) || 0) * 2);
      const suggestedPurchase = Math.max(1, Math.ceil(target - qty));
      lowStock.push({
        ...p,
        suggestedPurchase,
        daysLeft: daysLeft == null ? null : Math.ceil(daysLeft),
        weeklyRate,
        unitsSold30d,
      });
    }

    // ---- alertas ----
    if (outOfStock) {
      alerts.push({
        kind: 'sem_estoque', severity: 'alta', productId: p.id,
        title: `${p.name} acabou`,
        message: unitsSold30d > 0
          ? `Você vendeu ${fmtNum(unitsSold30d)} ${plural(unitsSold30d, 'unidade', 'unidades')} nos últimos 30 dias e o estoque zerou. Quem pedir agora vai ficar sem.`
          : 'O estoque deste produto zerou. Quem pedir agora vai ficar sem.',
        action: action(p), _sort: 0,
      });
    } else if (runningOut) {
      const days = Math.max(1, Math.ceil(daysLeft));
      alerts.push({
        kind: 'acabando', severity: days <= 3 ? 'alta' : 'media', productId: p.id,
        title: `${p.name} vai acabar em ${days} ${plural(days, 'dia', 'dias')}`,
        message: `No ritmo atual você vende umas ${fmtNum(Math.round(weeklyRate * 10) / 10)} por semana e só tem ${fmtNum(qty)} no estoque.`,
        action: action(p), _sort: 10 + days,
      });
    }

    if (belowMin && !outOfStock) {
      alerts.push({
        kind: 'abaixo_minimo', severity: 'media', productId: p.id,
        title: `${p.name} está abaixo do mínimo`,
        message: `Você tem ${fmtNum(qty)} e o mínimo que você definiu é ${fmtNum(p.minStock)}. Hora de repor.`,
        action: action(p), _sort: 30,
      });
    }

    const expiry = expiryInfo(p.expiresAt, nowTs);
    if (expiry && qty > 0 && expiry.days <= 30) {
      expiringCount += 1;
      const expired = expiry.days < 0;
      alerts.push({
        kind: 'vencendo', severity: expired || expiry.days <= 7 ? 'alta' : 'media',
        productId: p.id,
        title: expired
          ? `${p.name} venceu`
          : expiry.days === 0
            ? `${p.name} vence hoje`
            : `${p.name} vence em ${expiry.days} ${plural(expiry.days, 'dia', 'dias')}`,
        message: expired
          ? `Venceu em ${expiry.dateLabel} e ainda há ${fmtNum(qty)} no estoque (${fmtMoney(qty * (Number(p.costPrice) || 0))} em custo). Confira antes de vender.`
          : `Vence em ${expiry.dateLabel} e há ${fmtNum(qty)} no estoque. Se não girar, vira perda de ${fmtMoney(qty * (Number(p.costPrice) || 0))} em custo.`,
        action: action(p), _sort: expired ? 1 : 5 + Math.max(0, expiry.days),
      });
    }

    // ---- parado (dinheiro preso) ----
    if (qty > 0) {
      const lastSale = lastSaleAt.get(p.id);
      const reference = lastSale || p.createdAt;
      const daysStale = Math.floor((nowTs - reference) / DAY);
      if (daysStale >= 45) {
        staleCount += 1;
        const stuckValue = qty * (Number(p.costPrice) || 0);
        alerts.push({
          kind: 'parado', severity: stuckValue >= 500 ? 'media' : 'info',
          productId: p.id,
          title: `${p.name} está parado há ${daysStale} dias`,
          message: lastSale
            ? `Não vende desde então e há ${fmtNum(qty)} no estoque: são ${fmtMoney(stuckValue)} presos. Que tal uma promoção?`
            : `Nunca vendeu desde o cadastro e há ${fmtNum(qty)} no estoque: são ${fmtMoney(stuckValue)} presos. Que tal uma promoção?`,
          action: action(p), _sort: 40 - Math.min(9, stuckValue / 1000),
        });
      }
    }
  }

  // ---- mais vendidos (top 5, 30 dias) ----
  const byId = new Map(products.map((p) => [p.id, p]));
  const topSellers = [...sold30.entries()]
    .filter(([id, units]) => byId.has(id) && units > 0)
    .map(([id, units]) => ({ productId: id, name: byId.get(id).name, unitsSold30d: round3(units) }))
    .sort((a, b) => b.unitsSold30d - a.unitsSold30d)
    .slice(0, 5);

  if (topSellers.length) {
    const top = topSellers[0];
    alerts.push({
      kind: 'mais_vendido', severity: 'info', productId: top.productId,
      title: `${top.name} é o que mais vende`,
      message: `Foram ${fmtNum(top.unitsSold30d)} ${plural(top.unitsSold30d, 'unidade vendida', 'unidades vendidas')} nos últimos 30 dias. Garanta que não falte.`,
      action: { label: 'Ver produto', href: `/app#produto-${top.productId}` },
      _sort: 60,
    });
  }

  if (products.length) {
    alerts.push({
      kind: 'valor', severity: 'info', productId: null,
      title: `Seu estoque vale ${fmtMoney(stockValueCost)} em custo`,
      message: `São ${fmtNum(round3(totalUnits))} ${plural(totalUnits, 'unidade', 'unidades')} em ${products.length} ${plural(products.length, 'produto', 'produtos')}, que podem virar ${fmtMoney(stockValueSale)} em vendas.`,
      action: { label: 'Ver produtos', href: '/app' },
      _sort: 61,
    });
  }

  alerts.sort((a, b) => a._sort - b._sort);
  const cleanAlerts = alerts.slice(0, 50).map(({ _sort, ...rest }) => rest);

  lowStock.sort((a, b) => {
    const da = a.daysLeft == null ? Infinity : a.daysLeft;
    const db = b.daysLeft == null ? Infinity : b.daysLeft;
    if (da !== db) return da - db;
    return a.quantity - b.quantity;
  });

  return {
    summary: {
      totalProducts: products.length,
      totalUnits: round3(totalUnits),
      stockValueCost: round2(stockValueCost),
      stockValueSale: round2(stockValueSale),
      lowStockCount: lowStock.length,
      outOfStockCount,
      expiringCount,
      staleCount,
    },
    alerts: cleanAlerts,
    topSellers,
    lowStock,
  };
}
