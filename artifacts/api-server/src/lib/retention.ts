import { sql } from "drizzle-orm";
import {
  attendanceTable,
  cardUsageHistoryTable,
  db,
  isPartitionedStorageEnabled,
  readPartitionedTable,
  serviceSessionsTable,
  withBusinessRegistryClient,
} from "@workspace/db";
import { retentionCutoffDate } from "./retention-window";
import { deleteMutation, upsertMutation } from "./partitioned-mutations";
import { commitRetentionMutationBatches } from "./retention-batches";
import { MassageError } from "./massage";

export type RetentionYearSummary = {
  year: number;
  attendanceCount: number;
  serviceSessionCount: number;
  cardUseCount: number;
};

const LEGACY_DEFAULT_BUSINESS_ID = "00000000-0000-4000-8000-000000000001";

export async function listFacilityHistoryYears(businessId = LEGACY_DEFAULT_BUSINESS_ID): Promise<RetentionYearSummary[]> {
  if (isPartitionedStorageEnabled()) {
    const [attendanceRaw, sessionsRaw] = await Promise.all([
      readPartitionedTable("attendance", { businessId }),
      readPartitionedTable("service_sessions", { businessId }),
    ]);
    const attendance = attendanceRaw as unknown as (typeof attendanceTable.$inferSelect)[];
    const sessions = sessionsRaw as unknown as (typeof serviceSessionsTable.$inferSelect)[];
    const years = new Map<number, RetentionYearSummary>();
    for (const row of attendance) {
      const year = Number(row.workDate.slice(0, 4));
      const summary = years.get(year) ?? { year, attendanceCount: 0, serviceSessionCount: 0, cardUseCount: 0 };
      summary.attendanceCount += 1;
      years.set(year, summary);
    }
    for (const row of sessions) {
      const year = Number(row.workDate.slice(0, 4));
      const summary = years.get(year) ?? { year, attendanceCount: 0, serviceSessionCount: 0, cardUseCount: 0 };
      summary.serviceSessionCount += 1;
      if (row.cardId !== null) summary.cardUseCount += 1;
      years.set(year, summary);
    }
    return [...years.values()].sort((a, b) => b.year - a.year);
  }
  const result = await db.execute(sql`
    SELECT year,
      sum(attendance_count)::int AS "attendanceCount",
      sum(service_session_count)::int AS "serviceSessionCount",
      sum(card_use_count)::int AS "cardUseCount"
    FROM (
      SELECT extract(year FROM work_date)::int AS year,
        count(*)::int AS attendance_count,
        0::int AS service_session_count,
        0::int AS card_use_count
      FROM public.attendance
      WHERE business_id = ${businessId}
      GROUP BY 1

      UNION ALL

      SELECT extract(year FROM work_date)::int AS year,
        0::int AS attendance_count,
        count(*)::int AS service_session_count,
        count(*) FILTER (WHERE card_id IS NOT NULL)::int AS card_use_count
      FROM public.service_sessions
      WHERE business_id = ${businessId}
      GROUP BY 1
    ) AS yearly_history
    GROUP BY year
    ORDER BY year DESC
  `);

  return result.rows.map((row) => {
    const record = row as Record<string, unknown>;
    return {
      year: Number(record.year),
      attendanceCount: Number(record.attendanceCount),
      serviceSessionCount: Number(record.serviceSessionCount),
      cardUseCount: Number(record.cardUseCount),
    };
  });
}

