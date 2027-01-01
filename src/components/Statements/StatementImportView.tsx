import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2, Clock3, FileSpreadsheet, FileUp, History, Loader2, RotateCcw, ShieldCheck, Sparkles, UploadCloud, XCircle } from 'lucide-react';
import { api } from '../../services/api';
import { CATEGORIES, formatCurrency } from '../../utils/categories';
import { StatementColumn, StatementImportBatch, StatementMapping, StatementPreview, StatementPreviewRow } from '../../types';
import { useNotification } from '../../contexts/NotificationContext';
import { useLanguage } from '../../contexts/LanguageContext';

interface Props { onImported: () => void; currency?: string; }
const MAX_FILE_SIZE = 8 * 1024 * 1024;
const MAPPING_FIELDS: Array<{ key: StatementColumn; labelVi: string; labelEn: string; required?: boolean }> = [
  { key: 'date', labelVi: 'Ngày giao dịch', labelEn: 'Transaction date', required: true },
  { key: 'description', labelVi: 'Nội dung giao dịch', labelEn: 'Description', required: true },
  { key: 'amount', labelVi: 'Số tiền', labelEn: 'Amount' },
  { key: 'debit', labelVi: 'Ghi nợ / Tiền ra', labelEn: 'Debit / Outflow' },
  { key: 'credit', labelVi: 'Ghi có / Tiền vào', labelEn: 'Credit / Inflow' },
  { key: 'transactionId', labelVi: 'Mã giao dịch', labelEn: 'Transaction ID' },
  { key: 'type', labelVi: 'Loại giao dịch', labelEn: 'Transaction type' },
  { key: 'balance', labelVi: 'Số dư (không bắt buộc)', labelEn: 'Balance (optional)' }
];

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Không thể đọc tệp đã chọn.'));
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('vi-VN');
}

