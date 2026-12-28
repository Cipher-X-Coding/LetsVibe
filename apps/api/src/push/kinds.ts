/** What a phone can be told of. Shared with the web app. */
export const PUSH_KINDS = {
  silent: 'سایت وصل نیست و داده نمی‌رسد',
  gateway: 'پرداخت‌های یک درگاه زیاد ناموفق می‌شود',
  out: 'کالای پرفروش تمام شده است',
  quiet: 'فروش خیلی کمتر از معمول است',
  delayed: 'سفارش پرداخت‌شده معطل مانده است',
  cheque: 'سررسید چک فردا یا امروز است',
  goal: 'به هدف ماهانهٔ فروش یا تعداد کالا رسیدید',
  purchase: 'سفارش تازهٔ پرداخت‌شده ثبت شد',
} as const;
export type PushKind = keyof typeof PUSH_KINDS;
