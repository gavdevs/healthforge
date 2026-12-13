import type { ReactNode } from 'react';

export type DTableVariant = 'two' | 'four' | 'bands' | 'ropes' | 'sessions' | 'last' | 'effort';

interface DTableProps {
  /** the table's accessible name — what this table is, in the owner's words */
  label: string;
  variant: DTableVariant;
  /** column headings, in order */
  head: readonly string[];
  /** indices of the columns that read as numbers (right-aligned on wide screens) */
  right?: readonly number[];
  rows: readonly { key: string; cells: readonly ReactNode[] }[];
}

/**
 * One data table for the Helios workout surfaces: real `<table>` semantics (a
 * header row of `th scope="col"`, one `tr` per record) with the design's grid
 * skin on the rows. At phone width the header disappears and each cell carries
 * its own key, so a stacked row still says which number is which.
 */
export function DTable({
  label,
  variant,
  head,
  right = [],
  rows,
}: DTableProps): React.ReactElement {
  return (
    <table className={`dtable dtable--${variant}`} aria-label={label}>
      <thead>
        <tr className="dtable__head">
          {head.map((heading, index) => (
            <th
              key={heading}
              scope="col"
              className={right.includes(index) ? 'is-right' : undefined}
            >
              {heading}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr className="dtable__row" key={row.key}>
            {row.cells.map((cell, index) => (
              <td
                key={`${row.key}:${head[index] ?? String(index)}`}
                className={right.includes(index) ? 'dtable__cell is-right num' : 'dtable__cell'}
              >
                <span className="dtable__k">{head[index]}</span>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
