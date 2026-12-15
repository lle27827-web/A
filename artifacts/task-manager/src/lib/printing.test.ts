/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import type { CardTopUp, ServiceSession, TreatmentCard } from '@workspace/api-client-react';
import {
  CARD_CHECKBOX_COUNT,
  buildPrintDocumentHtml,
  DEFAULT_PRINT_PREFERENCES,
  readPrintPreferences,
  writePrintPreferences,
  cardSalePrintRows,
  getPrintPageLayout,
  PRINT_PAPER_OPTIONS,
  printHtmlInWindow,
  printPreviewRows,
  serviceSessionPrintRows,
  cardTopUpPrintRows,
  cardPurchaseMinutes,
  treatmentCardPrintRows,
} from './printing.ts';

test('printHtmlInWindow opens and prints synchronously from the user action', () => {
  let written = '';
  let focused = false;
  let printed = false;
  let afterPrint: (() => void) | undefined;
  const printWindow = {
    closed: false,
    document: {
      open() {},
      write(html: string) { written = html; },
      close() {},
    },
    addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      if (type === 'afterprint') afterPrint = listener as () => void;
    },
    focus() { focused = true; },
    print() { printed = true; },
    close() {},
  } as unknown as Window;

  assert.equal(printHtmlInWindow(printWindow, '<!doctype html><title>Phiếu</title>'), true);
  assert.match(written, /<title>Phiếu<\/title>/u);
  assert.equal(focused, true);
  assert.equal(printed, true);
  assert.equal(typeof afterPrint, 'function');
});

const card: TreatmentCard = {
  id: 1,
  customerName: 'Lan <script>alert(1)</script>',
  phone: '0900 123 456',
  serviceType: 'Massage',
  totalMinutes: 600,
  usedMinutes: 90,
  remainingMinutes: 510,
  purchaseAmount: 500_000,
  totalPaidAmount: 500_000,
  topUps: [],
  purchaseDate: '2026-10-31',
  note: '',
  createdAt: '2026-10-31T12:00:00.000Z',
};

const session: ServiceSession = {
  id: 7,
  cardId: null,
  memberId: 2,
  employeeName: 'Mai',
  serviceTypeId: 1,
  customerName: 'An',
  serviceType: 'Trị liệu',
  workDate: '2026-11-01',
  minutes: 90,
  customerHourlyRate: 0,
  customerCharge: 0,
  hourlyRate: 0,
  earnings: 0,
  note: '',
  createdAt: '2026-11-01T12:00:00.000Z',
  archived: false,
};

const topUp: CardTopUp = {
  id: 2,
  minutes: 90,
  amount: 150_000,
  paymentDate: '2026-11-02',
  source: 'topup',
  note: '',
  createdAt: '2026-11-02T12:00:00.000Z',
};

test('purchase slip contains only the requested customer, card, duration and purchase date', () => {
  const rows = treatmentCardPrintRows(card);
  assert.deepEqual(rows.slice(0, 3), [
    { label: 'Tên khách hàng', value: card.customerName },
    { label: 'Số điện thoại', value: card.phone },
    { label: 'Tên dịch vụ', value: card.serviceType },
  ]);
  assert.deepEqual(rows.slice(3).map((row) => row.label), ['Số giờ mua', 'Ngày bán thẻ']);
  assert.equal(rows[3]?.value, '10 giờ');
  assert.equal(rows[4]?.value, '31/10/2026');
  assert.equal(rows.some((row) => /tiền|còn lại|ghi chú/iu.test(row.label)), false);
});

test('each top-up slip uses the exact top-up hours and date, not the card balance', () => {
  const rows = cardTopUpPrintRows(card, topUp);
  assert.equal(rows.find((row) => row.label === 'Số giờ nạp')?.value, '1 giờ 30 phút');
  assert.equal(rows.find((row) => row.label === 'Số tiền nạp')?.value, '150.000 ₫');
  assert.equal(rows.find((row) => row.label === 'Phương thức thanh toán')?.value, 'Chưa ghi nhận');
  assert.equal(rows.find((row) => row.label === 'Ngày nạp')?.value, '02/11/2026');
  const cardWithTopUp = { ...card, totalMinutes: 690, topUps: [topUp] };
  assert.equal(cardPurchaseMinutes(cardWithTopUp), 600);
  assert.equal(treatmentCardPrintRows(cardWithTopUp)[3]?.value, '10 giờ');
});

test('top-up receipt uses the same card slip layout as a purchase', () => {
  const options = {
    checkboxCount: CARD_CHECKBOX_COUNT,
    facilityPhone: '028 1234 5678',
    cardFooter: true,
  };
  const purchaseHtml = buildPrintDocumentHtml(
    'Thẻ khách hàng',
    cardSalePrintRows(card, 120, '2026-11-02'),
    'a4',
    options,
  );
  const topUpHtml = buildPrintDocumentHtml(
    'Thẻ khách hàng',
    cardTopUpPrintRows(card, topUp),
    'a4',
    options,
  );
  const removeTransactionRows = (html: string) => html.replace(/<div class="row">[\s\S]*?<\/div>/gu, '<TRANSACTION_ROW>');

  assert.equal(removeTransactionRows(topUpHtml), removeTransactionRows(purchaseHtml));
  assert.match(topUpHtml, /Số giờ nạp/u);
  assert.match(topUpHtml, /Ngày nạp/u);
  assert.equal([...topUpHtml.matchAll(/class="check-square"/gu)].length, CARD_CHECKBOX_COUNT);
});

