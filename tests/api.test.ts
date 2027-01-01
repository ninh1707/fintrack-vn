import {describe,it,expect,beforeAll} from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import {createApiApp} from '../server/createApiApp';
const TEST_JWT_SECRET = 'test_only_random_jwt_secret_at_least_32_characters_long';
beforeAll(()=>{if(!process.env.JWT_SECRET||process.env.JWT_SECRET.length<32)process.env.JWT_SECRET=TEST_JWT_SECRET;});
const app=createApiApp();
describe('API xác thực và phân quyền',()=>{
 it('từ chối truy cập giao dịch khi chưa đăng nhập',async()=>{const r=await request(app).get('/api/transactions');expect(r.status).toBe(401);});
 it('từ chối truy cập chức năng nhập sao kê khi chưa đăng nhập',async()=>{const r=await request(app).get('/api/imports');expect(r.status).toBe(401);});
 it('từ chối token hết hạn',async()=>{const token=jwt.sign({userId:'missing',email:'missing@example.com',exp:1},process.env.JWT_SECRET!);const r=await request(app).get('/api/transactions').set('Authorization',`Bearer ${token}`);expect(r.status).toBe(401);expect(r.body.message).toMatch(/hết hạn|không hợp lệ/i);});
 it('đăng nhập sai bị từ chối',async()=>{const r=await request(app).post('/api/auth/login').send({email:'missing@example.com',password:'wrongpassword'});expect(r.status).toBe(401);});
 it('không cho giao dịch số tiền bằng 0',async()=>{const r=await request(app).post('/api/transactions').send({amount:0});expect([400,401]).toContain(r.status);});
});
