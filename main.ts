import { runBars, type Bar, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';

interface SymState {
  closes: number[];
  highs: number[];
  lows: number[];
  vols: number[];
  logRets: number[];
  ema12: number | null;
  ema48: number | null;
  avgGain: number | null;
  avgLoss: number | null;
  entryPrice: number | null;
  entrySeq: number;
  lastExitSeq: number;
}

const symStates = new Map<string, SymState>();

function getSymState(sym: string): SymState {
  let s = symStates.get(sym);
  if (!s) {
    s = {
      closes: [],
      highs: [],
      lows: [],
      vols: [],
      logRets: [],
      ema12: null,
      ema48: null,
      avgGain: null,
      avgLoss: null,
      entryPrice: null,
      entrySeq: -1,
      lastExitSeq: -100,
    };
    symStates.set(sym, s);
  }
  return s;
}

function updateEma(prev: number | null, val: number, period: number): number {
  const k = 2 / (period + 1);
  return prev === null ? val : val * k + prev * (1 - k);
}

function updateBar(sym: string, bar: Bar, priceScale: number): void {
  const s = getSymState(sym);
  const scale = 10 ** priceScale;
  const c = Number(bar.c) / scale;
  const h = Number(bar.h) / scale;
  const l = Number(bar.l) / scale;
  const v = bar.v !== null ? Number(bar.v) : 0;

  if (s.closes.length > 0) {
    const prevC = s.closes[s.closes.length - 1]!;
    const lr = prevC > 0 && c > 0 ? Math.log(c / prevC) : 0;
    s.logRets.push(lr);

    const diff = c - prevC;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    if (s.avgGain === null || s.avgLoss === null) {
      if (s.closes.length >= 14) {
        let sumG = 0;
        let sumL = 0;
        for (let i = s.closes.length - 13; i < s.closes.length; i++) {
          const d = s.closes[i]! - s.closes[i - 1]!;
          if (d > 0) sumG += d;
          else sumL -= d;
        }
        sumG += gain;
        sumL += loss;
        s.avgGain = sumG / 14;
        s.avgLoss = sumL / 14;
      }
    } else {
      s.avgGain = (s.avgGain * 13 + gain) / 14;
      s.avgLoss = (s.avgLoss * 13 + loss) / 14;
    }
  }

  s.closes.push(c);
  s.highs.push(h);
  s.lows.push(l);
  s.vols.push(v);

  s.ema12 = updateEma(s.ema12, c, 12);
  s.ema48 = updateEma(s.ema48, c, 48);

  if (s.closes.length > 200) {
    s.closes.shift();
    s.highs.shift();
    s.lows.shift();
    s.vols.shift();
  }
  if (s.logRets.length > 200) {
    s.logRets.shift();
  }
}

function getRsi(s: SymState): number | null {
  if (s.avgGain === null || s.avgLoss === null) return null;
  if (s.avgLoss === 0) return s.avgGain === 0 ? 50 : 100;
  const rs = s.avgGain / s.avgLoss;
  return 100 - 100 / (1 + rs);
}

function getZScore(s: SymState, window = 24): number | null {
  if (s.logRets.length < window) return null;
  const slice = s.logRets.slice(-window);
  let sum = 0;
  for (const r of slice) sum += r;
  const mean = sum / window;
  let sq = 0;
  for (const r of slice) sq += (r - mean) * (r - mean);
  const std = Math.sqrt(sq / window);
  if (std < 1e-9) return 0;
  return (slice[slice.length - 1]! - mean) / std;
}

function getVolPressure(s: SymState, window = 12): number {
  const n = Math.min(window, s.closes.length);
  if (n < 2) return 0;
  let upVol = 0;
  let totVol = 0;
  const start = s.closes.length - n;
  for (let i = start; i < s.closes.length; i++) {
    const v = s.vols[i]!;
    const h = s.highs[i]!;
    const l = s.lows[i]!;
    const c = s.closes[i]!;
    const range = h - l;
    const clv = range > 0 ? (2 * c - h - l) / range : 0;
    upVol += v * clv;
    totVol += v;
  }
  return totVol > 0 ? upVol / totVol : 0;
}

await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    for (const fill of batch.fills) {
      if (fill.status === 'filled') {
        const meta = state.symbols.get(fill.symbol);
        const s = getSymState(fill.symbol);
        const scale = meta ? 10 ** meta.price_scale : 1;
        if (fill.side === 'buy') {
          s.entryPrice = Number(fill.price) / scale;
          s.entrySeq = batch.seq;
        } else {
          s.entryPrice = null;
          s.lastExitSeq = batch.seq;
        }
      }
    }

    for (const bar of batch.bars) {
      const meta = state.symbols.get(bar.symbol);
      if (meta) {
        updateBar(bar.symbol, bar, meta.price_scale);
      }
    }

    if (state.warmingUp) return [];

    const orders: OrderInput[] = [];
    const maxOrders = state.hello.caps.max_orders_per_bar;
    const maxOpen = state.hello.caps.max_open_positions;
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
    const baseSlippage = state.hello.fees.slippage_bps;

    // 1. Check exits first
    for (const [sym, pos] of state.positions) {
      if (orders.length >= maxOrders) break;
      if (pos.qty <= 0n) continue;
      const meta = state.symbols.get(sym);
      const closeBig = state.close(sym);
      if (!meta || closeBig === null) continue;

      const s = getSymState(sym);
      const c = Number(closeBig) / 10 ** meta.price_scale;
      const z = getZScore(s, 24);
      const rsi = getRsi(s);
      const entry = s.entryPrice;
      const held = batch.seq - s.entrySeq;

      let shouldExit = false;
      if (entry !== null && entry > 0) {
        const ret = (c - entry) / entry;
        if (ret >= 0.032 || ret <= -0.025) {
          shouldExit = true;
        } else if (held >= 2 && z !== null && z > 0.5 && ret >= 0.008) {
          shouldExit = true;
        } else if (held >= 2 && rsi !== null && rsi > 58 && ret >= 0.006) {
          shouldExit = true;
        } else if (held >= 18 && (ret >= 0.004 || ret <= -0.012)) {
          shouldExit = true;
        }
      }

      if (shouldExit) {
        const val = state.value(sym, pos.qty);
        if (val >= minNotional) {
          const impact = state.impactBps(sym, val) ?? 50n;
          const maxSlip = Math.min(500, Math.max(150, Number(impact) + baseSlippage + 120));
          orders.push({
            side: 'sell',
            symbol: sym,
            qty: pos.qty,
            max_slippage_bps: maxSlip,
          });
        }
      }
    }

    // 2. Check entries
    const openCount = [...state.positions.values()].filter((p) => p.qty > 0n).length;
    let availableCash = state.cash;
    const candidates: { sym: string; score: number; targetSpend: bigint }[] = [];

    for (const [sym, meta] of state.symbols) {
      const existing = state.positions.get(sym);
      if (existing && existing.qty > 0n) continue;

      const s = getSymState(sym);
      if (batch.seq - s.lastExitSeq < 3) continue;
      if (s.closes.length < 25 || s.ema12 === null || s.ema48 === null) continue;

      const rsi = getRsi(s);
      const z = getZScore(s, 24);
      const vp = getVolPressure(s, 12);
      const c = s.closes[s.closes.length - 1]!;
      const l = s.lows[s.lows.length - 1]!;
      const h = s.highs[s.highs.length - 1]!;
      const closeOffLow = h > l ? (c - l) / (h - l) > 0.35 : true;

      const notCrash = s.ema12 > s.ema48 * 0.96;
      const oversold = (z !== null && z < -1.5) || (rsi !== null && rsi < 32);

      if (notCrash && oversold && closeOffLow) {
        const room = state.weightRoom(sym);
        const target = (state.equity * 2490n) / 10_000n;
        const spend = room < target ? room : target;
        if (spend >= minNotional) {
          const score = (z !== null ? -z : 0) + (rsi !== null ? (40 - rsi) / 15 : 0) + vp * 0.5;
          candidates.push({ sym, score, targetSpend: spend });
        }
      }
    }

    candidates.sort((a, b) => b.score - a.score);

    let currentOpen = openCount;
    for (const cand of candidates) {
      if (orders.length >= maxOrders) break;
      if (currentOpen >= maxOpen) break;

      const spend = cand.targetSpend < availableCash ? cand.targetSpend : availableCash;
      if (spend < minNotional) continue;

      const impact = state.impactBps(cand.sym, spend) ?? 50n;
      const maxSlip = Math.min(500, Math.max(150, Number(impact) + baseSlippage + 120));
      orders.push({
        side: 'buy',
        symbol: cand.sym,
        notional_quote_units: spend,
        max_slippage_bps: maxSlip,
      });
      availableCash -= spend;
      currentOpen++;
    }

    return orders;
  },
});
