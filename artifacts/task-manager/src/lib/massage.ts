import { useQueryClient } from '@tanstack/react-query';
import {
  getGetMassageSummaryQueryKey,
  getGetPaymentDetailsQueryKey,
  getGetMemberPayrollQueryKey,
  getGetPersonalComparisonQueryKey,
  getListMembersQueryKey,
  getListAppointmentStaffActivityQueryKey,
  getListServiceTypesQueryKey,
  getListServiceSessionsQueryKey,
  getListTreatmentCardsQueryKey,
} from '@workspace/api-client-react';
import { statusCode } from '@/lib/attendance';

const vnd = new Intl.NumberFormat('vi-VN');
export function formatVnd(n: number) { return `${vnd.format(Math.round(n))} ₫`; }
export function paymentMethodLabel(method: string | null | undefined) {
  return method === 'cash' ? 'Tiền mặt' : method === 'transfer' ? 'Chuyển khoản' : 'Chưa ghi';
}

export function formatMinutes(min: number) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m} phút`;
  return m ? `${h} giờ ${m} phút` : `${h} giờ`;
}

export function parseHoursAndMinutes(hoursText: string, minutesText: string): number | null {
  const hours = hoursText.trim();
  const minutes = minutesText.trim();
  if (!/^\d+$/.test(hours) || !/^\d*$/.test(minutes)) return null;
  const wholeHours = Number(hours);
  const extraMinutes = minutes === '' ? 0 : Number(minutes);
  if (!Number.isSafeInteger(wholeHours) || wholeHours < 0 || wholeHours > 24
      || !Number.isSafeInteger(extraMinutes) || extraMinutes < 0 || extraMinutes > 59) return null;
  const total = wholeHours * 60 + extraMinutes;
  return total >= 1 && total <= 1440 ? total : null;
}
export function hoursValue(min: number) { return String(Math.round((min / 60) * 100) / 100).replace('.', ','); }

/** Parses "1,5" or "1.5" hours into integer minutes; returns null if invalid. */
export function parseHoursToMinutes(text: string): number | null {
  const value = text.trim();
  if (!/^(?:\d+|\d*[.,]\d+)$/.test(value)) return null;
  const n = Number(value.replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) return null;
  const minutes = Math.round(n * 60);
  return Number.isSafeInteger(minutes) && minutes > 0 ? minutes : null;
}
export function parseMoney(text: string): number | null {
  const value = text.trim().replace(/\s*(?:₫|đ|vnd)$/i, '').trim();
  if (!/^\d+(?:[.,\s]\d{3})*$/.test(value)) return null;
  const amount = Number(value.replace(/[.,\s]/g, ''));
  return Number.isSafeInteger(amount) ? amount : null;
}

/** Diacritic-insensitive name match, or digit match on the (server-provided, possibly masked) phone. */
export function cardMatches(c: { customerName: string; phone: string }, query: string, norm: (s: string) => string) {
  const raw = query.trim();
  if (!raw) return true;
  if (norm(c.customerName).includes(norm(raw))) return true;
  const digits = /^[\d\s.\-+]+$/.test(raw) ? raw.replace(/\D/g, '') : '';
  return digits !== '' && c.phone.replace(/\D/g, '').includes(digits);
}

export function monthOf(date: string) { return date.slice(0, 7); }
export function daysInMonth(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}
export function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
export function formatMonth(month: string) {
  const [y, m] = month.split('-');
  return `Tháng ${Number(m)}/${y}`;
}
const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
export function weekday(date: string) { return WEEKDAYS[new Date(`${date}T00:00:00`).getDay()]; }

export function errorText(error: unknown, fallback = 'Chưa thể lưu thay đổi. Vui lòng thử lại.') {
  const status = statusCode(error);
  const data = error && typeof error === 'object' ? (error as { data?: unknown }).data : null;
  const body = data && typeof data === 'object' ? data as Record<string, unknown> : null;
  const serverMsg = body
    ? typeof body.error === 'string' && body.error.trim()
      ? body.error
      : typeof body.message === 'string' && body.message.trim()
        ? body.message
        : ''
    : '';
  if (serverMsg) {
    // The API also embeds diagnostics in body.error for older cached clients.
    // Avoid repeating those details when this newer client receives them.
    if (serverMsg.includes('[Mã lỗi:')) return serverMsg;
    const errorCode = typeof body?.errorCode === 'string' && body.errorCode.trim()
      ? body.errorCode.trim()
      : '';
    const requestId = typeof body?.requestId === 'string' && body.requestId.trim()
      ? body.requestId.trim()
      : '';
    const operationStage = typeof body?.operationStage === 'string' && body.operationStage.trim()
      ? body.operationStage.trim()
      : '';
    const stageLabels: Record<string, string> = {
      create_treatment_card: 'tạo thẻ mới',
      add_treatment_card_hours: 'cộng giờ thẻ',
      update_treatment_card: 'cập nhật thẻ',
      delete_treatment_card: 'xóa thẻ',
      massage_api_request: 'xử lý yêu cầu',
    };
    const diagnostics = [
      errorCode ? 'Mã lỗi: ' + errorCode : '',
      operationStage && stageLabels[operationStage] ? 'Công đoạn: ' + stageLabels[operationStage] : '',
      requestId ? 'Mã yêu cầu: ' + requestId : '',
    ].filter(Boolean);
    return diagnostics.length ? serverMsg + ' (' + diagnostics.join(' · ') + ')' : serverMsg;
  }
  if (status === 401 || status === 403) return 'Phiên đăng nhập hoặc quyền truy cập không hợp lệ. Hãy đăng nhập lại hoặc kiểm tra quyền sửa thẻ.';
  if (status === 404) return 'Không tìm thấy API hoặc thẻ cần thao tác. Hãy tải lại trang và thử lại.';
  if (status === 408 || status === 504) return 'Yêu cầu lưu thẻ đã hết thời gian chờ. Hãy tải lại danh sách thẻ để kiểm tra trước khi thử lại.';
  if (status === 429) return 'Bạn thao tác quá nhanh. Vui lòng đợi một chút rồi thử lại.';
  if (status !== null && status >= 500) return `Máy chủ gặp lỗi khi lưu dữ liệu (HTTP ${status}). Hãy tải lại danh sách thẻ trước khi thử lại.`;
  if (error instanceof Error && /network|fetch|failed to fetch|load failed/i.test(error.message)) {
    return 'Không kết nối được máy chủ. Kiểm tra mạng rồi tải lại danh sách thẻ trước khi thử lại.';
  }
  return fallback;
}

export function useRefreshMassage() {
  const cache = useQueryClient();
  return (opts: { members?: boolean; services?: boolean } = {}) => {
    void cache.invalidateQueries({ queryKey: getListTreatmentCardsQueryKey() });
    void cache.invalidateQueries({ queryKey: getListServiceSessionsQueryKey() });
    void cache.invalidateQueries({ queryKey: getGetMassageSummaryQueryKey() });
    void cache.invalidateQueries({ queryKey: getGetPaymentDetailsQueryKey() });
    void cache.invalidateQueries({ queryKey: getGetMemberPayrollQueryKey() });
    void cache.invalidateQueries({ queryKey: getGetPersonalComparisonQueryKey() });
    void cache.invalidateQueries({ queryKey: getListAppointmentStaffActivityQueryKey() });
    if (opts.services) void cache.invalidateQueries({ queryKey: getListServiceTypesQueryKey() });
    if (opts.members) void cache.invalidateQueries({ queryKey: getListMembersQueryKey() });
  };
}

export const SESSION_FRESHNESS = { staleTime: 20_000, refetchOnWindowFocus: true, refetchInterval: 60_000 } as const;
