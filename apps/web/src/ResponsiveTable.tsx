import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useNarrow } from './ui';

export interface ResponsiveColumn<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  className?: string;
}

/**
 * One data set, two familiar presentations: a sticky-name table on wide screens
 * and the app's card-like rows on a phone. Logical CSS properties keep the same
 * reading order in RTL; `dir` can be changed by another locale without a second
 * table implementation.
 */
export function ResponsiveTable<T>({ rows, columns, getKey, empty = 'موردی نیست.', rowLink, details, dir = 'rtl', className = '' }: {
  rows: T[];
  columns: ResponsiveColumn<T>[];
  getKey: (row: T) => string;
  empty?: ReactNode;
  rowLink?: (row: T) => string | undefined;
  details?: (row: T) => ReactNode;
  dir?: 'rtl' | 'ltr';
  className?: string;
}) {
  const narrow = useNarrow();
  if (!rows.length) return <p className="muted">{empty}</p>;
  if (narrow) {
    return (
      <ul className={`rows responsive-table ${className}`} dir={dir}>
        {rows.map((row) => {
          const to = rowLink?.(row);
          const first = columns[0]!;
          const second = columns[1];
          return (
            <li key={getKey(row)}>
              <div className="top">
                <span>{to ? <Link to={to}>{first.cell(row)}</Link> : first.cell(row)}</span>
                {second && <b>{second.cell(row)}</b>}
              </div>
              {columns.length > 2 && (
                <div className="meta responsive-cells">
                  {columns.slice(2).map((column) => (
                    <span key={column.key} className={column.className}>
                      <span className="muted">{column.header}: </span>{column.cell(row)}
                    </span>
                  ))}
                </div>
              )}
              {details?.(row)}
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <div className={`scroll responsive-table ${className}`} dir={dir}>
      <table>
        <thead><tr>{columns.map((column) => <th key={column.key} className={column.className}>{column.header}</th>)}</tr></thead>
        <tbody>
          {rows.map((row) => {
            const to = rowLink?.(row);
            const extra = details?.(row);
            return (
              <Fragment key={getKey(row)}>
                <tr>
                  {columns.map((column, index) => index === 0 ? (
                    <th key={column.key} scope="row" className={column.className}>
                      {to ? <Link to={to}>{column.cell(row)}</Link> : column.cell(row)}
                    </th>
                  ) : (
                    <td key={column.key} className={column.className}>{column.cell(row)}</td>
                  ))}
                </tr>
                {extra && <tr className="responsive-details"><td colSpan={columns.length}>{extra}</td></tr>}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
