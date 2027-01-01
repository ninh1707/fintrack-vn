import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { authenticateToken } from '../middlewares/authMiddleware';
import { StatementImportController } from '../controllers/statementImportController';

const router = Router();
const importLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false, message: { success: false, message: 'Bạn đã thực hiện quá nhiều thao tác nhập sao kê. Vui lòng thử lại sau.' } });
router.use(authenticateToken as any);
router.get('/', StatementImportController.history as any);
router.post('/preview', importLimiter, StatementImportController.preview as any);
router.post('/confirm', importLimiter, StatementImportController.confirm as any);
router.post('/:id/undo', StatementImportController.undo as any);
export default router;
