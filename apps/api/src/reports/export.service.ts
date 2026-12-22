import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import writeExcelFile from 'write-excel-file/node';
import { DB, type Db } from '../db/db.js';
import { BreakdownService, DIMENSIONS, type Dimension } from './breakdown.service.js';
import { dayNumber, isoDay, toJalali } from './jalali.js';
import { redactBreakdown, redactReport } from './redact.js';
import { ReportService, type ReportQuery, type ReportStore } from './report.service.js';

export type Value = string | number | null;
/** The first row is the header. */
export interface Table { name: string; rows: Value[][] }
export interface Viewer { owner: boolean; sections: readonly string[]; hideAmounts: boolean }

const METRICS = {
  netSales: 'فروش خالص کالا', total: 'کل مبلغ دریافتی', orders: 'تعداد سفارش', averageOrder: 'میانگین سبد',
  items: 'تعداد اقلام', discount: 'تخفیف', refunds: 'مرجوعی', tax: 'مالیات', shipping: 'هزینهٔ ارسال',
} as const;
const NAMES: Record<Dimension, string> = {
  product: 'محصول', category: 'دسته', province: 'استان', city: 'شهر', payment: 'درگاه پرداخت', shipping: 'روش ارسال', coupon: 'کوپن',
};
const STATUSES: Record<string, string> = {
  pending: 'در انتظار پرداخت', processing: 'در حال انجام', 'on-hold': 'در انتظار بررسی',
  completed: 'تکمیل‌شده', cancelled: 'لغوشده', refunded: 'مستردشده', failed: 'ناموفق',
};
const UNITS: Record<string, string> = { IRT: 'تومان', IRR: 'ریال' };

export function jalaliDate(iso: string): string {
  const d = toJalali(dayNumber(iso.slice(0, 10)));
  return `${d.year}/${String(d.month).padStart(2, '0')}/${String(d.day).padStart(2, '0')}`;
}

