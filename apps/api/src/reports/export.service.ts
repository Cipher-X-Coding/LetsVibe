import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DB, type Db } from '../db/db.js';
import { BreakdownService, DIMENSIONS, type Dimension } from './breakdown.service.js';
import type { Table, Value } from './files.js';
import { dayNumber, isoDay, toJalali } from './jalali.js';
import { redactBreakdown, redactReport } from './redact.js';
import { ReportService, type ReportQuery, type ReportStore } from './report.service.js';

export interface Viewer { owner: boolean; sections: readonly string[]; hideAmounts: boolean }

const METRICS = {
  netSales: 'فروش خالص کالا', total: 'کل مبلغ دریافتی', orders: 'تعداد سفارش', averageOrder: 'میانگین سبد',
  items: 'تعداد اقلام', discount: 'تخفیف', refunds: 'مرجوعی', tax: 'مالیات', shipping: 'هزینهٔ ارسال',
} as const;
const NAMES: Record<Dimension, string> = {
  product: 'محصول', attribute: 'رنگ و سایز', category: 'دسته', province: 'استان', city: 'شهر', payment: 'درگاه پرداخت', shipping: 'روش ارسال', coupon: 'کوپن',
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

@Injectable()
export class ExportService {
  /** Order lists are built one at a time, so several large ones cannot exhaust a small server's memory. */
  private queue: Promise<unknown> = Promise.resolve();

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
        const quantity = by === 'product' || by === 'attribute' || by === 'category' ? 'تعداد' : 'سفارش';
        const amount = by === 'payment' || by === 'shipping' ? 'مبلغ دریافتی' : by === 'coupon' ? 'مبلغ تخفیف' : 'فروش خالص';
        const pieces = by === 'payment';
        // Rows with rows under them take a second name column, so a column is never added up twice by mistake.
        const nested = by === 'product' || shown.rows.some((r) => r.children);
        const names = by === 'product' ? ['محصول', 'تنوع'] : by === 'attribute' ? ['ویژگی', 'مقدار'] : nested ? ['دسته یا درگاه', 'درگاه'] : [NAMES[by]];
        const row = (r: (typeof shown.rows)[number], parent: string): Value[] => [
          ...(nested ? [parent || r.name, parent ? r.name : ''] : [r.name]),
          ...(amounts ? [r.amount] : []), r.quantity, r.previousQuantity,
          ...(amounts ? [r.previousAmount, r.share] : []),
          ...(pieces ? [r.items!] : []),
          ...(r.groups ?? []),
        ];
        tables.push({ name: NAMES[by], rows: [
          [
            ...names,
            ...(amounts ? [`${amount} (${money})`] : []), quantity, `${quantity} در دورهٔ مقایسه`,
            ...(amounts ? [`${amount} در دورهٔ مقایسه`, 'سهم (٪)'] : []),
            ...(pieces ? ['تعداد کالا'] : []),
            ...shown.groups.map((g) => `تعداد ${g}`),
          ],
          // A product or a gateway group gets its own total row, followed by the rows under it.
          ...shown.rows.flatMap((r) => [row(r, ''), ...(r.children ?? []).map((c) => row(c, r.name))]),
        ] });
      }
    }
    return tables;
  }

  /**
   * The sales behind the report: the same orders, the refunds dated in the period, and the sold lines.
   * Customer details are only ever written for the owner.
   * A store's history can be hundreds of thousands of rows, so `write` receives them as they are read.
   */
  async orders(
    list: ReportStore[], query: ReportQuery, viewer: Viewer, clock: Date, unitOfAll: 'IRT' | 'IRR' | undefined,
    write: (tables: Table[]) => Promise<Buffer>,
  ): Promise<Buffer> {
    const scope = await this.reports.scope(list, query, clock, unitOfAll);
    const money = UNITS[scope.shown] ?? scope.shown;
    const amounts = !viewer.hideAmounts;
    const value = (v: unknown) => Math.round((Number(v) / scope.factor) * 100) / 100;
    const priced = (...titles: string[]) => (amounts ? titles.map((t) => `${t} (${money})`) : []);
    const sums = (...values: unknown[]) => (amounts ? values.map(value) : []);
    const customer = viewer.owner ? ['نام مشتری', 'موبایل', 'ایمیل', 'نشانی'] : [];

    // One snapshot, so the three sheets agree even while a sync is running.
    const build = () => this.db.transaction(async (tx) => {
      const rows = async function* (statement: SQL) {
        await tx.execute(sql`declare export_rows no scroll cursor for ${statement}`);
        for (;;) {
          const batch = (await tx.execute<Record<string, unknown>>(sql`fetch 2000 from export_rows`)).rows;
          yield* batch;
          if (batch.length < 2000) break;
        }
        await tx.execute(sql`close export_rows`);
      };
      const stores = scope.stores.map((s) => ({
        ...this.reports.counted(s.store, s.tz, s.range, scope.currency),
        name: s.store.name ?? '',
        local: (time: SQL) => sql`to_char(${time} at time zone ${s.tz}, 'YYYY-MM-DD HH24:MI')`,
      }));

      async function* orders(): AsyncGenerator<Value[]> {
        yield [
          'فروشگاه', 'شمارهٔ سفارش', 'تاریخ', 'ساعت', 'وضعیت', ...priced('مبلغ کل', 'مالیات', 'هزینهٔ ارسال', 'تخفیف'),
          'تعداد اقلام', 'درگاه پرداخت', 'روش ارسال', 'استان', 'شهر', ...customer,
        ];
        for (const { name, rial, saleTime, sold, local } of stores) {
          for await (const o of rows(sql`select o.number, ${local(saleTime)} as at, o.status,
              o.total * ${rial} as total, o.total_tax * ${rial} as tax, o.shipping_total * ${rial} as shipping,
              o.discount_total * ${rial} as discount, o.payment_method as payment, o.shipping_method as method,
              o.province, o.city, o.customer,
              (select coalesce(sum(i.quantity), 0) from order_items i where i.store_id = o.store_id and i.order_id = o.order_id) as items
              from orders o where ${sold} order by ${saleTime}, o.order_id`)) {
            const at = String(o.at);
            const c = (o.customer ?? {}) as Record<string, string>;
            yield [
              name, String(o.number), jalaliDate(at), at.slice(11), STATUSES[String(o.status)] ?? String(o.status),
              ...sums(o.total, o.tax, o.shipping, o.discount), Number(o.items), String(o.payment), String(o.method),
              String(o.province), String(o.city), ...(viewer.owner ? [c.name ?? '', c.mobile ?? '', c.email ?? '', c.address ?? ''] : []),
            ];
          }
        }
      }
      async function* items(): AsyncGenerator<Value[]> {
        yield ['فروشگاه', 'شمارهٔ سفارش', 'تاریخ', 'کالا', 'تعداد', ...priced('مبلغ', 'مالیات')];
        for (const { name, rial, saleTime, sold, local } of stores) {
          for await (const i of rows(sql`select o.number, ${local(saleTime)} as at, i.name, i.quantity,
              i.total * ${rial} as total, i.tax * ${rial} as tax
              from orders o join order_items i on i.store_id = o.store_id and i.order_id = o.order_id
              where ${sold} order by ${saleTime}, o.order_id, i.item_id`)) {
            yield [name, String(i.number), jalaliDate(String(i.at)), String(i.name), Number(i.quantity), ...sums(i.total, i.tax)];
          }
        }
      }
      async function* refunds(): AsyncGenerator<Value[]> {
        yield ['فروشگاه', 'شمارهٔ سفارش', 'تاریخ مرجوعی', ...priced('مبلغ', 'مالیات', 'هزینهٔ ارسال')];
        for (const { name, rial, refunded, local } of stores) {
          for await (const r of rows(sql`select o.number, ${local(sql`r.created_at`)} as at,
              r.total * ${rial} as total, r.tax * ${rial} as tax, r.shipping * ${rial} as shipping
              from refunds r join orders o on o.store_id = r.store_id and o.order_id = r.order_id
              where ${refunded} order by r.created_at, r.refund_id`)) {
            yield [name, String(r.number), jalaliDate(String(r.at)), ...sums(r.total, r.tax, r.shipping)];
          }
        }
      }
      return write([{ name: 'سفارش‌ها', rows: orders() }, { name: 'اقلام', rows: items() }, { name: 'مرجوعی‌ها', rows: refunds() }]);
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
    const file = this.queue.then(build);
    this.queue = file.catch(() => {});
    return file;
  }

  /** For the file name, in the first store's calendar day. */
  async today(list: ReportStore[], query: ReportQuery, clock: Date): Promise<string> {
    const scope = await this.reports.scope(list, query, clock);
    return jalaliDate(isoDay(scope.stores[0]!.now.day)).replaceAll('/', '-');
  }
}
