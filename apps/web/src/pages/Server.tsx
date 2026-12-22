import { useCallback } from 'react';
import { api } from '../api';
import { Status, useLoad } from '../ui';

interface Backups { enabled: boolean; files: { name: string; size: number; createdAt: string }[] }

const date = (v: string) => new Date(v).toLocaleString('fa-IR', { dateStyle: 'medium', timeStyle: 'short' });
const size = (bytes: number) => (bytes < 1024 * 1024
  ? `${Math.max(1, Math.round(bytes / 1024)).toLocaleString('fa-IR')} کیلوبایت`
  : `${(bytes / 1024 / 1024).toLocaleString('fa-IR', { maximumFractionDigits: 1 })} مگابایت`);

export function ServerPage() {
  const load = useCallback(() => api<Backups>('backups'), []);
  const { data, error } = useLoad(load);
  const stale = data?.enabled && (!data.files[0] || Date.now() - Date.parse(data.files[0].createdAt) > 2 * 86_400_000);
  return (
    <>
      <h1>پشتیبان‌ها</h1>
      <Status error={error} loading={!data} />
      {data && (
        <div className="card scroll">
          {!data.enabled ? <p className="muted">پشتیبان خودکار فقط در نصب روی سرور فعال است.</p> : (
            <>
              <p className="muted">هر روز یک پشتیبان گرفته می‌شود و ۱۴ نسخهٔ آخر می‌ماند.</p>
              {stale && <p className="error" role="alert">بیش از دو روز است پشتیبان تازه‌ای ساخته نشده. وضعیت سرور را بررسی کنید.</p>}
              <table>
                <thead><tr><th>تاریخ</th><th>حجم</th><th /></tr></thead>
                <tbody>
                  {data.files.map((f) => (
                    <tr key={f.name}>
                      <th scope="row">{date(f.createdAt)}</th>
                      <td>{size(f.size)}</td>
                      <td><a href={`/api/backups/${f.name}`} download>دانلود</a></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
      )}
      <p className="muted">
        یک نسخه را بیرون از سرور نگه دارید. این فایل همهٔ داده‌ها، از جمله مشخصات مشتریان، را دارد.
        فایل <bdi>deploy/.env</bdi> سرور هم در پشتیبان نیست؛ آن را جداگانه نگه دارید.
      </p>
    </>
  );
}
