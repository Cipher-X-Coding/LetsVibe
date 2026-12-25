import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { stock as stockTable } from '../db/schema.js';
import { units } from '../search/search.service.js';
import type { ReportStore } from './report.service.js';
import { StockService } from './stock.service.js';

/** A suggested discount is half of what the profit allows, and no more than this. */
const MOST_SUGGESTED = 30;

export interface ClearanceScenarioRow {
  discount: number;
  currency: string;
  /** The stock quantity capped by the requested quantity, when one was given. */
  sellableQuantity: number | null;
  /** Discounted unit price; money is present only when amounts are visible. */
  price?: number;
  /** Profit fields require both amount and cost access. */
  unitProfit?: number;
  revenue?: number;
  profit?: number;
  baselineProfit?: number;
  feePercent?: number;
}

export interface ClearanceScenario {
  discount: number;
  requestedQuantity: number | null;
  sellableQuantity: number;
  unknownQuantity: number;
  unknownCost: number;
  profits?: { currency: string; amount: number }[];
}

export interface ClearanceRow {
  key: string; store: string; storeName: string; product: string; variation: string;
  quantity: number | null;
  lastSale: string | null;
  /** What one was last sold for and cost, when known. */
  price?: number; cost?: number;
  /** The money lying in this stock, at cost. */
  tied?: number;
  /** The valuation uses the current stock cost, or the last order cost as a fallback. */
  costSource?: 'stock' | 'order';
  estimated?: boolean;
  /** `max` takes the whole profit away; `suggested` is null when there is no room. */
  discount?: { suggested: number | null; max: number };
  /** A thing that does sell, to offer it with; `together` is 0 when the two were never bought together. */
  partner?: { name: string; together: number };
  /** A read-only what-if calculation; no discount is applied to the order or stock. */
  scenario?: ClearanceScenarioRow;
}

interface Line {
  order: string; product: number; variation: number; name: string; at: string;
  quantity: string; total: string; cost: string | null; estimated: boolean;
}

/** What is in stock and has not sold for a while, and ways of moving it. */
@Injectable()
export class ClearanceService {
  constructor(@Inject(DB) private readonly db: Db, @Inject(StockService) private readonly stocks: StockService) {}

