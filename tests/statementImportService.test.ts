import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../server/models/Transaction', () => ({
  TransactionModel: {
    find: vi.fn(),
    createMany: vi.fn(),
    deleteManyByIds: vi.fn()
  }
}));
vi.mock('../server/models/StatementImportBatch', () => ({
  StatementImportBatchModel: {
    create: vi.fn(),
    findByUser: vi.fn(),
    findById: vi.fn(),
    markReverted: vi.fn()
  }
}));

import { TransactionModel } from '../server/models/Transaction';
import { StatementImportBatchModel } from '../server/models/StatementImportBatch';
import { StatementImportService } from '../server/services/statementImportService';

const tx = vi.mocked(TransactionModel);
const batches = vi.mocked(StatementImportBatchModel);
const csv = [
  'Ngày giao dịch,Nội dung,Ghi nợ,Ghi có,Mã giao dịch',
  '01/12/2026,GrabBike,120000,,TX001',
  '02/12/2026,Lương tháng 12,,15000000,TX002'
].join('\n');
const fileBase64 = Buffer.from(csv, 'utf8').toString('base64');

beforeEach(() => {
  vi.resetAllMocks();
  tx.find.mockResolvedValue([] as any);
  tx.createMany.mockImplementation(async (items: any[]) => items.map((item, index) => ({ _id: `tx${index}`, ...item })) as any);
  tx.deleteManyByIds.mockResolvedValue(0);
  batches.create.mockImplementation(async (item: any) => ({ ...item, createdAt: '2026-12-23T00:00:00.000Z' }) as any);
});

