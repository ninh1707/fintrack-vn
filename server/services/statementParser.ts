import { inflateRawSync } from 'node:zlib';

export type StatementColumn = 'date' | 'description' | 'amount' | 'debit' | 'credit' | 'transactionId' | 'type' | 'balance';
export type StatementMapping = Partial<Record<StatementColumn, number>>;

export interface ParsedStatementFile {
  headers: string[];
  rows: unknown[][];
  format: 'csv' | 'xlsx';
}

const MAX_ROWS = 5000;
const MAX_COLUMNS = 100;
const MAX_UNCOMPRESSED_BYTES = 24 * 1024 * 1024;

function splitMatrixAtHeader(matrix: unknown[][]): { headers: string[]; rows: unknown[][] } {
  const candidates = matrix.slice(0, Math.min(10, matrix.length));
  let headerIndex = 0;
  let bestScore = -1;
  candidates.forEach((candidate, index) => {
    const candidateWidth = Math.max(candidate.length, 1);
    const candidateHeaders = Array.from({ length: candidateWidth }, (_, column) => String(candidate[column] ?? ''));
    const score = Object.keys(detectStatementMapping(candidateHeaders)).length;
    if (score > bestScore) { bestScore = score; headerIndex = index; }
  });
  const headerRow = matrix[headerIndex] || [];
  const width = Math.max(headerRow.length, ...matrix.slice(headerIndex + 1).map(row => row.length));
  if (width > MAX_COLUMNS) throw new Error(`Tệp có quá nhiều cột; giới hạn hỗ trợ là ${MAX_COLUMNS} cột.`);
  const headers = Array.from({ length: width }, (_, index) => String(headerRow[index] ?? '').trim() || `Cột ${index + 1}`);
  return { headers, rows: matrix.slice(headerIndex + 1).map(row => Array.from({ length: width }, (_, index) => row[index] ?? '')) };
}

function decodeXml(value: string): string {
  return value
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16)));
}

function parseCsv(text: string): ParsedStatementFile {
  const clean = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const sample = clean.split('\n').filter(line => line.trim()).slice(0, 5);
  const delimiters = [',', ';', '\t'];
  const countOutsideQuotes = (line: string, delimiter: string) => {
    let count = 0;
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      if (line[i] === '"') {
        if (inQuotes && line[i + 1] === '"') i += 1;
        else inQuotes = !inQuotes;
      } else if (line[i] === delimiter && !inQuotes) count += 1;
    }
    return count;
  };
  const delimiter = delimiters.map(char => ({ char, count: sample.reduce((sum, line) => sum + countOutsideQuotes(line, char), 0) }))
    .sort((a, b) => b.count - a.count)[0]?.char || ',';

  const matrix: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i += 1) {
    const char = clean[i];
    if (char === '"') {
      if (quoted && clean[i + 1] === '"') { cell += '"'; i += 1; }
      else quoted = !quoted;
    } else if (char === delimiter && !quoted) {
      if (row.length >= MAX_COLUMNS) throw new Error(`Tệp có quá nhiều cột; giới hạn hỗ trợ là ${MAX_COLUMNS} cột.`);
      row.push(cell); cell = '';
    } else if (char === '\n' && !quoted) {
      row.push(cell); cell = '';
      if (row.some(value => value.trim() !== '')) matrix.push(row);
      row = [];
    } else {
      cell += char;
    }
  }
  if (row.length >= MAX_COLUMNS) throw new Error(`Tệp có quá nhiều cột; giới hạn hỗ trợ là ${MAX_COLUMNS} cột.`);
  row.push(cell);
  if (row.some(value => value.trim() !== '')) matrix.push(row);
  if (quoted) throw new Error('Tệp CSV có dấu ngoặc kép chưa được đóng đúng cách.');
  if (matrix.length < 2) throw new Error('Tệp CSV phải có một dòng tiêu đề và ít nhất một dòng dữ liệu.');
  if (matrix.length - 1 > MAX_ROWS) throw new Error(`Tệp vượt quá giới hạn ${MAX_ROWS} dòng dữ liệu.`);

  const { headers, rows } = splitMatrixAtHeader(matrix);
  if (!rows.length) throw new Error('Không tìm thấy dòng dữ liệu sau tiêu đề sao kê.');
  if (rows.length > MAX_ROWS) throw new Error(`Tệp vượt quá giới hạn ${MAX_ROWS} dòng dữ liệu.`);
  return { headers, rows, format: 'csv' };
}