  async clearance(
    stores: (ReportStore & { stockAt?: Date | null; gatewayFees?: { percent: number; tax?: number }[] })[],
    window: number, show: { amounts: boolean; costs: boolean }, clock = new Date(), unitOfAll?: 'IRT' | 'IRR',
    scenario?: { discount: number; quantity?: number },
  ) {
    const rows: ClearanceRow[] = [];
    let currency = unitOfAll ?? '';
    let unknownCost = 0;
    let uncounted = 0;
    let estimatedTied = 0;
    for (const store of stores) {
      const { shown } = units(store, unitOfAll);
      currency ||= shown;
      // The lines read here are all in the store's own currency.
      const rate = shown === store.currency ? 1 : shown === 'IRR' ? 10 : 0.1;
      const stock = (await this.stocks.stock([store], window, clock)).rows;
      const idle = stock.filter((r) => r.sold === 0 && (r.state === 'idle' || r.state === 'uncounted'));
      if (!idle.length) continue;
      // The plugin's current purchase cost is better than an old order-line cost.
      // Keep the fallback for shops that predate the stock-cost field.
      const snapshots = await this.db.select({ product: stockTable.productId, variation: stockTable.variationId, cost: stockTable.cost })
        .from(stockTable).where(eq(stockTable.storeId, store.id));
      const costs = new Map(snapshots.map((item) => [`${item.product}:${item.variation}`, item.cost === null ? null : Number(item.cost)]));

      const statuses = sql.join(store.saleStatuses.map((s) => sql`${s}`), sql`, `);
      const lines = (await this.db.execute(sql`
        select o.order_id::text as "order", i.product_id::float8 as product, i.variation_id::float8 as variation,
          coalesce(nullif(i.product_name, ''), i.name) as name, coalesce(o.paid_at, o.created_at) as at, i.quantity, i.total,
          case when o.currency = ${store.currency} then i.unit_cost end as cost, i.cost_estimated as estimated
        from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.order_id
        where o.store_id = ${store.id} and not o.deleted and o.status in (${statuses}) and i.product_id <> 0
          and o.currency = ${store.currency}
        order by at`)).rows as unknown as Line[];

      const ids = (key: string) => key.split(':').slice(1).map(Number) as [number, number];
      // A variation without a row of its own draws on its product's stock.
      const own = new Set(stock.map((r) => ids(r.key).join(':')));
      const latest = new Map<string, { at: string; price: number; cost?: number; estimated: boolean }>();
      const orders = new Map<string, Set<number>>();
      const names = new Map<number, string>();
      for (const l of lines) {
        const exact = `${l.product}:${l.variation}`;
        const key = own.has(exact) ? exact : `${l.product}:0`;
        const before = latest.get(key);
        latest.set(key, {
          at: new Date(l.at).toISOString(),
          price: Number(l.quantity) > 0 ? Number(l.total) / Number(l.quantity) : before?.price ?? 0,
          cost: l.cost === null ? before?.cost : Number(l.cost),
          estimated: l.cost === null ? before?.estimated ?? false : l.estimated,
        });
        names.set(l.product, l.name);
        const inOrder = orders.get(l.order) ?? new Set<number>();
        orders.set(l.order, inOrder.add(l.product));
      }

      /** What each product that can still be sold has sold in the window. */
      const selling = new Map<number, number>();
      for (const r of stock) {
        if (r.sold > 0 && r.state !== 'out') selling.set(ids(r.key)[0], (selling.get(ids(r.key)[0]) ?? 0) + r.sold);
      }
      const best = [...selling].sort((a, b) => b[1] - a[1]);
      const fee = Math.max(0, ...(store.gatewayFees ?? []).map((f) => f.percent + (f.tax ?? 0))) / 100;
      const round = (v: number) => Math.round(v * rate * 100) / 100;

      for (const r of idle) {
        const [product, variation] = ids(r.key);
        const last = latest.get(`${product}:${variation}`);
        const together = new Map<number, number>();
        for (const basket of orders.values()) {
          if (!basket.has(product)) continue;
          for (const other of basket) if (other !== product && selling.has(other)) together.set(other, (together.get(other) ?? 0) + 1);
        }
        const paired = [...together].sort((a, b) => b[1] - a[1] || selling.get(b[0])! - selling.get(a[0])!)[0];
        const other = paired?.[0] ?? best.find(([id]) => id !== product)?.[0];
        const row: ClearanceRow = {
          key: r.key, store: store.id, storeName: store.name ?? '', product: r.product, variation: r.variation,
          quantity: r.quantity, lastSale: last?.at ?? null,
          partner: other === undefined ? undefined : { name: names.get(other)!, together: paired?.[1] ?? 0 },
        };
        const snapshotCost = costs.get(`${product}:${variation}`);
        const fromStock = snapshotCost !== null && snapshotCost !== undefined;
        const cost = fromStock ? snapshotCost : last?.cost;
        const estimated = !fromStock && last?.estimated === true;
        if (r.quantity === null) uncounted++;
        else if (cost === null || cost === undefined) unknownCost++;
        if (show.amounts && last?.price) row.price = round(last.price);
        if (show.amounts && show.costs && cost !== null && cost !== undefined) {
          row.cost = round(cost);
          row.costSource = fromStock ? 'stock' : 'order';
          if (estimated) row.estimated = true;
          if (r.quantity !== null) {
            row.tied = round(cost * r.quantity);
            if (estimated) estimatedTied += row.tied;
          }
        }
        // The discount remains based on the last actual sale, not on a newer stock picture.
        if (show.amounts && show.costs && last?.cost !== undefined && last.price > 0) {
          const max = Math.max(0, Math.floor((1 - last.cost / (last.price * (1 - fee))) * 100));
          const half = Math.min(MOST_SUGGESTED, Math.floor(max / 10) * 5);
          row.discount = { max, suggested: half >= 5 ? half : null };
        }
        if (scenario) {
          const sellableQuantity = r.quantity === null ? null
            : Math.max(0, Math.min(r.quantity, scenario.quantity ?? r.quantity));
          const discounted = last?.price ? last.price * (1 - scenario.discount / 100) : undefined;
          const calculated: ClearanceScenarioRow = {
            discount: scenario.discount, currency: shown, sellableQuantity,
            ...(show.amounts && discounted !== undefined ? { price: round(discounted) } : {}),
          };
          if (show.amounts && show.costs && discounted !== undefined && cost !== null && cost !== undefined && sellableQuantity !== null) {
            const unitProfit = discounted * (1 - fee) - cost;
            calculated.unitProfit = round(unitProfit);
            calculated.revenue = round(discounted * sellableQuantity);
            calculated.profit = round(unitProfit * sellableQuantity);
            calculated.baselineProfit = round((last!.price * (1 - fee) - cost) * sellableQuantity);
            calculated.feePercent = Math.round(fee * 10_000) / 100;
          }
          row.scenario = calculated;
        }
        rows.push(row);
      }
    }
    rows.sort((a, b) => (b.tied ?? -1) - (a.tied ?? -1) || (b.quantity ?? 0) - (a.quantity ?? 0));
    const scenarioSummary: ClearanceScenario | undefined = scenario ? {
      discount: scenario.discount,
      requestedQuantity: scenario.quantity ?? null,
      sellableQuantity: Math.round(rows.reduce((sum, row) => sum + (row.scenario?.sellableQuantity ?? 0), 0) * 10_000) / 10_000,
      unknownQuantity: rows.filter((row) => row.scenario?.sellableQuantity === null).length,
      unknownCost: rows.filter((row) => show.amounts && show.costs && row.cost === undefined).length,
      ...(show.amounts && show.costs ? {
        profits: [...rows.reduce((sum, row) => {
          const profit = row.scenario?.profit;
          if (profit !== undefined && row.scenario) sum.set(row.scenario.currency, (sum.get(row.scenario.currency) ?? 0) + profit);
          return sum;
        }, new Map<string, number>())].map(([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 })),
      } : {}),
    } : undefined;
    return {
      window,
      currency,
      missing: stores.filter((s) => !s.stockAt).map((s) => s.name ?? ''),
      tied: show.amounts && show.costs && new Set(stores.map((s) => units(s, unitOfAll).shown)).size === 1 ? Math.round(rows.reduce((t, r) => t + (r.tied ?? 0), 0) * 100) / 100 : undefined,
      estimatedTied: show.amounts && show.costs && new Set(stores.map((s) => units(s, unitOfAll).shown)).size === 1 ? Math.round(estimatedTied * 100) / 100 : undefined,
      unknownCost,
      uncounted,
      rows,
      ...(scenarioSummary ? { scenario: scenarioSummary } : {}),
    };
  }
}
