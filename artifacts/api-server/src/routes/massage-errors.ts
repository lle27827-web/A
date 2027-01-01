import type { Request, RequestHandler, Response } from "express";
import { randomUUID } from "node:crypto";
import { PartitionStorageError } from "@workspace/db";
import { MassageError } from "../lib/massage-common";

export function parseInput<T>(schema: {
  safeParse(value: unknown): { success: true; data: T } | { success: false; error: unknown };
}, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new MassageError(400, "Thông tin nhập không hợp lệ. Kiểm tra các trường và giới hạn số giờ, số tiền.");
  return parsed.data;
}

function safeErrorTrace(error: unknown): {
  errorCauseTypes: string[];
  errorStackFrames: string[];
} {
  const errorCauseTypes: string[] = [];
  const errorStackFrames: string[] = [];
  let current: unknown = error;

  for (let depth = 0; depth < 4; depth += 1) {
    if (!current || typeof current !== "object") break;
    const item = current as { name?: unknown; stack?: unknown; cause?: unknown };
    const name = typeof item.name === "string" ? item.name.slice(0, 100) : "unknown";
    errorCauseTypes.push(name);

    // Keep stack locations only. Never log the first line (error message), SQL,
    // parameters, customer values, or arbitrary exception properties.
    if (typeof item.stack === "string") {
      const frames = item.stack.split("\n").slice(1, 9)
        .map((line) => line.trim())
        .filter((line) => line.startsWith('at ') || /^[A-Za-z_$][\\w$]*@/.test(line))
        .map((line) => line.slice(0, 300));
      errorStackFrames.push(...frames);
    }
    current = item.cause;
  }

  return {
    errorCauseTypes,
    errorStackFrames: errorStackFrames.slice(0, 16),
  };
}

function safeDatabaseDiagnostics(error: unknown): {
  errorType: string;
  databaseCode?: string;
  databaseTable?: string;
  databaseColumn?: string;
  databaseConstraint?: string;
  databasePosition?: number;
  databaseRoutine?: string;
  databaseFile?: string;
  databaseLine?: number;
  storageCode?: string;
  storageStatus?: number;
} {
  const details = getDatabaseErrorDetails(error);
  const storageCode = error instanceof PartitionStorageError ? error.code : undefined;
  const identifier = (value: unknown) =>
    typeof value === "string" && /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(value)
      ? value
      : undefined;
  const code = typeof details.code === "string" && /^[A-Z0-9_]{1,16}$/.test(details.code)
    ? details.code
    : undefined;

  return {
    errorType: error instanceof Error ? error.name : "unknown",
    ...(code ? { databaseCode: code } : {}),
    ...(identifier(details.table) ? { databaseTable: identifier(details.table) } : {}),
    ...(identifier(details.column) ? { databaseColumn: identifier(details.column) } : {}),
    ...(identifier(details.constraint) ? { databaseConstraint: identifier(details.constraint) } : {}),
    ...(typeof details.position === "string" && /^\\d{1,8}$/.test(details.position)
      ? { databasePosition: Number(details.position) } : {}),
    ...(identifier(details.routine) ? { databaseRoutine: identifier(details.routine) } : {}),
    ...(typeof details.file === "string" && /^[a-zA-Z0-9_./-]{1,160}$/.test(details.file)
      ? { databaseFile: details.file } : {}),
    ...(typeof details.line === "string" && /^\\d{1,8}$/.test(details.line)
      ? { databaseLine: Number(details.line) } : {}),
    ...(storageCode ? { storageCode } : {}),
    ...(error instanceof PartitionStorageError ? { storageStatus: error.status } : {}),
  };
}

function getDatabaseErrorDetails(error: unknown): Record<string, unknown> {
  let current: unknown = error;
  let fallback: Record<string, unknown> = {};

  for (let depth = 0; depth < 4; depth += 1) {
    if (!current || typeof current !== "object") break;
    const details = current as Record<string, unknown>;
    const code = typeof details.code === "string" ? details.code : undefined;
    if (code && (/^[0-9A-Z]{5}$/.test(code) || code.startsWith("ECONN") || code.startsWith("ETIMEDOUT") || code === "ENOTFOUND")) {
      return details;
    }
    if (code && !fallback.code) fallback = details;
    current = details.cause;
  }

  return fallback;
}

