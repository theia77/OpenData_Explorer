import JSZip from 'jszip';

export interface SheetSpec { name: string; rows?: string; chartsheet?: boolean }
export interface XlsxSpec {
  sheets: SheetSpec[];
  shared?: string[]; // shared strings (plain text, or raw <si> inner XML when starting with '<')
  numFmts?: Record<number, string>;
  xfs?: number[]; // numFmtId per cellXfs entry; default [0, 14, 22]
  date1904?: boolean;
  fullCalcOnLoad?: boolean;
}

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** Builds a minimal .xlsx in memory. `rows` is the inner XML of <sheetData>. */
export async function makeXlsx(spec: XlsxSpec): Promise<Uint8Array> {
  const zip = new JSZip();
  const sheets = spec.sheets
    .map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join('');
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0"?><workbook xmlns="${NS}" xmlns:r="${REL}">${spec.date1904 ? '<workbookPr date1904="1"/>' : ''}<sheets>${sheets}</sheets>${spec.fullCalcOnLoad ? '<calcPr fullCalcOnLoad="1"/>' : ''}</workbook>`,
  );
  const rels = spec.sheets
    .map((s, i) => {
      const kind = s.chartsheet ? 'chartsheet' : 'worksheet';
      const dir = s.chartsheet ? 'chartsheets' : 'worksheets';
      return `<Relationship Id="rId${i + 1}" Type="${REL}/${kind}" Target="${dir}/sheet${i + 1}.xml"/>`;
    })
    .join('');
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`,
  );
  spec.sheets.forEach((s, i) => {
    if (s.chartsheet) zip.file(`xl/chartsheets/sheet${i + 1}.xml`, `<chartsheet xmlns="${NS}"/>`);
    else zip.file(`xl/worksheets/sheet${i + 1}.xml`, `<?xml version="1.0"?><worksheet xmlns="${NS}"><sheetData>${s.rows ?? ''}</sheetData></worksheet>`);
  });
  if (spec.shared) {
    const si = spec.shared.map((t) => (t.startsWith('<') ? `<si>${t}</si>` : `<si><t>${esc(t)}</t></si>`)).join('');
    zip.file('xl/sharedStrings.xml', `<?xml version="1.0"?><sst xmlns="${NS}">${si}</sst>`);
  }
  const fmts = Object.entries(spec.numFmts ?? {})
    .map(([id, code]) => `<numFmt numFmtId="${id}" formatCode="${code.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"/>`)
    .join('');
  const xfs = (spec.xfs ?? [0, 14, 22]).map((id) => `<xf numFmtId="${id}"/>`).join('');
  zip.file(
    'xl/styles.xml',
    `<?xml version="1.0"?><styleSheet xmlns="${NS}">${fmts ? `<numFmts>${fmts}</numFmts>` : ''}<cellXfs>${xfs}</cellXfs></styleSheet>`,
  );
  return zip.generateAsync({ type: 'uint8array' });
}