export const StatementImportView: React.FC<Props> = ({ onImported, currency = 'VND' }) => {
  const { addToast } = useNotification();
  const { language } = useLanguage();
  const isVi = language === 'vi';
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileBase64, setFileBase64] = useState('');
  const [preview, setPreview] = useState<StatementPreview | null>(null);
  const [mapping, setMapping] = useState<StatementMapping>({});
  const [mappingDirty, setMappingDirty] = useState(false);
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [categoryOverrides, setCategoryOverrides] = useState<Record<number, string>>({});
  const [history, setHistory] = useState<StatementImportBatch[]>([]);
  const [isReading, setIsReading] = useState(false);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [undoingId, setUndoingId] = useState<string | null>(null);

  const loadHistory = async () => {
    try { setHistory(await api.statementImports.history()); }
    catch (error: any) { console.error('Không tải được lịch sử nhập sao kê:', error); }
  };
  useEffect(() => { loadHistory(); }, []);

  const summary = useMemo(() => {
    if (!preview) return { selected: 0, amount: 0 };
    const selected = preview.rows.filter(row => selectedRows.has(row.rowIndex));
    return { selected: selected.length, amount: selected.reduce((sum, row) => sum + row.amount, 0) };
  }, [preview, selectedRows]);

  const handleSelectFile = async (selected: File | undefined) => {
    if (!selected) return;
    const extension = selected.name.toLowerCase().split('.').pop();
    if (!['csv', 'xlsx'].includes(extension || '')) {
      addToast('Định dạng chưa hỗ trợ', 'Chọn tệp .xlsx hoặc .csv. Với .xls cũ, hãy lưu lại thành .xlsx hoặc .csv.', 'error');
      return;
    }
    if (selected.size === 0) {
      setFile(null); setFileBase64(''); setPreview(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      addToast('Tệp rỗng', 'Tệp sao kê không có dữ liệu. Vui lòng chọn tệp khác.', 'error');
      return;
    }
    if (selected.size > MAX_FILE_SIZE) {
      addToast('Tệp quá lớn', 'Kích thước tệp tối đa là 8 MB.', 'error');
      return;
    }
    setIsReading(true);
    setFile(selected);
    setPreview(null);
    setMappingDirty(false);
    setSelectedRows(new Set());
    setCategoryOverrides({});
    try {
      setFileBase64(await readAsBase64(selected));
      setMapping({});
    } catch (error: any) {
      setFile(null); setFileBase64('');
      addToast('Không thể đọc tệp', error.message || 'Vui lòng thử lại.', 'error');
    } finally { setIsReading(false); }
  };

  const runPreview = async (nextMapping?: StatementMapping) => {
    if (!file || !fileBase64) {
      addToast('Tệp rỗng hoặc chưa sẵn sàng', 'Vui lòng chọn tệp sao kê hợp lệ có dữ liệu trước khi phân tích.', 'error');
      return;
    }
    setIsPreviewing(true);
    try {
      const result = await api.statementImports.preview({ fileName: file.name, fileBase64, mapping: nextMapping ?? (Object.keys(mapping).length ? mapping : undefined) });
      setPreview(result);
      setMapping(result.mapping);
      setMappingDirty(false);
      setSelectedRows(new Set(result.rows.filter(row => row.isValid && !row.isDuplicate).map(row => row.rowIndex)));
      setCategoryOverrides({});
      addToast('Đã phân tích sao kê', `Tìm thấy ${result.validCount} dòng hợp lệ, ${result.duplicateCount} dòng trùng và ${result.invalidCount} dòng cần kiểm tra.`, 'success');
    } catch (error: any) {
      setPreview(null);
      addToast('Phân tích thất bại', error.message || 'Không thể đọc sao kê.', 'error');
    } finally { setIsPreviewing(false); }
  };

  const updateMapping = (field: StatementColumn, value: string) => {
    setMappingDirty(true);
    setMapping(current => {
      const updated = { ...current };
      if (value === '') delete updated[field];
      else updated[field] = Number(value);
      return updated;
    });
  };

  const toggleRow = (row: StatementPreviewRow, checked: boolean) => {
    if (!row.isValid || (row.isDuplicate && row.duplicateKind === 'exact_id')) return;
    setSelectedRows(current => {
      const next = new Set(current);
      if (checked) next.add(row.rowIndex); else next.delete(row.rowIndex);
      return next;
    });
  };

  const handleImport = async () => {
    if (!preview || !file || !fileBase64 || selectedRows.size === 0) return;
    setIsImporting(true);
    try {
      const result = await api.statementImports.confirm({
        fileName: file.name,
        fileBase64,
        mapping,
        selectedRows: preview.rows.filter(row => selectedRows.has(row.rowIndex)).map(row => ({
          rowIndex: row.rowIndex,
          category: categoryOverrides[row.rowIndex] || row.category,
          ...(row.isDuplicate && row.duplicateKind === 'possible_fingerprint' ? { allowDuplicate: true } : {})
        }))
      });
      addToast('Nhập sao kê thành công', `Đã thêm ${result.importedCount} giao dịch. Bỏ qua ${result.skippedDuplicateCount} dòng trùng và ${result.skippedInvalidCount} dòng không hợp lệ.`, 'success');
      setFile(null); setFileBase64(''); setPreview(null); setMapping({}); setSelectedRows(new Set()); setCategoryOverrides({});
      if (fileInputRef.current) fileInputRef.current.value = '';
      await loadHistory();
      onImported();
    } catch (error: any) {
      addToast('Không thể nhập sao kê', error.message || 'Vui lòng kiểm tra lại dữ liệu.', 'error');
    } finally { setIsImporting(false); }
  };

  const handleUndo = async (batch: StatementImportBatch) => {
    if (!window.confirm(`Hoàn tác đợt nhập “${batch.fileName}”? Các giao dịch được tạo từ đợt này sẽ bị xóa.`)) return;
    setUndoingId(batch._id);
    try {
      const result = await api.statementImports.undo(batch._id);
      addToast('Đã hoàn tác', `Đã xóa ${result.deletedCount} giao dịch thuộc đợt nhập này.`, 'success');
      await loadHistory();
      onImported();
    } catch (error: any) {
      addToast('Không thể hoàn tác', error.message || 'Vui lòng thử lại.', 'error');
    } finally { setUndoingId(null); }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      <div>
        <div className="flex items-center gap-2">
          <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center"><FileSpreadsheet className="w-5 h-5" /></div>
          <div>
            <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">{isVi ? 'Nhập và phân tích sao kê ngân hàng' : 'Bank Statement Import & Analysis'}</h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">{isVi ? 'Tải tệp sao kê đã xuất từ ngân hàng để tự động chuẩn hóa và đưa giao dịch vào FinTrack VN.' : 'Upload exported bank statements to automatically normalize and import transactions into FinTrack VN.'}</p>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-4 flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
        <div className="text-xs leading-relaxed text-blue-900">
          <p className="font-bold mb-1">{isVi ? 'Không cần đăng nhập hoặc kết nối tài khoản ngân hàng' : 'No bank login or direct account connection required'}</p>
          <p>{isVi ? 'Bạn chỉ tải tệp sao kê do ngân hàng cung cấp lên FinTrack VN. Hệ thống xử lý tệp trong phiên yêu cầu, không lưu bản sao tệp gốc; chỉ lưu các giao dịch sau khi bạn xác nhận nhập.' : 'Upload only the statement file exported by your bank. Files are processed in-memory per request and never stored; transactions are saved only after your confirmation.'}</p>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2"><UploadCloud className="w-5 h-5 text-emerald-600" /><h3 className="font-bold text-slate-900">{isVi ? '1. Tải tệp sao kê' : '1. Upload statement file'}</h3></div>
        <input ref={fileInputRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={event => handleSelectFile(event.target.files?.[0])} />
        <button type="button" onClick={() => fileInputRef.current?.click()} disabled={isReading} className="w-full min-h-36 border-2 border-dashed border-slate-300 hover:border-emerald-500 hover:bg-emerald-50/40 rounded-2xl flex flex-col items-center justify-center gap-2 transition-colors disabled:opacity-60">
          {isReading ? <Loader2 className="w-7 h-7 text-emerald-600 animate-spin" /> : <FileUp className="w-7 h-7 text-slate-400" />}
          <span className="text-sm font-bold text-slate-700">{file ? file.name : (isVi ? 'Chọn tệp sao kê để tải lên' : 'Choose a statement file to upload')}</span>
          <span className="text-xs text-slate-500">{isVi ? 'Hỗ trợ .xlsx và .csv · Tối đa 8 MB · Khuyến nghị tệp có dòng tiêu đề' : 'Supports .xlsx and .csv · Max 8 MB · Header row recommended'}</span>
        </button>
        {file && <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 rounded-xl p-3">
          <div className="text-xs text-slate-600"><span className="font-semibold">{file.name}</span><span className="ml-2">({(file.size / 1024).toFixed(1)} KB)</span></div>
          <button onClick={() => runPreview()} disabled={isPreviewing || isReading} className="inline-flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl px-4 py-2.5 text-xs font-bold disabled:opacity-60">{isPreviewing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}{isVi ? 'Phân tích sao kê' : 'Analyze statement'}</button>
        </div>}
        <p className="text-[11px] text-slate-500">{isVi ? 'Tệp .xls định dạng Excel cũ chưa được hỗ trợ trực tiếp. Hãy mở bằng Excel/LibreOffice và lưu lại thành .xlsx hoặc .csv.' : 'Legacy .xls files are not supported directly. Save them as .xlsx or .csv in Excel/LibreOffice.'}</p>
      </div>

      {preview && <>
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div><h3 className="font-bold text-slate-900">{isVi ? '2. Kiểm tra và ánh xạ cột' : '2. Verify & map columns'}</h3><p className="text-xs text-slate-500 mt-1">{isVi ? 'Hệ thống tự nhận diện tên cột. Điều chỉnh nếu sao kê của ngân hàng dùng tiêu đề khác.' : 'Columns are auto-detected. Adjust manually if your bank uses different headers.'}</p></div>
            <button onClick={() => runPreview(mapping)} disabled={isPreviewing} className="text-xs font-bold text-emerald-700 hover:text-emerald-800 inline-flex items-center gap-1.5 disabled:opacity-50">{isPreviewing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}{isVi ? 'Phân tích lại theo ánh xạ' : 'Re-analyze with mapping'}</button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {MAPPING_FIELDS.map(field => <label key={field.key} className="block">
              <span className="block text-[11px] font-semibold text-slate-600 mb-1">{isVi ? field.labelVi : field.labelEn}{field.required ? ' *' : ''}</span>
              <select value={mapping[field.key] === undefined ? '' : String(mapping[field.key])} onChange={event => updateMapping(field.key, event.target.value)} className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 outline-none focus:border-emerald-500">
                <option value="">{isVi ? '— Không ánh xạ —' : '— Unmapped —'}</option>
                {preview.headers.map((header, index) => <option key={`${index}-${header}`} value={index}>{header}</option>)}
              </select>
            </label>)}
          </div>
          <p className="text-[11px] text-slate-500">{isVi ? 'Bắt buộc ánh xạ Ngày giao dịch, Nội dung giao dịch và ít nhất một trong ba cột Số tiền, Ghi nợ hoặc Ghi có. Cột Mã giao dịch giúp phát hiện trùng chính xác hơn.' : 'Date, Description, and at least one of Amount, Debit, or Credit are required. Transaction ID improves duplicate detection accuracy.'}</p>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl bg-slate-50 border border-slate-100 p-3"><p className="text-[11px] text-slate-500">{isVi ? 'Tổng dòng' : 'Total rows'}</p><p className="text-xl font-black text-slate-900 tabular-nums">{preview.totalRows}</p></div>
            <div className="rounded-xl bg-emerald-50 border border-emerald-100 p-3"><p className="text-[11px] text-emerald-700">{isVi ? 'Có thể nhập' : 'Ready'}</p><p className="text-xl font-black text-emerald-800 tabular-nums">{preview.importableCount}</p></div>
            <div className="rounded-xl bg-amber-50 border border-amber-100 p-3"><p className="text-[11px] text-amber-700">{isVi ? 'Nghi trùng' : 'Duplicates'}</p><p className="text-xl font-black text-amber-800 tabular-nums">{preview.duplicateCount}</p></div>
            <div className="rounded-xl bg-rose-50 border border-rose-100 p-3"><p className="text-[11px] text-rose-700">{isVi ? 'Không hợp lệ' : 'Invalid'}</p><p className="text-xl font-black text-rose-800 tabular-nums">{preview.invalidCount}</p></div>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div><h3 className="font-bold text-slate-900">{isVi ? '3. Xem trước và xác nhận giao dịch' : '3. Preview & confirm transactions'}</h3><p className="text-xs text-slate-500 mt-1">{isVi ? 'Các dòng hợp lệ, chưa trùng được chọn sẵn. Bạn có thể bỏ chọn hoặc đổi danh mục trước khi nhập.' : 'Valid, non-duplicate rows are preselected. You may uncheck rows or adjust categories before importing.'}</p></div>
            <div className="text-right"><p className="text-xs text-slate-500">{isVi ? `Đang chọn ${summary.selected} giao dịch` : `${summary.selected} selected`}</p><p className="font-black text-emerald-700 tabular-nums">{formatCurrency(summary.amount, currency)}</p></div>
          </div>
          <div className="overflow-x-auto max-h-[620px] overflow-y-auto">
            <table className="min-w-[820px] w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-500 z-10"><tr>
                <th className="px-3 py-3 w-9"><span className="sr-only">{isVi ? 'Chọn' : 'Select'}</span></th><th className="px-2.5 py-3">{isVi ? 'Ngày' : 'Date'}</th><th className="px-2.5 py-3">{isVi ? 'Loại' : 'Type'}</th><th className="px-2.5 py-3">{isVi ? 'Nội dung' : 'Description'}</th><th className="px-2.5 py-3 text-right">{isVi ? 'Số tiền' : 'Amount'}</th><th className="px-2.5 py-3 text-right">{isVi ? 'Số dư' : 'Balance'}</th><th className="px-2.5 py-3 min-w-44">{isVi ? 'Danh mục đề xuất' : 'Suggested category'}</th><th className="px-2.5 py-3 min-w-36">{isVi ? 'Trạng thái' : 'Status'}</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {preview.rows.map(row => {
                  const category = categoryOverrides[row.rowIndex] || row.category;
                  const isExactDuplicate = row.isDuplicate && row.duplicateKind === 'exact_id';
                  const isPossibleDuplicate = row.isDuplicate && row.duplicateKind !== 'exact_id';
                  const isSelected = selectedRows.has(row.rowIndex);
                  return <tr key={row.rowIndex} className={`${!row.isValid || (row.isDuplicate && !isSelected) ? 'bg-slate-50/80' : 'hover:bg-emerald-50/30'}`}>
                    <td className="px-3 py-2.5"><input type="checkbox" checked={isSelected} disabled={!row.isValid || isExactDuplicate} title={isExactDuplicate ? 'Trùng mã giao dịch — không thể nhập lại' : isPossibleDuplicate ? 'Nghi trùng — có thể tick nếu là giao dịch độc lập' : undefined} onChange={event => toggleRow(row, event.target.checked)} className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500" /></td>
                    <td className="px-2.5 py-2.5 whitespace-nowrap text-slate-600 tabular-nums">{row.date || '—'}</td>
                    <td className="px-2.5 py-2.5"><span className={`font-bold ${row.type === 'income' ? 'text-emerald-700' : 'text-slate-700'}`}>{row.type === 'income' ? (isVi ? 'Thu' : 'Income') : (isVi ? 'Chi' : 'Expense')}</span></td>
                    <td className="px-2.5 py-2.5 max-w-[200px]"><p className="font-semibold text-slate-800 truncate" title={row.description}>{row.description || '—'}</p>{row.externalTransactionId && <p className="text-[10px] text-slate-400 mt-0.5">{isVi ? 'Mã' : 'ID'}: {row.externalTransactionId}</p>}</td>
                    <td className="px-2.5 py-2.5 text-right font-bold tabular-nums whitespace-nowrap">{row.amount > 0 ? formatCurrency(row.amount, currency) : '—'}</td>
                    <td className="px-2.5 py-2.5 text-right text-slate-500 tabular-nums whitespace-nowrap">{row.balance !== undefined ? formatCurrency(row.balance, currency) : '—'}</td>
                    <td className="px-2.5 py-2.5"><select value={category} disabled={!row.isValid || isExactDuplicate} onChange={event => setCategoryOverrides(current => ({ ...current, [row.rowIndex]: event.target.value }))} className="w-full min-w-36 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px]">
                      {CATEGORIES.filter(item => item.type === row.type || item.type === 'both').map(item => <option key={item.id} value={item.id}>{isVi ? item.labelVi : item.labelEn}</option>)}
                    </select><p className="text-[10px] text-slate-400 mt-1">{row.categoryReason}</p></td>
                    <td className="px-2.5 py-2.5">{!row.isValid ? <div><span className="inline-flex items-center gap-1 text-rose-700 font-semibold whitespace-nowrap"><XCircle className="w-3.5 h-3.5 shrink-0" />{isVi ? 'Không hợp lệ' : 'Invalid'}</span>{row.validationMessage && <p className="text-[10px] text-rose-600 mt-0.5 leading-snug">{row.validationMessage}</p>}</div> : isExactDuplicate ? <div><span className="inline-flex items-center gap-1 text-rose-700 font-semibold whitespace-nowrap"><AlertCircle className="w-3.5 h-3.5 shrink-0" />{isVi ? 'Trùng mã' : 'Duplicate ID'}</span>{row.duplicateReason && <p className="text-[10px] text-rose-600 mt-0.5 leading-snug">{row.duplicateReason}</p>}</div> : isPossibleDuplicate ? <div><span className="inline-flex items-center gap-1 text-amber-700 font-semibold whitespace-nowrap"><AlertCircle className="w-3.5 h-3.5 shrink-0" />{isVi ? 'Nghi trùng' : 'Possible dup'}</span>{row.duplicateReason && <p className="text-[10px] text-amber-700 mt-0.5 leading-snug">{row.duplicateReason}</p>}</div> : <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold whitespace-nowrap"><CheckCircle2 className="w-3.5 h-3.5 shrink-0" />{isVi ? 'Sẵn sàng' : 'Ready'}</span>}</td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
          <div className="p-4 sm:p-5 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-[11px] text-slate-500">{mappingDirty ? (isVi ? 'Ánh xạ cột đã thay đổi. Hãy phân tích lại trước khi xác nhận nhập.' : 'Column mapping changed. Please re-analyze before confirming.') : (isVi ? 'Giao dịch lỗi và trùng mã bị khóa. Dòng nghi trùng theo nội dung/số tiền mặc định bỏ chọn — có thể tick nếu là giao dịch độc lập.' : 'Invalid and exact-ID duplicate rows are locked. Possible duplicates are unchecked by default.')}</p>
            <button onClick={handleImport} disabled={isImporting || mappingDirty || selectedRows.size === 0} className="inline-flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl px-5 py-3 text-xs font-bold disabled:opacity-50 whitespace-nowrap">{isImporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}{isVi ? `Xác nhận nhập ${summary.selected} giao dịch` : `Confirm import (${summary.selected})`}</button>
          </div>
        </div>
      </>}

      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-5 border-b border-slate-100 flex items-center gap-2"><History className="w-5 h-5 text-slate-500" /><div><h3 className="font-bold text-slate-900">{isVi ? '4. Lịch sử nhập sao kê' : '4. Import History'}</h3><p className="text-xs text-slate-500 mt-0.5">{isVi ? 'Theo dõi số giao dịch đã nhập và hoàn tác theo từng đợt.' : 'Track imported batches and undo per batch.'}</p></div></div>
        {history.length === 0 ? <div className="p-8 text-center text-xs text-slate-500">{isVi ? 'Chưa có đợt nhập sao kê nào.' : 'No statement import batches yet.'}</div> : <div className="divide-y divide-slate-100">
          {history.map(batch => <div key={batch._id} className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0"><div className="flex items-center gap-2"><FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" /><p className="text-sm font-bold text-slate-800 truncate">{batch.fileName}</p><span className={`text-[10px] px-2 py-0.5 rounded-full font-bold whitespace-nowrap ${batch.status === 'reverted' ? 'bg-slate-100 text-slate-500' : 'bg-emerald-50 text-emerald-700'}`}>{batch.status === 'reverted' ? (isVi ? 'Đã hoàn tác' : 'Reverted') : (isVi ? 'Đã nhập' : 'Imported')}</span></div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-[11px] text-slate-500 tabular-nums"><span className="inline-flex items-center gap-1"><Clock3 className="w-3 h-3" />{formatDateTime(batch.createdAt)}</span><span>{batch.importedCount} {isVi ? 'giao dịch' : 'txs'}</span><span>{batch.skippedDuplicateCount} {isVi ? 'trùng' : 'dup'}</span><span>{batch.skippedInvalidCount} {isVi ? 'lỗi' : 'invalid'}</span></div>
            </div>
            {batch.status === 'completed' && <button onClick={() => handleUndo(batch)} disabled={undoingId === batch._id} className="inline-flex items-center justify-center gap-1.5 self-start sm:self-center px-3 py-2 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-bold disabled:opacity-50 whitespace-nowrap">{undoingId === batch._id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}{isVi ? 'Hoàn tác' : 'Undo'}</button>}
          </div>)}
        </div>}
      </div>
    </div>
  );
};