describe('Nghiệp vụ nhập sao kê ngân hàng', () => {
  it('chuẩn hóa giao dịch và gợi ý danh mục theo từ khóa', async () => {
    const result = await StatementImportService.preview('user-1', 'statement.csv', fileBase64);
    expect(result.validCount).toBe(2);
    expect(result.rows[0]).toMatchObject({ date: '2026-12-01', type: 'expense', amount: 120000, suggestedCategory: 'transport' });
    expect(result.rows[1]).toMatchObject({ date: '2026-12-02', type: 'income', amount: 15000000, suggestedCategory: 'salary' });
  });

  it('xác định chiều thu/chi theo cột kể cả khi số tiền mang dấu âm', async () => {
    const signedCsv = [
      'Ngày giao dịch,Nội dung,Ghi nợ,Ghi có',
      '03/12/2026,Thanh toán điện,-850000,',
      '04/12/2026,Nhận hoàn tiền,,-120000'
    ].join('\n');
    const result = await StatementImportService.preview('user-1', 'signed.csv', Buffer.from(signedCsv, 'utf8').toString('base64'));
    expect(result.rows[0]).toMatchObject({ type: 'expense', amount: 850000, isValid: true });
    expect(result.rows[1]).toMatchObject({ type: 'income', amount: 120000, isValid: true });
  });

  it('chuẩn hóa ngày Việt Nam có kèm thời gian', async () => {
    const timedCsv = 'Ngày giao dịch,Nội dung,Số tiền\n01/12/2026 14:30:00,Thanh toán,50000';
    const result = await StatementImportService.preview('user-1', 'timed.csv', Buffer.from(timedCsv, 'utf8').toString('base64'));
    expect(result.rows[0]).toMatchObject({ date: '2026-12-01', amount: 50000, isValid: true });
  });

  it('đánh dấu mã giao dịch đã tồn tại', async () => {
    tx.find.mockResolvedValue([{ _id: 'old-1', userId: 'user-1', externalTransactionId: 'TX001' }] as any);
    const result = await StatementImportService.preview('user-1', 'statement.csv', fileBase64);
    expect(result.rows[0].isDuplicate).toBe(true);
    expect(result.rows[1].isDuplicate).toBe(false);
  });

  it('chỉ lưu các dòng được chọn và tạo lịch sử đợt nhập', async () => {
    const result = await StatementImportService.confirm('user-1', 'statement.csv', fileBase64, {
      date: 0, description: 1, debit: 2, credit: 3, transactionId: 4
    }, [{ rowIndex: 0, category: 'transport' }]);
    expect(result.importedCount).toBe(1);
    expect(tx.createMany).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ userId: 'user-1', type: 'expense', amount: 120000, category: 'transport', source: 'bank_statement' })
    ]));
    expect(batches.create).toHaveBeenCalledOnce();
    expect(tx.find).toHaveBeenCalledTimes(1);
  });

  it('gợi ý danh mục theo ranh giới từ và không bị khớp nhầm từ khóa con', async () => {
    const keywordCsv = [
      'Ngày giao dịch,Nội dung,Số tiền,Loại giao dịch',
      '05/12/2026,Thanh toan phong kham,-250000,Thuoc',
      '06/12/2026,Tien thue phong thang 12,3500000,Chi',
      '07/12/2026,An pho bo,55000,Chi'
    ].join('\n');
    const result = await StatementImportService.preview('user-1', 'kw.csv', Buffer.from(keywordCsv, 'utf8').toString('base64'));
    expect(result.rows[0]).toMatchObject({ suggestedCategory: 'health', type: 'expense' });
    expect(result.rows[1]).toMatchObject({ suggestedCategory: 'housing', type: 'expense' });
    expect(result.rows[2]).toMatchObject({ suggestedCategory: 'food', type: 'expense' });
  });

  it('xử lý dấu ngoặc âm kèm ký hiệu tiền tệ và dấu trừ cuối chuỗi', async () => {
    const amtCsv = [
      'Ngày giao dịch,Nội dung,Số tiền',
      '08/12/2026,Chi mua hàng,VND (50.000)',
      '09/12/2026,Chi gửi xe,(15.000) đ',
      '10/12/2026,Chi cà phê,"100,000-"',
      'Oct 19 2026,Kiểm tra múi giờ,20000'
    ].join('\n');
    const result = await StatementImportService.preview('user-1', 'amt.csv', Buffer.from(amtCsv, 'utf8').toString('base64'));
    expect(result.rows[0]).toMatchObject({ type: 'expense', amount: 50000, isValid: true });
    expect(result.rows[1]).toMatchObject({ type: 'expense', amount: 15000, isValid: true });
    expect(result.rows[2]).toMatchObject({ type: 'expense', amount: 100000, isValid: true });
    expect(result.rows[3]).toMatchObject({ date: '2026-10-19', isValid: true });
  });

  it('phân biệt trùng mã (chặn cứng) và nghi trùng fingerprint (cho phép chọn nhập)', async () => {
    const dupCsv = [
      'Ngày giao dịch,Nội dung,Số tiền,Mã giao dịch',
      '01/12/2026,Cà phê sáng,35000,TX-EXIST',
      '02/12/2026,Mua trà sữa,40000,',
      '02/12/2026,Mua trà sữa,40000,'
    ].join('\n');
    tx.find.mockResolvedValue([{ _id: 'old-1', userId: 'user-1', externalTransactionId: 'TX-EXIST', date: '2026-12-01', type: 'expense', amount: 35000, description: 'Cà phê sáng' }] as any);
    const base64 = Buffer.from(dupCsv, 'utf8').toString('base64');
    const preview = await StatementImportService.preview('user-1', 'dup.csv', base64);
    expect(preview.rows[0]).toMatchObject({ isDuplicate: true, duplicateKind: 'exact_id' });
    expect(preview.rows[2]).toMatchObject({ isDuplicate: true, duplicateKind: 'possible_fingerprint' });

    const confirmed = await StatementImportService.confirm(
      'user-1',
      'dup.csv',
      base64,
      { date: 0, description: 1, amount: 2, transactionId: 3 },
      [
        { rowIndex: 0, category: 'food', allowDuplicate: true },
        { rowIndex: 1, category: 'food' },
        { rowIndex: 2, category: 'food', allowDuplicate: true }
      ]
    );
    expect(confirmed.importedCount).toBe(2);
    expect(confirmed.skippedDuplicateCount).toBe(1);
  });

  it('chặn race condition khi gửi hai yêu cầu confirm đồng thời', async () => {
    const stored: any[] = [];
    tx.find.mockImplementation(async () => [...stored]);
    tx.createMany.mockImplementation(async (items: any[]) => {
      await new Promise(resolve => setTimeout(resolve, 15));
      const created = items.map((item, i) => ({ _id: `tx_${stored.length + i}`, ...item }));
      stored.push(...created);
      return created as any;
    });
    const mapping = { date: 0, description: 1, debit: 2, credit: 3, transactionId: 4 };
    const selected = [{ rowIndex: 0, category: 'transport' }];
    const [first, second] = await Promise.allSettled([
      StatementImportService.confirm('user-race', 'statement.csv', fileBase64, mapping, selected),
      StatementImportService.confirm('user-race', 'statement.csv', fileBase64, mapping, selected)
    ]);
    expect(first.status).toBe('fulfilled');
    expect(second.status).toBe('rejected');
    expect(stored).toHaveLength(1);
  });
});