export async function deleteFacilityHistoryYear(
  year: number,
  operationId?: string,
  businessId = LEGACY_DEFAULT_BUSINESS_ID,
) {
  void year; void operationId; void businessId;
  throw new MassageError(410, "Xóa theo năm đã được thay bằng xóa lịch sử quá 5 năm.");
  const startDate = `${year}-01-01`;
  const endDate = `${year + 1}-01-01`;

  if (isPartitionedStorageEnabled()) {
    const result = await deleteFacilityHistoryDateRange({
      fromDate: startDate,
      toDate: `${year}-12-31`,
    }, operationId, businessId);
    return { year, ...result };
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL lock_timeout = '15s'`);
    await tx.execute(sql`SET LOCAL statement_timeout = '120s'`);
    await tx.execute(sql`
      SELECT pg_advisory_xact_lock(hashtextextended('so-cong:history-retention', 0))
    `);

    const archived = await tx.execute(sql`
      WITH inserted AS (
        INSERT INTO public.card_usage_history (
          business_id, source_session_id, card_id, member_id, employee_name, customer_name,
          service_type, service_type_id, work_date, minutes, customer_hourly_rate,
          customer_charge, hourly_rate, earnings, is_night_shift, note, created_at
        )
        SELECT
          business_id, id, card_id, member_id, employee_name, customer_name,
          service_type, service_type_id, work_date, minutes, customer_hourly_rate,
          customer_charge, hourly_rate, earnings, is_night_shift, note, created_at
        FROM public.service_sessions
        WHERE business_id = ${businessId} AND card_id IS NOT NULL
          AND work_date >= ${startDate}::date
          AND work_date < ${endDate}::date
        ON CONFLICT (source_session_id) DO NOTHING
        RETURNING 1
      )
      SELECT count(*)::int AS count FROM inserted
    `);

    const deletedSessions = await tx.execute(sql`
      WITH deleted AS (
        DELETE FROM public.service_sessions
        WHERE business_id = ${businessId}
          AND work_date >= ${startDate}::date
          AND work_date < ${endDate}::date
        RETURNING 1
      )
      SELECT count(*)::int AS count FROM deleted
    `);
    const deletedAttendance = await tx.execute(sql`
      WITH deleted AS (
        DELETE FROM public.attendance
        WHERE business_id = ${businessId}
          AND work_date >= ${startDate}::date
          AND work_date < ${endDate}::date
        RETURNING 1
      )
      SELECT count(*)::int AS count FROM deleted
    `);
    return {
      year,
      deletedAttendance: Number(deletedAttendance.rows[0]?.count ?? 0),
      deletedServiceSessions: Number(deletedSessions.rows[0]?.count ?? 0),
      archivedCardUses: Number(archived.rows[0]?.count ?? 0),
    };
  });
}

export type RetentionDateRange = {
  fromDate: string;
  toDate: string;
};

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function validateRetentionDateRange(range: RetentionDateRange): RetentionDateRange {
  if (!isCalendarDate(range.fromDate) || !isCalendarDate(range.toDate)) {
    throw new MassageError(400, "Ngày cần dùng định dạng YYYY-MM-DD hợp lệ.");
  }
  if (range.fromDate > range.toDate) {
    throw new MassageError(400, "Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc.");
  }
  return range;
}

export function isWithinRetentionDateRange(workDate: string, range: RetentionDateRange): boolean {
  return workDate >= range.fromDate && workDate <= range.toDate;
}

type AttendanceHistoryRow = Pick<typeof attendanceTable.$inferSelect, "id" | "workDate">;
type ServiceHistoryRow = Pick<
  typeof serviceSessionsTable.$inferSelect,
  | "businessId"
  | "id"
  | "cardId"
  | "memberId"
  | "employeeName"
  | "customerName"
  | "serviceType"
  | "serviceTypeId"
  | "workDate"
  | "minutes"
  | "customerHourlyRate"
  | "customerCharge"
  | "hourlyRate"
  | "earnings"
  | "isNightShift"
  | "note"
  | "createdAt"
>;
type ArchivedCardUseRow = Pick<typeof cardUsageHistoryTable.$inferSelect, "sourceSessionId">;

export function buildPartitionedHistoryDeleteMutations(
  attendanceRows: readonly AttendanceHistoryRow[],
  sessionRows: readonly ServiceHistoryRow[],
  historyRows: readonly ArchivedCardUseRow[],
  range: RetentionDateRange,
) {
  const attendance = attendanceRows.filter((row) => isWithinRetentionDateRange(row.workDate, range));
  const sessions = sessionRows.filter((row) => row.cardId === null && isWithinRetentionDateRange(row.workDate, range));
  const archivedSourceIds = new Set(historyRows.map((row) => row.sourceSessionId));
  const cardUsesToArchive = sessions.filter(
    (row) => row.cardId !== null && !archivedSourceIds.has(row.id),
  );
  const mutations = [
    ...cardUsesToArchive.map((row) => upsertMutation("card_usage_history", row.id, {
      businessId: row.businessId,
      sourceSessionId: row.id,
      cardId: row.cardId!,
      memberId: row.memberId,
      employeeName: row.employeeName,
      customerName: row.customerName,
      serviceType: row.serviceType,
      serviceTypeId: row.serviceTypeId,
      workDate: row.workDate,
      minutes: row.minutes,
      customerHourlyRate: row.customerHourlyRate,
      customerCharge: row.customerCharge,
      hourlyRate: row.hourlyRate,
      earnings: row.earnings,
      isNightShift: row.isNightShift,
      note: row.note,
      createdAt: row.createdAt,
    })),
    ...sessions.map((row) => deleteMutation("service_sessions", row.id)),
    ...attendance.map((row) => deleteMutation("attendance", row.id)),
  ];
  return {
    mutations,
    deletedAttendance: attendance.length,
    deletedServiceSessions: sessions.length,
    archivedCardUses: cardUsesToArchive.length,
  };
}

/**
 * Count only the selected date range. The work_date indexes keep the preview
 * from scanning unrelated history; the response contains counts, not records.
 */
export async function previewFacilityHistoryDateRange(
  input: RetentionDateRange,
  businessId = LEGACY_DEFAULT_BUSINESS_ID,
) {
  const { fromDate, toDate } = validateRetentionDateRange(input);
  if (isPartitionedStorageEnabled()) {
    const [attendanceRaw, sessionsRaw] = await Promise.all([
      readPartitionedTable("attendance", { businessId }),
      readPartitionedTable("service_sessions", { businessId }),
    ]);
    const attendance = (attendanceRaw as unknown as (typeof attendanceTable.$inferSelect)[])
      .filter((row) => isWithinRetentionDateRange(row.workDate, { fromDate, toDate }));
    const sessions = (sessionsRaw as unknown as (typeof serviceSessionsTable.$inferSelect)[])
      .filter((row) => isWithinRetentionDateRange(row.workDate, { fromDate, toDate }));
    return {
      fromDate,
      toDate,
      attendanceCount: attendance.length,
      serviceSessionCount: sessions.length,
      cardUseCount: sessions.filter((row) => row.cardId !== null).length,
    };
  }

  const result = await db.execute(sql`
    SELECT
      (SELECT count(*)::int FROM public.attendance
        WHERE business_id = ${businessId}
          AND work_date >= ${fromDate}::date AND work_date <= ${toDate}::date) AS "attendanceCount",
      sessions.service_session_count AS "serviceSessionCount",
      sessions.card_use_count AS "cardUseCount"
    FROM (
      SELECT
        count(*)::int AS service_session_count,
        count(*) FILTER (WHERE card_id IS NOT NULL)::int AS card_use_count
      FROM public.service_sessions
      WHERE business_id = ${businessId}
        AND work_date >= ${fromDate}::date AND work_date <= ${toDate}::date
    ) AS sessions
  `);
  const row = result.rows[0] as Record<string, unknown>;
  return {
    fromDate,
    toDate,
    attendanceCount: Number(row.attendanceCount ?? 0),
    serviceSessionCount: Number(row.serviceSessionCount ?? 0),
    cardUseCount: Number(row.cardUseCount ?? 0),
  };
}

/**
 * Delete only facility attendance and service sessions in an inclusive date
 * range. Card-use snapshots are inserted first in the same transaction, so
 * card balances never change and the permanent usage ledger remains intact.
 */
export async function deleteFacilityHistoryDateRange(
  input: RetentionDateRange,
  operationId?: string,
  businessId = LEGACY_DEFAULT_BUSINESS_ID,
) {
  void input; void operationId; void businessId;
  throw new MassageError(410, "Xóa theo khoảng ngày đã được tắt. Chỉ hỗ trợ xóa dữ liệu quá 5 năm.");
  const { fromDate, toDate } = validateRetentionDateRange(input);
  if (isPartitionedStorageEnabled()) {
    const [attendanceRaw, sessionsRaw, historyRaw] = await Promise.all([
      readPartitionedTable("attendance", { businessId }),
      readPartitionedTable("service_sessions", { businessId }),
      readPartitionedTable("card_usage_history", { businessId }),
    ]);
    const history = historyRaw as unknown as (typeof cardUsageHistoryTable.$inferSelect)[];
    const deletion = buildPartitionedHistoryDeleteMutations(
      attendanceRaw as unknown as AttendanceHistoryRow[],
      sessionsRaw as unknown as ServiceHistoryRow[],
      history,
      { fromDate, toDate },
    );
    if (deletion.mutations.length > 0) {
      await commitRetentionMutationBatches(deletion.mutations, {
        requestId: operationId,
        action: "retention.manual-delete-range",
        rangeKey: `${businessId}:${fromDate}:${toDate}`,
      });
    }
    return {
      fromDate,
      toDate,
      deletedAttendance: deletion.deletedAttendance,
      deletedServiceSessions: deletion.deletedServiceSessions,
      archivedCardUses: deletion.archivedCardUses,
    };
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL lock_timeout = '15s'`);
    await tx.execute(sql`SET LOCAL statement_timeout = '120s'`);
    await tx.execute(sql`
      SELECT pg_advisory_xact_lock(hashtextextended('so-cong:history-retention', 0))
    `);

    const archived = await tx.execute(sql`
      WITH inserted AS (
        INSERT INTO public.card_usage_history (
          business_id, source_session_id, card_id, member_id, employee_name, customer_name,
          service_type, service_type_id, work_date, minutes, customer_hourly_rate,
          customer_charge, hourly_rate, earnings, is_night_shift, note, created_at
        )
        SELECT
          business_id, id, card_id, member_id, employee_name, customer_name,
          service_type, service_type_id, work_date, minutes, customer_hourly_rate,
          customer_charge, hourly_rate, earnings, is_night_shift, note, created_at
        FROM public.service_sessions
        WHERE business_id = ${businessId} AND card_id IS NOT NULL
          AND work_date >= ${fromDate}::date
          AND work_date <= ${toDate}::date
        ON CONFLICT (source_session_id) DO NOTHING
        RETURNING 1
      )
      SELECT count(*)::int AS count FROM inserted
    `);
    const deletedSessions = await tx.execute(sql`
      WITH deleted AS (
        DELETE FROM public.service_sessions
        WHERE business_id = ${businessId}
          AND work_date >= ${fromDate}::date
          AND work_date <= ${toDate}::date
        RETURNING 1
      )
      SELECT count(*)::int AS count FROM deleted
    `);
    const deletedAttendance = await tx.execute(sql`
      WITH deleted AS (
        DELETE FROM public.attendance
        WHERE business_id = ${businessId}
          AND work_date >= ${fromDate}::date
          AND work_date <= ${toDate}::date
        RETURNING 1
      )
      SELECT count(*)::int AS count FROM deleted
    `);

    return {
      fromDate,
      toDate,
      deletedAttendance: Number(deletedAttendance.rows[0]?.count ?? 0),
      deletedServiceSessions: Number(deletedSessions.rows[0]?.count ?? 0),
      archivedCardUses: Number(archived.rows[0]?.count ?? 0),
    };
  });
}