test('sale receipt prints transaction-specific amount, method, seller and reference', () => {
  const rows = cardSalePrintRows(card, 120, '2026-11-02', {
    amount: 350_000,
    paymentMethod: 'transfer',
    sellerName: 'Hà',
    receiptCode: 'BH-000007',
    createdAt: '2026-11-02T12:00:00.000Z',
  });
  assert.equal(rows.find((row) => row.label === 'Mã giao dịch')?.value, 'BH-000007');
  assert.equal(rows.find((row) => row.label === 'Số giờ mua')?.value, '2 giờ');
  assert.equal(rows.find((row) => row.label === 'Số tiền thanh toán')?.value, '350.000 ₫');
  assert.equal(rows.find((row) => row.label === 'Phương thức thanh toán')?.value, 'Chuyển khoản');
  assert.equal(rows.find((row) => row.label === 'Người bán thẻ')?.value, 'Hà');
  assert.equal(rows.find((row) => row.label === 'Ngày bán thẻ')?.value, '02/11/2026');
});

test('card template always prints exactly ten empty usage boxes and the footer in order', () => {
  assert.equal(CARD_CHECKBOX_COUNT, 10);
  const html = buildPrintDocumentHtml('Thẻ khách hàng', treatmentCardPrintRows(card), 'thermal-58', {
    checkboxCount: CARD_CHECKBOX_COUNT,
    facilityPhone: '028 1234 5678',
    cardFooter: true,
  });
  assert.equal([...html.matchAll(/class="check-square"/gu)].length, 10);
  assert.match(html, /Số điện thoại cơ sở: 028 1234 5678/u);
  assert.ok(html.indexOf('Số điện thoại cơ sở:') < html.indexOf('Cảm ơn quý khách đã sử dụng dịch vụ'));
});

test('attendance slip contains employee, service, hours and date without unrelated fields', () => {
  assert.deepEqual(serviceSessionPrintRows(session).map((row) => row.label), [
    'Mã ca',
    'Tên nhân viên',
    'Tên khách hàng',
    'Tên loại hình dịch vụ',
    'Loại ca',
    'Số giờ',
    'Ngày chấm công',
    'Phương thức thanh toán',
    'Thanh toán tại ca',
    'Tiền công nhân viên',
  ]);
  const cardSession = serviceSessionPrintRows({ ...session, cardId: 8 });
  assert.equal(cardSession.find((row) => row.label === 'Phương thức thanh toán')?.value, 'Thẻ khách hàng');
  assert.equal(cardSession.find((row) => row.label === 'Thanh toán tại ca')?.value, 'Đã thanh toán trước bằng thẻ');
  assert.equal(serviceSessionPrintRows(session).find((row) => row.label === 'Tiền công nhân viên')?.value, '0 ₫');
  assert.equal(serviceSessionPrintRows({ ...session, isNightShift: true }).find((row) => row.label === 'Loại ca')?.value, 'Ca đêm muộn');
  assert.equal(printPreviewRows('session').find((row) => row.label === 'Loại ca')?.value, 'Ca đêm muộn');
});

test('settings previews show separate card, sale, top-up and attendance templates', () => {
  const cardRows = printPreviewRows('card');
  const saleRows = printPreviewRows('sale');
  const topUpRows = printPreviewRows('topup');
  const sessionRows = printPreviewRows('session');
  assert.deepEqual(cardRows.map((row) => row.label), [
    'Tên khách hàng',
    'Số điện thoại',
    'Tên dịch vụ',
    'Số giờ mua',
    'Ngày bán thẻ',
  ]);
  assert.equal(saleRows.find((row) => row.label === 'Số tiền thanh toán')?.value, '500.000 ₫');
  assert.equal(topUpRows.find((row) => row.label === 'Số tiền nạp')?.value, '150.000 ₫');
  assert.equal(topUpRows.find((row) => row.label === 'Người nạp thẻ')?.value, 'Nhân viên nạp thẻ');
  assert.equal(sessionRows.find((row) => row.label === 'Tên nhân viên')?.value, 'Nhân viên mẫu');
  assert.equal(sessionRows.find((row) => row.label === 'Thanh toán tại ca')?.value, '450.000 ₫');
  assert.equal(sessionRows.find((row) => row.label === 'Số giờ')?.value, '1 giờ 30 phút');
});

