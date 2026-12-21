import type { Order, Product, Channel, OrderStatus, PaymentMethod } from './types';

// ---------- مولد اعداد تصادفی با بذر ثابت (دیتای نمایشی همیشه یکسان) ----------
function mulberry32(seed: number) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rndState = mulberry32(14050430);
const rnd = () => rndState();
const pick = <T,>(arr: T[]) => arr[Math.floor(rnd() * arr.length)];
function weighted<T>(pairs: [T, number][]): T {
  const total = pairs.reduce((s, [, w]) => s + w, 0);
  let r = rnd() * total;
  for (const [v, w] of pairs) { r -= w; if (r <= 0) return v; }
  return pairs[pairs.length - 1][0];
}

// ---------- کاتالوگ محصولات ----------
type Seed = [string, string, string, number, number, number]; // نام، دسته، برند، قیمت، موجودی، امتیاز
const SEED_PRODUCTS: Seed[] = [
  ['گوشی موبایل سامسونگ گلکسی A35', 'موبایل و دیجیتال', 'سامسونگ', 21_890_000, 48, 4.3],
  ['گوشی موبایل شیائومی ردمی نوت ۱۳', 'موبایل و دیجیتال', 'شیائومی', 13_479_000, 120, 4.1],
  ['آیفون ۱۳ — ۱۲۸ گیگ', 'موبایل و دیجیتال', 'اپل', 51_990_000, 17, 4.7],
  ['لپ‌تاپ لنوو IdeaPad Slim 3', 'موبایل و دیجیتال', 'لنوو', 38_649_000, 23, 4.4],
  ['لپ‌تاپ ایسوس Vivobook 15', 'موبایل و دیجیتال', 'ایسوس', 44_289_000, 11, 4.5],
  ['هدفون بی‌سیم انکر Soundcore', 'موبایل و دیجیتال', 'انکر', 2_849_000, 214, 4.4],
  ['ساعت هوشمند شیائومی بند ۹', 'موبایل و دیجیتال', 'شیائومی', 1_749_000, 340, 4.2],
  ['پاوربانک ۲۰۰۰۰ شیائومی', 'موبایل و دیجیتال', 'شیائومی', 1_429_000, 96, 4.3],
  ['کفش رانینگ مردانه نایکی مدل ایرزوم', 'پوشاک و کفش', 'نایکی', 4_799_000, 64, 4.5],
  ['کفش روزمره زنانه اسکچرز', 'پوشاک و کفش', 'اسکچرز', 3_189_000, 88, 4.2],
  ['هودی دورس زنانه مانتوتی', 'پوشاک و کفش', 'مانتوتی', 1_279_000, 152, 4.1],
  ['شلوار جین مام‌استایل زنانه', 'پوشاک و کفش', 'جین‌وب', 1_149_000, 203, 4.0],
  ['کاپشن مردانه ضدآب', 'پوشاک و کفش', 'کلمبیا', 3_979_000, 37, 4.4],
  ['تی‌شرت بیسیک نخی بسته ۳ عددی', 'پوشاک و کفش', 'تی‌تک', 689_000, 520, 3.9],
  ['اسپرسوساز دلونگی مدل ماگنیفیکا', 'خانه و آشپزخانه', 'دلونگی', 57_900_000, 9, 4.8],
  ['هواپز فیلیپس XL', 'خانه و آشپزخانه', 'فیلیپس', 8_979_000, 41, 4.6],
  ['جاروبرقی رباتیک شیائومی', 'خانه و آشپزخانه', 'شیائومی', 19_849_000, 26, 4.5],
  ['سرویس چاقوی آشپزخانه ۶ پارچه', 'خانه و آشپزخانه', 'ترمونتینا', 2_329_000, 77, 4.3],
  ['قابلمه چدن گرانیتی سایز ۲۸', 'خانه و آشپزخانه', 'زولینگ', 3_149_000, 58, 4.2],
  ['ماشین لباسشویی اسنوا ۸ کیلو', 'خانه و آشپزخانه', 'اسنوا', 34_479_000, 14, 4.3],
  ['سرم ویتامین C صورت', 'زیبایی و سلامت', 'لافارر', 479_000, 430, 4.1],
  ['کرم آبرسان هیالورونیک اسید', 'زیبایی و سلامت', 'نوتروژینا', 619_000, 288, 4.4],
  ['عطر ادکلن مردانه آمواج', 'زیبایی و سلامت', 'آمواج', 7_689_000, 31, 4.7],
  ['ماسک مو کراتینه آرگان', 'زیبایی و سلامت', 'اوریفلیم', 549_000, 365, 4.0],
  ['رمان «ملت عشق»', 'کتاب و سرگرمی', 'نشر ققنوس', 319_000, 240, 4.6],
  ['کتاب «عادت‌های اتمی»', 'کتاب و سرگرمی', 'نشر میلکان', 289_000, 412, 4.8],
  ['پازل ۱۰۰۰ قطعه‌ای تهران قدیم', 'کتاب و سرگرمی', 'بازیمن', 779_000, 66, 4.2],
  ['دوچرخه کوهستان ویوا سایز ۲۶', 'ورزش و سفر', 'ویوا', 14_890_000, 12, 4.1],
  ['تشک بادی کمپینگ تک‌نفره', 'ورزش و سفر', 'کچوا', 2_149_000, 84, 4.0],
  ['کوله‌پشتی کوهنوردی ۴۰ لیتری', 'ورزش و سفر', 'دیوتر', 3_479_000, 49, 4.5],
  ['ست دمبل خانگی ۱۰ کیلویی', 'ورزش و سفر', 'پاورجیم', 1_979_000, 73, 4.3],
];

