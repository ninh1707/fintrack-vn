import { createHash } from 'node:crypto';
import { ITransaction, TransactionModel } from '../models/Transaction';
import { IStatementImportBatch, StatementImportBatchModel } from '../models/StatementImportBatch';
import { parseStatementFile, detectStatementMapping, StatementColumn, StatementMapping } from './statementParser';

const ALLOWED_CATEGORIES = new Set([
  'food', 'shopping', 'transport', 'bills', 'entertainment', 'education', 'health',
  'housing', 'salary', 'freelance', 'investment', 'savings', 'other'
]);

export interface StatementPreviewRow {
  rowIndex: number;
  date: string;
  type: 'income' | 'expense';
  amount: number;
  description: string;
  externalTransactionId?: string;
  balance?: number;
  suggestedCategory: string;
  category: string;
  categoryReason: string;
  isDuplicate: boolean;
  duplicateKind?: 'exact_id' | 'possible_fingerprint';
  duplicateReason?: string;
  isValid: boolean;
  validationMessage?: string;
}

interface PreparedStatement {
  fileName: string;
  format: 'csv' | 'xlsx';
  headers: string[];
  mapping: StatementMapping;
  rows: StatementPreviewRow[];
  existingIds: Set<string>;
  existingFingerprints: Set<string>;
}

const confirmInFlight = new Map<string, Promise<unknown>>();
function runExclusivePerUser<T>(userId: string, work: () => Promise<T>): Promise<T> {
  const previous = confirmInFlight.get(userId) || Promise.resolve();
  const current = previous.catch(() => undefined).then(work);
  confirmInFlight.set(userId, current);
  return current.finally(() => {
    if (confirmInFlight.get(userId) === current) confirmInFlight.delete(userId);
  });
}

function hasKeyword(normalizedText: string, keyword: string): boolean {
  const normalizedKeyword = normalizeText(keyword);
  if (!normalizedKeyword) return false;
  return (` ${normalizedText} `).includes(` ${normalizedKeyword} `);
}

function normalizeText(value: unknown): string {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLocaleLowerCase('vi').replace(/[^a-z0-9]+/g, ' ').trim();
}

function parseAmount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  let text = String(value ?? '').trim();
  if (!text) return null;
  text = text.replace(/(VND|VNĐ|đ|₫|USD)/gi, '').trim();
  const negativeByParentheses = /^\(.*\)$/.test(text);
  const negativeByTrailingMinus = !negativeByParentheses && /-$/.test(text) && !/^-/.test(text);
  text = text.replace(/[()\s]/g, '').replace(/[^\d,.-]/g, '');
  if (negativeByTrailingMinus) text = text.replace(/-$/, '');
  if (!text || !/^-?[\d.,]+$/.test(text)) return null;
  const comma = text.lastIndexOf(',');
  const dot = text.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) {
    const decimalSeparator = comma > dot ? ',' : '.';
    const groupingSeparator = decimalSeparator === ',' ? '.' : ',';
    text = text.split(groupingSeparator).join('');
    if (decimalSeparator === ',') text = text.replace(',', '.');
  } else if (comma >= 0 || dot >= 0) {
    const separator = comma >= 0 ? ',' : '.';
    const parts = text.split(separator);
    const lastPart = parts[parts.length - 1];
    if (parts.length > 2 || lastPart.length === 3) text = parts.join('');
    else text = `${parts.slice(0, -1).join('')}.${lastPart}`;
  }
  const amount = Number(text);
  if (!Number.isFinite(amount)) return null;
  return negativeByParentheses || negativeByTrailingMinus ? -Math.abs(amount) : amount;
}

function parseDate(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return validDate(value.getFullYear(), value.getMonth() + 1, value.getDate());
  if (typeof value === 'number' && value > 20_000 && value < 80_000) {
    return new Date(Math.round((value - 25569) * 86400 * 1000)).toISOString().slice(0, 10);
  }
  const text = String(value ?? '').trim();
  if (!text) return null;
  const iso = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (iso) return validDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const local = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[ T].*)?$/);
  if (local) return validDate(Number(local[3]), Number(local[2]), Number(local[1]));
  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) return validDate(parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate());
  return null;
}

function validDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function categorySuggestion(description: string, type: 'income' | 'expense') {
  const text = normalizeText(description);
  const rules: Array<{ category: string; keywords: string[]; reason: string; type: 'income' | 'expense' | 'both' }> = [
    { category: 'food', type: 'expense', reason: 'Nội dung có từ khóa ăn uống/đặt đồ ăn.', keywords: ['grabfood', 'shopeefood', 'food', 'coffee', 'cafe', 'quan an', 'nha hang', 'tra sua', 'pho', 'bun', 'an uong', 'highlands', 'starbucks'] },
    { category: 'transport', type: 'expense', reason: 'Nội dung có từ khóa di chuyển/xăng xe.', keywords: ['grabbike', 'grabcar', 'grab bike', 'grab car', 'grab', 'be car', 'be bike', 'taxi', 'xang', 'petrol', 'gas station', 'gui xe', 'parking', 'bus', 'xe buyt', 'di chuyen'] },
    { category: 'bills', type: 'expense', reason: 'Nội dung có từ khóa hóa đơn/tiện ích.', keywords: ['tien dien', 'tien nuoc', 'internet', 'wifi', 'dien luc', 'evn', 'cap quang', 'cuoc dien thoai', 'hoa don', 'utility'] },
    { category: 'shopping', type: 'expense', reason: 'Nội dung có từ khóa mua sắm.', keywords: ['shopee', 'lazada', 'tiktok shop', 'mua sam', 'shopping', 'sieu thi', 'mall', 'store', 'order'] },
    { category: 'entertainment', type: 'expense', reason: 'Nội dung có từ khóa giải trí/dịch vụ số.', keywords: ['netflix', 'spotify', 'youtube premium', 'cinema', 'rap chieu phim', 'game', 'steam', 'entertainment'] },
    { category: 'education', type: 'expense', reason: 'Nội dung có từ khóa học tập/giáo dục.', keywords: ['hoc phi', 'tuition', 'school', 'university', 'khoa hoc', 'course', 'sach', 'education'] },
    { category: 'health', type: 'expense', reason: 'Nội dung có từ khóa y tế/sức khỏe.', keywords: ['benh vien', 'phong kham', 'nha thuoc', 'thuoc', 'pharmacy', 'hospital', 'clinic', 'health'] },
    { category: 'housing', type: 'expense', reason: 'Nội dung có từ khóa nhà ở/tiền thuê.', keywords: ['tien nha', 'tien thue', 'rent', 'apartment', 'chung cu', 'housing'] },
    { category: 'salary', type: 'income', reason: 'Nội dung có từ khóa lương/thưởng.', keywords: ['salary', 'payroll', 'luong', 'thuong', 'pay slip'] },
    { category: 'freelance', type: 'income', reason: 'Nội dung có từ khóa thu nhập công việc tự do.', keywords: ['freelance', 'client payment', 'thanh toan du an', 'project fee', 'phi dich vu'] },
    { category: 'investment', type: 'income', reason: 'Nội dung có từ khóa đầu tư/lãi suất.', keywords: ['co tuc', 'lai tien gui', 'interest', 'dividend', 'investment', 'lai suat'] },
    { category: 'savings', type: 'both', reason: 'Nội dung có từ khóa gửi/rút tiết kiệm.', keywords: ['tiet kiem', 'so tiet kiem', 'saving', 'deposit', 'withdrawal'] }
  ];
  const rule = rules.find(item => (item.type === type || item.type === 'both') && item.keywords.some(keyword => hasKeyword(text, keyword)));
  return rule
    ? { category: rule.category, reason: rule.reason }
    : { category: 'other', reason: 'Chưa tìm thấy từ khóa phù hợp; cần người dùng kiểm tra.' };
}