function findZipEntries(buffer: Buffer): Map<string, Buffer> {
  let eocd = -1;
  const min = Math.max(0, buffer.length - 65_557);
  for (let i = buffer.length - 22; i >= min; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Tệp XLSX không phải gói ZIP hợp lệ.');
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (entryCount > 1000) throw new Error('Tệp XLSX chứa quá nhiều thành phần.');

  const files = new Map<string, Buffer>();
  let offset = centralOffset;
  let totalSize = 0;
  for (let i = 0; i < entryCount; i += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error('Cấu trúc tệp XLSX không hợp lệ.');
    }
    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8').replace(/\\/g, '/');
    offset += 46 + nameLength + extraLength + commentLength;

    if (name.startsWith('/') || name.split('/').includes('..')) continue;
    if (flags & 0x1) throw new Error('Không hỗ trợ tệp XLSX được đặt mật khẩu.');
    if (uncompressedSize > MAX_UNCOMPRESSED_BYTES || totalSize + uncompressedSize > MAX_UNCOMPRESSED_BYTES) {
      throw new Error('Tệp XLSX có dung lượng giải nén vượt giới hạn an toàn.');
    }
    if (name.endsWith('/')) continue;
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error('Không đọc được thành phần trong tệp XLSX.');
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    if (dataStart + compressedSize > buffer.length) throw new Error('Dữ liệu ZIP trong tệp XLSX bị cắt hoặc không đầy đủ.');
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    let content: Buffer;
    if (method === 0) content = Buffer.from(compressed);
    else if (method === 8) content = inflateRawSync(compressed, { maxOutputLength: MAX_UNCOMPRESSED_BYTES });
    else throw new Error('Tệp XLSX sử dụng phương thức nén chưa được hỗ trợ.');
    if (content.length !== uncompressedSize) throw new Error('Kích thước thành phần XLSX không khớp dữ liệu ZIP.');
    totalSize += content.length;
    if (totalSize > MAX_UNCOMPRESSED_BYTES) throw new Error('Tệp XLSX có dung lượng giải nén vượt giới hạn an toàn.');
    files.set(name, content);
  }
  return files;
}

function getAttribute(attributes: string, key: string): string | undefined {
  const match = attributes.match(new RegExp(`(?:^|\\s)${key}="([^"]*)"`));
  return match?.[1];
}