test('legacy print preferences migrate only non-business settings and discard old phone fields', () => {
  assert.equal(DEFAULT_PRINT_PREFERENCES.autoPrintCardSales, false);
  assert.equal(DEFAULT_PRINT_PREFERENCES.autoPrintCardTopUps, false);
  assert.equal(DEFAULT_PRINT_PREFERENCES.autoPrintServiceSessions, false);

  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const values = new Map<string, string>([['so-cong:print-settings:owner-1', JSON.stringify({
    autoPrintCardSales: false,
    autoPrintCardTopUps: false,
    autoPrintServiceSessions: false,
    paperSize: 'a4',
    facilityPhone: 'legacy-contact-value',
  })]]);
  const localStorage = {
    getItem(key: string) { return values.get(key) ?? null; },
    setItem(key: string, value: string) { values.set(key, value); },
    removeItem(key: string) { values.delete(key); },
  };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage } });
  try {
    const preferences = readPrintPreferences('owner-1', 'business-a');
    assert.equal(preferences.autoPrintCardSales, false);
    assert.equal(preferences.autoPrintCardTopUps, false);
    assert.equal(preferences.autoPrintServiceSessions, false);
    assert.equal(preferences.paperSize, 'a4');
    assert.equal(preferences.facilityPhone, '');
    assert.equal(values.has('so-cong:print-settings:owner-1'), false);
    const saved = JSON.parse(values.get('so-cong:print-settings:v3:owner-1:business-a') ?? '{}');
    assert.equal(saved.autoPrintCardTopUps, false);
    assert.equal('facilityPhone' in saved, false);
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete (globalThis as typeof globalThis & { window?: unknown }).window;
  }
});

test('device print settings are isolated by business and never persist facility phone data', () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const values = new Map<string, string>();
  const localStorage = {
    getItem(key: string) { return values.get(key) ?? null; },
    setItem(key: string, value: string) { values.set(key, value); },
    removeItem(key: string) { values.delete(key); },
  };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage } });
  try {
    writePrintPreferences('owner-1', 'business-a', {
      ...DEFAULT_PRINT_PREFERENCES,
      paperSize: 'a4',
      facilityPhone: '0900000001',
    });

    assert.equal(readPrintPreferences('owner-1', 'business-a').paperSize, 'a4');
    assert.equal(readPrintPreferences('owner-1', 'business-b').paperSize, DEFAULT_PRINT_PREFERENCES.paperSize);
    const saved = JSON.parse(values.get('so-cong:print-settings:v3:owner-1:business-a') ?? '{}');
    assert.equal('facilityPhone' in saved, false);
    assert.equal('facilityName' in saved, false);
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete (globalThis as typeof globalThis & { window?: unknown }).window;
  }
});

test('paper list covers common printer formats and a custom size', () => {
  const available = new Set(PRINT_PAPER_OPTIONS.map((option) => option.value));
  for (const size of ['thermal-58', 'thermal-80', 'thermal-110', 'a0', 'a4', 'a7', 'b4', 'b5', 'letter', 'legal', 'executive', 'statement', 'tabloid', 'custom'] as const) {
    assert.equal(available.has(size), true, `missing ${size}`);
  }
  assert.equal(getPrintPageLayout('thermal-58').page, '58mm 180mm');
  assert.equal(getPrintPageLayout('thermal-80').page, '80mm 200mm');
  assert.equal(getPrintPageLayout('thermal-110').page, '110mm 220mm');
  const a4 = getPrintPageLayout('a4');
  const a3 = getPrintPageLayout('a3');
  assert.equal(a4.page, 'A4 portrait');
  assert.ok(a3.widthMm > a4.widthMm);
  const custom = getPrintPageLayout('custom', 120, 180);
  assert.equal(custom.page, '120mm 180mm');
  assert.equal(custom.widthMm, 120);
  assert.equal(getPrintPageLayout('custom', 1, 2000).page, '20mm 1200mm');
});

test('print document escapes customer text, applies paper size and omits the brand line', () => {
  const html = buildPrintDocumentHtml('Thẻ khách', treatmentCardPrintRows(card), 'a5');
  assert.match(html, /size: A5 portrait/u);
  assert.match(html, /Lan &lt;script&gt;alert\(1\)&lt;\/script&gt;/u);
  assert.doesNotMatch(html, /SỔ CÔNG/u);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/u);
});

test('invoice print document includes configured business identity without injecting markup', () => {
  const html = buildPrintDocumentHtml('Phiếu bán thẻ', cardSalePrintRows(card, 60, '2026-11-02'), 'a4', {
    facilityName: 'Cơ sở <script>',
    facilityAddress: 'Đường mẫu, Thành phố',
    facilityTaxCode: '0123456789',
    facilityPhone: '028 1234 5678',
    cardFooter: true,
  });
  assert.match(html, /Cơ sở &lt;script&gt;/u);
  assert.match(html, /Đường mẫu, Thành phố/u);
  assert.match(html, /Mã số thuế: 0123456789/u);
  assert.doesNotMatch(html, /<script>/u);
});

test('custom print document applies selected custom dimensions', () => {
  const html = buildPrintDocumentHtml('Phiếu chấm công', serviceSessionPrintRows(session), 'custom', {
    customWidthMm: 100,
    customHeightMm: 160,
  });
  assert.match(html, /@page \{ size: 100mm 160mm; margin: 4mm; \}/u);
});