function knownDatabaseFailure(error: unknown): { status: number; message: string; errorCode: string } | undefined {
  if (error instanceof PartitionStorageError) {
    const messages: Record<PartitionStorageError["code"], string> = {
      partition_mode_disabled: "Chế độ lưu trữ phân vùng chưa được bật đúng cấu hình.",
      partition_not_configured: "Chưa kết nối đủ ba kho dữ liệu hoặc kết nối DB3 chưa dùng địa chỉ trực tiếp.",
      partition_schema_missing: "Cấu trúc kho dữ liệu chưa đồng bộ. Cần kiểm tra migration và schema trên DB1, DB2, DB3.",
      partition_coordinator_unavailable: "Kho điều phối DB3 hiện không khả dụng. Dữ liệu chưa được xác nhận đã lưu.",
      partition_operation_conflict: "Yêu cầu bán thẻ bị xung đột. Hãy tải lại danh sách thẻ trước khi thử lại.",
      partition_operation_incomplete: "Giao dịch chưa được xác nhận hoàn tất. Hãy thử lại đúng thao tác cũ; hệ thống sẽ dùng mã chống ghi trùng để tránh tạo giao dịch hai lần.",
      partition_entity_invalid: "Dữ liệu ghi vào kho lưu trữ không hợp lệ. Thao tác chưa được chấp nhận.",
    };
    return {
      status: error.status >= 400 && error.status <= 599 ? error.status : 503,
      message: messages[error.code],
      errorCode: error.code.toUpperCase(),
    };
  }

  const code = getDatabaseErrorDetails(error).code;

  if (code === "42P01" || code === "42703") {
    return {
      status: 503,
      message: "Cấu trúc database Vercel chưa được cập nhật. Cần kiểm tra migration và schema trên các kho dữ liệu.",
      errorCode: code === "42P01" ? "DATABASE_TABLE_MISSING" : "DATABASE_COLUMN_MISSING",
    };
  }

  if (
    typeof code === "string" &&
    (code.startsWith("08") || ["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND"].includes(code))
  ) {
    return {
      status: 503,
      message: "Không thể kết nối database. Cần kiểm tra trạng thái kết nối và cấu hình kho dữ liệu.",
      errorCode: "DATABASE_CONNECTION_FAILED",
    };
  }

  if (typeof code === "string") {
    const sqlStateMessages: Record<string, { status: number; message: string; errorCode: string }> = {
      "42601": { status: 500, message: "Câu lệnh SQL dùng để lưu thẻ có lỗi cú pháp. Nhật ký máy chủ đang ghi vị trí lỗi để xác định câu truy vấn cần sửa.", errorCode: "DATABASE_SQL_SYNTAX_ERROR" },
      "23505": { status: 409, message: "Dữ liệu bị trùng với bản ghi đã tồn tại. Hãy tải lại danh sách và kiểm tra thẻ.", errorCode: "DATABASE_DUPLICATE_RECORD" },
      "23503": { status: 409, message: "Dữ liệu liên quan không còn tồn tại hoặc không hợp lệ.", errorCode: "DATABASE_REFERENCE_CONFLICT" },
      "23502": { status: 400, message: "Thiếu trường dữ liệu bắt buộc khi lưu.", errorCode: "DATABASE_REQUIRED_FIELD_MISSING" },
      "22P02": { status: 400, message: "Kiểu dữ liệu gửi đến database không hợp lệ.", errorCode: "DATABASE_INVALID_VALUE" },
      "40001": { status: 409, message: "Giao dịch bị xung đột đồng thời. Hãy tải lại dữ liệu trước khi thử lại.", errorCode: "DATABASE_TRANSACTION_CONFLICT" },
      "40P01": { status: 409, message: "Giao dịch bị khóa chéo. Hãy thử lại sau khi tải lại danh sách.", errorCode: "DATABASE_DEADLOCK" },
      "53300": { status: 503, message: "Database đang quá tải số kết nối. Vui lòng thử lại sau.", errorCode: "DATABASE_CONNECTION_LIMIT" },
      "57P01": { status: 503, message: "Database đang khởi động lại hoặc tạm ngừng hoạt động.", errorCode: "DATABASE_RESTARTING" },
    };
    if (sqlStateMessages[code]) return sqlStateMessages[code];
  }

  return undefined;
}

