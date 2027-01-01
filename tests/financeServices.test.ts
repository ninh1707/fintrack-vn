import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../server/models/SavingsGoal', () => ({
  SavingsGoalModel: {
    findById: vi.fn(),
    findByIdAndUpdate: vi.fn()
  }
}));
vi.mock('../server/models/Transaction', () => ({
  TransactionModel: {
    find: vi.fn(),
    create: vi.fn()
  }
}));
vi.mock('../server/models/RecurringPayment', () => ({
  RecurringPaymentModel: {
    findById: vi.fn(),
    create: vi.fn(),
    findByIdAndUpdate: vi.fn()
  }
}));
vi.mock('../server/models/Budget', () => ({
  BudgetModel: {
    find: vi.fn()
  }
}));

import { SavingsGoalModel } from '../server/models/SavingsGoal';
import { TransactionModel } from '../server/models/Transaction';
import { RecurringPaymentModel } from '../server/models/RecurringPayment';
import { BudgetModel } from '../server/models/Budget';
import { SavingsService } from '../server/services/savingsService';
import { RecurringService } from '../server/services/recurringService';
import { BudgetService } from '../server/services/budgetService';

const savings = vi.mocked(SavingsGoalModel);
const tx = vi.mocked(TransactionModel);
const recurring = vi.mocked(RecurringPaymentModel);
const budgets = vi.mocked(BudgetModel);

beforeEach(() => {
  vi.resetAllMocks();
});

describe('Hồi quy nghiệp vụ tiết kiệm, định kỳ và ngân sách', () => {
  it('SavingsService từ chối loại hành động khác deposit/withdraw', async () => {
    savings.findById.mockResolvedValue({ _id: 'g1', userId: 'u1', currentAmount: 1000, targetAmount: 5000, history: [] } as any);
    await expect(SavingsService.depositOrWithdraw('u1', 'g1', 100, 'invalid' as any, '', true))
      .rejects.toThrow(/không hợp lệ/i);
    expect(savings.findByIdAndUpdate).not.toHaveBeenCalled();
    expect(tx.create).not.toHaveBeenCalled();
  });

  it('RecurringService.create mặc định type là expense khi không truyền', async () => {
    recurring.create.mockImplementation(async (val: any) => ({ _id: 'r1', ...val }) as any);
    await RecurringService.create('u1', {
      title: 'Tiền điện',
      amount: 500000,
      category: 'bills',
      frequency: 'monthly',
      dueDate: 15,
      nextDueDate: '2026-12-15',
      reminderDaysBefore: 3,
      autoRecordTransaction: true,
      status: 'active'
    } as any);
    expect(recurring.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'expense' }));
  });

  it('RecurringService.markAsPaid tôn trọng recordTransaction=false và cập nhật lastPaidDate', async () => {
    recurring.findById.mockResolvedValue({
      _id: 'r1',
      userId: 'u1',
      title: 'Internet',
      amount: 250000,
      type: 'expense',
      category: 'bills',
      frequency: 'monthly',
      nextDueDate: '2026-12-05',
      autoRecordTransaction: true,
      paymentHistory: []
    } as any);
    recurring.findByIdAndUpdate.mockImplementation(async (_id, update) => update as any);

    await RecurringService.markAsPaid('u1', 'r1', '2026-12-05', false);
    expect(tx.create).not.toHaveBeenCalled();
    expect(recurring.findByIdAndUpdate).toHaveBeenCalledWith('r1', expect.objectContaining({
      lastPaidDate: '2026-12-05',
      nextDueDate: '2027-01-05'
    }));
  });

  it('BudgetService.getBudgetsWithProgress lọc đúng tháng được yêu cầu', async () => {
    budgets.find.mockResolvedValue([
      { _id: 'b1', userId: 'u1', category: 'food', amount: 1000, period: 'monthly', month: '2026-11', alertThreshold: 80 },
      { _id: 'b2', userId: 'u1', category: 'food', amount: 2000, period: 'monthly', month: '2026-12', alertThreshold: 80 }
    ] as any);
    tx.find.mockResolvedValue([
      { _id: 't1', userId: 'u1', type: 'expense', category: 'food', amount: 500, date: '2026-12-03' }
    ] as any);

    const result = await BudgetService.getBudgetsWithProgress('u1', '2026-12');
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ _id: 'b2', month: '2026-12', spent: 500, remaining: 1500, percentage: 25 });
  });

  it('RecurringService.create giữ nguyên reminderDaysBefore = 0', async () => {
    recurring.create.mockImplementation(async (val: any) => ({ _id: 'r2', ...val }) as any);
    await RecurringService.create('u1', {
      title: 'Thuê bao',
      amount: 100000,
      category: 'bills',
      frequency: 'monthly',
      dueDate: 10,
      nextDueDate: '2026-12-10',
      reminderDaysBefore: 0,
      autoRecordTransaction: true,
      status: 'active'
    } as any);
    expect(recurring.create).toHaveBeenCalledWith(expect.objectContaining({ reminderDaysBefore: 0 }));
  });
});
