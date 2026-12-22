import { useCallback } from 'react';
import { api } from '../api';
import { Icon } from '../icons';
import { Section, Status, useLoad } from '../ui';

interface Backups { enabled: boolean; files: { name: string; size: number; createdAt: string }[] }

const date = (v: string) => new Date(v).toLocaleString('fa-IR', { dateStyle: 'medium', timeStyle: 'short' });
const size = (bytes: number) => (bytes < 1024 * 1024
  ? `${Math.max(1, Math.round(bytes / 1024)).toLocaleString('fa-IR')} کیلوبایت`
  : `${(bytes / 1024 / 1024).toLocaleString('fa-IR', { maximumFractionDigits: 1 })} مگابایت`);

export function ServerPage() {
  const load = useCallback(() => api<Backups>('backups'), []);
  const { data, error } = useLoad(load);
  const stale = data?.enabled && (!data.files[0] || Date.now() - Date.parse(data.files[0].createdAt) > 2 * 86_400_000);
  const latest = data?.files[0];
  return (
    <>
      <div className="row head">
        <h1>پشتیبان‌ها</h1>
        {data?.enabled && <span className={stale ? 'badge bad' : 'badge on'}>{stale ? '● نیاز به بررسی' : '● به‌روز'}</span>}
      </div>
      <Status error={error} loading={!data} />
      {data && !data.enabled && <div className="card empty"><p className="muted">پشتیبان خودکار فقط در نصب روی سرور فعال است.</p></div>}
      {data?.enabled && (
        <>
          <Section title="وضعیت" hint="هر روز یک پشتیبان گرفته می‌شود و ۱۴ نسخهٔ آخر می‌ماند.">
            {stale && <p className="error" role="alert">بیش از دو روز است پشتیبان تازه‌ای ساخته نشده. وضعیت سرور را بررسی کنید.</p>}
            <dl className="peaks">
              <div><dt>آخرین پشتیبان</dt><dd>{latest ? date(latest.createdAt) : 'هنوز هیچ'}</dd></div>
              <div><dt>تعداد نسخه‌ها</dt><dd>{data.files.length.toLocaleString('fa-IR')}</dd></div>
            </dl>
          </Section>
          <Section title="فایل‌ها" hint="یک نسخه را بیرون از سرور نگه دارید. هر فایل همهٔ داده‌ها، از جمله مشخصات مشتریان، را دارد. فایل deploy/.env سرور در پشتیبان نیست؛ آن را جداگانه نگه دارید.">
            {data.files.length === 0 ? <p className="muted">فایلی نیست.</p> : (
              <ul className="rows">
                {data.files.map((f) => (
                  <li key={f.name} className="file">
                    <span><b>{date(f.createdAt)}</b><span className="muted block">{size(f.size)}</span></span>
                    <a className="button" href={`/api/backups/${f.name}`} download aria-label={`دانلود پشتیبان ${date(f.createdAt)}`}><Icon name="download" /> دانلود</a>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}
    </>
  );
}
