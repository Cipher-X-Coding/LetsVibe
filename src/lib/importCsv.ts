import type { Order, OrderStatus, Channel, PaymentMethod } from './types';
import { jalaliToTs, J_MONTHS } from './jalali';

const toEnDigits = (s: string) =>
  s.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

function parseNum(s: string): number {
  const cleaned = toEnDigits(s).replace(/[,٬\sتومانریال]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function parseDate(s: string): number {
  const raw = toEnDigits(s).trim();
  // ۱۴۰۵/۰۹/۳۰ یا 1405-09-30 (شمسی، چون سال > ۱۳۰۰)
  const m = raw.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (m) {
    const y = Number(m[1]);
    if (y > 1300) return jalaliToTs(y, Number(m[2]), Number(m[3]));
    const t = Date.parse(raw);
    if (!Number.isNaN(t)) return t;
  }
  // «۳۰ آذر ۱۴۰۵»
  const fa = s.match(/(\d{1,2})\s+(\S+)\s+(\d{4})/);
  if (fa) {
    const monthIdx = J_MONTHS.findIndex((mn) => mn === fa[2]);
    const day = Number(toEnDigits(fa[1]));
    const year = Number(toEnDigits(fa[3]));
    if (monthIdx >= 0 && year > 1300) return jalaliToTs(year, monthIdx + 1, day);
  }
  const t = Date.parse(raw.replace('/', '-'));
  return Number.isNaN(t) ? Date.now() : t;
}

const STATUS_FA: [string, OrderStatus][] = [
  ['تکمیل', 'completed'], ['پردازش', 'processing'], ['بررسی', 'on-hold'],
  ['انتظار پرداخت', 'pending'], ['در انتظار پرداخت', 'pending'],
  ['لغو', 'cancelled'], ['مرجوع', 'refunded'], ['استرداد', 'refunded'],
  ['completed', 'completed'], ['processing', 'processing'], ['on-hold', 'on-hold'],
  ['pending', 'pending'], ['cancelled', 'cancelled'], ['refunded', 'refunded'],
];

function parseStatus(s: string): OrderStatus {
  const low = s.trim().toLowerCase();
  for (const [k, v] of STATUS_FA) if (low.includes(k.toLowerCase())) return v;
  return 'completed';
}

function splitLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { if (inQ && line[i + 1] === '"') { cur += '"'; i++; } else inQ = !inQ; continue; }
    if (ch === delim && !inQ) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

export function parseOrdersCsv(text: string): { orders: Order[]; skipped: number } {
  const lines = text.replace(/^\ufeff/, '').split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return { orders: [], skipped: 0 };
  const delim = lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
  const head = splitLine(lines[0], delim).map((h) => h.replace(/^"|"$/g, '').trim().toLowerCase());
  const find = (...keys: string[]) => head.findIndex((h) => keys.some((k) => h.includes(k)));
  const col = {
    id: find('شماره', 'سفارش', 'order', 'id'),
    date: find('تاریخ', 'date', 'زمان'),
    customer: find('مشتری', 'customer', 'خریدار', 'نام'),
    province: find('استان', 'province', 'state'),
    city: find('شهر', 'city'),
    product: find('محصول', 'product', 'کالا', 'قلم'),
    category: find('دسته', 'category'),
    qty: find('تعداد', 'qty', 'quantity'),
    price: find('قیمت واحد', 'unit'),
    total: find('مبلغ نهایی', 'مبلغ', 'total', 'amount', 'جمع'),
    discount: find('تخفیف', 'discount'),
    shipping: find('ارسال', 'shipping'),
    status: find('وضعیت', 'status'),
    channel: find('کانال', 'channel'),
    payment: find('پرداخت', 'payment'),
  };
  if (col.total === -1 && col.price === -1) {
    throw new Error('ستون مبلغ در فایل پیدا نشد. حداقل ستون‌های «محصول»، «مبلغ» و «تاریخ» لازم است (فایل نمونه را دانلود کنید).');
  }

  const orders: Order[] = [];
  let skipped = 0;
  const custCount = new Map<string, number>();

  lines.slice(1).forEach((line, idx) => {
    const cells = splitLine(line, delim);
    const get = (i: number) => (i >= 0 && cells[i] !== undefined ? cells[i] : '');
    const total = col.total >= 0 ? parseNum(get(col.total)) : 0;
    const qty = Math.max(1, Math.round(parseNum(get(col.qty))) || 1);
    const unitPrice = col.price >= 0 ? parseNum(get(col.price)) : total > 0 ? Math.round(total / qty) : 0;
    if (!total && !unitPrice) { skipped++; return; }

    const customerName = get(col.customer) || 'مشتری';
    const seen = (custCount.get(customerName) ?? 0) + 1;
    custCount.set(customerName, seen);

    const channelRaw = get(col.channel);
    const channel: Channel = channelRaw.includes('اپ') ? 'اپلیکیشن'
      : channelRaw.includes('اجتماعی') || channelRaw.includes('اینستا') ? 'شبکه‌های اجتماعی'
      : channelRaw.includes('دسکتاپ') ? 'وب‌سایت دسکتاپ' : 'وب‌سایت موبایل';
    const payRaw = get(col.payment);
    const payment: PaymentMethod = payRaw.includes('محل') ? 'پرداخت در محل' : payRaw.includes('کیف') ? 'کیف پول' : 'درگاه آنلاین';
    const discount = col.discount >= 0 ? parseNum(get(col.discount)) : 0;
    const shipping = col.shipping >= 0 ? parseNum(get(col.shipping)) : 0;
    const finalTotal = total || unitPrice * qty - discount + shipping;

    orders.push({
      id: get(col.id) || `CSV-${idx + 1}`,
      ts: col.date >= 0 ? parseDate(get(col.date)) : Date.now(),
      items: [{
        productId: 0,
        name: get(col.product) || 'محصول',
        category: get(col.category) || 'سایر',
        qty,
        unitPrice: unitPrice || Math.round(finalTotal / qty),
        unitCost: Math.round((unitPrice || finalTotal / qty) * 0.68),
      }],
      subtotal: unitPrice ? unitPrice * qty : finalTotal + discount - shipping,
      discount, shipping,
      total: finalTotal,
      status: col.status >= 0 ? parseStatus(get(col.status)) : 'completed',
      channel, payment,
      province: get(col.province) || 'نامشخص',
      city: get(col.city) || '—',
      customerId: Math.abs([...customerName].reduce((s, ch) => s + ch.charCodeAt(0) * 31, 7)),
      customerName,
      customerType: seen > 1 ? 'returning' : 'new',
    });
  });

  return { orders: orders.sort((a, b) => a.ts - b.ts), skipped };
}

export function buildSampleCsv(): string {
  const head = ['شماره سفارش', 'تاریخ', 'مشتری', 'استان', 'شهر', 'محصول', 'دسته‌بندی', 'تعداد', 'قیمت واحد', 'تخفیف', 'هزینه ارسال', 'مبلغ نهایی', 'کانال', 'پرداخت', 'وضعیت'];
  const rows = [
    ['LV-10501', '1405/09/28', 'مریم محمدی', 'تهران', 'تهران', 'هدفون بی‌سیم انکر Soundcore', 'موبایل و دیجیتال', '1', '2890000', '0', '69000', '2959000', 'وب‌سایت موبایل', 'درگاه آنلاین', 'تکمیل‌شده'],
    ['LV-10502', '1405/09/29', 'رضا کریمی', 'اصفهان', 'اصفهان', 'کفش رانینگ مردانه نایکی مدل ایرزوم', 'پوشاک و کفش', '1', '4780000', '478000', '0', '4302000', 'اپلیکیشن', 'درگاه آنلاین', 'تکمیل‌شده'],
    ['LV-10503', '1405/09/30', 'سارا حسینی', 'خراسان رضوی', 'مشهد', 'سرم ویتامین C صورت', 'زیبایی و سلامت', '2', '485000', '0', '49000', '1019000', 'شبکه‌های اجتماعی', 'پرداخت در محل', 'در حال پردازش'],
  ];
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  return [head.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
}
