import type { Request, RequestHandler, Response } from "express";
import { PartitionStorageError } from "@workspace/db";
import { MassageError } from "../lib/massage";

export function parseInput<T>(schema: {
  safeParse(value: unknown): { success: true; data: T } | { success: false; error: unknown };
}, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new MassageError(400, "Thông tin nhập không hợp lệ. Kiểm tra các trường và giới hạn số giờ, số tiền.");
  return parsed.data;
}

function safeDatabaseDiagnostics(error: unknown): {
  errorType: string;
  databaseCode?: string;
  databaseTable?: string;
  databaseColumn?: string;
  databaseConstraint?: string;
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

function knownDatabaseFailure(error: unknown): { status: number; message: string } | undefined {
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
    };
  }

  const code = getDatabaseErrorDetails(error).code;

  if (code === "42P01" || code === "42703") {
    return {
      status: 503,
      message: "Cấu trúc database Vercel chưa được cập nhật. Cần chạy migration trên đúng các kho DATABASE_URL_1–DATABASE_URL_3.",
    };
  }

  if (
    typeof code === "string" &&
    (code.startsWith("08") || ["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND"].includes(code))
  ) {
    return {
      status: 503,
      message: "Không thể kết nối database Vercel. Kiểm tra các biến DATABASE_URL_1–DATABASE_URL_3 trong môi trường Production.",
    };
  }

  return undefined;
}

export function massageHandler(handler: (req: Request, res: Response) => Promise<void>): RequestHandler {
  return async (req, res): Promise<void> => {
    try { await handler(req, res); }
    catch (error) {
      if (error instanceof MassageError) {
        // Expected validation and duplicate-card conflicts stay out of the error log.
        // Unexpected 5xx domain failures must be visible in Vercel logs without
        // recording customer names, phone numbers, payment details, or SQL values.
        if (error.status >= 500) {
          req.log.error({
            status: error.status,
            errorType: error.name,
            method: req.method,
            route: req.route?.path,
          }, "Massage request failed");
        }
        res.status(error.status).json({ error: error.message, ...error.details });
      } else {
        // ORM exception messages may contain customer data in SQL parameters.
        const failure = knownDatabaseFailure(error);
        req.log.error(safeDatabaseDiagnostics(error), "Massage request failed");
        const requestIdValue = (req as Request & { id?: unknown }).id;
        const requestId = typeof requestIdValue === "string" || typeof requestIdValue === "number"
          ? String(requestIdValue)
          : undefined;
        res.status(failure?.status ?? 500).json({
          error: failure?.message ?? "Không lưu được dữ liệu do lỗi hệ thống chưa xác định. Vui lòng gửi mã yêu cầu cho bộ phận hỗ trợ để kiểm tra.",
          ...(!failure ? { errorCode: "MASSAGE_INTERNAL_ERROR" } : {}),
          ...(requestId ? { requestId } : {}),
        });
      }
    }
  };
}