/** A spreadsheet runs a cell starting with these as a formula. */
const csvCell = (v: Value) => {
  if (v === null) return '';
  const text = typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export function toCsv(tables: Table[]): Buffer {
  const parts = tables.map((t) => {
    const rows = t.rows.map((r) => r.map(csvCell).join(','));
    return (tables.length > 1 ? [csvCell(t.name), ...rows] : rows).join('\r\n');
  });
  // The byte order mark makes Excel read Persian text correctly.
  return Buffer.from(`\uFEFF${parts.join('\r\n\r\n')}\r\n`, 'utf8');
}

export function toXlsx(tables: Table[]): Promise<Buffer> {
  return writeExcelFile(tables.map((t) => ({
    sheet: t.name,
    rightToLeft: true,
    stickyRowsCount: 1,
    columns: t.rows[0]!.map((_, i) => ({ width: Math.min(40, Math.max(12, ...t.rows.slice(0, 200).map((r) => String(r[i] ?? '').length + 2))) })),
    data: t.rows.map((row, y) => row.map((value) => {
      if (value === null) return null;
      if (typeof value === 'number') return { value, type: Number, format: Number.isInteger(value) ? '#,##0' : '#,##0.##' };
      return { value, type: String, fontWeight: y === 0 ? 'bold' as const : undefined };
    })),
  }))).toBuffer();
}

@Injectable()
export class ExportService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ReportService) private readonly reports: ReportService,
    @Inject(BreakdownService) private readonly breakdowns: BreakdownService,
  ) {}

  /** What the dashboard and breakdown pages show, limited to the viewer's sections. */
  async report(list: ReportStore[], query: ReportQuery, viewer: Viewer, clock: Date, unitOfAll?: 'IRT' | 'IRR'): Promise<Table[]> {
    const full = await this.reports.report(list, query, clock, unitOfAll);
    const money = UNITS[full.shownCurrency] ?? full.shownCurrency;
    const keys = (Object.keys(METRICS) as (keyof typeof METRICS)[])
      .filter((k) => !viewer.hideAmounts || k === 'orders' || k === 'items');
    const title = (k: keyof typeof METRICS) => (k === 'orders' || k === 'items' ? METRICS[k] : `${METRICS[k]} (${money})`);
    const period = (p: { from: string; to: string }) => `${jalaliDate(p.from)} تا ${jalaliDate(p.to)}`;
    const report = (viewer.hideAmounts ? redactReport(full) : full) as typeof full;

    // An average of Toman or Rial has no meaningful fraction.
    const rounded = (k: keyof typeof METRICS, v: number) => (k === 'averageOrder' && full.currency === 'IR' ? Math.round(v) : v);
    const tables: Table[] = [];
    if (viewer.sections.includes('overview')) {
      tables.push({ name: 'شاخص‌ها', rows: [
        ['شاخص', period(report.period), period(report.comparedPeriod)],
        ...keys.map((k): Value[] => [title(k), rounded(k, report.totals[k]), rounded(k, report.previousTotals[k])]),
      ] });
      tables.push({ name: 'روند', rows: [
        ['تاریخ', ...(report.unit === 'hour' ? ['ساعت'] : []), ...keys.map(title)],
        ...report.series.map((p): Value[] => [jalaliDate(p.day), ...(report.unit === 'hour' ? [p.hour!] : []), ...keys.map((k) => rounded(k, p[k]))]),
      ] });
      if (list.length > 1) {
        tables.push({ name: 'فروشگاه‌ها', rows: [
          ['فروشگاه', ...keys.map(title)],
          ...report.stores.map((s): Value[] => [s.name, ...keys.map((k) => rounded(k, s.totals[k]))]),
        ] });
      }
    }
    if (viewer.sections.includes('breakdown')) {
      for (const by of DIMENSIONS) {
        const data = await this.breakdowns.breakdown(list, by, query, clock, unitOfAll);
        const shown = (viewer.hideAmounts ? redactBreakdown(data) : data) as typeof data;
        const amounts = !viewer.hideAmounts;
        const quantity = by === 'product' || by === 'category' ? 'تعداد' : 'سفارش';
        const amount = by === 'payment' || by === 'shipping' ? 'مبلغ دریافتی' : by === 'coupon' ? 'مبلغ تخفیف' : 'فروش خالص';
        const row = (r: (typeof shown.rows)[number], parent: string): Value[] => [
          ...(by === 'product' ? [parent || r.name, parent ? r.name : ''] : [r.name]),
          ...(amounts ? [r.amount] : []), r.quantity, r.previousQuantity,
          ...(amounts ? [r.previousAmount, r.share] : []),
        ];
        tables.push({ name: NAMES[by], rows: [
          [
            ...(by === 'product' ? ['محصول', 'تنوع'] : [NAMES[by]]),
            ...(amounts ? [`${amount} (${money})`] : []), quantity, `${quantity} در دورهٔ مقایسه`,
            ...(amounts ? [`${amount} در دورهٔ مقایسه`, 'سهم (٪)'] : []),
          ],
          // A product with variations gets its own total row, followed by one row per variation.
          ...shown.rows.flatMap((r) => [row(r, ''), ...(r.children ?? []).map((c) => row(c, r.name))]),
        ] });
      }
    }
    return tables;
  }

  /**
   * The sales behind the report: the same orders, the refunds dated in the period, and the sold lines.
   * Customer details are only ever written for the owner.
   */
  async orders(list: ReportStore[], query: ReportQuery, viewer: Viewer, clock: Date, unitOfAll?: 'IRT' | 'IRR'): Promise<Table[]> {
    const scope = await this.reports.scope(list, query, clock, unitOfAll);
    const money = UNITS[scope.shown] ?? scope.shown;
    const amounts = !viewer.hideAmounts;
    const value = (v: unknown) => Math.round((Number(v) / scope.factor) * 100) / 100;
    const priced = (...titles: string[]) => (amounts ? titles.map((t) => `${t} (${money})`) : []);
    const sums = (...values: unknown[]) => (amounts ? values.map(value) : []);
    const customer = viewer.owner ? ['نام مشتری', 'موبایل', 'ایمیل', 'نشانی'] : [];

    const orders: Value[][] = [[
      'فروشگاه', 'شمارهٔ سفارش', 'تاریخ', 'ساعت', 'وضعیت', ...priced('مبلغ کل', 'مالیات', 'هزینهٔ ارسال', 'تخفیف'),
      'تعداد اقلام', 'درگاه پرداخت', 'روش ارسال', 'استان', 'شهر', ...customer,
    ]];
    const items: Value[][] = [['فروشگاه', 'شمارهٔ سفارش', 'تاریخ', 'کالا', 'تعداد', ...priced('مبلغ', 'مالیات')]];
    const refunds: Value[][] = [['فروشگاه', 'شمارهٔ سفارش', 'تاریخ مرجوعی', ...priced('مبلغ', 'مالیات', 'هزینهٔ ارسال')]];

    const rows = async (statement: SQL) => (await this.db.execute<Record<string, unknown>>(statement)).rows;
    for (const s of scope.stores) {
      const { rial, saleTime, sold, refunded } = this.reports.counted(s.store, s.tz, s.range, scope.currency);
      const local = (time: SQL) => sql`to_char(${time} at time zone ${s.tz}, 'YYYY-MM-DD HH24:MI')`;
      const name = s.store.name ?? '';
      for (const o of await rows(sql`select o.number, ${local(saleTime)} as at, o.status,
          o.total * ${rial} as total, o.total_tax * ${rial} as tax, o.shipping_total * ${rial} as shipping,
          o.discount_total * ${rial} as discount, o.payment_method as payment, o.shipping_method as method,
          o.province, o.city, o.customer,
          (select coalesce(sum(i.quantity), 0) from order_items i where i.store_id = o.store_id and i.order_id = o.order_id) as items
          from orders o where ${sold} order by ${saleTime}, o.order_id`)) {
        const at = String(o.at);
        const c = (o.customer ?? {}) as Record<string, string>;
        orders.push([
          name, String(o.number), jalaliDate(at), at.slice(11), STATUSES[String(o.status)] ?? String(o.status),
          ...sums(o.total, o.tax, o.shipping, o.discount), Number(o.items), String(o.payment), String(o.method),
          String(o.province), String(o.city), ...(viewer.owner ? [c.name ?? '', c.mobile ?? '', c.email ?? '', c.address ?? ''] : []),
        ]);
      }
      for (const i of await rows(sql`select o.number, ${local(saleTime)} as at, i.name, i.quantity,
          i.total * ${rial} as total, i.tax * ${rial} as tax
          from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.order_id
          where ${sold} order by ${saleTime}, o.order_id, i.item_id`)) {
        items.push([name, String(i.number), jalaliDate(String(i.at)), String(i.name), Number(i.quantity), ...sums(i.total, i.tax)]);
      }
      for (const r of await rows(sql`select o.number, ${local(sql`r.created_at`)} as at,
          r.total * ${rial} as total, r.tax * ${rial} as tax, r.shipping * ${rial} as shipping
          from refunds r join orders o on o.store_id = r.store_id and o.order_id = r.order_id
          where ${refunded} order by r.created_at, r.refund_id`)) {
        refunds.push([name, String(r.number), jalaliDate(String(r.at)), ...sums(r.total, r.tax, r.shipping)]);
      }
    }
    return [{ name: 'سفارش‌ها', rows: orders }, { name: 'اقلام', rows: items }, { name: 'مرجوعی‌ها', rows: refunds }];
  }

  /** For the file name, in the first store's calendar day. */
  async today(list: ReportStore[], query: ReportQuery, clock: Date): Promise<string> {
    const scope = await this.reports.scope(list, query, clock);
    return jalaliDate(isoDay(scope.stores[0]!.now.day)).replaceAll('/', '-');
  }
}