function parseXlsx(buffer: Buffer): ParsedStatementFile {
  const files = findZipEntries(buffer);
  const workbook = files.get('xl/workbook.xml')?.toString('utf8');
  const relationships = files.get('xl/_rels/workbook.xml.rels')?.toString('utf8');
  if (!workbook || !relationships) throw new Error('Không tìm thấy cấu trúc workbook trong tệp XLSX.');
  const sheet = workbook.match(/<sheet\b([^>]*)\/?\s*>/);
  const relationshipId = sheet?.[1].match(/r:id="([^"]+)"/)?.[1];
  if (!relationshipId) throw new Error('Workbook không có trang tính để đọc.');
  const relationship = [...relationships.matchAll(/<Relationship\b([^>]*)\/?\s*>/g)]
    .find(match => getAttribute(match[1], 'Id') === relationshipId);
  const target = relationship && getAttribute(relationship[1], 'Target');
  if (!target) throw new Error('Không xác định được đường dẫn trang tính XLSX.');
  const sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  const sheetXml = files.get(sheetPath)?.toString('utf8');
  if (!sheetXml) throw new Error('Không đọc được trang tính đầu tiên trong tệp XLSX.');

  const sharedXml = files.get('xl/sharedStrings.xml')?.toString('utf8');
  const sharedStrings = sharedXml
    ? [...sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(match =>
        [...match[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(t => decodeXml(t[1])).join(''))
      : [];

  const styleXml = files.get('xl/styles.xml')?.toString('utf8') || '';
  const isDate1904 = /<(?:\w+:)?workbookPr\b[^>]*\bdate1904="(?:1|true)"/i.test(workbook);
  const excelEpochOffset = isDate1904 ? 24107 : 25569;
  const customFormats = new Map<number, string>();
  const numFmtSection = styleXml.match(/<numFmts\b[^>]*>([\s\S]*?)<\/numFmts>/)?.[1] || '';
  for (const match of numFmtSection.matchAll(/<numFmt\b([^>]*)\/?\s*>/g)) {
    const id = Number(getAttribute(match[1], 'numFmtId'));
    const format = getAttribute(match[1], 'formatCode') || '';
    if (Number.isFinite(id)) customFormats.set(id, format);
  }
  const dateStyleIndexes = new Set<number>();
  const xfs = styleXml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] || '';
  [...xfs.matchAll(/<xf\b([^>]*)\/?\s*>/g)].forEach((match, index) => {
    const formatId = Number(getAttribute(match[1], 'numFmtId'));
    const formatCode = customFormats.get(formatId) || '';
    if ([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47].includes(formatId) || /(^|[^a-z])[dmy]{1,4}([^a-z]|$)/i.test(formatCode.replace(/"[^"]*"/g, ''))) {
      dateStyleIndexes.add(index);
    }
  });

  const columnIndex = (reference: string): number => {
    const letters = reference.match(/^[A-Z]+/i)?.[0]?.toUpperCase() || 'A';
    let result = 0;
    for (const char of letters) result = result * 26 + char.charCodeAt(0) - 64;
    return result - 1;
  };
  const matrix: unknown[][] = [];
  for (const rowMatch of sheetXml.matchAll(/<(?:\w+:)?row\b[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
    const values: unknown[] = [];
    let nextColumnIndex = 0;
    for (const cellMatch of rowMatch[1].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const attrs = cellMatch[1];
      const body = cellMatch[2] || '';
      const reference = getAttribute(attrs, 'r');
      const index = reference ? columnIndex(reference) : nextColumnIndex;
      nextColumnIndex = index + 1;
      const type = getAttribute(attrs, 't');
      const styleIndex = Number(getAttribute(attrs, 's') || 0);
      const raw = body.match(/<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1];
      let value: unknown = raw === undefined ? '' : decodeXml(raw);
      if (type === 's' && raw !== undefined) value = sharedStrings[Number(raw)] ?? '';
      else if (type === 'inlineStr') value = [...body.matchAll(/<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g)].map(match => decodeXml(match[1])).join('');
      else if (type === 'b') value = raw === '1';
      else if (raw !== undefined && raw.trim() !== '' && Number.isFinite(Number(raw))) {
        const numeric = Number(raw);
        if (dateStyleIndexes.has(styleIndex)) {
          const milliseconds = Math.round((numeric - excelEpochOffset) * 86400 * 1000);
          value = new Date(milliseconds).toISOString().slice(0, 10);
        } else value = numeric;
      }
      values[index] = value;
    }
    if (values.some(value => value !== undefined && String(value).trim() !== '')) matrix.push(values);
    if (matrix.length > MAX_ROWS + 1) throw new Error(`Tệp vượt quá giới hạn ${MAX_ROWS} dòng dữ liệu.`);
  }
  if (matrix.length < 2) throw new Error('Trang tính phải có dòng tiêu đề và ít nhất một dòng dữ liệu.');
  const { headers, rows } = splitMatrixAtHeader(matrix);
  if (!rows.length) throw new Error('Không tìm thấy dòng dữ liệu sau tiêu đề sao kê.');
  if (rows.length > MAX_ROWS) throw new Error(`Tệp vượt quá giới hạn ${MAX_ROWS} dòng dữ liệu.`);
  return { headers, rows, format: 'xlsx' };
}

export function parseStatementFile(fileName: string, base64: string): ParsedStatementFile {
  if (typeof fileName !== 'string' || typeof base64 !== 'string') throw new Error('Thông tin tệp không hợp lệ.');
  const extension = fileName.toLowerCase().split('.').pop();
  if (!['csv', 'xlsx'].includes(extension || '')) throw new Error('Chỉ hỗ trợ tệp .csv và .xlsx. Với tệp .xls cũ, hãy lưu lại thành .xlsx hoặc .csv.');
  const compact = base64.replace(/^data:[^,]+,/, '').replace(/\s/g, '');
  if (!compact || compact.length > 11_200_000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(compact)) {
    throw new Error('Tệp rỗng, sai định dạng mã hóa hoặc vượt quá giới hạn 8 MB.');
  }
  const buffer = Buffer.from(compact, 'base64');
  if (buffer.length > 8 * 1024 * 1024) throw new Error('Kích thước tệp tối đa là 8 MB.');
  if (extension === 'csv') {
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
    catch { throw new Error('Tệp CSV cần được lưu với mã hóa UTF-8.'); }
    return parseCsv(text);
  }
  return parseXlsx(buffer);
}

const HEADER_HINTS: Record<StatementColumn, string[]> = {
  date: ['ngay giao dich', 'ngay gd', 'ngay hach toan', 'transaction date', 'posting date', 'value date', 'date'],
  description: ['noi dung', 'dien giai', 'mo ta', 'chi tiet giao dich', 'transaction detail', 'description', 'remark', 'content', 'narrative'],
  amount: ['so tien', 'amount', 'gia tri giao dich', 'transaction amount'],
  debit: ['ghi no', 'phat sinh no', 'tien ra', 'debit', 'withdrawal'],
  credit: ['ghi co', 'phat sinh co', 'tien vao', 'credit', 'deposit'],
  transactionId: ['ma giao dich', 'ma tham chieu', 'so giao dich', 'transaction id', 'reference', 'ref no'],
  type: ['loai giao dich', 'loai gd', 'transaction type', 'type'],
  balance: ['so du', 'balance', 'available balance']
};

const EXACT_ONLY_HINTS: Partial<Record<StatementColumn, string[]>> = {
  debit: ['no'],
  credit: ['co']
};

function normalizeHeader(value: string): string {
  return value.toLocaleLowerCase('vi').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim();
}

export function detectStatementMapping(headers: string[]): StatementMapping {
  const normalized = headers.map(normalizeHeader);
  const mapping: StatementMapping = {};
  const usedColumns = new Set<number>();
  // Match more specific columns (debit/credit) before generic 'amount' to avoid
  // mapping "Số tiền ghi nợ" to both amount and debit.
  const fieldOrder: StatementColumn[] = ['date', 'description', 'debit', 'credit', 'amount', 'transactionId', 'type', 'balance'];
  const entries = fieldOrder.map(field => [field, HEADER_HINTS[field].map(normalizeHeader)] as [StatementColumn, string[]]);

  // Pass 1: exact header matches (including short Vietnamese column names like "Nợ", "Có")
  for (const [field, hints] of entries) {
    if (mapping[field] !== undefined) continue;
    const exactHints = [...hints, ...(EXACT_ONLY_HINTS[field] || [])];
    const found = normalized.findIndex((header, idx) => !usedColumns.has(idx) && exactHints.some(hint => header === hint));
    if (found >= 0) { mapping[field] = found; usedColumns.add(found); }
  }
  // Pass 2: whole-phrase / substring matches for remaining fields
  for (const [field, hints] of entries) {
    if (mapping[field] !== undefined) continue;
    const found = normalized.findIndex((header, idx) => !usedColumns.has(idx) && hints.some(hint => header.includes(hint)));
    if (found >= 0) { mapping[field] = found; usedColumns.add(found); }
  }
  return mapping;
}