type BusinessRetentionConfig = { businessId: string; timeZone: string };

async function getBusinessRetentionConfig(businessId: string): Promise<BusinessRetentionConfig> {
  const result = await withBusinessRegistryClient((client) => client.query(
    `SELECT id::text AS business_id, COALESCE(NULLIF(time_zone, ''), 'Asia/Ho_Chi_Minh') AS time_zone FROM public.businesses WHERE id = $1::uuid AND active = true`,
    [businessId],
  ));
  const row = result.rows[0];
  if (!row) throw new MassageError(404, "Không tìm thấy doanh nghiệp đang hoạt động.");
  return { businessId: String(row.business_id), timeZone: String(row.time_zone) };
}

export async function getBusinessRetentionTimeZone(businessId: string): Promise<string> {
  return (await getBusinessRetentionConfig(businessId)).timeZone;
}

async function listBusinessRetentionConfigs(): Promise<BusinessRetentionConfig[]> {
  const result = await withBusinessRegistryClient((client) => client.query(
    `SELECT id::text AS business_id, COALESCE(NULLIF(time_zone, ''), 'Asia/Ho_Chi_Minh') AS time_zone FROM public.businesses WHERE active = true ORDER BY id`,
  ));
  return result.rows.map((row) => ({ businessId: String(row.business_id), timeZone: String(row.time_zone) }));
}

