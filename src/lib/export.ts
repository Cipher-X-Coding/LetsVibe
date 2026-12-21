import type { Order, Product } from './types';
import { STATUS_LABELS } from './types';
import { faDate } from './jalali';
import { productRows, type Summary } from './analytics';

function download(filename: string, content: string, mime = 'text/csv;charset=utf-8') {
  const blob = new Blob(['\ufeff' + content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;

export function exportOrdersCsv(orders: Order[]) {
  const head = ['شماره سفارش', 'تاریخ', 'مشتری', 'استان', 'شهر', 'کانال', 'پرداخت', 'وضعیت', 'تعداد قلم', 'جمع اقلام', 'تخفیف', 'هزینه ارسال', 'مبلغ نهایی'];
  const rows = orders.map((o) =>
    [
      o.id, faDate(o.ts), o.customerName, o.province, o.city, o.channel, o.payment,
      STATUS_LABELS[o.status], o.items.reduce((s, i) => s + i.qty, 0),
      o.subtotal, o.discount, o.shipping, o.total,
    ].map(esc).join(','),
  );
  download(`orders-${new Date().toISOString().slice(0, 10)}.csv`, [head.map(esc).join(','), ...rows].join('\n'));
}

export function exportProductsCsv(orders: Order[], catalog: Product[]) {
  const rows = productRows(orders, catalog);
  const head = ['کالا', 'گروه کالا', 'برند', 'کد کالا', 'چند تا فروختیم', 'درآمد', 'سود', 'سود کالا (٪)', 'قیمت', 'در انبار'];
  const lines = rows.map((r) =>
    [r.product.name, r.product.category, r.product.brand, r.product.sku, r.qty, r.revenue, r.profit, r.marginRate.toFixed(1), r.product.price, r.product.stock]
      .map(esc).join(','),
  );
  download(`products-${new Date().toISOString().slice(0, 10)}.csv`, [head.map(esc).join(','), ...lines].join('\n'));
}

export function exportSummaryTxt(summary: Summary, from: number, to: number) {
  const text = [
    'خلاصه بازار — دفتر دخل‌وخرج',
    `بازه: ${faDate(from)} تا ${faDate(to)}`,
    '',
    `چقدر فروختیم: ${summary.revenue.toLocaleString('en')} تومان`,
    `تعداد سفارش: ${summary.orders}`,
    `میانگین مبلغ سفارش: ${Math.round(summary.aov).toLocaleString('en')} تومان`,
    `تخفیف اعطایی: ${summary.discount.toLocaleString('en')} تومان`,
    `مرجوعی: ${summary.refundedCount} سفارش (${summary.refundedAmount.toLocaleString('en')} تومان)`,
    `سود ناخالص برآوردی: ${summary.profit.toLocaleString('en')} تومان`,
    `مشتری یکتا: ${summary.uniqueCustomers}`,
    `نرخ خرید مجدد: ${summary.repeatRate.toFixed(1)}٪`,
  ].join('\n');
  download(`sales-report-${new Date().toISOString().slice(0, 10)}.txt`, text, 'text/plain;charset=utf-8');
}
