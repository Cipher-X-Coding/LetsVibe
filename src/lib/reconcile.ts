import type { Order } from './types';
import { toJalali, faShortDate } from './jalali';

/** همان الگوریتم کد رهگیری که در بخش سفارش‌ها نمایش داده می‌شود */
function hashOf(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h;
}
export function trackingOf(id: string) {
  return `IR${String(1000000000000 + (hashOf(id) % 8999999999999)).padStart(13, '0')}`;
}

export interface SettlementRow {
  tracking: string;
  amount: number;
  fee: number | null;
  dateRaw: string;
}

const FA_DIGITS: Record<string, string> = {
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
};

export function parseMoney(raw: string): number {
  const latin = raw.replace(/[۰-۹٠-٩]/g, (c) => FA_DIGITS[c] ?? c);
  const cleaned = latin.replace(/[^\d.-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function splitLine(line: string, delim: string): string[] {
  return line.split(delim).map((c) => c.replace(/^"|"$/g, '').trim());
}

const TRACK_KEYS = ['کدپیگیری', 'کد پیگیری', 'رهگیری', 'پیگیری', 'tracking', 'refcode', 'ref', 'مرجع', 'تراکنش'];
const AMOUNT_KEYS = ['مبلغواریز', 'مبلغ', 'amount', 'مبلغتراکنش', 'واریز'];
const FEE_KEYS = ['کارمزد', 'fee'];

export function parseSettlementCsv(text: string): SettlementRow[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const first = lines[0];
  const delim = [',', ';', '\t'].reduce((best, d) => {
    const count = splitLine(first, d).length;
    return count > splitLine(first, best).length ? d : best;
  }, ',');
  const header = splitLine(first, delim).map((h) => h.replace(/\s+/g, ''));
  const findIdx = (keys: string[]) =>
    header.findIndex((h) => keys.some((k) => h.toLowerCase().includes(k.toLowerCase())));
  const tIdx = findIdx(TRACK_KEYS);
  const aIdx = findIdx(AMOUNT_KEYS);
  const fIdx = findIdx(FEE_KEYS);
  if (tIdx < 0 || aIdx < 0) return [];

  const rows: SettlementRow[] = [];
  for (const line of lines.slice(1)) {
    const cells = splitLine(line, delim);
    const tracking = (cells[tIdx] ?? '').replace(/\s+/g, '');
    if (!tracking) continue;
    rows.push({
      tracking,
      amount: parseMoney(cells[aIdx] ?? ''),
      fee: fIdx >= 0 ? parseMoney(cells[fIdx] ?? '') : null,
      dateRaw: cells.find((_, i) => header[i]?.includes('تاریخ') || header[i]?.toLowerCase().includes('date')) ?? '',
    });
  }
  return rows;
}

export interface ReconcileResult {
  matched: { order: Order; gwAmount: number; fee: number | null }[];
  amountMismatch: { order: Order; gwAmount: number; diff: number }[];
  onlyInStore: Order[];
  onlyInGateway: SettlementRow[];
  gwTotal: number;
  matchedTotal: number;
  feeTotal: number;
  hasFeeColumn: boolean;
}

/** orders باید سفارش‌های «قابل تسویه» باشند (پرداخت درگاه و نهایی/برگشتی) */
export function reconcile(rows: SettlementRow[], orders: Order[]): ReconcileResult {
  const byKey = new Map<string, Order>();
  for (const o of orders) {
    byKey.set(trackingOf(o.id), o);
    byKey.set(o.id, o);
  }
  const matched: ReconcileResult['matched'] = [];
  const amountMismatch: ReconcileResult['amountMismatch'] = [];
  const onlyInGateway: SettlementRow[] = [];
  const usedOrderIds = new Set<string>();
  let feeTotal = 0;
  const hasFeeColumn = rows.some((r) => r.fee !== null);

  for (const r of rows) {
    const order = byKey.get(r.tracking);
    if (!order) {
      onlyInGateway.push(r);
      continue;
    }
    usedOrderIds.add(order.id);
    if (r.fee !== null) feeTotal += r.fee;
    if (Math.abs(r.amount - order.total) <= 1000) {
      matched.push({ order, gwAmount: r.amount, fee: r.fee });
    } else {
      amountMismatch.push({ order, gwAmount: r.amount, diff: r.amount - order.total });
    }
  }

  // «سفارش بدون تراکنش» فقط در بازه زمانی تراکنش‌های داخل فایل معنا دارد
  const usedTs = [...matched.map((m) => m.order.ts), ...amountMismatch.map((m) => m.order.ts)];
  const rangeFrom = usedTs.length ? Math.min(...usedTs) : -Infinity;
  const rangeTo = usedTs.length ? Math.max(...usedTs) : Infinity;

  return {
    matched,
    amountMismatch,
    onlyInStore: orders.filter((o) => !usedOrderIds.has(o.id) && o.ts >= rangeFrom && o.ts <= rangeTo),
    onlyInGateway,
    gwTotal: rows.reduce((s, r) => s + r.amount, 0),
    matchedTotal: matched.reduce((s, m) => s + m.gwAmount, 0),
    feeTotal,
    hasFeeColumn,
  };
}

/** ساخت فایل نمونه تسویه از روی سفارش‌های واقعی (برای تست و آموزش) */
export function buildSampleSettlementCsv(orders: Order[]): string {
  const inScopeAll = orders
    .filter((o) => o.payment === 'درگاه آنلاین' && (o.status === 'completed' || o.status === 'processing' || o.status === 'refunded'))
    .sort((a, b) => b.ts - a.ts);
  const newest = inScopeAll.slice(0, 60);
  // فایل نمونه «کامل» است: همه سفارش‌های درگاه در همان بازه زمانی را شامل می‌شود
  const inScope = newest.length
    ? inScopeAll.filter((o) => o.ts >= newest[newest.length - 1].ts && o.ts <= newest[0].ts).slice(0, 400)
    : [];
  const lines = ['کد پیگیری,مبلغ (تومان),کارمزد (تومان),تاریخ'];
  inScope.forEach((o, i) => {
    if (i === 5 || i === 17 || i === 31) return; // سه سفارش عمداً در فایل نیستند
    const fee = Math.round(o.total * 0.01);
    const amount = i === 11 ? o.total - 75_000 : o.total; // یک اختلاف مبلغ عمدی
    const j = toJalali(o.ts);
    const date = `${j.jy}/${String(j.jm).padStart(2, '0')}/${String(j.jd).padStart(2, '0')}`;
    lines.push(`${trackingOf(o.id)},${amount},${fee},${date}`);
  });
  lines.push(`IR${'9'.repeat(13)},2500000,25000,${faShortDate(Date.now())}`); // یک تراکنش یتیم عمدی
  return lines.join('\n');
}
