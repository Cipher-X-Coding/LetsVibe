export type OrderStatus =
  | 'completed'
  | 'processing'
  | 'on-hold'
  | 'pending'
  | 'cancelled'
  | 'refunded';

export type Channel = 'وب‌سایت موبایل' | 'وب‌سایت دسکتاپ' | 'اپلیکیشن' | 'شبکه‌های اجتماعی';
export type PaymentMethod = 'درگاه آنلاین' | 'پرداخت در محل' | 'کیف پول';

export interface OrderItem {
  productId: number;
  name: string;
  category: string;
  qty: number;
  unitPrice: number; // تومان
  unitCost: number; // تومان — بهای تمام‌شده
}

export interface Order {
  id: string;
  wcId?: number;
  ts: number; // timestamp میلادی
  items: OrderItem[];
  subtotal: number;
  discount: number;
  shipping: number;
  total: number;
  status: OrderStatus;
  channel: Channel;
  payment: PaymentMethod;
  province: string;
  city: string;
  customerId: number;
  customerName: string;
  customerType: 'new' | 'returning';
  coupon?: string;
}

export interface Product {
  id: number;
  name: string;
  category: string;
  sku: string;
  price: number;
  cost: number;
  stock: number;
  rating: number; // 0..5
  reviews: number;
  brand: string;
}

export interface WcConfig {
  siteUrl: string;
  consumerKey: string;
  consumerSecret: string;
}

export interface DateRange {
  from: number;
  to: number;
  preset: 'today' | '7d' | '30d' | '90d' | '180d' | '365d' | 'custom';
}

export const STATUS_LABELS: Record<OrderStatus, string> = {
  completed: 'تکمیل‌شده',
  processing: 'در حال پردازش',
  'on-hold': 'در انتظار بررسی',
  pending: 'در انتظار پرداخت',
  cancelled: 'لغوشده',
  refunded: 'مرجوع/استرداد',
};

export const CHANNELS: Channel[] = [
  'وب‌سایت موبایل',
  'وب‌سایت دسکتاپ',
  'اپلیکیشن',
  'شبکه‌های اجتماعی',
];