export const PRODUCTS: Product[] = SEED_PRODUCTS.map(([name, category, brand, price, stock, rating], i) => ({
  id: i + 1,
  name,
  category,
  brand,
  price,
  cost: Math.round(price * (0.60 + rnd() * 0.16)),
  stock,
  rating,
  reviews: Math.round(20 + rnd() * 900),
  sku: `LV-${1000 + i * 7}`,
}));

export const CATEGORIES = [...new Set(PRODUCTS.map((p) => p.category))];

// محبوبیت نسبی هر محصول (برای وزن‌دهی انتخاب در سفارش)
const POPULARITY = PRODUCTS.map((p) =>
  p.category === 'موبایل و دیجیتال' ? 3 : p.category === 'پوشاک و کفش' ? 2.2 : p.category === 'زیبایی و سلامت' ? 1.8 : 1,
);

const PROVINCES: [string, string[], number][] = [
  ['تهران', ['تهران', 'شهریار', 'ورامین', 'رباط‌کریم'], 28],
  ['خراسان رضوی', ['مشهد', 'نیشابور', 'سبزوار'], 10],
  ['اصفهان', ['اصفهان', 'کاشان', 'شاهین‌شهر'], 9],
  ['فارس', ['شیراز', 'مرودشت', 'فسا'], 7],
  ['البرز', ['کرج', 'فردیس', 'هشتگرد'], 6],
  ['خوزستان', ['اهواز', 'دزفول', 'آبادان'], 5],
  ['آذربایجان شرقی', ['تبریز', 'مراغه', 'مرند'], 5],
  ['مازندران', ['ساری', 'بابل', 'آمل'], 4],
  ['قم', ['قم'], 4],
  ['کرمان', ['کرمان', 'رفسنجان', 'سیرجان'], 3],
  ['گیلان', ['رشت', 'لاهیجان', 'انزلی'], 3],
  ['یزد', ['یزد', 'میبد', 'اردکان'], 3],
  ['سایر استان‌ها', ['همدان', 'زنجان', 'کردستان', 'گلستان', 'هرمزگان', 'سیستان'], 13],
];

const FIRST = ['رضا', 'مریم', 'علی', 'زهرا', 'محمد', 'فاطمه', 'امیر', 'سارا', 'حسین', 'نگار', 'مهدی', 'الهام', 'کیمیا', 'پارسا', 'نیلوفر', 'آرش', 'شقایق', 'داوود', 'ترانه', 'سبحان', 'رویا', 'کیان', 'مونا', 'بهنام'];
const LAST = ['محمدی', 'احمدی', 'رضایی', 'حسینی', 'کریمی', 'صادقی', 'موسوی', 'حیدری', 'مرادی', 'عزیزی', 'قاسمی', 'رحیمی', 'جعفری', 'ناصری', 'هاشمی', 'کاظمی', 'شریفی', 'اکبری', 'نجفی', 'عباسی'];

