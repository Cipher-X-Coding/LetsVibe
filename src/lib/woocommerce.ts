import type { Order, WcConfig, OrderStatus, Channel, PaymentMethod } from './types';
import { PRODUCTS } from './data';

/**
 * لایه اتصال به WooCommerce REST API
 * مسیرها: /wp-json/wc/v3/orders و /wp-json/wc/v3/products
 * احراز هویت: Basic Auth با Consumer key / secret (دسترسی Read در ووکامرس بسازید)
 *
 * نکته مهم مرورگری: اگر سایت ووکامرس روی دامنه دیگری باشد، مرورگر به‌خاطر
 * CORS ممکن است درخواست را مسدود کند. در این حالت یا از افزونه/هدر CORS
 * استفاده کنید یا اتصال را سمت سرور (پروکسی) انجام دهید. خطا با پیام فارسی
 * مشخص نمایش داده می‌شود تا راهنما در صفحه «اتصال ووکامرس» دیده شود.
 */

const STATE_TO_PROVINCE: Record<string, string> = {
  THR: 'تهران', TEH: 'تهران', '01': 'تهران',
  KHRAZ: 'خراسان رضوی', KHR: 'خراسان رضوی',
  ESF: 'اصفهان', FRS: 'فارس', ALB: 'البرز', KRZ: 'خوزستان', KHO: 'خوزستان',
  EAZ: 'آذربایجان شرقی', MAZ: 'مازندران', QOM: 'قم', KER: 'کرمان', GIL: 'گیلان', YZD: 'یزد',
};

const STATUS_MAP: Record<string, OrderStatus> = {
  completed: 'completed',
  processing: 'processing',
  'on-hold': 'on-hold',
  pending: 'pending',
  cancelled: 'cancelled',
  refunded: 'refunded',
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = any;

function mapChannel(o: AnyObj): Channel {
  const meta = Array.isArray(o?.meta_data)
    ? o.meta_data.find((m: AnyObj) => ['_channel', 'channel', 'sales_channel'].includes(m?.key))
    : undefined;
  const v = String(meta?.value ?? '').toLowerCase();
  if (v.includes('app') || v.includes('اپ')) return 'اپلیکیشن';
  if (v.includes('social') || v.includes('instagram') || v.includes('اینستا')) return 'شبکه‌های اجتماعی';
  if (v.includes('desktop') || v.includes('دسکتاپ')) return 'وب‌سایت دسکتاپ';
  return 'وب‌سایت موبایل';
}

function mapPayment(o: AnyObj): PaymentMethod {
  const t = String(o?.payment_method_title ?? o?.payment_method ?? '').toLowerCase();
  if (t.includes('cod') || t.includes('محل') || t.includes('cash')) return 'پرداخت در محل';
  if (t.includes('wallet') || t.includes('کیف')) return 'کیف پول';
  return 'درگاه آنلاین';
}

export function mapWcOrder(o: AnyObj): Order {
  const items = (o?.line_items ?? []).map((li: AnyObj) => {
    const catalog = PRODUCTS.find((p) => p.id === Number(li?.product_id));
    return {
      productId: Number(li?.product_id ?? 0),
      name: String(li?.name ?? 'محصول'),
      category: catalog?.category ?? 'سایر',
      qty: Number(li?.quantity ?? 1),
      unitPrice: Number(li?.price ?? li?.total ?? 0),
      unitCost: catalog ? catalog.cost : Math.round(Number(li?.price ?? 0) * 0.65),
    };
  });
  const billing = o?.billing ?? {};
  const fullName = [billing.first_name, billing.last_name].filter(Boolean).join(' ').trim() || 'مشتری';
  return {
    id: `WC-${o?.id ?? ''}`,
    wcId: Number(o?.id ?? 0) || undefined,
    ts: new Date(o?.date_created_gmt ?? o?.date_created ?? Date.now()).getTime(),
    items,
    subtotal: items.reduce((s: number, it: { unitPrice: number; qty: number }) => s + it.unitPrice * it.qty, 0),
    discount: Number(o?.discount_total ?? 0),
    shipping: Number(o?.shipping_total ?? 0),
    total: Number(o?.total ?? 0),
    status: STATUS_MAP[String(o?.status ?? 'pending')] ?? 'pending',
    channel: mapChannel(o),
    payment: mapPayment(o),
    province: STATE_TO_PROVINCE[String(billing.state ?? '').toUpperCase()] ?? (billing.state ? String(billing.state) : 'نامشخص'),
    city: String(billing.city ?? '—'),
    customerId: Number(o?.customer_id ?? 0),
    customerName: fullName,
    customerType: Number(o?.customer_id ?? 0) > 0 ? 'returning' : 'new',
    coupon: (o?.coupon_lines ?? [])[0]?.code,
  };
}

async function wcFetch(cfg: WcConfig, path: string): Promise<unknown> {
  const base = cfg.siteUrl.replace(/\/+$/, '');
  const url = `${base}/wp-json/wc/v3/${path}`;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (cfg.consumerKey && cfg.consumerSecret) {
    headers.Authorization = `Basic ${btoa(`${cfg.consumerKey}:${cfg.consumerSecret}`)}`;
  }
  let res: Response;
  try {
    res = await fetch(url, { headers });
  } catch {
    throw new Error(
      'اتصال شبکه برقرار نشد. محتمل‌ترین علت، مسدودشدن درخواست توسط CORS مرورگر است. اگر روی دامنه دیگری هستید، روی سایت ووکامرس هدر CORS فعال کنید یا کلیدها را از طریق پروکسی سرور استفاده کنید. راهنمای قدم‌به‌قدم در همین صفحه هست.',
    );
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error('کلیدهای API معتبر نیستند (خطای 401/403). دسترسی Read برای کلید مصرف‌کننده را بررسی کنید.');
  }
  if (!res.ok) throw new Error(`ووکامرس پاسخ خطا داد (HTTP ${res.status}). آدرس سایت و مسیر REST API را بررسی کنید.`);
  return res.json();
}

export async function testWcConnection(cfg: WcConfig): Promise<{ ok: boolean; message: string }> {
  try {
    await wcFetch(cfg, 'orders?per_page=1');
    return { ok: true, message: 'اتصال به ووکامرس برقرار شد و API پاسخ داد.' };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'خطای ناشناخته در اتصال' };
  }
}

export async function fetchWcOrders(
  cfg: WcConfig,
  opts: { after?: string; before?: string; onProgress?: (loaded: number) => void; maxPages?: number } = {},
): Promise<Order[]> {
  const perPage = 100;
  const maxPages = opts.maxPages ?? 50;
  const out: Order[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const params = new URLSearchParams({ per_page: String(perPage), page: String(page) });
    if (opts.after) params.set('after', opts.after);
    if (opts.before) params.set('before', opts.before);
    const data = (await wcFetch(cfg, `orders?${params.toString()}`)) as AnyObj[];
    if (!Array.isArray(data) || data.length === 0) break;
    out.push(...data.map(mapWcOrder));
    opts.onProgress?.(out.length);
    if (data.length < perPage) break;
  }
  return out.sort((a, b) => a.ts - b.ts);
}
