import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export const LANGUAGE_OPTIONS = [
  { value: 'vi', label: 'Tiếng Việt', nativeLabel: 'Tiếng Việt' },
  { value: 'en', label: 'English', nativeLabel: 'English' },
  { value: 'zh-CN', label: '中文（简体）', nativeLabel: '简体中文' },
  { value: 'zh-TW', label: '中文（繁體）', nativeLabel: '繁體中文' },
  { value: 'ja', label: '日本語', nativeLabel: '日本語' },
  { value: 'ko', label: '한국어', nativeLabel: '한국어' },
  { value: 'th', label: 'ภาษาไทย', nativeLabel: 'ภาษาไทย' },
  { value: 'fr', label: 'Français', nativeLabel: 'Français' },
  { value: 'es', label: 'Español', nativeLabel: 'Español' },
  { value: 'id', label: 'Bahasa Indonesia', nativeLabel: 'Bahasa Indonesia' },
] as const;

export type LanguageCode = typeof LANGUAGE_OPTIONS[number]['value'];
const STORAGE_KEY = 'so-cong:language:v1';

const vi = {
  settings: 'Cài đặt',
  language: 'Ngôn ngữ giao diện',
  personalAttendance: 'Chấm công cá nhân',
  personalNotebook: 'Sổ riêng của tài khoản bạn',
  businessAccess: 'Doanh nghiệp và mã tham gia',
  businessAccessDescription: 'Tên doanh nghiệp, mã tham gia và chuyển cơ sở',
  monthlyHistory: 'Xem lịch sử tháng',
  monthlyHistoryDescription: 'Tra cứu lịch sử theo tháng',
  accessGrants: 'Cấp quyền quản lý',
  deleteHistory: 'Xóa lịch sử cũ hơn 5 năm',
  deleteHistoryDescription: 'Chỉ xóa dữ liệu hết hạn của doanh nghiệp đang chọn',
  shortcuts: 'Phím tắt',
  printing: 'In phiếu và thẻ',
  home: 'Trang chính',
  back: 'Trở về',
  close: 'Đóng cài đặt',
  skipMain: 'Bỏ qua đến nội dung chính', search: 'Tìm kiếm', manageEmployees: 'Quản lý nhân viên', manageCards: 'Quản lý thẻ', appointments: 'Lịch hẹn và trạng thái', servicesPricing: 'Dịch vụ & giá', signOut: 'Đăng xuất', owner: 'Chủ sở hữu', manager: 'Quản lý', history: 'Lịch sử', readOnly: 'chỉ xem', currentData: 'Về dữ liệu hiện tại', mainContent: 'Nội dung chính',
} as const;

type TranslationKey = keyof typeof vi;
type Dictionary = Record<LanguageCode, Record<TranslationKey, string>>;

