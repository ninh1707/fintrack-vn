import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApiApp } from '../server/createApiApp';
import budgetRoutes from '../server/routes/budgetRoutes';
import savingsRoutes from '../server/routes/savingsRoutes';
import recurringRoutes from '../server/routes/recurringRoutes';
import { loadData, saveData } from '../server/config/db';
import { TransactionModel } from '../server/models/Transaction';

function createFullTestApp() {
  const app = createApiApp();
  app.use('/api/budgets', budgetRoutes);
  app.use('/api/savings', savingsRoutes);
  app.use('/api/recurring', recurringRoutes);
  return app;
}

process.env.JWT_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('Hồi quy sửa lỗi: partialValidation & tìm kiếm không dấu', () => {
  const original = JSON.stringify(loadData());

  afterEach(() => {
    saveData(JSON.parse(original));
  });

  it('tìm kiếm giao dịch hỗ trợ tiếng Việt không dấu', async () => {
    await TransactionModel.create({
      userId: 'user_search_test',
      type: 'expense',
      amount: 45000,
      category: 'food',
      date: '2027-01-05',
      description: 'Cà phê sáng Highlands Coffee',
      paymentMethod: 'cash'
    });
    await TransactionModel.create({
      userId: 'user_search_test',
      type: 'expense',
      amount: 120000,
      category: 'transport',
      date: '2027-01-06',
      description: 'Đổ xăng xe máy Petrolimex',
      paymentMethod: 'cash'
    });

    const cafe = await TransactionModel.find({ userId: 'user_search_test', search: 'ca phe' });
    expect(cafe).toHaveLength(1);
    expect(cafe[0].description).toContain('Cà phê');

    const xang = await TransactionModel.find({ userId: 'user_search_test', search: 'xang' });
    expect(xang).toHaveLength(1);
    expect(xang[0].description).toContain('Đổ xăng');
  });

  it('PUT /api/budgets/:id cho phép sửa hạn mức không cần gửi category', async () => {
    const app = createFullTestApp();
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Budget Test User',
      email: `budget_fix_${Date.now()}@fintrack.vn`,
      password: 'Password123!'
    });
    expect(reg.status).toBe(201);
    const token = reg.body.data.token;

    const created = await request(app)
      .post('/api/budgets')
      .set('Authorization', `Bearer ${token}`)
      .send({ category: 'food', amount: 1000000, month: '2027-02', alertThreshold: 80, period: 'monthly' });
    expect(created.status).toBe(201);
    const id = created.body.data._id;

    const updated = await request(app)
      .put(`/api/budgets/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 2500000, alertThreshold: 85, notes: 'Đã sửa' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.amount).toBe(2500000);
    expect(updated.body.data.alertThreshold).toBe(85);
  });

  it('PUT /api/savings/:id và PUT /api/recurring/:id cho phép cập nhật từng phần', async () => {
    const app = createFullTestApp();
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Partial Test User',
      email: `partial_fix_${Date.now()}@fintrack.vn`,
      password: 'Password123!'
    });
    const token = reg.body.data.token;

    const sCreated = await request(app)
      .post('/api/savings')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Laptop', targetAmount: 10000000, deadline: '2027-12-31' });
    expect(sCreated.status).toBe(201);
    const sUpdated = await request(app)
      .put(`/api/savings/${sCreated.body.data._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ targetAmount: 15000000 });
    expect(sUpdated.status).toBe(200);
    expect(sUpdated.body.data.targetAmount).toBe(15000000);

    const rCreated = await request(app)
      .post('/api/recurring')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Internet', amount: 200000, category: 'bills', frequency: 'monthly', nextDueDate: '2027-02-01' });
    expect(rCreated.status).toBe(201);
    const rUpdated = await request(app)
      .put(`/api/recurring/${rCreated.body.data._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 250000, reminderDaysBefore: 0 });
    expect(rUpdated.status).toBe(200);
    expect(rUpdated.body.data.amount).toBe(250000);
    expect(rUpdated.body.data.reminderDaysBefore).toBe(0);
  });
});