const COUPONS = [undefined, undefined, undefined, undefined, 'YALDA10', 'WELCOME5', 'FEST20', 'PAYDAY7'];

function pickHour(): number {
  // اوج خرید: ۱۰ تا ۱۲ و ۱۹ تا ۲۲
  return weighted<number>([
    [0, 1], [1, 0.5], [2, 0.3], [8, 2], [9, 4], [10, 7], [11, 8], [12, 6],
    [16, 4], [17, 5], [18, 7], [19, 10], [20, 11], [21, 10], [22, 7], [23, 3],
  ]);
}

interface Campaign { name: string; from: number; to: number; boost: number }
function campaignBoost(ts: number): number {
  const d = new Date(ts);
  const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  const campaigns: Campaign[] = [
    { name: 'یلدا', from: Date.UTC(2026, 11, 18), to: Date.UTC(2026, 11, 22), boost: 1.9 },
    { name: 'بلک‌فرایدی', from: Date.UTC(2026, 10, 26), to: Date.UTC(2026, 10, 30), boost: 2.1 },
    { name: 'مهر', from: Date.UTC(2026, 8, 21), to: Date.UTC(2026, 8, 28), boost: 1.4 },
    { name: 'نوروز', from: Date.UTC(2026, 2, 14), to: Date.UTC(2026, 2, 20), boost: 1.8 },
  ];
  void key;
  for (const c of campaigns) if (ts >= c.from && ts <= c.to) return c.boost;
  return 1;
}


// جفت‌کالاهای همراه واقعی (برای سبد خرید باورپذیر): ایندکس محصول در کاتالوگ
const AFFINITY_PAIRS: [number, number][] = [
  [0, 5], [0, 7], [1, 6], [1, 7], [2, 5], [2, 6], [3, 29], [4, 29], [5, 6],
  [8, 13], [9, 13], [10, 11], [10, 12], [14, 15], [15, 18], [17, 18],
  [20, 21], [21, 23], [20, 22], [24, 25], [24, 26], [27, 28], [27, 29], [28, 29],
];
const AFFINITY = new Map<number, number>();
for (const [a, b] of AFFINITY_PAIRS) { AFFINITY.set(a, b); AFFINITY.set(b, a); }

export const DEMO_YEARS = 365;

export interface DemoOpts { seed?: number; scale?: number }

