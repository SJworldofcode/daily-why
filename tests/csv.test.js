const test = require('node:test');
const assert = require('node:assert/strict');
const Csv = require('../csv.js');

const HEADER =
  'Date,Group,Energy (kcal),Protein (g),Net Carbs (g),Fat (g),Completed';

function csv(...lines) {
  return [HEADER, ...lines].join('\n');
}

test('maps columns by header name, not position', () => {
  const text =
    'Completed,Fat (g),Net Carbs (g),Protein (g),Energy (kcal),Group,Date\n' +
    'true,40,90,120,1800,Total,2026-12-19';
  const out = Csv.parseCronometerCsv(text);
  assert.deepEqual(out.errors, []);
  const day = out.days['2026-12-19'];
  assert.equal(day.total.energy, 1800);
  assert.equal(day.total.protein, 120);
  assert.equal(day.total.netCarbs, 90);
  assert.equal(day.total.fat, 40);
});

test('reports missing required headers instead of guessing', () => {
  const out = Csv.parseCronometerCsv('Date,Group,Energy (kcal)\n2026-12-19,Total,1800');
  assert.equal(out.errors.length, 1);
  assert.match(out.errors[0], /Missing column/);
  assert.deepEqual(out.days, {});
});

test('blank values are missing (null), not zero', () => {
  const out = Csv.parseCronometerCsv(csv('2026-12-19,Total,1800,,90,,true'));
  const t = out.days['2026-12-19'].total;
  assert.equal(t.energy, 1800);
  assert.equal(t.protein, null);
  assert.equal(t.fat, null);
});

test('uses the Total row and ignores meal rows for the totals', () => {
  const out = Csv.parseCronometerCsv(
    csv(
      '2026-12-19,Breakfast,500,30,20,15,true',
      '2026-12-19,Lunch,700,40,30,20,true',
      '2026-12-19,Total,1200,70,50,35,true'
    )
  );
  const day = out.days['2026-12-19'];
  assert.equal(day.total.energy, 1200);
  assert.deepEqual(day.warnings, []);
});

test('flags a warning when meal rows do not sum to Total', () => {
  const out = Csv.parseCronometerCsv(
    csv(
      '2026-12-19,Breakfast,500,30,20,15,true',
      '2026-12-19,Lunch,700,40,30,20,true',
      '2026-12-19,Total,1500,70,50,35,true'
    )
  );
  const warnings = out.days['2026-12-19'].warnings;
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Energy/);
});

test('small rounding differences within tolerance do not warn', () => {
  const out = Csv.parseCronometerCsv(
    csv(
      '2026-12-19,Breakfast,500.2,30,20,15,true',
      '2026-12-19,Lunch,700.1,40,30,20,true',
      '2026-12-19,Total,1200,70,50,35,true'
    )
  );
  assert.deepEqual(out.days['2026-12-19'].warnings, []);
});

test('missing values in meal rows skip the Total check', () => {
  const out = Csv.parseCronometerCsv(
    csv(
      '2026-12-19,Breakfast,500,,20,15,true',
      '2026-12-19,Lunch,700,40,30,20,true',
      '2026-12-19,Total,1200,70,50,35,true'
    )
  );
  assert.deepEqual(out.days['2026-12-19'].warnings, []);
});

test('Completed flag is read from the Total row', () => {
  const out = Csv.parseCronometerCsv(
    csv('2026-12-18,Total,1800,110,90,60,true', '2026-12-19,Total,900,50,40,30,false')
  );
  assert.equal(out.days['2026-12-18'].completed, true);
  assert.equal(out.days['2026-12-19'].completed, false);
});

test('re-importing a date replaces that day totals and keeps other data', () => {
  const first = Csv.parseCronometerCsv(csv('2026-12-19,Total,1800,110,90,60,true'));
  let days = Csv.applyImport({}, first, '2026-12-19T10:00:00Z');
  days['2026-12-19'].workout = true; // user data must survive a re-import

  const second = Csv.parseCronometerCsv(csv('2026-12-19,Total,1900,120,95,55,true'));
  days = Csv.applyImport(days, second, '2026-12-19T11:00:00Z');

  const d = days['2026-12-19'];
  assert.equal(d.totals.energy, 1900);
  assert.equal(d.totals.protein, 120);
  assert.equal(d.totals.importedAt, '2026-12-19T11:00:00Z');
  assert.equal(d.workout, true);
});

test('applyImport does not mutate the existing days object', () => {
  const existing = { '2026-12-19': { workout: false, meals: {}, treat: false, totals: null } };
  const parsed = Csv.parseCronometerCsv(csv('2026-12-19,Total,1800,110,90,60,true'));
  Csv.applyImport(existing, parsed);
  assert.equal(existing['2026-12-19'].totals, null);
});

test('handles quoted fields, CRLF line endings and M/D/YYYY dates', () => {
  const text = `${HEADER}\r\n"12/19/2026","Total","1,800",110,90,60,"TRUE"\r\n`;
  const out = Csv.parseCronometerCsv(text);
  assert.deepEqual(out.errors, []);
  const day = out.days['2026-12-19'];
  assert.equal(day.total.energy, 1800);
  assert.equal(day.completed, true);
});

test('day without a Total row is skipped with a warning', () => {
  const out = Csv.parseCronometerCsv(csv('2026-12-19,Breakfast,500,30,20,15,true'));
  const day = out.days['2026-12-19'];
  assert.equal(day.total, null);
  assert.match(day.warnings[0], /No Total row/);
  const days = Csv.applyImport({}, out);
  assert.equal(days['2026-12-19'], undefined);
});