function categoryFromType(value: unknown): 'income' | 'expense' | null {
  const text = normalizeText(value);
  if (!text) return null;
  if (['c', 'cr'].includes(text) || ['ghi co', 'thu', 'thu vao', 'credit', 'income', 'deposit', 'received', 'nhan tien'].some(word => hasKeyword(text, word))) return 'income';
  if (['d', 'dr'].includes(text) || ['ghi no', 'chi', 'chi ra', 'debit', 'expense', 'payment', 'withdraw', 'chuyen di'].some(word => hasKeyword(text, word))) return 'expense';
  return null;
}

function fingerprint(row: Pick<StatementPreviewRow, 'date' | 'type' | 'amount' | 'description'>): string {
  const value = `${row.date}|${row.type}|${Math.round(row.amount * 100)}|${normalizeText(row.description)}`;
  return createHash('sha256').update(value).digest('hex');
}

function columnValue(row: unknown[], mapping: StatementMapping, field: StatementColumn): unknown {
  const index = mapping[field];
  return index === undefined ? undefined : row[index];
}

function validateMapping(mapping: StatementMapping, headers: string[], allowIncomplete = false): void {
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) throw new Error('Ánh xạ cột không hợp lệ.');
  for (const [field, index] of Object.entries(mapping)) {
    if (!Number.isInteger(index) || index! < 0 || index! >= headers.length) throw new Error(`Ánh xạ cột ${field} không hợp lệ.`);
  }
  if (!allowIncomplete && (mapping.date === undefined || mapping.description === undefined ||
      (mapping.amount === undefined && mapping.debit === undefined && mapping.credit === undefined))) {
    throw new Error('Cần ánh xạ ít nhất các cột Ngày giao dịch, Nội dung và Số tiền hoặc Ghi nợ/Ghi có.');
  }
}

