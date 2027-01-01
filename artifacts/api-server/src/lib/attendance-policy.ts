import { isWithinRetention } from "./retention-window";
import { isWorkDateWithinFutureLimit } from "./work-date";

export function isActiveAttendanceMember<T extends { deletedAt: Date | null }>(
  member: T | null | undefined,
): member is T & { deletedAt: null } {
  return Boolean(member && member.deletedAt === null);
}

export function isEditableAttendanceDate(workDate: string, now = new Date(), timeZone = "Asia/Ho_Chi_Minh"): boolean {
  return isWithinRetention(workDate, now, timeZone) && isWorkDateWithinFutureLimit(workDate, now, undefined, timeZone);
}
