/*
 * Cronometer daily-summary CSV import.
 * Works as a browser global (window.CsvImport) and as a CommonJS module (for tests).
 *
 * Rules (from the spec):
 * - Columns are mapped by header name, never by position.
 * - The "Total" group row provides the daily totals.
 * - Non-Total group rows (Breakfast/Lunch/Dinner, ...) are only used to check
 *   that they sum to Total; a mismatch beyond a small tolerance adds a warning.
 * - Blank values are missing (null), not zero.
 * - A day is final only when its Completed column is true.
 * - Re-importing a date replaces that day's totals.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CsvImport = api;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Internal field name -> Cronometer header
  const FIELD_HEADERS = {
    energy: 'Energy (kcal)',
    protein: 'Protein (g)',
    netCarbs: 'Net Carbs (g)',
    fat: 'Fat (g)',
  };
  const REQUIRED_HEADERS = ['Date', 'Group', ...Object.values(FIELD_HEADERS), 'Completed'];
  const FIELD_KEYS = Object.keys(FIELD_HEADERS);

  // RFC 4180-style parser: handles quoted fields, escaped quotes, CRLF/LF.
  function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += c;
        }
      } else if (c === '"') {
        inQuotes = true;
      } else if (c === ',') {
        row.push(field);
        field = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += c;
      }
    }
    if (field !== '' || row.length > 0) {
      row.push(field);
      rows.push(row);
    }
    return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
  }

  // Accepts YYYY-MM-DD or M/D/YYYY. Returns YYYY-MM-DD or null.
  function parseDate(raw) {
    const s = String(raw || '').trim();
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
    if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
    return null;
  }

  // Blank -> null (missing). Non-numeric -> null as well.
  // Thousands separators (e.g. "1,800") are removed before parsing.
  function toNumber(raw) {
    if (raw === undefined || raw === null) return null;
    const t = String(raw).trim().replace(/,/g, '');
    if (t === '') return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  }

  function sumIfComplete(values) {
    if (values.some((v) => v === null)) return null;
    return values.reduce((a, b) => a + b, 0);
  }

  /**
   * Parse a Cronometer daily summary export.
   * Returns { days: { 'YYYY-MM-DD': { date, completed, total, groups, warnings } }, errors: [] }
   */
  function parseCronometerCsv(text) {
    const result = { days: {}, errors: [] };
    const rows = parseCsv(String(text || '').replace(/^\uFEFF/, ''));
    if (rows.length === 0) {
      result.errors.push('The file is empty.');
      return result;
    }

    const header = rows[0].map((h) => h.trim());
    const col = (name) => header.indexOf(name);
    const missing = REQUIRED_HEADERS.filter((h) => col(h) < 0);
    if (missing.length) {
      result.errors.push(`Missing column(s): ${missing.join(', ')}`);
      return result;
    }

    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const get = (name) => (col(name) < row.length ? row[col(name)] : '');
      const rowNo = r + 1;

      const date = parseDate(get('Date'));
      if (!date) {
        result.errors.push(`Row ${rowNo}: unrecognised date "${get('Date')}"`);
        continue;
      }

      const group = get('Group').trim();
      const values = {};
      for (const key of FIELD_KEYS) values[key] = toNumber(get(FIELD_HEADERS[key]));
      const completed = get('Completed').trim().toLowerCase() === 'true';

      const day = (result.days[date] ||= {
        date,
        completed: false,
        total: null,
        groups: {},
        warnings: [],
      });

      if (group.toLowerCase() === 'total') {
        day.total = values;
        day.completed = completed;
      } else if (group !== '') {
        day.groups[group] = values;
      }
    }

    for (const day of Object.values(result.days)) {
      if (!day.total) {
        day.warnings.push('No Total row for this day; totals not imported.');
        continue;
      }
      const groupRows = Object.values(day.groups);
      if (groupRows.length === 0) continue;
      for (const key of FIELD_KEYS) {
        const total = day.total[key];
        const sum = sumIfComplete(groupRows.map((g) => g[key]));
        if (total === null || sum === null) continue; // missing data: nothing to check
        const tolerance = Math.max(1, 0.02 * Math.abs(total));
        if (Math.abs(sum - total) > tolerance) {
          day.warnings.push(
            `${FIELD_HEADERS[key]}: Total is ${total} but the meal rows sum to ${round(sum)}.`
          );
        }
      }
    }

    return result;
  }

  function round(n) {
    return Math.round(n * 100) / 100;
  }

  /**
   * Merge parsed days into the stored days object, replacing the totals of
   * each imported date. Other per-day data (workout, meal checks) is kept.
   * Returns a new days object; the input is not mutated.
   */
  function applyImport(existingDays, parsed, importedAt) {
    const days = JSON.parse(JSON.stringify(existingDays || {}));
    for (const day of Object.values(parsed.days)) {
      if (!day.total) continue;
      const current = days[day.date] || { workout: false, workoutAt: null, meals: {}, treat: false };
      days[day.date] = {
        ...current,
        totals: {
          energy: day.total.energy,
          protein: day.total.protein,
          netCarbs: day.total.netCarbs,
          fat: day.total.fat,
          source: 'csv',
          completed: day.completed,
          warnings: day.warnings,
          importedAt: importedAt || new Date().toISOString(),
        },
      };
    }
    return days;
  }

  return {
    FIELD_HEADERS,
    REQUIRED_HEADERS,
    parseCsv,
    parseDate,
    toNumber,
    parseCronometerCsv,
    applyImport,
  };
});
