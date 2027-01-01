import { Response } from 'express';
import { AuthenticatedRequest } from '../middlewares/authMiddleware';
import { StatementImportService } from '../services/statementImportService';

export class StatementImportController {
  static async preview(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const { fileName, fileBase64, mapping } = req.body || {};
      if (typeof fileName !== 'string' || typeof fileBase64 !== 'string') {
        res.status(400).json({ success: false, message: 'Cần cung cấp tên tệp và nội dung tệp.' });
        return;
      }
      const result = await StatementImportService.preview(req.user!.userId, fileName, fileBase64, mapping);
      res.json({ success: true, data: result });
    } catch (error: any) {
      res.status(400).json({ success: false, message: error.message || 'Không thể phân tích sao kê.' });
    }
  }

  static async confirm(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const { fileName, fileBase64, mapping, selectedRows } = req.body || {};
      if (typeof fileName !== 'string' || typeof fileBase64 !== 'string' || !mapping || !Array.isArray(selectedRows)) {
        res.status(400).json({ success: false, message: 'Dữ liệu xác nhận nhập sao kê không hợp lệ.' });
        return;
      }
      const result = await StatementImportService.confirm(req.user!.userId, fileName, fileBase64, mapping, selectedRows);
      res.status(201).json({ success: true, data: result });
    } catch (error: any) {
      res.status(400).json({ success: false, message: error.message || 'Không thể xác nhận nhập sao kê.' });
    }
  }

  static async history(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const items = await StatementImportService.history(req.user!.userId);
      res.json({ success: true, data: items });
    } catch (error: any) {
      res.status(500).json({ success: false, message: error.message || 'Không thể tải lịch sử nhập.' });
    }
  }

  static async undo(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const result = await StatementImportService.undo(req.user!.userId, req.params.id);
      res.json({ success: true, data: result });
    } catch (error: any) {
      res.status(400).json({ success: false, message: error.message || 'Không thể hoàn tác đợt nhập.' });
    }
  }
}