export function generateDemoOrders(now: number = Date.now(), opts?: DemoOpts): Order[] {
  rndState = mulberry32(opts?.seed ?? 14050430);
  const scale = opts?.scale ?? 1;
  const orders: Order[] = [];
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const customers = new Map<number, { name: string; count: number }>();
  const customerIds: number[] = [];
  let nextCustomerId = 1;
  let seq = 10400;

  for (let dayIdx = DEMO_YEARS; dayIdx >= 0; dayIdx--) {
    const day = new Date(start.getTime() - dayIdx * 86400000);
    const ageRatio = 1 - dayIdx / DEMO_YEARS; // رشد کسب‌وکار در طول سال
    const dow = day.getDay(); // ۵=پنجشنبه ۶=جمعه
    const dowFactor = dow === 5 ? 1.25 : dow === 6 ? 0.85 : dow === 3 ? 1.08 : 1;
    const monthFactor = 1 + 0.18 * Math.sin(dayIdx / 29); // موج ماهانه (حقوق‌ها)
    const boost = campaignBoost(day.getTime());
    const base = (14 + ageRatio * 16) * dowFactor * monthFactor * boost * scale;
    const count = Math.max(2, Math.round(base * (0.7 + rnd() * 0.7)));

    for (let i = 0; i < count; i++) {
      seq++;
      const ts = day.getTime() + pickHour() * 3600000 + Math.floor(rnd() * 3600000);
      if (ts > now) continue;

      const channel = weighted<Channel>([
        ['وب‌سایت موبایل', 46],
        ['وب‌سایت دسکتاپ', 27],
        ['اپلیکیشن', 19],
        ['شبکه‌های اجتماعی', 8],
      ]);
      const payment: PaymentMethod =
        channel === 'شبکه‌های اجتماعی'
          ? weighted<PaymentMethod>([['درگاه آنلاین', 40], ['پرداخت در محل', 45], ['کیف پول', 15]])
          : weighted<PaymentMethod>([['درگاه آنلاین', 74], ['پرداخت در محل', 16], ['کیف پول', 10]]);

      const itemCount = rnd() < 0.55 ? 1 : rnd() < 0.72 ? 2 : 3;
      const items: Order['items'] = [];
      const used = new Set<number>();
      let firstPid = -1;
      for (let k = 0; k < itemCount; k++) {
        let pid: number;
        const partner = firstPid >= 0 ? AFFINITY.get(firstPid) : undefined;
        if (k > 0 && partner !== undefined && !used.has(partner) && rnd() < 0.5) {
          pid = partner; // خرید همراه واقعی: مشتری کالای مکمل را هم برداشته
        } else {
          pid = weighted(PRODUCTS.map((_, idx) => [idx, POPULARITY[idx]] as [number, number]));
          let guard = 0;
          while (used.has(pid) && guard++ < 8) pid = Math.floor(rnd() * PRODUCTS.length);
        }
        if (k === 0) firstPid = pid;
        used.add(pid);
        const p = PRODUCTS[pid];
        const qty = p.price > 10_000_000 ? 1 : weighted<number>([[1, 72], [2, 20], [3, 8]]);
        const jitter = 0.92 + rnd() * 0.16;
        items.push({
          productId: p.id,
          name: p.name,
          category: p.category,
          qty,
          unitPrice: Math.round(p.price * jitter),
          unitCost: p.cost,
        });
      }

      const subtotal = items.reduce((s, it) => s + it.unitPrice * it.qty, 0);
      const coupon = pick(COUPONS);
      const discount = coupon ? Math.round(subtotal * (coupon.includes('20') ? 0.2 : coupon.includes('10') ? 0.1 : 0.05)) : 0;
      const shipping = subtotal - discount > 5_000_000 ? 0 : pick([49000, 69000, 89000, 0]);
      const total = subtotal - discount + shipping;

      const status = weighted<OrderStatus>([
        ['completed', 77], ['processing', 9], ['pending', 4], ['on-hold', 3], ['cancelled', 4], ['refunded', 3],
      ]);

      const [province, cities] = weighted(PROVINCES.map(([n, c, w]) => [[n, c] as [string, string[]], w] as [unknown, number])) as unknown as [string, string[]];
      const city = pick(cities);

      // مدل واقع‌نما: سهم مشتری جدید در شروع سال ~۶۲٪ و در انتها ~۴۷٪؛ بقیه از مشتریان قبلی (با سوگیری به پرخریدها)
      const newProb = 0.62 - ageRatio * 0.15;
      let customerId: number;
      if (customerIds.length === 0 || rnd() < newProb) {
        customerId = nextCustomerId++;
        customerIds.push(customerId);
      } else {
        const idx = Math.floor(Math.pow(rnd(), 1.4) * customerIds.length);
        customerId = customerIds[Math.min(idx, customerIds.length - 1)];
      }
      let cust = customers.get(customerId);
      if (!cust) {
        cust = { name: `${pick(FIRST)} ${pick(LAST)}`, count: 0 };
        customers.set(customerId, cust);
      }
      const customerType = cust.count === 0 ? 'new' : 'returning';
      cust.count++;

      orders.push({
        id: `LV-${seq}`,
        ts,
        items,
        subtotal,
        discount,
        shipping,
        total,
        status,
        channel,
        payment,
        province,
        city,
        customerId,
        customerName: cust.name,
        customerType,
        coupon: status !== 'cancelled' ? coupon : undefined,
      });
    }
  }
  return orders.sort((a, b) => a.ts - b.ts);
}

export const isCountedRevenue = (o: Order) => o.status === 'completed' || o.status === 'processing';
