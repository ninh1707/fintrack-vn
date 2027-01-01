import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { detectStatementMapping, parseStatementFile } from '../server/services/statementParser';

describe('Đọc và nhận diện cấu trúc sao kê ngân hàng', () => {
  it('đọc CSV có dấu phẩy nằm trong nội dung được đặt trong ngoặc kép', () => {
    const csv = [
      'Ngày giao dịch,Nội dung,Số tiền,Mã giao dịch',
      '01/12/2026,"Thanh toán cửa hàng, chi nhánh 1",125000,TX001'
    ].join('\n');
    const parsed = parseStatementFile('statement.csv', Buffer.from(csv, 'utf8').toString('base64'));
    expect(parsed.headers).toEqual(['Ngày giao dịch', 'Nội dung', 'Số tiền', 'Mã giao dịch']);
    expect(parsed.rows[0][1]).toBe('Thanh toán cửa hàng, chi nhánh 1');
  });

  it('đọc CSV phân tách bằng dấu chấm phẩy', () => {
    const csv = 'Ngày giao dịch;Nội dung;Số tiền\n01/12/2026;Ăn uống;120.000';
    const parsed = parseStatementFile('statement.csv', Buffer.from(csv, 'utf8').toString('base64'));
    expect(parsed.rows[0]).toEqual(['01/12/2026', 'Ăn uống', '120.000']);
  });

  it('bỏ qua các dòng thông tin phụ trước dòng tiêu đề', () => {
    const csv = 'Ngân hàng ABC\nSố tài khoản: 012345\nNgày giao dịch,Nội dung,Số tiền\n01/12/2026,Ăn uống,120000';
    const parsed = parseStatementFile('statement.csv', Buffer.from(csv, 'utf8').toString('base64'));
    expect(parsed.headers).toEqual(['Ngày giao dịch', 'Nội dung', 'Số tiền']);
    expect(parsed.rows).toHaveLength(1);
  });

  it('nhận diện các tiêu đề tiếng Việt thông dụng', () => {
    const mapping = detectStatementMapping(['Ngày giao dịch', 'Nội dung', 'Ghi nợ', 'Ghi có', 'Mã giao dịch']);
    expect(mapping).toEqual({ date: 0, description: 1, debit: 2, credit: 3, transactionId: 4 });
  });

  it('đọc XLSX có ô ngày tháng và tiêu đề nhiều loại cột', () => {
    const path = fileURLToPath(new URL('./fixtures/statement-sample.xlsx', import.meta.url));
    const parsed = parseStatementFile('sample.xlsx', readFileSync(path).toString('base64'));
    expect(parsed.format).toBe('xlsx');
    expect(parsed.headers).toEqual(['Ngày giao dịch', 'Nội dung', 'Ghi nợ', 'Ghi có', 'Mã giao dịch']);
    expect(parsed.rows[0][0]).toBe('2026-12-01');
    expect(detectStatementMapping(parsed.headers)).toEqual({ date: 0, description: 1, debit: 2, credit: 3, transactionId: 4 });
  });

  it('không ánh xạ trùng cột khi tiêu đề chứa cả "Số tiền" và "Ghi nợ"', () => {
    const mapping = detectStatementMapping(['Ngày giao dịch', 'Nội dung', 'Số tiền ghi nợ', 'Số tiền ghi có', 'Số dư']);
    expect(mapping).toEqual({ date: 0, description: 1, debit: 2, credit: 3, balance: 4 });
  });

  it('từ chối định dạng tệp không được hỗ trợ', () => {
    expect(() => parseStatementFile('statement.xls', Buffer.from('test').toString('base64')))
      .toThrow(/\.csv và \.xlsx/);
  });

  it('nhận diện tên cột ngắn "Nợ" và "Có" mà không khớp nhầm cột chứa "no"/"co"', () => {
    const mapping = detectStatementMapping(['Ngày giao dịch', 'Mô tả', 'Nợ', 'Có']);
    expect(mapping).toEqual({ date: 0, description: 1, debit: 2, credit: 3 });

    const mappingNoFalseMatch = detectStatementMapping(['Date', 'Content', 'Note', 'Amount']);
    expect(mappingNoFalseMatch).toEqual({ date: 0, description: 1, amount: 3 });
  });
});