const dictionaries: Dictionary = {
  vi,
  en: {
    settings: 'Settings', language: 'Interface language', personalAttendance: 'Personal attendance',
    personalNotebook: 'Your private notebook', businessAccess: 'Business and join code',
    businessAccessDescription: 'Business name, join code and switch workspace', monthlyHistory: 'View monthly history',
    monthlyHistoryDescription: 'Browse history by month', accessGrants: 'Manage access',
    deleteHistory: 'Delete history older than 5 years', deleteHistoryDescription: 'Only expired data for the selected business is deleted',
    shortcuts: 'Keyboard shortcuts', printing: 'Receipts and cards', home: 'Home', back: 'Back', close: 'Close settings', skipMain: 'Skip to main content', search: 'Search', manageEmployees: 'Manage employees', manageCards: 'Manage cards', appointments: 'Appointments and status', servicesPricing: 'Services & pricing', signOut: 'Sign out', owner: 'Owner', manager: 'Manager', history: 'History', readOnly: 'read-only', currentData: 'Back to current data', mainContent: 'Main content',
  },
  'zh-CN': {
    settings: '设置', language: '界面语言', personalAttendance: '个人考勤', personalNotebook: '您的个人记录簿',
    businessAccess: '企业与加入码', businessAccessDescription: '企业名称、加入码和切换工作区',
    monthlyHistory: '查看月度历史', monthlyHistoryDescription: '按月份查看记录', accessGrants: '管理权限',
    deleteHistory: '删除五年以上的历史记录', deleteHistoryDescription: '仅删除当前企业已过期的数据',
    shortcuts: '快捷键', printing: '打印收据和卡片', home: '主页', back: '返回', close: '关闭设置', skipMain: '跳到主要内容', search: '搜索', manageEmployees: '员工管理', manageCards: '卡片管理', appointments: '预约与状态', servicesPricing: '服务与价格', signOut: '退出登录', owner: '所有者', manager: '管理员', history: '历史记录', readOnly: '仅查看', currentData: '返回当前数据', mainContent: '主要内容',
  },
  'zh-TW': {
    settings: '設定', language: '介面語言', personalAttendance: '個人出勤', personalNotebook: '您的個人紀錄簿',
    businessAccess: '企業與加入碼', businessAccessDescription: '企業名稱、加入碼與切換工作區',
    monthlyHistory: '查看每月紀錄', monthlyHistoryDescription: '依月份查詢紀錄', accessGrants: '管理權限',
    deleteHistory: '刪除五年以上的歷史紀錄', deleteHistoryDescription: '僅刪除目前企業已逾期的資料',
    shortcuts: '快捷鍵', printing: '列印收據與卡片', home: '首頁', back: '返回', close: '關閉設定', skipMain: '跳至主要內容', search: '搜尋', manageEmployees: '員工管理', manageCards: '卡片管理', appointments: '預約與狀態', servicesPricing: '服務與價格', signOut: '登出', owner: '擁有者', manager: '管理員', history: '歷史紀錄', readOnly: '僅供檢視', currentData: '返回目前資料', mainContent: '主要內容',
  },
  ja: {
    settings: '設定', language: '表示言語', personalAttendance: '個人勤怠', personalNotebook: '個人用ノート',
    businessAccess: '事業所と参加コード', businessAccessDescription: '事業所名、参加コード、ワークスペースの切り替え',
    monthlyHistory: '月別履歴を見る', monthlyHistoryDescription: '月ごとに履歴を確認', accessGrants: 'アクセス権限の管理',
    deleteHistory: '5年以上前の履歴を削除', deleteHistoryDescription: '選択中の事業所の期限切れデータのみ削除',
    shortcuts: 'ショートカット', printing: 'レシートとカードの印刷', home: 'ホーム', back: '戻る', close: '設定を閉じる', skipMain: 'メインコンテンツへ移動', search: '検索', manageEmployees: '従業員管理', manageCards: 'カード管理', appointments: '予約とステータス', servicesPricing: 'サービスと料金', signOut: 'ログアウト', owner: '所有者', manager: '管理者', history: '履歴', readOnly: '閲覧のみ', currentData: '現在のデータに戻る', mainContent: 'メインコンテンツ',
  },
  ko: {
    settings: '설정', language: '인터페이스 언어', personalAttendance: '개인 출퇴근 기록', personalNotebook: '개인 기록장',
    businessAccess: '사업장 및 참여 코드', businessAccessDescription: '사업장 이름, 참여 코드 및 작업 공간 전환',
    monthlyHistory: '월별 기록 보기', monthlyHistoryDescription: '월별 기록 조회', accessGrants: '접근 권한 관리',
    deleteHistory: '5년이 지난 기록 삭제', deleteHistoryDescription: '선택한 사업장의 만료 데이터만 삭제',
    shortcuts: '단축키', printing: '영수증 및 카드 인쇄', home: '홈', back: '뒤로', close: '설정 닫기', skipMain: '본문으로 건너뛰기', search: '검색', manageEmployees: '직원 관리', manageCards: '카드 관리', appointments: '예약 및 상태', servicesPricing: '서비스 및 요금', signOut: '로그아웃', owner: '소유자', manager: '관리자', history: '기록', readOnly: '읽기 전용', currentData: '현재 데이터로 돌아가기', mainContent: '주요 콘텐츠',
  },
  th: {
    settings: 'การตั้งค่า', language: 'ภาษาของอินเทอร์เฟซ', personalAttendance: 'บันทึกเวลาส่วนบุคคล', personalNotebook: 'สมุดบันทึกส่วนตัว',
    businessAccess: 'ธุรกิจและรหัสเข้าร่วม', businessAccessDescription: 'ชื่อธุรกิจ รหัสเข้าร่วม และสลับพื้นที่ทำงาน',
    monthlyHistory: 'ดูประวัติรายเดือน', monthlyHistoryDescription: 'ค้นหาประวัติตามเดือน', accessGrants: 'จัดการสิทธิ์',
    deleteHistory: 'ลบประวัติที่เก่ากว่า 5 ปี', deleteHistoryDescription: 'ลบเฉพาะข้อมูลหมดอายุของธุรกิจที่เลือก',
    shortcuts: 'แป้นพิมพ์ลัด', printing: 'พิมพ์ใบเสร็จและบัตร', home: 'หน้าหลัก', back: 'ย้อนกลับ', close: 'ปิดการตั้งค่า', skipMain: 'ข้ามไปยังเนื้อหาหลัก', search: 'ค้นหา', manageEmployees: 'จัดการพนักงาน', manageCards: 'จัดการบัตร', appointments: 'การนัดหมายและสถานะ', servicesPricing: 'บริการและราคา', signOut: 'ออกจากระบบ', owner: 'เจ้าของ', manager: 'ผู้จัดการ', history: 'ประวัติ', readOnly: 'ดูอย่างเดียว', currentData: 'กลับไปยังข้อมูลปัจจุบัน', mainContent: 'เนื้อหาหลัก',
  },
  fr: {
    settings: 'Paramètres', language: 'Langue de l’interface', personalAttendance: 'Présences personnelles', personalNotebook: 'Votre carnet personnel',
    businessAccess: 'Entreprise et code d’accès', businessAccessDescription: 'Nom de l’entreprise, code et changement d’espace',
    monthlyHistory: 'Voir l’historique mensuel', monthlyHistoryDescription: 'Consulter l’historique par mois', accessGrants: 'Gérer les autorisations',
    deleteHistory: 'Supprimer l’historique de plus de 5 ans', deleteHistoryDescription: 'Seules les données expirées de l’entreprise sélectionnée sont supprimées',
    shortcuts: 'Raccourcis clavier', printing: 'Impression des reçus et cartes', home: 'Accueil', back: 'Retour', close: 'Fermer les paramètres', skipMain: 'Passer au contenu principal', search: 'Rechercher', manageEmployees: 'Gérer les employés', manageCards: 'Gérer les cartes', appointments: 'Rendez-vous et statut', servicesPricing: 'Services et tarifs', signOut: 'Se déconnecter', owner: 'Propriétaire', manager: 'Gestionnaire', history: 'Historique', readOnly: 'lecture seule', currentData: 'Revenir aux données actuelles', mainContent: 'Contenu principal',
  },
  es: {
    settings: 'Configuración', language: 'Idioma de la interfaz', personalAttendance: 'Asistencia personal', personalNotebook: 'Tu cuaderno personal',
    businessAccess: 'Empresa y código de acceso', businessAccessDescription: 'Nombre, código y cambio de espacio de trabajo',
    monthlyHistory: 'Ver historial mensual', monthlyHistoryDescription: 'Consultar el historial por mes', accessGrants: 'Administrar permisos',
    deleteHistory: 'Eliminar historial de más de 5 años', deleteHistoryDescription: 'Solo se eliminan los datos vencidos de la empresa seleccionada',
    shortcuts: 'Atajos de teclado', printing: 'Imprimir recibos y tarjetas', home: 'Inicio', back: 'Volver', close: 'Cerrar configuración', skipMain: 'Saltar al contenido principal', search: 'Buscar', manageEmployees: 'Gestionar empleados', manageCards: 'Gestionar tarjetas', appointments: 'Citas y estado', servicesPricing: 'Servicios y precios', signOut: 'Cerrar sesión', owner: 'Propietario', manager: 'Administrador', history: 'Historial', readOnly: 'solo lectura', currentData: 'Volver a los datos actuales', mainContent: 'Contenido principal',
  },
  id: {
    settings: 'Pengaturan', language: 'Bahasa antarmuka', personalAttendance: 'Kehadiran pribadi', personalNotebook: 'Buku catatan pribadi Anda',
    businessAccess: 'Bisnis dan kode bergabung', businessAccessDescription: 'Nama bisnis, kode bergabung, dan ganti ruang kerja',
    monthlyHistory: 'Lihat riwayat bulanan', monthlyHistoryDescription: 'Telusuri riwayat berdasarkan bulan', accessGrants: 'Kelola akses',
    deleteHistory: 'Hapus riwayat lebih dari 5 tahun', deleteHistoryDescription: 'Hanya data kedaluwarsa dari bisnis yang dipilih yang dihapus',
    shortcuts: 'Pintasan keyboard', printing: 'Cetak struk dan kartu', home: 'Beranda', back: 'Kembali', close: 'Tutup pengaturan', skipMain: 'Lewati ke konten utama', search: 'Cari', manageEmployees: 'Kelola karyawan', manageCards: 'Kelola kartu', appointments: 'Janji temu dan status', servicesPricing: 'Layanan & harga', signOut: 'Keluar', owner: 'Pemilik', manager: 'Manajer', history: 'Riwayat', readOnly: 'hanya baca', currentData: 'Kembali ke data saat ini', mainContent: 'Konten utama',
  },
};

type LanguageContextValue = { language: LanguageCode; setLanguage: (language: LanguageCode) => void; t: (key: TranslationKey) => string };
const LanguageContext = createContext<LanguageContextValue | null>(null);

function readLanguage(): LanguageCode {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return LANGUAGE_OPTIONS.some((option) => option.value === value) ? value as LanguageCode : 'vi';
  } catch {
    return 'vi';
  }
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<LanguageCode>(readLanguage);
  const setLanguage = (next: LanguageCode) => {
    setLanguageState(next);
    try { window.localStorage.setItem(STORAGE_KEY, next); } catch { /* retain current session choice */ }
  };
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  const value = useMemo<LanguageContextValue>(() => ({
    language,
    setLanguage,
    t: (key) => dictionaries[language][key],
  }), [language]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error('useLanguage must be used within LanguageProvider');
  return context;
}
