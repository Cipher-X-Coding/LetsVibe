/** Where an order's buyer came from, as WooCommerce's order attribution tells it. Shared with the web app. */
export interface OrderSource { type: string; name: string; medium: string; campaign: string }

/** The channels advertising can be bought on; their keys are what an ad expense is filed under. */
export const AD_CHANNELS = {
  instagram: 'اینستاگرام', google: 'گوگل', telegram: 'تلگرام', torob: 'ترب', emalls: 'ایمالز', yektanet: 'یکتانت', sms: 'پیامک',
} as const;
export type AdChannel = keyof typeof AD_CHANNELS;

/** How a link for each channel is marked. */
export const MEDIUMS: Record<AdChannel, string> = {
  instagram: 'social', google: 'cpc', telegram: 'social', torob: 'cpc', emalls: 'cpc', yektanet: 'cpc', sms: 'sms',
};

const PATTERNS: [AdChannel, RegExp][] = [
  ['instagram', /instagram|^ig$/], ['telegram', /telegram|(^|\.)t\.me$|^tg$/], ['torob', /torob/], ['emalls', /emalls/],
  ['yektanet', /yektanet/], ['google', /(^|\.)google(\.|$)/], ['sms', /^sms$/],
];

export function channelOf(source: OrderSource | null | undefined): { key: string; name: string } {
  if (!source || !source.type || source.type === 'unknown') return { key: 'none', name: 'ثبت‌نشده' };
  if (source.type === 'admin') return { key: 'manual', name: 'ثبت دستی در پیشخوان' };
  if (source.type === 'mobile_app') return { key: 'app', name: 'اپلیکیشن' };
  const name = source.name.trim().toLowerCase();
  // A marked link says more than the kind of visit.
  if (source.type !== 'typein') {
    for (const [key, pattern] of PATTERNS) {
      if (pattern.test(name) || (key === 'sms' && source.medium.toLowerCase() === 'sms')) return { key, name: AD_CHANNELS[key] };
    }
  }
  if (source.type === 'typein' || !name || name === '(direct)') return { key: 'direct', name: 'مستقیم یا بدون نشانه' };
  return { key: `other:${name}`, name };
}