function massageOperationStage(req: Request): string {
  const route = req.route?.path;
  if (req.method === "POST" && route === "/treatment-cards") return "create_treatment_card";
  if (req.method === "POST" && typeof route === "string" && route.endsWith("/hours")) return "add_treatment_card_hours";
  if (req.method === "PATCH" && typeof route === "string") return "update_treatment_card";
  if (req.method === "DELETE" && typeof route === "string") return "delete_treatment_card";
  return "massage_api_request";
}

function massageRequestId(req: Request): string {
  const value = (req as Request & { id?: unknown }).id;
  // Numeric request counters such as "3" are not globally unique enough to
  // correlate a production failure. Keep real IDs, otherwise create a UUID.
  return typeof value === "string" && value.trim().length >= 8
    ? value.trim()
    : randomUUID();
}

function massageErrorMessage(message: string, errorCode: string, operationStage: string, requestId: string): string {
  const stageLabels: Record<string, string> = {
    create_treatment_card: "tạo thẻ mới",
    add_treatment_card_hours: "cộng giờ thẻ",
    update_treatment_card: "cập nhật thẻ",
    delete_treatment_card: "xóa thẻ",
    massage_api_request: "xử lý yêu cầu",
  };
  return message + " [Mã lỗi: " + errorCode +
    " | Công đoạn: " + (stageLabels[operationStage] ?? operationStage) +
    " | Mã yêu cầu: " + requestId + "]";
}

function isMassageError(error: unknown): error is MassageError {
  // Do not rely exclusively on instanceof: esbuild can bundle a shared domain
  // module through more than one import path, producing distinct constructor
  // identities even though the thrown error has the expected public contract.
  if (error instanceof MassageError) return true;
  if (!error || typeof error !== "object") return false;
  const candidate = error as { status?: unknown; message?: unknown };
  return typeof candidate.status === "number" &&
    Number.isInteger(candidate.status) &&
    candidate.status >= 400 && candidate.status <= 599 &&
    typeof candidate.message === "string";
}

export function massageHandler(handler: (req: Request, res: Response) => Promise<void>): RequestHandler {
  return async (req, res): Promise<void> => {
    try { await handler(req, res); }
    catch (error) {
      if (isMassageError(error)) {
        // Expected validation and duplicate-card conflicts stay out of the error log.
        // Unexpected 5xx domain failures must be visible in Vercel logs without
        // recording customer names, phone numbers, payment details, or SQL values.
        const operationStage = massageOperationStage(req);
        const errorCode = error.status === 409 ? "MASSAGE_OPERATION_CONFLICT"
          : error.status >= 500 ? "MASSAGE_OPERATION_FAILED"
          : "MASSAGE_VALIDATION_ERROR";
        const requestId = massageRequestId(req);
        if (error.status >= 500) {
          req.log?.error({
            requestId,
            status: error.status,
            errorCode,
            operationStage,
            errorType: error.name,
            method: req.method,
            route: req.route?.path,
          }, "Massage request failed");
        }
        res.status(error.status).json({
          // Put diagnostics in the human-readable error as well as structured
          // fields so older cached frontend bundles still show the real code.
          error: massageErrorMessage(error.message, errorCode, operationStage, requestId),
          errorCode,
          operationStage,
          requestId,
          ...error.details,
        });
      } else {
        // ORM exception messages may contain customer data in SQL parameters.
        const failure = knownDatabaseFailure(error);
        const operationStage = massageOperationStage(req);
        const errorCode = failure?.errorCode ?? "MASSAGE_INTERNAL_ERROR";
        const requestId = massageRequestId(req);
        req.log?.error({
          requestId,
          ...safeDatabaseDiagnostics(error),
          ...safeErrorTrace(error),
          errorCode,
          operationStage,
          method: req.method,
          route: req.route?.path,
        }, "Massage request failed");
        const baseMessage = failure?.message ??
          "Không lưu được dữ liệu do lỗi hệ thống chưa xác định. Nhật ký máy chủ đã ghi nhận mã nguyên nhân để tra cứu.";
        res.status(failure?.status ?? 500).json({
          // Diagnostics in "error" are intentional for compatibility with
          // clients that only render body.error and have not refreshed yet.
          error: massageErrorMessage(baseMessage, errorCode, operationStage, requestId),
          errorCode,
          operationStage,
          requestId,
        });
      }
    }
  };
}
