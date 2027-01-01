import {
  ITransaction,
  IBudget,
  ISavingsGoal,
  IRecurringPayment,
  DashboardSummary,
  FinancialReport,
  IUser,
  StatementMapping,
  StatementPreview,
  StatementImportBatch
} from '../types';

const API_BASE = '/api';

const getHeaders = () => {
  const token = localStorage.getItem('auth_token');
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  };
};

async function handleResponse<T>(res: Response): Promise<T> {
  const json = await res.json().catch(() => null);
  if ((res.status === 401 || (res.status === 403 && /phiên đăng nhập|hết hạn|token/i.test(String(json?.message || '')))) &&
      !res.url.endsWith('/auth/login') && !res.url.endsWith('/auth/register') &&
      !res.url.endsWith('/auth/demo') && localStorage.getItem('auth_token')) {
    window.dispatchEvent(new Event('fintrack:session-expired'));
  }
  if (!res.ok || json?.success === false) {
    throw new Error(json?.message || `Yêu cầu thất bại (HTTP ${res.status}). Vui lòng thử lại.`);
  }
  if (!json) throw new Error('Phản hồi máy chủ không hợp lệ. Vui lòng thử lại.');
  return json.data !== undefined ? json.data : json;
}

function formatLocalDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function getPeriodRange(period: string = 'month'): { startDate: string; endDate: string } {
  const now = new Date();
  const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const endDate = formatLocalDate(endOfMonth);
  let start: Date;
  if (period === 'quarter') {
    start = new Date(now.getFullYear(), now.getMonth() - 2, 1);
  } else if (period === 'year') {
    start = new Date(now.getFullYear(), 0, 1);
  } else {
    start = new Date(now.getFullYear(), now.getMonth(), 1);
  }
  return { startDate: formatLocalDate(start), endDate };
}

