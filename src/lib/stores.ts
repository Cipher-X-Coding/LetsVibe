import { generateDemoOrders, isCountedRevenue } from './data';
import type { Order } from './types';

export interface StoreProfile {
  id: string;
  name: string;
  desc: string;
  seed: number;
  scale: number;
}

export const STORES: StoreProfile[] = [
  { id: 'main', name: 'فروشگاه اصلی لِتس‌وایب', desc: 'فروشگاه اینترنتی عمومی', seed: 14050430, scale: 1 },
  { id: 'second', name: 'فروشگاه دوم — لوازم خانه', desc: 'شعبه آنلاین دوم با مقیاس کوچک‌تر', seed: 14050477, scale: 0.58 },
];

const KEY = 'letsvibe.store.v1';

export function loadActiveStoreId(): string {
  try {
    const v = localStorage.getItem(KEY);
    return v && STORES.some((s) => s.id === v) ? v : 'main';
  } catch {
    return 'main';
  }
}

export function saveActiveStoreId(id: string) {
  try { localStorage.setItem(KEY, id); } catch { /* ignore */ }
}

export function storeOrders(storeId: string, now: number): Order[] {
  const st = STORES.find((s) => s.id === storeId) ?? STORES[0];
  return generateDemoOrders(now, { seed: st.seed, scale: st.scale });
}

export interface StoreCompareRow {
  id: string;
  name: string;
  revenue: number;
  orders: number;
  aov: number;
  profit: number;
  customers: number;
  refundRate: number;
}

export function compareStores(now: number, from: number, to: number): StoreCompareRow[] {
  return STORES.map((st) => {
    const orders = generateDemoOrders(now, { seed: st.seed, scale: st.scale }).filter(
      (o) => o.ts >= from && o.ts < to,
    );
    const counted = orders.filter(isCountedRevenue);
    const revenue = counted.reduce((s, o) => s + o.total, 0);
    const profit = counted.reduce(
      (s, o) => s + o.items.reduce((a, it) => a + (it.unitPrice - it.unitCost) * it.qty, 0) - o.discount,
      0,
    );
    const customers = new Set(counted.map((o) => o.customerId)).size;
    const refundRate = orders.length
      ? (orders.filter((o) => o.status === 'refunded').length / orders.length) * 100
      : 0;
    return {
      id: st.id,
      name: st.name,
      revenue,
      orders: counted.length,
      aov: counted.length ? revenue / counted.length : 0,
      profit,
      customers,
      refundRate,
    };
  });
}
