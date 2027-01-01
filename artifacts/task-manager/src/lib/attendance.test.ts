import assert from 'node:assert/strict';
import test from 'node:test';
import { formatShortDayMonth } from './attendance';

test('formats a date as day and month without a year', () => {
  assert.equal(formatShortDayMonth('2026-02-05'), '05/02');
});

test('preserves an unrecognized date value', () => {
  assert.equal(formatShortDayMonth(''), '');
  assert.equal(formatShortDayMonth('2026-02'), '2026-02');
});


test('formats recorded timestamps in the runtime device timezone', () => {
  const value = '2026-12-31T18:30:00.000Z';
  const recordedAt = new Date(value);
  const actual = formatRecordedAt(value);
  assert.equal(actual.hm, new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit' }).format(recordedAt));
  assert.equal(actual.full, new Intl.DateTimeFormat('vi-VN', { dateStyle: 'long', timeStyle: 'short' }).format(recordedAt));
});

test('returns a safe fallback for invalid recorded timestamps', () => {
  assert.deepEqual(formatRecordedAt('not-a-date'), { hm: '—', full: 'Thời gian không hợp lệ' });
});
