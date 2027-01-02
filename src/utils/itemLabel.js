/** "Brand: Diversy | Tender: 2025-26", to tell apart items with the same name */
export function brandAndTender(source) {
  const brand = (source?.brand ?? source?.brand_name)?.trim() || 'Not specified';
  const tender = source?.tender_year?.trim() || 'Not specified';
  return `Brand: ${brand} | Tender: ${tender}`;
}
