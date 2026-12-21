const FA_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toFa(input: number | string): string {
  return String(input).replace(/\d/g, (d) => FA_DIGITS[Number(d)]);
}

/** عدد با جداکننده هزارگان فارسی: ۱۲٬۴۵۰٬۰۰۰ */
export function num(n: number): string {
  return toFa(Math.round(n).toLocaleString('en-US')).replace(/,/g, '٬');
}

/** مبلغ تومان کامل */
export function toman(n: number): string {
  return `${num(n)} تومان`;
}

/** نمایش فشرده برای KPI و محور نمودار: ۱٫۲ میلیارد / ۸۴۰ میلیون / ۲۴۰ هزار */
export function compactToman(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (abs >= 1_000_000_000) {
    const v = abs / 1_000_000_000;
    return `${sign}${toFa(trimNum(v))} میلیارد`;
  }
  if (abs >= 1_000_000) {
    const v = abs / 1_000_000;
    return `${sign}${toFa(trimNum(v))} میلیون`;
  }
  if (abs >= 1_000) {
    const v = abs / 1_000;
    return `${sign}${toFa(trimNum(v))} هزار`;
  }
  return `${sign}${num(abs)}`;
}

function trimNum(v: number): string {
  if (v >= 100) return String(Math.round(v));
  if (v >= 10) return (Math.round(v * 10) / 10).toString().replace(/\.0$/, '');
  return (Math.round(v * 100) / 100).toString().replace(/\.0$/, '');
}

/** درصد با علامت: +۱۲٫۴٪ */
export function pct(n: number, digits = 1): string {
  const sign = n > 0 ? '+' : n < 0 ? '−' : '';
  const v = Math.abs(n);
  const s = digits === 0 ? String(Math.round(v)) : v.toFixed(digits);
  return `${sign}${toFa(s.replace('.', '٫'))}٪`;
}

export function faPercent(n: number): string {
  return `${toFa(n.toFixed(1).replace('.', '٫'))}٪`;
}

export function deltaTone(delta: number, invert = false): 'up' | 'down' | 'flat' {
  if (Math.abs(delta) < 0.05) return 'flat';
  const up = delta > 0;
  return invert ? (up ? 'down' : 'up') : up ? 'up' : 'down';
}
