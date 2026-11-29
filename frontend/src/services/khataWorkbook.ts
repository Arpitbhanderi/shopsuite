import { unzipSync, strFromU8 } from 'fflate';
import { khataKey, validateKhataRow, type KhataRow } from '../../../backend/src/khataImport';

export function readKhataWorkbook(bytes: Uint8Array): KhataRow[] {
  if (bytes.length > 8 * 1024 * 1024) throw new Error('Choose an XLSX report smaller than 8 MB.');
  const files = unzipSync(bytes, {
    filter: (file) =>
      /^(xl\/sharedStrings.xml|xl\/worksheets\/sheet\d+.xml)$/.test(file.name) && file.originalSize < 8 * 1024 * 1024,
  });
  const xml = (name: string) => {
    if (!files[name]) return null;
    const doc = new DOMParser().parseFromString(strFromU8(files[name]), 'application/xml');
    if (doc.querySelector('parsererror'))
      throw new Error('The workbook XML is invalid. Export it again from Khatabook.');
    return doc;
  };
  const strings = Array.from(xml('xl/sharedStrings.xml')?.getElementsByTagName('si') || []).map((s) =>
    Array.from(s.getElementsByTagName('t'))
      .map((t) => t.textContent || '')
      .join(''),
  );
  const rows: KhataRow[] = [];
  for (const name of Object.keys(files).filter((n) => n.startsWith('xl/worksheets/'))) {
    let columns: Record<string, string> | null = null;
    for (const row of Array.from(xml(name)!.getElementsByTagName('row'))) {
      const values: Record<string, string> = {};
      for (const cell of Array.from(row.getElementsByTagName('c'))) {
        const key = (cell.getAttribute('r') || '').replace(/\d/g, '');
        const raw = cell.getElementsByTagName('v')[0]?.textContent || '';
        values[key] =
          cell.getAttribute('t') === 's'
            ? strings[Number(raw)] || ''
            : cell.getAttribute('t') === 'inlineStr'
              ? Array.from(cell.getElementsByTagName('t'))
                  .map((t) => t.textContent || '')
                  .join('')
              : raw;
      }
      const find = (label: string) => Object.keys(values).find((k) => values[k].trim().toLowerCase() === label);
      if (find('customer name') && find('debit(-)') && find('credit(+)')) {
        columns = {
          date: find('date') || '',
          name: find('customer name')!,
          details: find('details') || '',
          debit: find('debit(-)')!,
          credit: find('credit(+)')!,
        };
        continue;
      }
      if (!columns || !values[columns.name]?.trim()) continue;
      const rawDate = values[columns.date] || '';
      let date = rawDate;
      if (/^\d+(\.\d+)?$/.test(rawDate))
        date = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(rawDate)) * 86400000).toISOString().slice(0, 10);
      else if (/^\d{2}[/-]\d{2}[/-]\d{4}$/.test(rawDate)) {
        const [d, m, y] = rawDate.split(/[/-]/);
        date = `${y}-${m}-${d}`;
      }
      const number = (value: string) => (value?.trim() ? Number(value.replace(/[,₹\s]/g, '')) : 0);
      const parsed: KhataRow = {
        date,
        name: values[columns.name].trim(),
        details: values[columns.details]?.trim() || '',
        debit: number(values[columns.debit]),
        credit: number(values[columns.credit]),
        occurrence: 1,
        source_row: Number(row.getAttribute('r') || 0),
      };
      const error = validateKhataRow(parsed);
      if (error) throw new Error(`Row ${parsed.source_row}: ${error}`);
      rows.push(parsed);
    }
  }
  if (!rows.length)
    throw new Error(
      'No Khatabook transactions found. Expected Date, Customer Name, Details, Debit(-), Credit(+) columns.',
    );
  if (rows.length > 150)
    throw new Error('This report has more than 150 transactions. Export a shorter date range (up to 150 rows).');
  const occurrences = new Map<string, number>();
  for (const row of rows) {
    const base = khataKey(row);
    const count = (occurrences.get(base) || 0) + 1;
    occurrences.set(base, count);
    row.occurrence = count;
  }
  return rows;
}
