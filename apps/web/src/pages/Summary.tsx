import { useCallback } from 'react';
import { Link } from 'react-router';
import { api, currencyName, type Breakdown, type Report, type Workspace } from '../api';
import { PrintButton } from '../Export';
import { amountIn, number, PeriodControls, StorePage, useLive, usePeriod } from '../Filters';
import { Status } from '../ui';
import { Indicators, Stores } from './Dashboard';

function Top({ title, data, hide }: { title: string; data: Breakdown; hide: boolean }) {
  const amount = amountIn(data.currency);
  return (
    <div className="card">
      <h2>{title}</h2>
      {data.rows.length === 0 ? <p className="muted">در این بازه داده‌ای نیست.</p> : (
        <table>
          <thead><tr><th>نام</th>{!hide && <th>فروش خالص ({currencyName(data.shownCurrency)})</th>}<th>تعداد</th></tr></thead>
          <tbody>
            {data.rows.slice(0, 10).map((r) => (
              <tr key={r.key}><th scope="row">{r.name}</th>{!hide && <td>{amount(r.amount)}</td>}<td>{number(r.quantity)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function View({ workspace, path, all }: { workspace: Workspace; path: string; all: boolean }) {
  const period = usePeriod();
  const { ready, query } = period;
  const details = workspace.role === 'owner' || workspace.sections.includes('breakdown');
  const load = useCallback(async () => {
    if (!ready) return undefined;
    const top = (by: string) => (details ? api<Breakdown>(`${path}/breakdown?by=${by}&${query}`) : undefined);
    const [report, products, provinces] = await Promise.all([api<Report>(`${path}/report?${query}`), top('product'), top('province')]);
    return { report, products, provinces };
  }, [path, ready, query, details]);
  const { data, error } = useLive(load);
  const hide = workspace.hideAmounts;

  return (
    <>
      <PeriodControls period={period} data={data?.report} />
      <Status error={error} loading={ready && !data} />
      {ready && data && (
        <>
          <div className="exports no-print">
            <PrintButton label="چاپ / ذخیرهٔ PDF" />
            <Link to="/">بازگشت به داشبورد</Link>
          </div>
          <Indicators data={data.report} hide={hide} />
          {all && <Stores data={data.report} hide={hide} />}
          {data.products && <Top title="۱۰ محصول برتر" data={data.products} hide={hide} />}
          {data.provinces && <Top title="۱۰ استان برتر" data={data.provinces} hide={hide} />}
        </>
      )}
    </>
  );
}

export function SummaryPage({ workspace }: { workspace: Workspace }) {
  return (
    <StorePage workspace={workspace} title="خلاصهٔ مدیریتی">
      {(path, all) => <View workspace={workspace} path={path} all={all} />}
    </StorePage>
  );
}