export async function previewExpiredHistoryForBusiness(businessId: string) {
  const config = await getBusinessRetentionConfig(businessId);
  const cutoffDate = retentionCutoffDate(new Date(), config.timeZone);
  if (isPartitionedStorageEnabled()) {
    const [attendanceRaw, sessionsRaw] = await Promise.all([
      readPartitionedTable("attendance", { businessId }),
      readPartitionedTable("service_sessions", { businessId }),
    ]);
    const attendance = (attendanceRaw as unknown as (typeof attendanceTable.$inferSelect)[]).filter((row) => row.businessId === businessId && row.workDate < cutoffDate);
    const sessions = (sessionsRaw as unknown as (typeof serviceSessionsTable.$inferSelect)[]).filter((row) => row.businessId === businessId && row.workDate < cutoffDate);
    return { businessId, cutoffDate, timeZone: config.timeZone, attendanceCount: attendance.length, serviceSessionCount: sessions.filter((row) => row.cardId === null).length, protectedCardSessionCount: sessions.filter((row) => row.cardId !== null).length };
  }
  const result = await db.execute(sql`SELECT (SELECT count(*)::int FROM public.attendance WHERE business_id = ${businessId} AND work_date < ${cutoffDate}::date) AS attendance_count, (SELECT count(*)::int FROM public.service_sessions WHERE business_id = ${businessId} AND card_id IS NULL AND work_date < ${cutoffDate}::date) AS service_session_count, (SELECT count(*)::int FROM public.service_sessions WHERE business_id = ${businessId} AND card_id IS NOT NULL AND work_date < ${cutoffDate}::date) AS protected_card_session_count`);
  const row = result.rows[0] as Record<string, unknown>;
  return { businessId, cutoffDate, timeZone: config.timeZone, attendanceCount: Number(row.attendance_count ?? 0), serviceSessionCount: Number(row.service_session_count ?? 0), protectedCardSessionCount: Number(row.protected_card_session_count ?? 0) };
}