async function prepare(userId: string, fileName: string, fileBase64: string, suppliedMapping?: StatementMapping, allowIncompleteMapping = false): Promise<PreparedStatement> {
  const parsed = parseStatementFile(fileName, fileBase64);
  const mapping = suppliedMapping || detectStatementMapping(parsed.headers);
  validateMapping(mapping, parsed.headers, allowIncompleteMapping);

  const existing = await TransactionModel.find({ userId });
  const existingIds = new Set(existing.map((tx: ITransaction) => String(tx.externalTransactionId || '').trim()).filter(Boolean));
  const existingFingerprints = new Set(existing.map((tx: ITransaction) => {
    if (tx.importFingerprint) return tx.importFingerprint;
    return fingerprint({ date: tx.date, type: tx.type, amount: Number(tx.amount), description: tx.description || '' });
  }));
  const seenFileIds = new Set<string>();
  const seenFileFingerprints = new Set<string>();

  const rows = parsed.rows.map((raw, rowIndex): StatementPreviewRow => {
    const date = parseDate(columnValue(raw, mapping, 'date'));
    const description = String(columnValue(raw, mapping, 'description') ?? '').trim().slice(0, 500);
    const debit = parseAmount(columnValue(raw, mapping, 'debit'));
    const credit = parseAmount(columnValue(raw, mapping, 'credit'));
    const amountValue = parseAmount(columnValue(raw, mapping, 'amount'));
    const statementBalance = parseAmount(columnValue(raw, mapping, 'balance'));
    const explicitType = categoryFromType(columnValue(raw, mapping, 'type'));
    let type: 'income' | 'expense' = explicitType || 'expense';
    let amount = 0;
    const hasDebit = debit !== null && debit !== 0;
    const hasCredit = credit !== null && credit !== 0;
    const conflictingDebitCredit = hasDebit && hasCredit;

    // The meaning comes from the column, not its sign: some exports store debit
    // values as negative numbers and others store them as positive numbers.
    if (conflictingDebitCredit) {
      amount = Math.max(Math.abs(debit || 0), Math.abs(credit || 0));
    } else if (hasCredit) {
      type = 'income'; amount = Math.abs(credit || 0);
    } else if (hasDebit) {
      type = 'expense'; amount = Math.abs(debit || 0);
    } else if (amountValue !== null) {
      type = explicitType || (amountValue < 0 ? 'expense' : 'income');
      amount = Math.abs(amountValue);
    }

    const externalTransactionId = String(columnValue(raw, mapping, 'transactionId') ?? '').trim().slice(0, 120) || undefined;
    const suggestion = categorySuggestion(description, type);
    const normalized: StatementPreviewRow = {
      rowIndex, date: date || '', type, amount, description,
      externalTransactionId,
      balance: statementBalance === null ? undefined : statementBalance,
      suggestedCategory: suggestion.category,
      category: suggestion.category,
      categoryReason: suggestion.reason,
      isDuplicate: false,
      isValid: !!date && amount > 0 && Number.isFinite(amount) && !!description && !conflictingDebitCredit,
      validationMessage: conflictingDebitCredit ? 'Cùng một dòng có cả Ghi nợ và Ghi có lớn hơn 0; cần kiểm tra ánh xạ hoặc dữ liệu.' : !date ? 'Ngày giao dịch không hợp lệ hoặc bị bỏ trống.' : amount <= 0 || !Number.isFinite(amount) ? 'Không xác định được số tiền hợp lệ.' : !description ? 'Thiếu nội dung giao dịch.' : undefined
    };
    if (!normalized.isValid) return normalized;

    const rowFingerprint = fingerprint(normalized);
    const idDuplicate = !!externalTransactionId && (existingIds.has(externalTransactionId) || seenFileIds.has(externalTransactionId));
    const fingerprintDuplicate = existingFingerprints.has(rowFingerprint) || seenFileFingerprints.has(rowFingerprint);
    if (idDuplicate || fingerprintDuplicate) {
      normalized.isDuplicate = true;
      normalized.duplicateKind = idDuplicate ? 'exact_id' : 'possible_fingerprint';
      normalized.duplicateReason = idDuplicate ? 'Mã giao dịch đã tồn tại trong dữ liệu hoặc tệp.' : 'Nghi trùng: ngày, loại, số tiền và nội dung giống giao dịch khác (có thể chọn nhập nếu là giao dịch độc lập).';
    }
    if (externalTransactionId) seenFileIds.add(externalTransactionId);
    seenFileFingerprints.add(rowFingerprint);
    return normalized;
  });

  return { fileName: fileName.slice(0, 200), format: parsed.format, headers: parsed.headers, mapping, rows, existingIds, existingFingerprints };
}

export class StatementImportService {
  static async preview(userId: string, fileName: string, fileBase64: string, mapping?: StatementMapping) {
    const prepared = await prepare(userId, fileName, fileBase64, mapping, true);
    const validRows = prepared.rows.filter(row => row.isValid);
    return {
      fileName: prepared.fileName,
      format: prepared.format,
      headers: prepared.headers,
      mapping: prepared.mapping,
      totalRows: prepared.rows.length,
      validCount: validRows.length,
      duplicateCount: validRows.filter(row => row.isDuplicate).length,
      invalidCount: prepared.rows.length - validRows.length,
      importableCount: validRows.filter(row => !row.isDuplicate).length,
      rows: prepared.rows
    };
  }

