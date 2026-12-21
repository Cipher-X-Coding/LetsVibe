import { useEffect, useRef, useState } from 'react';
import {
  PlugZap, ShieldCheck, FileSpreadsheet, Download, RefreshCw, RotateCcw,
  CheckCircle2, XCircle, Loader2, KeyRound, Globe, AlertTriangle,
} from 'lucide-react';
import type { Order, WcConfig } from '../lib/types';
import { testWcConnection, fetchWcOrders } from '../lib/woocommerce';
import { parseOrdersCsv, buildSampleCsv } from '../lib/importCsv';
import { num } from '../lib/format';
import { faDate } from '../lib/jalali';
import { CardHeader } from '../components/ui';

interface Props {
  source: 'demo' | 'woocommerce' | 'csv';
  syncedAt: number | null;
  ordersCount: number;
  onConnect: (orders: Order[], siteUrl: string) => void;
  onImportCsv: (orders: Order[], name: string) => void;
  onResetDemo: () => void;
  toast: (msg: string) => void;
}

const LS_KEY = 'letsvibe.wc.config';

export default function ConnectView({ source, syncedAt, ordersCount, onConnect, onImportCsv, onResetDemo, toast }: Props) {
  const [cfg, setCfg] = useState<WcConfig>({ siteUrl: '', consumerKey: '', consumerSecret: '' });
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState(0);
  const [result, setResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(LS_KEY);
      if (saved) setCfg(JSON.parse(saved) as WcConfig);
    } catch { /* ignore */ }
  }, []);

  const persist = (c: WcConfig) => {
    setCfg(c);
    try { localStorage.setItem(LS_KEY, JSON.stringify(c)); } catch { /* ignore */ }
  };

  const valid = cfg.siteUrl.trim() && cfg.consumerKey.trim() && cfg.consumerSecret.trim();

  const handleTest = async () => {
    setTesting(true); setResult(null);
    const r = await testWcConnection(cfg);
    setResult({ ok: r.ok, msg: r.message });
    setTesting(false);
  };

  const handleSync = async () => {
    setSyncing(true); setSyncProgress(0); setResult(null);
    try {
      const orders = await fetchWcOrders(cfg, { onProgress: (n) => setSyncProgress(n) });
      if (orders.length === 0) {
        setResult({ ok: false, msg: 'اتصال برقرار شد اما هیچ سفارشی از ووکامرس برنگشت. محدوده تاریخ یا دسترسی کلید API را بررسی کنید.' });
      } else {
        onConnect(orders, cfg.siteUrl);
        setResult({ ok: true, msg: `${num(orders.length)} سفارش از فروشگاه شما همگام‌سازی شد و داشبورد به‌روزرسانی شد.` });
      }
    } catch (e) {
      setResult({ ok: false, msg: e instanceof Error ? e.message : 'خطای ناشناخته' });
    } finally {
      setSyncing(false);
    }
  };

  const handleFile = async (file: File) => {
    try {
      const text = await file.text();
      const { orders, skipped } = parseOrdersCsv(text);
      if (orders.length === 0) throw new Error('از این فایل سفارشی خوانده نشد. قالب فایل نمونه را دانلود و همان ستون‌ها را پر کنید.');
      onImportCsv(orders, file.name);
      setResult({ ok: true, msg: `${num(orders.length)} سفارش از فایل «${file.name}» وارد شد${skipped ? ` و ${num(skipped)} ردیف بدون مبلغ رد شد` : ''}.` });
    } catch (e) {
      setResult({ ok: false, msg: e instanceof Error ? e.message : 'خطای خواندن فایل' });
    }
  };

  const downloadSample = () => {
    const blob = new Blob(['\ufeff' + buildSampleCsv()], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'sample-orders.csv'; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="banner banner-info no-print" style={{ marginBottom: 0 }}>
        <PlugZap size={18} style={{ flexShrink: 0 }} />
        <span>
          الان دفتر از کجا می‌خواند: <b>{source === 'demo' ? 'تمرینی' : source === 'csv' ? 'فایل' : 'سایت دکان'}</b>
          {' '}· {num(ordersCount)} سفارش
          {syncedAt ? ` · آخرین همگام‌سازی ${faDate(syncedAt, { weekday: true })}` : ''}
        </span>
        {source !== 'demo' && (
          <button className="btn btn-ghost btn-sm" style={{ marginInlineStart: 'auto' }} onClick={() => { onResetDemo(); toast('برگشتیم به دیتای تمرینی'); }}>
            <RotateCcw size={14} /> برگرد به تمرینی
          </button>
        )}
      </div>

      <div className="grid-2eq" style={{ alignItems: 'start' }}>
        <div className="card">
          <CardHeader title="دکان اینترنتی‌ات را وصل کن" sub="سفارش‌ها مستقیم از سایت خودت می‌آیند توی دفتر" right={<Globe size={18} style={{ color: '#0d7a74' }} />} />
          <div className="card-bd">
            <div className="stack" style={{ gap: 14 }}>
              <div className="field">
                <label>آدرس سایت فروشگاه</label>
                <input className="input" dir="ltr" style={{ textAlign: 'left' }} placeholder="https://your-shop.ir" value={cfg.siteUrl} onChange={(e) => persist({ ...cfg, siteUrl: e.target.value })} />
                <small>بدون اسلش پایانی؛ مثال: your-shop.ir یا https://your-shop.ir</small>
              </div>
              <div className="field">
                <label><KeyRound size={13} style={{ verticalAlign: -2 }} /> کلید مصرف‌کننده (Consumer Key)</label>
                <input className="input" dir="ltr" style={{ textAlign: 'left', fontFamily: 'ui-monospace,monospace', fontSize: 12.5 }} placeholder="ck_••••••••••••••••••••••••••••" value={cfg.consumerKey} onChange={(e) => persist({ ...cfg, consumerKey: e.target.value })} />
              </div>
              <div className="field">
                <label>رمز مصرف‌کننده (Consumer Secret)</label>
                <input className="input" dir="ltr" style={{ textAlign: 'left', fontFamily: 'ui-monospace,monospace', fontSize: 12.5 }} placeholder="cs_••••••••••••••••••••••••••••" value={cfg.consumerSecret} onChange={(e) => persist({ ...cfg, consumerSecret: e.target.value })} />
              </div>
            </div>

            {result && (
              <div className={`alert-box ${result.ok ? 'ok' : 'error'}`} style={{ marginTop: 14 }}>
                {result.ok ? <CheckCircle2 size={17} style={{ flexShrink: 0 }} /> : <XCircle size={17} style={{ flexShrink: 0 }} />}
                <span>{result.msg}</span>
              </div>
            )}

            <div style={{ display: 'flex', gap: 9, marginTop: 16, flexWrap: 'wrap' }}>
              <button className="btn btn-ghost" disabled={!valid || testing || syncing} onClick={handleTest}>
                {testing ? <><span className="spinner dark" /> داریم امتحان می‌کنیم…</> : 'اول امتحان کن'}
              </button>
              <button className="btn btn-primary" disabled={!valid || syncing || testing} onClick={handleSync}>
                {syncing ? <><span className="spinner" /> داریم می‌آوریم… ({num(syncProgress)})</> : <><RefreshCw size={15} /> بیاور و وصل کن</>}
              </button>
            </div>

            <div className="alert-box" style={{ marginTop: 16, background: '#faf6ea', border: '1px solid #e6dbc2', color: '#4c5d54' }}>
              <ShieldCheck size={17} style={{ flexShrink: 0, color: '#2e7d4f' }} />
              <span>
                کلیدها فقط در مرورگر خودتان (localStorage) ذخیره می‌شوند و به هیچ سرور دیگری ارسال نمی‌شوند.
                برای امنیت، در ووکامرس کلید را فقط با دسترسی <b>Read</b> بسازید. توجه: اگر دامنه این داشبورد با دامنه فروشگاه فرق داشته باشد، مرورگر به‌خاطر CORS ممکن است درخواست را ببندد؛ در این صورت روی سایت ووکامرس هدر CORS/افزونه مجاز کنید یا داشبورد را روی همان دامنه اجرا کنید.
              </span>
            </div>
          </div>
        </div>

        <div className="stack" style={{ gap: 18 }}>
          <div className="card">
            <CardHeader title="چطور کلید بگیریم؟ قدم‌به‌قدم" sub="حدود دو دقیقه طول می‌کشد" />
            <div className="card-bd">
              <div className="steps">
                <div className="step"><div className="step-num">۱</div><div>
                  <h4>پیشخان وردپرس ← ووکامرس ← پیکربندی</h4>
                  <p>در منوی کناری ووکامرس وارد «پیکربندی» شوید و زبانه <b>پیشرفته (Advanced)</b> را باز کنید.</p>
                </div></div>
                <div className="step"><div className="step-num">۲</div><div>
                  <h4>بخش REST API ← «افزودن کلید»</h4>
                  <p>برای کلید جدید توضیح بنویسید، کاربر مدیر را انتخاب کنید و نوع دسترسی را <b>خواندن (Read)</b> بگذارید.</p>
                </div></div>
                <div className="step"><div className="step-num">۳</div><div>
                  <h4>کپی Consumer Key و Secret</h4>
                  <p>مقدارهای <code className="inline">ck_…</code> و <code className="inline">cs_…</code> ساخته می‌شود؛ رمز فقط همان لحظه نمایش داده می‌شود، پس ذخیره‌اش کنید.</p>
                </div></div>
                <div className="step"><div className="step-num">۴</div><div>
                  <h4>وارد کردن در فرم و همگام‌سازی</h4>
                  <p>آدرس سایت + دو کلید را وارد کنید، «تست اتصال» بزنید و بعد «همگام‌سازی سفارش‌ها». گزارش‌ها خودکار از داده واقعی ساخته می‌شوند.</p>
                </div></div>
              </div>
            </div>
          </div>

          <div className="card">
            <CardHeader title="با فایل هم می‌شود" sub="اگر فایل خروجی فروشگاه را داری، همین‌جا بینداز" right={<FileSpreadsheet size={18} style={{ color: '#5b8c6a' }} />} />
            <div className="card-bd">
              <p style={{ fontSize: 12.5, color: '#4c5d54', lineHeight: 1.9 }}>
                فایل CSV با ستون‌های فارسی (شماره سفارش، تاریخ شمسی مثل ۱۴۰۵/۰۹/۳۰، مشتری، استان، محصول، دسته‌بندی، تعداد، قیمت واحد، تخفیف، ارسال، مبلغ نهایی، کانال، پرداخت، وضعیت) را انتخاب کنید؛ هر ردیف یک سفارش در نظر گرفته می‌شود.
              </p>
              <div style={{ display: 'flex', gap: 9, marginTop: 12, flexWrap: 'wrap' }}>
                <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = ''; }} />
                <button className="btn btn-primary" onClick={() => fileRef.current?.click()}>
                  <FileSpreadsheet size={16} /> یک فایل انتخاب کن
                </button>
                <button className="btn btn-ghost" onClick={downloadSample}>
                  <Download size={15} /> دانلود فایل نمونه
                </button>
              </div>
            </div>
          </div>

          <div className="card">
            <CardHeader title="هر چیز سایت کجا در دفتر می‌نشیند؟" sub="خلاصه ساده‌اش اینجاست" />
            <div className="table-wrap">
              <table className="tbl" style={{ minWidth: 420 }}>
                <thead><tr><th>در سایت شما</th><th>در دفتر بازار</th></tr></thead>
                <tbody>
                  {[
                    ['orders.total / line_items', 'مبلغ فروش، میانگین سفارش، درآمد محصول'],
                    ['orders.status', 'وضعیت سفارش و فیلترها (تکمیل/پردازش/لغو/مرجوعی)'],
                    ['orders.discount_total + coupon_lines', 'تخفیف‌ها و کدهای پراستفاده'],
                    ['orders.shipping_total', 'درآمد ارسال و ارسال رایگان'],
                    ['billing.state / city', 'گزارش استانی و شهری'],
                    ['orders.payment_method_title', 'روش‌های پرداخت'],
                    ['customer_id', 'تازه‌وارد و قدیمی و اینکه مشتری برمی‌گردد یا نه'],
                    ['meta_data با کلید channel (اختیاری)', 'کانال فروش؛ در غیر این صورت «وب‌سایت موبایل»'],
                  ].map(([a, b]) => (
                    <tr key={a}><td><code className="inline">{a}</code></td><td>{b}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ padding: '12px 20px 16px', fontSize: 12, color: '#6f7f73', display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>بهای تمام‌شده برای محاسبه سود از کاتالوگ داخلی خوانده می‌شود؛ اگر محصول ووکامرس در کاتالوگ نبود، ۶۵٪ قیمت به‌عنوان هزینه پیش‌فرض در نظر گرفته می‌شود.</span>
            </div>
            {syncing && <div style={{ padding: '0 20px 16px', fontSize: 12.5, color: '#4c5d54', display: 'flex', gap: 8, alignItems: 'center' }}><Loader2 size={15} style={{ animation: 'spin 1s linear infinite' }} /> داریم سفارش‌ها را می‌آوریم… {num(syncProgress)} تا گرفتیم</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
