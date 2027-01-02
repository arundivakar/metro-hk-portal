/**
 * Writes .xlsx files with formatting, formulas and frozen headings.
 * Opens in Excel, Google Sheets and LibreOffice.
 *
 * sheet: { name, columns: [width], rows: [[cell]], merges: ['A1:C1'], freeze: 'C3', filter: 'A2:F90' }
 * cell:  null | string | number | { v: value, f: formula without '=', s: style name }
 */
import JSZip from 'jszip';

const FONTS = [
  '<font><sz val="10"/><name val="Calibri"/></font>',
  '<font><b/><sz val="10"/><name val="Calibri"/></font>',
  '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>',
  '<font><b/><sz val="14"/><color rgb="FF0B4F55"/><name val="Calibri"/></font>',
  '<font><u/><sz val="10"/><color rgb="FF0563C1"/><name val="Calibri"/></font>',
];
const solid = (rgb) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb}"/></patternFill></fill>`;
const FILLS = [
  '<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>',
  solid('0B6B6F'), solid('E3F1EF'), solid('F3F7E3'), solid('FFF4E0'),
];
const DATE = 164, MONEY = 165, QTY = 166;
// [font, fill, border, number format, horizontal, wrap]
const STYLES = {
  plain:   [0, 0, 0, 0, '', 0],
  title:   [3, 0, 0, 0, 'left', 0],
  bold:    [1, 0, 0, 0, 'left', 0],
  head:    [2, 2, 1, 0, 'center', 1],
  subhead: [1, 3, 1, 0, 'center', 1],
  group:   [1, 3, 1, 0, 'left', 0],
  text:    [0, 0, 1, 0, 'left', 0],
  wrap:    [0, 0, 1, 0, 'left', 1],
  center:  [0, 0, 1, 0, 'center', 0],
  number:  [0, 0, 1, QTY, 'right', 0],
  money:   [0, 0, 1, MONEY, 'right', 0],
  date:    [0, 0, 1, DATE, 'center', 0],
  total:   [1, 4, 1, QTY, 'right', 0],
  totalMoney: [1, 4, 1, MONEY, 'right', 0],
  totalText:  [1, 4, 1, 0, 'left', 0],
  note:    [0, 5, 0, 0, 'left', 0],
  link:    [4, 0, 1, 0, 'left', 0],
};
const STYLE_ID = Object.fromEntries(Object.keys(STYLES).map((name, index) => [name, index]));

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="${DATE}" formatCode="dd\\-mm\\-yyyy"/><numFmt numFmtId="${MONEY}" formatCode="#,##0.00"/><numFmt numFmtId="${QTY}" formatCode="0.###;\\-0.###;0"/></numFmts><fonts count="${FONTS.length}">${FONTS.join('')}</fonts><fills count="${FILLS.length}">${FILLS.join('')}</fills><borders count="2"><border/><border>${['left', 'right', 'top', 'bottom'].map((side) => `<${side} style="thin"><color rgb="FFC9D3D2"/></${side}>`).join('')}</border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="${Object.keys(STYLES).length}">${Object.values(STYLES).map(([font, fill, border, format, align, wrap]) => `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"${align ? ` horizontal="${align}"` : ''}${wrap ? ' wrapText="1"' : ''}/></xf>`).join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

const escapeXml = (text) => String(text)
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 1 -> A, 27 -> AA */
export function columnName(number) {
  let name = '';
  for (let n = number; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** 'YYYY-MM-DD' -> Excel's day number */
export function excelDate(isoDate) {
  return Math.round(Date.parse(`${isoDate.slice(0, 10)}T00:00:00Z`) / 86400000) + 25569;
}

function cellXml(cell, ref) {
  if (cell === null || cell === undefined) return '';
  const { v, f, s = 'plain' } = typeof cell === 'object' ? cell : { v: cell };
  const style = ` s="${STYLE_ID[s]}"`;
  const isNumber = typeof v === 'number' && Number.isFinite(v);
  if (f) {
    return isNumber
      ? `<c r="${ref}"${style}><f>${escapeXml(f)}</f><v>${v}</v></c>`
      : `<c r="${ref}"${style} t="str"><f>${escapeXml(f)}</f><v>${escapeXml(v ?? '')}</v></c>`;
  }
  if (isNumber) return `<c r="${ref}"${style}><v>${v}</v></c>`;
  if (v === null || v === undefined || v === '') return `<c r="${ref}"${style}/>`;
  return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(v)}</t></is></c>`;
}

function sheetXml({ columns = [], rows, merges = [], freeze, filter }) {
  let pane = '';
  if (freeze) {
    const [, letters, row] = freeze.match(/^([A-Z]+)(\d+)$/);
    const x = [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1;
    const y = Number(row) - 1;
    const active = x && y ? 'bottomRight' : x ? 'topRight' : 'bottomLeft';
    pane = `<pane${x ? ` xSplit="${x}"` : ''}${y ? ` ySplit="${y}"` : ''} topLeftCell="${freeze}" activePane="${active}" state="frozen"/>`;
  }
  const data = rows.map((cells, r) => {
    const xml = cells.map((cell, c) => cellXml(cell, `${columnName(c + 1)}${r + 1}`)).join('');
    // Long headings wrap over several lines
    const lines = Math.max(1, ...cells.map((cell, c) => (cell?.s === 'head' ? Math.ceil(String(cell.v).length * 1.25 / (columns[c] || 10)) : 1)));
    const height = lines > 1 ? ` ht="${Math.min(lines, 6) * 14 + 4}" customHeight="1"` : '';
    return xml ? `<row r="${r + 1}"${height}>${xml}</row>` : '';
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${columns.length ? `<cols>${columns.map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join('')}</cols>` : ''}<sheetData>${data}</sheetData>${filter ? `<autoFilter ref="${filter}"/>` : ''}${merges.length ? `<mergeCells count="${merges.length}">${merges.map((ref) => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>` : ''}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/></worksheet>`;
}

/** @returns {Promise<Blob>} */
export async function buildXlsx(sheets) {
  const zip = new JSZip();
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pkg = 'http://schemas.openxmlformats.org/package/2006';
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const main = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  zip.file('[Content_Types].xml', `${xml}<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${main}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${main}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${main}.worksheet+xml"/>`).join('')}</Types>`);
  zip.file('_rels/.rels', `${xml}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml', `${xml}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${rel}"><sheets>${sheets.map((sheet, i) => `<sheet name="${escapeXml(sheet.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${sheets.some((sheet) => sheet.filter) ? `<definedNames>${sheets.map((sheet, i) => (sheet.filter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${escapeXml(sheet.name.replace(/'/g, "''"))}'!${sheet.filter.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')}</definedName>` : '')).join('')}</definedNames>` : ''}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `${xml}<Relationships xmlns="${pkg}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`);
  zip.file('xl/styles.xml', STYLES_XML);
  sheets.forEach((sheet, i) => zip.file(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sheet)));
  return zip.generateAsync({
    type: 'blob', compression: 'DEFLATE', mimeType: `${main}.sheet`,
  });
}

export function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
