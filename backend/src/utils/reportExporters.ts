/**
 * Zero-dependency authentic PDF (1.4), CSV (UTF-8 BOM), and OOXML (.xlsx) generators
 * used by Module 16 Reports & Analytics so every report exports cleanly with real headers,
 * filters, timestamps, totals, and pagination.
 */

function xmlEscape(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function asciiSafePdfText(val: unknown): string {
  const s = String(val ?? '')
    .replace(/₹/g, 'INR ')
    .replace(/[^\x20-\x7E]/g, '?');
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

export function buildCsvBuffer(headers: string[], rows: Array<Array<string | number>>): Buffer {
  const esc = (v: string | number) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
  return Buffer.from(`\uFEFF${csv}`, 'utf8');
}

// CRC-32 table for ZIP archive entries
const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function createStoredZip(entries: Array<{ name: string; content: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const data = e.content;
    const crc = crc32(data);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8
    localHeader.writeUInt16LE(0, 8); // stored (no compression)
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(data.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);

    centralParts.push(central, nameBuf);
    offset += localHeader.length + nameBuf.length + data.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function colLetter(idx: number): string {
  let s = '';
  let n = idx + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function buildXlsxBuffer(params: {
  title: string;
  summaryRows: Array<[string, string | number]>;
  headers: string[];
  rows: Array<Array<string | number>>;
}): Buffer {
  const { title, summaryRows, headers, rows } = params;

  // Sheet 1: Summary
  const sumXmlRows = [
    `<row r="1"><c r="A1" t="inlineStr" s="1"><is><t>${xmlEscape(title)}</t></is></c></row>`,
    ...summaryRows.map(
      ([k, v], i) =>
        `<row r="${i + 3}"><c r="A${i + 3}" t="inlineStr" s="1"><is><t>${xmlEscape(k)}</t></is></c><c r="B${i + 3}" ${
          typeof v === 'number' ? 't="n"' : 't="inlineStr"'
        }>${typeof v === 'number' ? `<v>${v}</v>` : `<is><t>${xmlEscape(v)}</t></is>`}</c></row>`
    ),
  ].join('');
  const sheet1 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<cols><col min="1" max="1" width="32" customWidth="1"/><col min="2" max="2" width="44" customWidth="1"/></cols>
<sheetData>${sumXmlRows}</sheetData>
</worksheet>`;

  // Sheet 2: Data Table with frozen header & autoFilter
  const colWidths = headers.map((h, i) => {
    const maxLen = Math.max(h.length, ...rows.slice(0, 100).map((r) => String(r[i] ?? '').length));
    return `<col min="${i + 1}" max="${i + 1}" width="${Math.min(42, Math.max(14, maxLen + 4))}" customWidth="1"/>`;
  });
  const headerXml = `<row r="1">${headers
    .map((h, i) => `<c r="${colLetter(i)}1" t="inlineStr" s="1"><is><t>${xmlEscape(h)}</t></is></c>`)
    .join('')}</row>`;
  const dataXml = rows
    .map(
      (r, ri) =>
        `<row r="${ri + 2}">${headers
          .map((_, ci) => {
            const cell = r[ci] ?? '';
            const ref = `${colLetter(ci)}${ri + 2}`;
            if (typeof cell === 'number' && Number.isFinite(cell)) {
              return `<c r="${ref}" t="n"><v>${cell}</v></c>`;
            }
            return `<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(cell)}</t></is></c>`;
          })
          .join('')}</row>`
    )
    .join('');

  const lastCol = colLetter(Math.max(0, headers.length - 1));
  const lastRow = Math.max(1, rows.length + 1);
  const sheet2 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${colWidths.join('')}</cols>
<sheetData>${headerXml}${dataXml}</sheetData>
<autoFilter ref="A1:${lastCol}${lastRow}"/>
</worksheet>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>
<sheet name="Summary" sheetId="1" r:id="rId1"/>
<sheet name="Report Data" sheetId="2" r:id="rId2"/>
</sheets>
</workbook>`;

  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1D4ED8"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>
</styleSheet>`;

  return createStoredZip([
    { name: '[Content_Types].xml', content: Buffer.from(contentTypes, 'utf8') },
    { name: '_rels/.rels', content: Buffer.from(rootRels, 'utf8') },
    { name: 'xl/workbook.xml', content: Buffer.from(workbook, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', content: Buffer.from(wbRels, 'utf8') },
    { name: 'xl/styles.xml', content: Buffer.from(styles, 'utf8') },
    { name: 'xl/worksheets/sheet1.xml', content: Buffer.from(sheet1, 'utf8') },
    { name: 'xl/worksheets/sheet2.xml', content: Buffer.from(sheet2, 'utf8') },
  ]);
}

export function buildPdfBuffer(params: {
  title: string;
  platformName?: string;
  category: string;
  dateRangeLabel: string;
  appliedFiltersLabel: string;
  generatedAt: string;
  summaryItems: Array<[string, string | number]>;
  headers: string[];
  rows: Array<Array<string | number>>;
}): Buffer {
  const platform = params.platformName || 'RasahanHub Enterprise Admin';
  const rowsPerPage = 32;
  const dataChunks: Array<Array<Array<string | number>>> = [];
  if (params.rows.length === 0) dataChunks.push([]);
  else {
    for (let i = 0; i < params.rows.length; i += rowsPerPage) {
      dataChunks.push(params.rows.slice(i, i + rowsPerPage));
    }
  }

  const colWidth = Math.max(8, Math.floor(96 / Math.max(1, params.headers.length)));
  const formatLine = (cells: Array<string | number>) =>
    cells.map((c) => String(c ?? '').slice(0, colWidth - 1).padEnd(colWidth, ' ')).join(' ');

  const totalPages = dataChunks.length;
  const pageStreams: string[] = [];

  dataChunks.forEach((chunk, pageIdx) => {
    const ops: string[] = [];
    let y = 800;
    const addLine = (txt: string, bold = false, size = 9) => {
      ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf 36 ${y} Td (${asciiSafePdfText(txt)}) Tj ET`);
      y -= size + 5;
    };

    addLine(`${platform} - ${params.title}`, true, 13);
    addLine(`Category: ${params.category} | Date Range: ${params.dateRangeLabel}`, false, 8);
    addLine(`Filters: ${params.appliedFiltersLabel} | Generated: ${params.generatedAt}`, false, 8);
    if (pageIdx === 0 && params.summaryItems.length > 0) {
      y -= 4;
      addLine('Summary Metrics:', true, 9);
      for (const [k, v] of params.summaryItems.slice(0, 8)) {
        addLine(`  - ${k}: ${v}`, false, 8);
      }
    }
    y -= 6;
    addLine(formatLine(params.headers), true, 7);
    addLine('-'.repeat(Math.min(110, params.headers.length * (colWidth + 1))), false, 7);
    if (chunk.length === 0) {
      addLine('No records found for the selected filters.', false, 9);
    } else {
      for (const r of chunk) {
        addLine(formatLine(r), false, 7);
      }
    }
    ops.push(`BT /F1 8 Tf 36 28 Td (Page ${pageIdx + 1} of ${totalPages}) Tj ET`);
    pageStreams.push(ops.join('\n'));
  });

  // Assemble clean PDF 1.4 objects
  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: F1 Helvetica, 4: F2 Helvetica-Bold, then pairs of (Page, ContentStream)
  objects.push(`1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj`);
  const pageObjNums = pageStreams.map((_, i) => 5 + i * 2);
  objects.push(`2 0 obj << /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >> endobj`);
  objects.push(`3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Courier >> endobj`);
  objects.push(`4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >> endobj`);

  pageStreams.forEach((stream, i) => {
    const pObj = 5 + i * 2;
    const cObj = pObj + 1;
    const len = Buffer.byteLength(stream, 'utf8');
    objects.push(`${pObj} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cObj} 0 R >> endobj`);
    objects.push(`${cObj} 0 obj << /Length ${len} >> stream\n${stream}\nendstream endobj`);
  });

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += `${obj}\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}
