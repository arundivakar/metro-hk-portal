import { jsPDF } from 'jspdf';
import { applyPlugin } from 'jspdf-autotable';
import { toDisplayValue, getDisplayUnit } from '../utils/units';
import { formatDate } from '../utils/dateHelpers';

applyPlugin(jsPDF);

/** Quantity of a saved report item as printed on the checklist. */
export function formatReportQty(qty, unit) {
  const value = Number(qty) || 0;
  if (value <= 0) return '0';
  const display = toDisplayValue(value, unit || 'Nos');
  const displayUnit = getDisplayUnit(unit || 'Nos');
  return displayUnit === 'Nos' ? `${Math.round(display)}` : `${display.toFixed(2)} ${displayUnit}`;
}

/** Report items grouped by tender year, newest first, in their saved order. */
export function groupReportItems(items) {
  const groups = new Map();
  items.forEach((item) => {
    const year = item.tender_year || 'UNSPECIFIED TENDER';
    if (!groups.has(year)) groups.set(year, []);
    groups.get(year).push(item);
  });
  return [...groups.entries()].sort(([a], [b]) => b.localeCompare(a));
}

const loadLogo = () => new Promise((resolve) => {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
      resolve(canvas.toDataURL('image/jpeg', 0.92));
    } catch {
      resolve(null);
    }
  };
  img.onerror = () => resolve(null);
  img.src = '/kmrl_logo.png';
});

/**
 * Creates and downloads the stock verification checklist. Used both when a
 * verification is submitted and when a saved one is downloaded again.
 * @param {object} report
 * @param {string} report.stationCode
 * @param {string} report.completedAt - when the verification was completed
 * @param {string} report.verifierName
 * @param {string} report.empId
 * @param {Array}  report.items - see buildReportItems in PrintChecklist
 * @param {string|null} report.signature - image data URL
 */
export async function downloadVerificationPdf({ stationCode, completedAt, verifierName, empId, items, signature }) {
  const doc = new jsPDF('landscape');
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const date = formatDate(completedAt);

  // Title
  doc.setFontSize(18); doc.setFont('helvetica', 'bold');
  doc.text('KOCHI METRO RAIL LIMITED', pageWidth / 2, 15, { align: 'center' });
  doc.setFontSize(12);
  doc.text('KMRL-O&M-OPC-FOR-150', pageWidth - 15, 10, { align: 'right' });
  doc.setFontSize(10); doc.setFont('helvetica', 'normal');
  doc.text('Revision No: 01', pageWidth - 15, 15, { align: 'right' });

  const logo = await loadLogo();
  if (logo) doc.addImage(logo, 'JPEG', 14, 5, 22, 22);

  // Banner
  doc.setFillColor(0, 150, 136);
  doc.rect(14, 25, pageWidth - 28, 8, 'F');
  doc.setTextColor(255, 255, 255); doc.setFontSize(14); doc.setFont('helvetica', 'bold');
  doc.text('CHECK LIST - 07 : CHEMICALS AND CONSUMABLES', pageWidth / 2, 31, { align: 'center' });

  doc.setTextColor(0, 0, 0); doc.setFontSize(10); doc.setFont('helvetica', 'normal');
  doc.text(`Station: ${stationCode}`, 15, 40);
  doc.text(`Date: ${date}`, pageWidth - 15, 40, { align: 'right' });

  const body = [];
  groupReportItems(items).forEach(([year, group]) => {
    body.push([{ content: `TENDER ${year}`, colSpan: 11, styles: { fillColor: [240, 240, 240], fontStyle: 'bold', halign: 'center' } }]);
    group.forEach((item, index) => {
      const lifecycle = (qty) => (item.category === 'Consumable' ? formatReportQty(qty, item.unit) : '—');
      body.push([
        index + 1, item.item_name, item.brand || '', item.supplier || '', item.tender_year || '',
        lifecycle(item.in_use), lifecycle(item.damaged), lifecycle(item.disposed),
        formatReportQty(item.stock, item.unit), item.verified ? 'Yes' : 'No', item.remarks || '',
      ]);
    });
  });

  doc.autoTable({
    startY: 45,
    head: [
      [
        { content: 'Sl.\nNo', rowSpan: 2 }, { content: 'Cleaning Material', rowSpan: 2 },
        { content: 'Brand', rowSpan: 2 },   { content: 'Supplier', rowSpan: 2 },
        { content: 'Tender\nYear', rowSpan: 2 },
        { content: 'Consumables', colSpan: 3, styles: { halign: 'center' } },
        { content: 'Balance Stock\n(Ltr / Kg / Nos)', rowSpan: 2 },
        { content: 'Verified', rowSpan: 2 }, { content: 'Remarks', rowSpan: 2 },
      ],
      ['In Good condition\n(Currently in Use)', 'Partially Damaged\nItems (Usable)', 'Disposed Items\n(Non-usable)'],
    ],
    body,
    theme: 'grid',
    headStyles: { fillColor: [0, 150, 136], textColor: 255, halign: 'center', valign: 'middle', fontSize: 8 },
    styles: { fontSize: 8, cellPadding: 2 },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' }, 4: { cellWidth: 15, halign: 'center' },
      5: { cellWidth: 25, halign: 'center' }, 6: { cellWidth: 25, halign: 'center' },
      7: { cellWidth: 25, halign: 'center' }, 8: { cellWidth: 25, halign: 'center' },
      9: { cellWidth: 15, halign: 'center' },
    },
  });

  // Signature section, moved to a new page when it does not fit below the table
  let y = (doc.lastAutoTable?.finalY ?? 120) + 15;
  if (y > pageHeight - 40) { doc.addPage(); y = 20; }
  doc.setFont('helvetica', 'bold');  doc.text('Verification Details:', 15, y);
  doc.setFont('helvetica', 'normal');
  doc.text(`Verified By (SC Name): ${verifierName}`, 15, y + 8);
  doc.text(`Employee ID: ${empId}`, 15, y + 16);
  doc.text('Signature:', 15, y + 24);
  if (signature) doc.addImage(signature, 'PNG', 35, y + 15, 40, 20);

  doc.save(`KMRL_Stock_Verification_${stationCode}_${date}.pdf`);
}