export async function deleteExpiredHistoryForBusiness(businessId: string, operationId?: string, expectedCutoffDate?: string) {
  const config = await getBusinessRetentionConfig(businessId);
  const cutoffDate = retentionCutoffDate(new Date(), config.timeZone);
  if (expectedCutoffDate && expectedCutoffDate !== cutoffDate) {
    throw new MassageError(409, "Mốc lưu trữ đã thay đổi. Hãy tải lại bản xem trước trước khi xác nhận xóa.");
  }
  if (isPartitionedStorageEnabled()) {
    const [attendanceRaw, sessionsRaw] = await Promise.all([
      readPartitionedTable("attendance", { businessId }),
      readPartitionedTable("service_sessions", { businessId }),
    ]);
    const allSessions = sessionsRaw as unknown as (typeof serviceSessionsTable.$inferSelect)[];
    const attendance = (attendanceRaw as unknown as (typeof attendanceTable.$inferSelect)[]).filter((row) => row.businessId === businessId && row.workDate < cutoffDate);
    const sessions = allSessions.filter((row) => row.businessId === businessId && row.cardId === null && row.workDate < cutoffDate);
    const mutations = [...sessions.map((row) => deleteMutation("service_sessions", row.id)), ...attendance.map((row) => deleteMutation("attendance", row.id))];
    if (mutations.length) await commitRetentionMutationBatches(mutations, { requestId: operationId, action: "retention.cleanup", rangeKey: `${businessId}:before:${cutoffDate}` });
    return { businessId, cutoffDate, timeZone: config.timeZone, deletedAttendance: attendance.length, deletedServiceSessions: sessions.length, preservedCardSessions: allSessions.filter((row) => row.businessId === businessId && row.cardId !== null && row.workDate < cutoffDate).length, archivedCardUses: 0 };
  }
  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL lock_timeout = '15s'`);
    await tx.execute(sql`SET LOCAL statement_timeout = '120s'`);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`so-cong:history-retention:${businessId}`}, 0))`);
    const deletedSessions = await tx.execute(sql`DELETE FROM public.service_sessions WHERE business_id = ${businessId} AND card_id IS NULL AND work_date < ${cutoffDate}::date RETURNING id`);
    const deletedAttendance = await tx.execute(sql`DELETE FROM public.attendance WHERE business_id = ${businessId} AND work_date < ${cutoffDate}::date RETURNING id`);
    const protectedCards = await tx.execute(sql`SELECT count(*)::int AS count FROM public.service_sessions WHERE business_id = ${businessId} AND card_id IS NOT NULL AND work_date < ${cutoffDate}::date`);
    return { businessId, cutoffDate, timeZone: config.timeZone, deletedAttendance: deletedAttendance.rows.length, deletedServiceSessions: deletedSessions.rows.length, preservedCardSessions: Number((protectedCards.rows[0] as Record<string, unknown> | undefined)?.count ?? 0), archivedCardUses: 0 };
  });
}

/** Process active tenants independently. Every deletion is tenant-scoped; all card-related rows remain untouched. */
export async function cleanupExpiredHistory() {
  const businesses = await listBusinessRetentionConfigs();
  const results: Array<Record<string, unknown>> = [];
  const totals = { deletedAttendance: 0, deletedServiceSessions: 0, preservedCardSessions: 0 };
  for (const business of businesses) {
    try {
      const result = await deleteExpiredHistoryForBusiness(business.businessId);
      results.push({ ...result, success: true });
      totals.deletedAttendance += result.deletedAttendance;
      totals.deletedServiceSessions += result.deletedServiceSessions;
      totals.preservedCardSessions += result.preservedCardSessions;
    } catch (error) {
      // A tenant failure must not prevent retention from processing other tenants.
      results.push({
        businessId: business.businessId,
        success: false,
        error: error instanceof Error ? error.name : "UnknownError",
      });
    }
  }
  return {
    processedBusinesses: businesses.length,
    failedBusinesses: results.filter((result) => result.success === false).length,
    results,
    totals,
  };
}
