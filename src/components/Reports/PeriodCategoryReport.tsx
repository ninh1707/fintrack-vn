import React, { useEffect, useState } from 'react';
import { formatCurrency, getCategoryById } from '../../utils/categories';
import { CategoryIcon } from '../common/CategoryIcon';
import { useLanguage } from '../../contexts/LanguageContext';

const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const monthBounds = (d: Date) => ({
  start: day(new Date(d.getFullYear(), d.getMonth(), 1)),
  end: day(new Date(d.getFullYear(), d.getMonth() + 1, 0))
});

type Detail = { type: 'income' | 'expense'; category: string; amount: number; count: number };
type Report = { from: string; to: string; income: number; expense: number; balance: number; details: Detail[] };

export default function PeriodCategoryReport({ token, currency = 'VND' }: { token: string; currency?: string }) {
  const { language } = useLanguage();
  const isVi = language === 'vi';
  const fmt = (n: number) => formatCurrency(n, currency);
  const initialBounds = monthBounds(new Date());
  const [from, setFrom] = useState(initialBounds.start);
  const [to, setTo] = useState(initialBounds.end);
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const quick = (days: number) => {
    const now = new Date();
    if (days === 30) {
      const b = monthBounds(now);
      setFrom(b.start);
      setTo(b.end);
      return;
    }
    const start = new Date();
    start.setDate(now.getDate() - days + 1);
    setFrom(day(start));
    setTo(day(now));
  };

  useEffect(() => {
    if (!token) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError('');
    setData(null);
    if (!from || !to || from > to) {
      setError(isVi ? 'Vui lòng chọn khoảng ngày hợp lệ.' : 'Please select a valid date range.');
      setLoading(false);
      return;
    }
    fetch(`/api/reports/by-period?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: ctrl.signal
    })
      .then(async r => {
        const v = await r.json().catch(() => ({}));
        if (r.status === 401) window.dispatchEvent(new Event('fintrack:session-expired'));
        if (!r.ok) throw Error(v.message || (isVi ? 'Không lấy được dữ liệu' : 'Failed to load data'));
        return v as Report;
      })
      .then(setData)
      .catch(e => { if (e.name !== 'AbortError') setError(e.message); })
      .finally(() => { if (!ctrl.signal.aborted) setLoading(false); });
    return () => ctrl.abort();
  }, [token, from, to, isVi]);

  const quickLabels = isVi ? ['Hôm nay', '3 ngày', '1 tuần', '1 tháng'] : ['Today', '3 days', '1 week', 'This month'];

  return (
    <section
      aria-label={isVi ? 'Thống kê theo khoảng thời gian' : 'Report by date range'}
      className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm"
    >
      <h2 className="text-lg font-bold text-slate-900">
        {isVi ? 'Thống kê thu chi theo thời gian' : 'Income & Expense by Period'}
      </h2>
      <div className="flex gap-2 flex-wrap">
        {[1, 3, 7, 30].map((n, i) => (
          <button
            key={n}
            type="button"
            className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800 hover:bg-emerald-100"
            onClick={() => quick(n)}
          >
            {quickLabels[i]}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-3 text-sm">
        <label className="flex items-center gap-2">
          <span>{isVi ? 'Từ ngày' : 'From'}</span>
          <input className="rounded-lg border border-slate-200 p-2 text-sm" type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} />
        </label>
        <label className="flex items-center gap-2">
          <span>{isVi ? 'Đến ngày' : 'To'}</span>
          <input className="rounded-lg border border-slate-200 p-2 text-sm" type="date" value={to} min={from} onChange={e => setTo(e.target.value)} />
        </label>
      </div>
      {loading && <p className="text-sm text-slate-500">{isVi ? 'Đang tải dữ liệu...' : 'Loading data...'}</p>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {data && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 rounded-xl bg-slate-50 p-4 text-sm">
            <p>{isVi ? 'Tổng thu' : 'Total income'}: <strong className="tabular-nums">{fmt(data.income)}</strong></p>
            <p>{isVi ? 'Tổng chi' : 'Total expense'}: <strong className="tabular-nums">{fmt(data.expense)}</strong></p>
            <p>{isVi ? 'Chênh lệch' : 'Net balance'}: <strong className="tabular-nums">{fmt(data.balance)}</strong></p>
          </div>
          <h3 className="font-semibold text-slate-800">{isVi ? 'Chi tiết theo danh mục' : 'Breakdown by Category'}</h3>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr>
                  <th className="border-b border-slate-100 p-3 text-left whitespace-nowrap">{isVi ? 'Loại' : 'Type'}</th>
                  <th className="border-b border-slate-100 p-3 text-left whitespace-nowrap">{isVi ? 'Danh mục' : 'Category'}</th>
                  <th className="border-b border-slate-100 p-3 text-right whitespace-nowrap">{isVi ? 'Số giao dịch' : 'Count'}</th>
                  <th className="border-b border-slate-100 p-3 text-right whitespace-nowrap">{isVi ? 'Tổng số tiền' : 'Total'}</th>
                </tr>
              </thead>
              <tbody>
                {data.details.map((x, i) => {
                  const cat = getCategoryById(x.category);
                  return (
                    <tr key={i}>
                      <td className="border-b border-slate-100 p-3 text-left whitespace-nowrap">
                        {x.type === 'expense' ? (isVi ? 'Chi' : 'Expense') : (isVi ? 'Thu' : 'Income')}
                      </td>
                      <td className="border-b border-slate-100 p-3 text-left">
                        <span className="inline-flex items-center gap-2">
                          <CategoryIcon categoryId={x.category} variant="inline" size={16} />
                          {isVi ? cat.labelVi : cat.labelEn}
                        </span>
                      </td>
                      <td className="border-b border-slate-100 p-3 text-right tabular-nums">{x.count}</td>
                      <td className="border-b border-slate-100 p-3 text-right tabular-nums whitespace-nowrap">{fmt(x.amount)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {data.details.length === 0 && (
            <p className="text-sm text-slate-500">{isVi ? 'Không có giao dịch trong khoảng đã chọn.' : 'No transactions in the selected date range.'}</p>
          )}
        </>
      )}
    </section>
  );
}
