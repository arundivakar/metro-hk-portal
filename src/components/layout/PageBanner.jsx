import React from 'react';

// A stretch of metro line with its stations, behind the page title
export function MetroLine({ className = '' }) {
  return (
    <svg className={className} viewBox="0 0 640 120" preserveAspectRatio="xMaxYMid slice" fill="none" aria-hidden="true">
      <path d="M0 96 C90 96 120 40 210 34 S340 88 430 76 S560 18 640 30" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
      <path d="M0 112 C110 112 150 72 240 66 S390 112 470 104 S580 58 640 62" stroke="currentColor" strokeWidth="2" opacity="0.5" />
      {[[60, 86], [210, 34], [320, 60], [430, 76], [545, 40]].map(([cx, cy]) => (
        <circle key={cx} cx={cx} cy={cy} r="8" fill="currentColor" />
      ))}
    </svg>
  );
}

/** Page title band with the page's own controls on the right */
export default function PageBanner({ title, subtitle, actions }) {
  return (
    <section className="page-banner">
      <MetroLine className="page-banner-line" />
      <div className="page-banner-text">
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="page-banner-actions">{actions}</div>}
    </section>
  );
}
