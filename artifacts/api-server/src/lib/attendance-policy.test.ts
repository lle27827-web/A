import assert from "node:assert/strict";
import test from "node:test";
import { isActiveAttendanceMember, isEditableAttendanceDate } from "./attendance-policy";

test("attendance rejects deleted employees and records outside the five-year window", () => {
  assert.equal(isActiveAttendanceMember({ deletedAt: null }), true);
  assert.equal(isActiveAttendanceMember({ deletedAt: new Date() }), false);
  assert.equal(isActiveAttendanceMember(null), false);
});

test("attendance date policy uses the Vietnam calendar day at UTC boundary", () => {
  // 18:08 UTC on Dec 15 is already Dec 16 in Vietnam.
  const now = new Date("2026-12-15T18:08:00.000Z");
  assert.equal(isEditableAttendanceDate("2026-12-16", now), true);
  assert.equal(isEditableAttendanceDate("2026-12-17", now), false);
  assert.equal(isEditableAttendanceDate("2021-12-15", now), false);
  assert.equal(isEditableAttendanceDate("not-a-date", now), false);
});


test("attendance date policy follows the selected business timezone", () => {
  const now = new Date("2026-12-31T23:30:00.000Z");
  assert.equal(isEditableAttendanceDate("2026-12-31", now, "America/Los_Angeles"), true);
  assert.equal(isEditableAttendanceDate("2027-01-01", now, "America/Los_Angeles"), false);
  assert.equal(isEditableAttendanceDate("2027-01-01", now, "Asia/Ho_Chi_Minh"), true);
});
