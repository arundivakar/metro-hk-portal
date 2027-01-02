import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { localDate } from '../../utils/dateHelpers';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const PANEL_WIDTH = 264;
const PANEL_HEIGHT = 262;

/**
 * Month selector that looks and works the same in every browser. Replaces
 * <input type="month">, which Firefox and Safari on computers show as a text box.
 * @param {string} value - 'YYYY-MM', or '' when no month is selected
 * @param {(value: string) => void} onChange
 * @param {string} label - what the month is for, read by screen readers
 */
export default function MonthPicker({ value, onChange, label = 'Month', placeholder = 'Select month', className = '' }) {
  const buttonRef = useRef(null);
  const panelRef = useRef(null);
  const [position, setPosition] = useState(null); // null when closed
  const thisMonth = localDate().slice(0, 7);
  const [year, setYear] = useState(0);

  const isOpen = position !== null;
  const text = value ? `${FULL[Number(value.slice(5)) - 1]} ${value.slice(0, 4)}` : placeholder;

  const close = (returnFocus) => {
    setPosition(null);
    if (returnFocus) buttonRef.current?.focus();
  };

  const toggle = () => {
    if (isOpen) return close(false);
    const rect = buttonRef.current.getBoundingClientRect();
    const fitsBelow = rect.bottom + 6 + PANEL_HEIGHT <= window.innerHeight;
    setYear(Number((value || thisMonth).slice(0, 4)));
    setPosition({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - PANEL_WIDTH - 8)),
      top: fitsBelow ? rect.bottom + 6 : Math.max(8, rect.top - 6 - PANEL_HEIGHT),
    });
  };

  const choose = (month) => {
    close(true);
    if (month !== value) onChange(month);
  };

  useEffect(() => {
    if (!isOpen) return undefined;
    (panelRef.current.querySelector('[aria-pressed="true"]') ?? panelRef.current.querySelector('.month-grid button')).focus({ preventScroll: true });
    const dismiss = (e) => {
      if (!panelRef.current?.contains(e.target) && !buttonRef.current?.contains(e.target)) setPosition(null);
    };
    const dismissNow = () => setPosition(null);
    document.addEventListener('pointerdown', dismiss);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismissNow);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismissNow);
    };
  }, [isOpen]);

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      // Close only the picker, not the window it is in
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      close(true);
      return;
    }
    if (e.key === 'Tab') {
      const buttons = [...panelRef.current.querySelectorAll('button')];
      const edge = e.shiftKey ? buttons[0] : buttons[buttons.length - 1];
      if (document.activeElement === edge) { e.preventDefault(); close(true); }
      return;
    }
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }[e.key];
    const grid = [...panelRef.current.querySelectorAll('.month-grid button')];
    const at = grid.indexOf(document.activeElement);
    if (!step || at < 0) return;
    e.preventDefault();
    const next = at + step;
    if (next < 0 || next > 11) setYear((y) => y + Math.sign(step));
    grid[(next + 12) % 12].focus();
  };

  return (
    <>
      <button type="button" ref={buttonRef} className={`form-control month-button ${className}`}
        aria-haspopup="dialog" aria-expanded={isOpen} aria-label={`${label}: ${text}`} onClick={toggle}>
        <span>{text}</span>
        <Calendar size={15} aria-hidden="true" />
      </button>
      {isOpen && createPortal(
        <div ref={panelRef} className="month-panel" role="dialog" aria-label={label} style={{ ...position, width: PANEL_WIDTH }} onKeyDown={handleKeyDown}>
          <div className="month-panel-year">
            <button type="button" aria-label="Previous year" onClick={() => setYear(year - 1)}><ChevronLeft size={18} /></button>
            <strong aria-live="polite">{year}</strong>
            <button type="button" aria-label="Next year" onClick={() => setYear(year + 1)}><ChevronRight size={18} /></button>
          </div>
          <div className="month-grid">
            {MONTHS.map((name, index) => {
              const month = `${year}-${String(index + 1).padStart(2, '0')}`;
              return (
                <button type="button" key={name} aria-label={`${FULL[index]} ${year}`} aria-pressed={month === value}
                  className={month === thisMonth ? 'is-current' : ''} onClick={() => choose(month)}>
                  {name}
                </button>
              );
            })}
          </div>
          <button type="button" className="month-panel-now" onClick={() => choose(thisMonth)}>This month</button>
        </div>,
        document.body,
      )}
    </>
  );
}
