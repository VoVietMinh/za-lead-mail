// Quick validation script - run with: node test_excel.js <path-to-xlsx>
const XLSX = require('xlsx');
const path = require('path');

const WAITING_MARKER = '*** Waiting for processing ***';

function needsEmail(val) {
  if (val === null || val === undefined) return true;
  const s = String(val).trim();
  return s === '' || s === WAITING_MARKER;
}

function fixHyperlinkCells(ws) {
  const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
  for (let R = range.s.r; R <= range.e.r; R++) {
    for (let C = range.s.c; C <= range.e.c; C++) {
      const addr = XLSX.utils.encode_cell({ r: R, c: C });
      const cell = ws[addr];
      if (!cell) continue;
      const isEmpty = !cell.v || String(cell.v).trim() === '';
      if (isEmpty && cell.l && cell.l.Target) {
        const target = String(cell.l.Target).trim();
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
          const text = matches.map(m => m.replace(/<[^>]+>/g, '')).join('').trim();
          if (text) { cell.v = text; cell.w = text; cell.t = 's'; }
        }
      }
    }
  }
}

const filePath = process.argv[2];
if (!filePath) {
  console.error('Usage: node test_excel.js <path-to-xlsx>');
  process.exit(1);
}

const wb = XLSX.readFile(filePath, { cellStyles: true, cellDates: true, cellHyperlinks: true });
const ws = wb.Sheets[wb.SheetNames[0]];
fixHyperlinkCells(ws);

const allRows = XLSX.utils.sheet_to_json(ws, { defval: '', raw: false });
const keys = Object.keys(allRows[0] || {});
const websiteKey = keys.find(k => k.toLowerCase() === 'website') || 'Website';
const emailKeys = keys.filter(k => /^email/i.test(k));

console.log('Total rows:', allRows.length);
console.log('Email column keys:', emailKeys);
console.log('');

allRows.slice(0, 6).forEach((row, i) => {
  const web = row[websiteKey];
  const emails = {};
  emailKeys.forEach(k => { emails[k] = row[k]; });
  const needsProc = emailKeys.every(ek => needsEmail(row[ek]));
  console.log(`Row ${i} | needs:${needsProc} | website:${web ? web.substring(0, 45) : '(empty)'} | ${JSON.stringify(emails)}`);
});

const toProcess = allRows.filter(row => {
  const website = String(row[websiteKey] || '').trim();
  if (!website) return false;
  return emailKeys.every(ek => needsEmail(row[ek]));
});

console.log('');
console.log('==> Rows to process:', toProcess.length, '/', allRows.length);
if (toProcess[0]) {
  console.log('First to process:', toProcess[0]['Name'], '|', toProcess[0][websiteKey]);
}