export const api = {
  // Auth
  auth: {
    async register(data: { name: string; email: string; password: string; currency?: string; language?: string }) {
      const res = await fetch(`${API_BASE}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      return handleResponse<{ user: IUser; token: string }>(res);
    },

    async login(data: { email: string; password: string }) {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      return handleResponse<{ user: IUser; token: string }>(res);
    },

    async demoLogin() {
      const res = await fetch(`${API_BASE}/auth/demo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      return handleResponse<{ user: IUser; token: string }>(res);
    },

    async getProfile() {
      const res = await fetch(`${API_BASE}/auth/profile`, {
        headers: getHeaders()
      });
      return handleResponse<IUser>(res);
    },

    async updateProfile(data: Partial<IUser>) {
      const res = await fetch(`${API_BASE}/auth/profile`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify(data)
      });
      return handleResponse<IUser>(res);
    },

    async changePassword(currentPassword: string, newPassword: string) {
      const res = await fetch(`${API_BASE}/auth/change-password`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({ currentPassword, newPassword })
      });
      return handleResponse<{ message: string }>(res);
    },

    async resetData() {
      const res = await fetch(`${API_BASE}/auth/reset-data`, {
        method: 'POST',
        headers: getHeaders()
      });
      return handleResponse<{ message: string }>(res);
    }
  },

  // Transactions
  transactions: {
    async getAll(params: Record<string, any> = {}) {
      const query = new URLSearchParams();
      Object.entries(params).forEach(([key, val]) => {
        if (val !== undefined && val !== null && val !== '') {
          query.append(key, String(val));
        }
      });
      const res = await fetch(`${API_BASE}/transactions?${query.toString()}`, {
        headers: getHeaders()
      });
      return handleResponse<ITransaction[]>(res);
    },

    async getSummary(month?: string) {
      const query = month ? `?month=${month}` : '';
      const res = await fetch(`${API_BASE}/transactions/summary${query}`, {
        headers: getHeaders()
      });
      return handleResponse<DashboardSummary>(res);
    },

    async create(data: Partial<ITransaction>) {
      const res = await fetch(`${API_BASE}/transactions`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(data)
      });
      return handleResponse<ITransaction>(res);
    },

    async update(id: string, data: Partial<ITransaction>) {
      const res = await fetch(`${API_BASE}/transactions/${id}`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify(data)
      });
      return handleResponse<ITransaction>(res);
    },

    async delete(id: string) {
      const res = await fetch(`${API_BASE}/transactions/${id}`, {
        method: 'DELETE',
        headers: getHeaders()
      });
      return handleResponse<{ message: string }>(res);
    }
  },

  // Bank statement imports: files are uploaded by the user; no bank login or direct bank connection.
  statementImports: {
    async preview(data: { fileName: string; fileBase64: string; mapping?: StatementMapping }) {
      const res = await fetch(`${API_BASE}/imports/preview`, {
        method: 'POST', headers: getHeaders(), body: JSON.stringify(data)
      });
      return handleResponse<StatementPreview>(res);
    },
    async confirm(data: { fileName: string; fileBase64: string; mapping: StatementMapping; selectedRows: Array<{ rowIndex: number; category?: string; allowDuplicate?: boolean }> }) {
      const res = await fetch(`${API_BASE}/imports/confirm`, {
        method: 'POST', headers: getHeaders(), body: JSON.stringify(data)
      });
      return handleResponse<{ batch: StatementImportBatch; importedCount: number; skippedDuplicateCount: number; skippedInvalidCount: number }>(res);
    },
    async history() {
      const res = await fetch(`${API_BASE}/imports`, { headers: getHeaders() });
      return handleResponse<StatementImportBatch[]>(res);
    },
    async undo(id: string) {
      const res = await fetch(`${API_BASE}/imports/${encodeURIComponent(id)}/undo`, { method: 'POST', headers: getHeaders() });
      return handleResponse<{ batch: StatementImportBatch; deletedCount: number }>(res);
    }
  },

  // Budgets
  budgets: {
    async getAll(month?: string) {
      const query = month ? `?month=${month}` : '';
      const res = await fetch(`${API_BASE}/budgets${query}`, {
        headers: getHeaders()
      });
      return handleResponse<IBudget[]>(res);
    },

    async getAlerts() {
      const res = await fetch(`${API_BASE}/budgets/alerts`, {
        headers: getHeaders()
      });
      return handleResponse<any[]>(res);
    },

    async create(data: Partial<IBudget>) {
      const res = await fetch(`${API_BASE}/budgets`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(data)
      });
      return handleResponse<IBudget>(res);
    },

    async update(id: string, data: Partial<IBudget>) {
      const res = await fetch(`${API_BASE}/budgets/${id}`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify(data)
      });
      return handleResponse<IBudget>(res);
    },

    async delete(id: string) {
      const res = await fetch(`${API_BASE}/budgets/${id}`, {
        method: 'DELETE',
        headers: getHeaders()
      });
      return handleResponse<{ message: string }>(res);
    }
  },

  // Savings Goals
  savings: {
    async getAll() {
      const res = await fetch(`${API_BASE}/savings`, {
        headers: getHeaders()
      });
      return handleResponse<ISavingsGoal[]>(res);
    },

    async create(data: Partial<ISavingsGoal>) {
      const res = await fetch(`${API_BASE}/savings`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(data)
      });
      return handleResponse<ISavingsGoal>(res);
    },

    async update(id: string, data: Partial<ISavingsGoal>) {
      const res = await fetch(`${API_BASE}/savings/${id}`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify(data)
      });
      return handleResponse<ISavingsGoal>(res);
    },

    async action(id: string, data: { amount: number; type: 'deposit' | 'withdraw'; note?: string; recordTransaction?: boolean }) {
      const res = await fetch(`${API_BASE}/savings/${id}/action`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(data)
      });
      return handleResponse<ISavingsGoal>(res);
    },

    async delete(id: string) {
      const res = await fetch(`${API_BASE}/savings/${id}`, {
        method: 'DELETE',
        headers: getHeaders()
      });
      return handleResponse<{ message: string }>(res);
    }
  },

  // Recurring Payments
  recurring: {
    async getAll() {
      const res = await fetch(`${API_BASE}/recurring`, {
        headers: getHeaders()
      });
      return handleResponse<IRecurringPayment[]>(res);
    },

    async getReminders() {
      const res = await fetch(`${API_BASE}/recurring/reminders`, {
        headers: getHeaders()
      });
      return handleResponse<IRecurringPayment[]>(res);
    },

    async create(data: Partial<IRecurringPayment>) {
      const res = await fetch(`${API_BASE}/recurring`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(data)
      });
      return handleResponse<IRecurringPayment>(res);
    },

    async update(id: string, data: Partial<IRecurringPayment>) {
      const res = await fetch(`${API_BASE}/recurring/${id}`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify(data)
      });
      return handleResponse<IRecurringPayment>(res);
    },

    async markPaid(id: string, options?: { paidDate?: string; recordTransaction?: boolean } | string) {
      const body = typeof options === 'string'
        ? { paidDate: options }
        : { paidDate: options?.paidDate, recordTransaction: options?.recordTransaction };
      const res = await fetch(`${API_BASE}/recurring/${id}/pay`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(body)
      });
      return handleResponse<IRecurringPayment>(res);
    },

    async delete(id: string) {
      const res = await fetch(`${API_BASE}/recurring/${id}`, {
        method: 'DELETE',
        headers: getHeaders()
      });
      return handleResponse<{ message: string }>(res);
    }
  },

  // Reports
  reports: {
    async getPeriodReport(startDate?: string, endDate?: string) {
      const query = new URLSearchParams();
      if (startDate) query.append('startDate', startDate);
      if (endDate) query.append('endDate', endDate);
      const res = await fetch(`${API_BASE}/reports/period?${query.toString()}`, {
        headers: getHeaders()
      });
      return handleResponse<FinancialReport>(res);
    },

    async getAnalytics(period: string = 'month') {
      const { startDate, endDate } = getPeriodRange(period);

      const report = await this.getPeriodReport(startDate, endDate);

      const dailyMap: Record<string, { income: number; expense: number }> = {};
      report.transactions?.forEach((tx) => {
        if (!dailyMap[tx.date]) {
          dailyMap[tx.date] = { income: 0, expense: 0 };
        }
        if (tx.type === 'income') {
          dailyMap[tx.date].income += tx.amount;
        } else {
          dailyMap[tx.date].expense += tx.amount;
        }
      });

      const dailyTrend = Object.entries(dailyMap)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, vals]) => ({ date, ...vals }));

      const hasTransactions = (report.summary?.totalIncome || 0) > 0 || (report.summary?.totalExpense || 0) > 0;
      const savingsRate = report.summary?.savingsRate || 0;
      return {
        ...report,
        savingsRate,
        avgDailyExpense: report.summary?.dailyAverageExpense || 0,
        netSavings: report.summary?.netSavings || 0,
        categoryBreakdown: report.categoryAnalysis?.map(c => ({
          category: c.category,
          amount: c.total,
          percentage: c.percentage
        })) || [],
        dailyTrend,
        financialHealth: hasTransactions ? {
          score: Math.min(100, Math.max(30, Math.round(50 + (savingsRate * 1.5)))),
          status: savingsRate >= 20 ? 'Tài chính vững mạnh & Lành mạnh' : 'Cần tối ưu và giảm chi tiêu',
          recommendation: savingsRate >= 20
            ? 'Tỷ lệ tích lũy của bạn đạt mức khuyến nghị quốc tế (≥ 20%). Hãy tiếp tục phân bổ thặng dư vào các mục tiêu tiết kiệm dài hạn.'
            : 'Chi tiêu tháng này đang chiếm tỷ trọng cao so với thu nhập. Hãy xem xét cắt giảm ở các khoản ăn ngoài hoặc giải trí để gia tăng tỷ lệ tích lũy an toàn.'
        } : {
          score: 0,
          status: 'Chưa có dữ liệu giao dịch',
          recommendation: 'Hãy thêm giao dịch thu nhập hoặc chi tiêu trong kỳ này để hệ thống đánh giá sức khỏe tài chính của bạn.'
        }
      };
    },

    async exportCSV(period: string = 'month') {
      const { startDate, endDate } = getPeriodRange(period);
      const query = new URLSearchParams({ format: 'csv', startDate, endDate });
      const token = localStorage.getItem('auth_token');
      const res = await fetch(`${API_BASE}/reports/export?${query.toString()}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error(`Không thể xuất CSV (HTTP ${res.status})`);
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `financial_report_${new Date().toISOString().split('T')[0]}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    },

    async exportJSON() {
      const res = await fetch(`${API_BASE}/reports/export?format=json`, {
        headers: getHeaders()
      });
      return handleResponse<any>(res);
    }
  }
};

export async function fetchCategories(): Promise<Array<{_id:string;name:string;type:'income'|'expense';active:boolean}>> {
 const res = await fetch('/api/admin/categories/active',{headers:getHeaders()});
 return (await handleResponse<{items:Array<{_id:string;name:string;type:'income'|'expense';active:boolean}>}>(res)).items;
}
