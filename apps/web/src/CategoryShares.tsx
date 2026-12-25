import { currencyName, type CategoryShareRow } from './api';
import { amountIn, number } from './Filters';
import { CATEGORY_SHARE_BASIS_LABELS } from '../../api/src/reports/category-shares';

/** The calculated share of each person, keeping the chosen basis visible. */
export function CategoryShares({ rows }: { rows: readonly CategoryShareRow[] }) {
  if (!rows.length) return null;
  return (
    <div className="card scroll category-shares">
      <h2>سهم افراد از دسته‌های درگاه</h2>
      <p className="muted period">مبلغ هر سهم، مبنای انتخابی همان شخص ضربدر درصد اوست.</p>
      <table>
        <thead><tr><th>دسته / فروشگاه</th><th>شخص</th><th>مبنا</th><th>درصد</th><th>مبلغ سهم</th></tr></thead>
        <tbody>
          {rows.map((item, index) => {
            const amount = amountIn(['IR', 'IRT', 'IRR'].includes(item.currency) ? 'IR' : item.currency);
            const money = currencyName(item.currency);
            return (
              <tr key={`${item.storeId}:${item.groupKey}:${item.personId ?? item.userId ?? 'person'}:${index}`}>
                <th scope="row">
                  {item.groupName}{item.storeName && <small className="muted"> · {item.storeName}</small>}
                </th>
                <td>{item.userName} <small className="muted">({item.status === 'pending' || item.role === 'invitee'
                  ? 'در انتظار پیوستن' : item.role === 'owner' ? 'مالک' : 'عضو'})</small></td>
                <td>
                  {CATEGORY_SHARE_BASIS_LABELS[item.basis]}
                  <small className="muted block">مبنا: {amount(item.baseAmount)} {money}</small>
                </td>
                <td className="nowrap">{number(item.percent, 2)}٪</td>
                <td className="nowrap"><b>{amount(item.amount)} {money}</b></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
