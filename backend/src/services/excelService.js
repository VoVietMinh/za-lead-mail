const XLSX = require('xlsx');

const WAITING_MARKER = '*** Waiting for processing ***';

function needsEmail(val) {
  if (val === null || val === undefined) return true;
  const s = String(val).trim();
  return s === '' || s === WAITING_MARKER;
}

// Many Excel exporters store URLs/emails as hyperlinks with empty cell values.
// SheetJS exposes the real URL in cell.l.Target. This function copies those
// values into cell.v so sheet_to_json sees the real data.
function fixHyperlinkCells(ws) {
  const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
  for (let R = range.s.r; R <= range.e.r; R++) {
    for (let C = range.s.c; C <= range.e.c; C++) {
      const addr = XLSX.utils.encode_cell({ r: R, c: C });
      const cell = ws[addr];
      if (!cell) continue;

      const isEmpty = !cell.v || String(cell.v).trim() === '';

      if (isEmpty && cell.l && cell.l.Target) {
        const target = String(cell.l.Target).trim()
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"');
        if (target.toLowerCase().startsWith('mailto:')) {
          cell.v = target.replace(/^mailto:/i, '').split('?')[0].trim();
        } else {
          cell.v = target;
        }
        cell.w = cell.v;
        cell.t = 's';
        continue;
      }

      if (isEmpty && cell.r) {
        const matches = String(cell.r).match(/<t[^>]*>([^<]+)<\/t>/g);
        if (matches && matches.length) {
          const text = matches.map(function(m) { return m.replace(/<[^>]+>/g, ''); }).join('').trim();
          if (text) { cell.v = text; cell.w = text; cell.t = 's'; }
        }
      }
    }
  }
}

function readExcel(filePath) {
  const workbook = XLSX.readFile(filePath, {
    cellStyles: true,
    cellDates: true,
    cellHyperlinks: true,
  });
  const sheetName = workbook.SheetNames[0];
  const ws = workbook.Sheets[sheetName];
  fixHyperlinkCells(ws);

  const allRows = XLSX.utils.sheet_to_json(ws, { defval: '', raw: false });
  const totalRows = allRows.length;

  if (totalRows === 0) {
    return { rows: [], prefilledRows: [], sheetName: sheetName, totalRows: 0, websiteKey: 'Website', emailKey: 'Email', emailKeys: [], allRows: [] };
  }

  const keys = Object.keys(allRows[0]);
  const websiteKey = keys.find(function(k) { return k.toLowerCase() === 'website'; }) || 'Website';
  const emailKeys = keys.filter(function(k) { return k.toLowerCase().startsWith('email'); });
  const primaryEmailKey = emailKeys[0] || 'Email';

  // Rows that need scraping: have a website but ALL email columns are empty/waiting
  const rows = allRows
    .map(function(row, idx) { return Object.assign({}, row, { __rowIndex: idx }); })
    .filter(function(row) {
      const website = String(row[websiteKey] || '').trim();
      if (!website) return false;
      if (emailKeys.length === 0) return true;
      return emailKeys.every(function(ek) { return needsEmail(row[ek]); });
    });

  // Rows that already have an email: copy the existing email into "Email Search"
  const prefilledRows = allRows
    .map(function(row, idx) { return Object.assign({}, row, { __rowIndex: idx }); })
    .filter(function(row) {
      const website = String(row[websiteKey] || '').trim();
      if (!website) return false;
      if (emailKeys.length === 0) return false;
      return emailKeys.some(function(ek) { return !needsEmail(row[ek]); });
    });

  return { rows: rows, prefilledRows: prefilledRows, sheetName: sheetName, totalRows: totalRows, websiteKey: websiteKey, emailKey: primaryEmailKey, emailKeys: emailKeys, allRows: allRows };
}

function writeResultExcel(inputFile, outputFile, results) {
  const workbook = XLSX.readFile(inputFile, {
    cellStyles: true,
    cellDates: true,
    cellHyperlinks: true,
  });
  const sheetName = workbook.SheetNames[0];
  const ws = workbook.Sheets[sheetName];
  fixHyperlinkCells(ws);

  const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');

  let emailSearchCol = -1;
  for (let C = range.s.c; C <= range.e.c; C++) {
    const cell = ws[XLSX.utils.encode_cell({ r: 0, c: C })];
    if (cell && String(cell.v).trim() === 'Email Search') {
      emailSearchCol = C;
      break;
    }
  }

  if (emailSearchCol === -1) {
    emailSearchCol = range.e.c + 1;
    const hdrAddr = XLSX.utils.encode_cell({ r: 0, c: emailSearchCol });
    ws[hdrAddr] = {
      t: 's',
      v: 'Email Search',
      s: {
        font: { bold: true, color: { rgb: 'FFFFFF' } },
        fill: { fgColor: { rgb: '2563EB' } },
        alignment: { horizontal: 'center' },
      },
    };
    range.e.c = emailSearchCol;
    ws['!ref'] = XLSX.utils.encode_range(range);
  }

  if (!ws['!cols']) ws['!cols'] = [];
  ws['!cols'][emailSearchCol] = { wch: 38 };

  results.forEach(function(r) {
    const addr = XLSX.utils.encode_cell({ r: r.rowIndex + 1, c: emailSearchCol });
    ws[addr] = { t: 's', v: r.email || '' };
  });

  XLSX.writeFile(workbook, outputFile);
}

module.exports = { readExcel: readExcel, writeResultExcel: writeResultExcel, needsEmail: needsEmail };
