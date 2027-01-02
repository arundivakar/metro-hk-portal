import React from 'react';
import { brandAndTender } from '../../utils/itemLabel';

/** Item name with its brand and tender year below, as used in every item list */
export default function ItemName({ name, source }) {
  return (
    <div className="cell-main" style={{ minWidth: 170 }}>
      <strong>{name ?? '—'}</strong>
      <span>{brandAndTender(source)}</span>
    </div>
  );
}
