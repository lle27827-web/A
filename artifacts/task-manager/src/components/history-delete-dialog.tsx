import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { customFetch } from '@workspace/api-client-react';
import { LoaderCircle, Trash2 } from 'lucide-react';
import { ErrorBanner, Modal, Skeleton } from '@/components/modal';
import { errorText } from '@/lib/massage';

const count = new Intl.NumberFormat('vi-VN');
const deleteConfirmation = 'XÓA';

type RetentionPreview = {
  businessId: string;
  cutoffDate: string;
  timeZone: string;
  attendanceCount: number;
  serviceSessionCount: number;
  protectedCardSessionCount: number;
};
type DeleteResult = {
  businessId: string;
  cutoffDate: string;
  timeZone: string;
  deletedAttendance: number;
  deletedServiceSessions: number;
  preservedCardSessions: number;
  archivedCardUses: number;
};

export function HistoryDeleteDialog({ onClose }: { onClose: () => void }) {
  const cache = useQueryClient();
  const [preview, setPreview] = useState<RetentionPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [confirmation, setConfirmation] = useState('');
  const [pending, setPending] = useState(false);
  const [deleteError, setDeleteError] = useState<unknown>(null);
  const [completed, setCompleted] = useState<DeleteResult | null>(null);

  async function loadPreview() {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await customFetch<RetentionPreview>('/api/retention/expired', { method: 'GET' });
      setPreview(result);
    } catch (error) {
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadPreview(); }, []);

  async function deleteExpired() {
    if (!preview || confirmation.trim() !== deleteConfirmation || pending) return;
    setPending(true);
    setDeleteError(null);
    try {
      const result = await customFetch<DeleteResult>('/api/retention/expired', { method: 'DELETE', body: JSON.stringify({ cutoffDate: preview.cutoffDate }) });
      setCompleted(result);
      await cache.invalidateQueries({
        predicate: ({ queryKey }) => {
          const path = String(queryKey[0] ?? '');
          return ['/api/attendance', '/api/service-sessions', '/api/massage-summary',
            '/api/member-payroll', '/api/history-months', '/api/retention/', '/api/treatment-cards']
            .some((prefix) => path.startsWith(prefix));
        },
      });
    } catch (error) {
      setDeleteError(error);
    } finally {
      setPending(false);
    }
  }

  const hasRecords = Boolean(preview && (preview.attendanceCount > 0 || preview.serviceSessionCount > 0));

  return (
    <Modal title="Xóa lịch sử cũ hơn 5 năm" onClose={pending ? () => undefined : onClose}
      testId="dialog-delete-attendance-history">
      <p className="muted" role="note">
        Chỉ xóa lịch sử chấm công và ca dịch vụ không sử dụng thẻ của doanh nghiệp đang chọn, trước mốc thời gian riêng của doanh nghiệp này. Sổ chấm công cá nhân không bị ảnh hưởng.
        Hồ sơ thẻ, số dư, nạp thẻ, lịch sử sử dụng thẻ và các ca có liên kết thẻ luôn được giữ nguyên.
      </p>
      {completed ? (
        <div className="banner soft" role="status" data-testid="status-history-range-deleted">
          Đã hoàn tất cho doanh nghiệp này. Mốc lưu trữ: {completed.cutoffDate} ({completed.timeZone}).
          Đã xóa {count.format(completed.deletedAttendance)} dòng chấm công và {count.format(completed.deletedServiceSessions)} ca dịch vụ không liên kết thẻ.
          Đã giữ nguyên {count.format(completed.preservedCardSessions)} ca có liên kết thẻ.
        </div>
      ) : (
        <>
          {loading && <Skeleton rows={2} label="Đang kiểm tra lịch sử cũ hơn 5 năm của doanh nghiệp này" />}
          {loadError && <ErrorBanner text={errorText(loadError, 'Không tải được bản xem trước lịch sử.')} onRetry={() => void loadPreview()} />}
          {preview && (
            <>
              <div className="banner soft" role="status" data-testid="status-delete-history-range-impact">
                Mốc xóa: <strong>{preview.cutoffDate}</strong> · Múi giờ: {preview.timeZone}
                <div>{count.format(preview.attendanceCount)} dòng chấm công và {count.format(preview.serviceSessionCount)} ca không liên kết thẻ đủ điều kiện xóa.</div>
                <div>{count.format(preview.protectedCardSessionCount)} ca có liên kết thẻ được bảo vệ.</div>
              </div>
              {!hasRecords && <div className="empty small" role="status">Không có dữ liệu đủ điều kiện xóa.</div>}
              {hasRecords && (
                <>
                  <div className="banner soft" role="note">
                    Chỉ dữ liệu cũ hơn mốc trên của doanh nghiệp đang chọn được xóa. Dữ liệu trong 5 năm gần nhất và toàn bộ dữ liệu thẻ không bị thay đổi.
                  </div>
                  <label className="field" htmlFor="delete-history-confirmation">
                    Nhập <strong>{deleteConfirmation}</strong> để xác nhận xóa lịch sử quá 5 năm
                    <input id="delete-history-confirmation" type="text" autoComplete="off" value={confirmation}
                      disabled={pending} onChange={(event) => setConfirmation(event.target.value)}
                      data-testid="input-delete-history-confirmation" />
                  </label>
                </>
              )}
            </>
          )}
          {deleteError && <p className="form-error" role="alert">{errorText(deleteError, 'Không xóa được lịch sử. Hãy kiểm tra lại trạng thái trước khi thử lại.')}</p>}
          <div className="dialog-actions">
            <button type="button" className="btn ghost" onClick={onClose} disabled={pending}>Hủy</button>
            <button type="button" className="btn danger" onClick={() => void deleteExpired()}
              disabled={!preview || !hasRecords || confirmation.trim() !== deleteConfirmation || pending || loading}
              data-testid="button-confirm-delete-history">
              {pending ? <LoaderCircle className="spin" size={14} /> : <Trash2 size={14} aria-hidden="true" />}
              Xóa lịch sử quá 5 năm
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