  static async confirm(userId: string, fileName: string, fileBase64: string, mapping: StatementMapping, selectedRows: Array<{ rowIndex: number; category?: string; allowDuplicate?: boolean }>) {
    if (!Array.isArray(selectedRows) || selectedRows.length > 5000) throw new Error('Danh sách giao dịch được chọn không hợp lệ.');
    return runExclusivePerUser(userId, async () => {
      const prepared = await prepare(userId, fileName, fileBase64, mapping);
      const selected = new Map<number, { category?: string; allowDuplicate?: boolean }>();
      for (const item of selectedRows) {
        if (!Number.isInteger(item.rowIndex) || item.rowIndex < 0 || item.rowIndex >= prepared.rows.length) throw new Error('Chỉ số dòng được chọn không hợp lệ.');
        selected.set(item.rowIndex, { category: item.category, allowDuplicate: Boolean(item.allowDuplicate) });
      }

      const existingIds = new Set(prepared.existingIds);
      const existingFingerprints = new Set(prepared.existingFingerprints);
      const candidates = prepared.rows.filter(row => {
        const choice = selected.get(row.rowIndex);
        if (!choice || !row.isValid) return false;
        if (!row.isDuplicate) return true;
        return row.duplicateKind === 'possible_fingerprint' && Boolean(choice.allowDuplicate);
      });
      const importable: Array<Omit<ITransaction, '_id' | 'createdAt' | 'updatedAt'>> = [];
      let skippedDuplicateCount = prepared.rows.filter(row => row.isValid && row.isDuplicate).length;
      let skippedInvalidCount = prepared.rows.filter(row => !row.isValid).length;

      for (const row of candidates) {
        const choice = selected.get(row.rowIndex)!;
        const selectedCategory = choice.category || row.suggestedCategory;
        if (!selectedCategory || !ALLOWED_CATEGORIES.has(selectedCategory)) throw new Error('Danh mục được chọn không hợp lệ.');
        const rowFingerprint = fingerprint(row);
        const exactIdExists = Boolean(row.externalTransactionId && existingIds.has(row.externalTransactionId));
        const fingerprintExists = existingFingerprints.has(rowFingerprint);
        if (exactIdExists || (fingerprintExists && !choice.allowDuplicate)) {
          skippedDuplicateCount += 1;
          continue;
        }
        if (row.isDuplicate && choice.allowDuplicate && skippedDuplicateCount > 0) {
          skippedDuplicateCount -= 1;
        }
        importable.push({
          userId, type: row.type, amount: row.amount, category: selectedCategory,
          date: row.date, description: row.description, paymentMethod: 'bank_transfer',
          tags: ['imported_statement'], source: 'bank_statement',
          externalTransactionId: row.externalTransactionId,
          statementBalance: row.balance,
          importFingerprint: rowFingerprint
        });
        if (row.externalTransactionId) existingIds.add(row.externalTransactionId);
        existingFingerprints.add(rowFingerprint);
      }

      if (!importable.length) throw new Error('Không có giao dịch hợp lệ mới được chọn để nhập.');
      const batchId = `imp_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
      const transactions = await TransactionModel.createMany(importable.map(item => ({ ...item, importBatchId: batchId })));
      try {
        const batch = await StatementImportBatchModel.create({
          _id: batchId, userId, fileName: prepared.fileName, sourceFormat: prepared.format,
          rowCount: prepared.rows.length, importedCount: transactions.length,
          skippedDuplicateCount, skippedInvalidCount,
          transactionIds: transactions.map((tx: ITransaction) => tx._id), status: 'completed'
        });
        return { batch, importedCount: transactions.length, skippedDuplicateCount, skippedInvalidCount };
      } catch (error) {
        await TransactionModel.deleteManyByIds(userId, transactions.map((tx: ITransaction) => tx._id), batchId);
        throw error;
      }
    });
  }

  static async history(userId: string): Promise<IStatementImportBatch[]> {
    return StatementImportBatchModel.findByUser(userId);
  }

  static async undo(userId: string, batchId: string) {
    const batch = await StatementImportBatchModel.findById(batchId);
    if (!batch || batch.userId !== userId) throw new Error('Không tìm thấy đợt nhập hoặc bạn không có quyền truy cập.');
    if (batch.status === 'reverted') throw new Error('Đợt nhập này đã được hoàn tác trước đó.');
    const deletedCount = await TransactionModel.deleteManyByIds(userId, batch.transactionIds || [], batchId);
    const updated = await StatementImportBatchModel.markReverted(batchId, userId);
    return { batch: updated, deletedCount };
  }
}
