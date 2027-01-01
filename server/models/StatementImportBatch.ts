import mongoose from 'mongoose';
import { loadData, saveData, isUsingMongo } from '../config/db';

export interface IStatementImportBatch {
  _id: string;
  userId: string;
  fileName: string;
  sourceFormat: 'csv' | 'xlsx';
  rowCount: number;
  importedCount: number;
  skippedDuplicateCount: number;
  skippedInvalidCount: number;
  transactionIds: string[];
  status: 'completed' | 'reverted';
  createdAt: string;
  revertedAt?: string;
}

const schema = new mongoose.Schema({
  _id: { type: String, required: true }, userId: { type: String, required: true, index: true },
  fileName: String, sourceFormat: String, rowCount: Number, importedCount: Number,
  skippedDuplicateCount: Number, skippedInvalidCount: Number, transactionIds: [String],
  status: String, createdAt: String, revertedAt: String
}, { versionKey: false, strict: false });
schema.index({ userId: 1, createdAt: -1 });
const Mongo: mongoose.Model<any> = (mongoose.models.FinTrackStatementImportBatch || mongoose.model('FinTrackStatementImportBatch', schema, 'statementImportBatches')) as mongoose.Model<any>;

const JsonRepository = {
  async findByUser(userId: string): Promise<IStatementImportBatch[]> {
    return (loadData().importBatches || []).filter((item: IStatementImportBatch) => item.userId === userId)
      .sort((a: IStatementImportBatch, b: IStatementImportBatch) => b.createdAt.localeCompare(a.createdAt));
  },
  async findById(id: string): Promise<IStatementImportBatch | null> {
    const item = (loadData().importBatches || []).find((batch: IStatementImportBatch) => batch._id === id);
    return item ? { ...item, transactionIds: [...(item.transactionIds || [])] } : null;
  },
  async deleteByUser(userId: string): Promise<number> {
    const data = loadData();
    const before = (data.importBatches || []).length;
    data.importBatches = (data.importBatches || []).filter((item: IStatementImportBatch) => item.userId !== userId);
    const deleted = before - data.importBatches.length;
    if (deleted) saveData(data);
    return deleted;
  },
  async create(value: Omit<IStatementImportBatch, '_id' | 'createdAt'> & { _id?: string }): Promise<IStatementImportBatch> {
    const data = loadData();
    if (!Array.isArray(data.importBatches)) data.importBatches = [];
    const { _id, ...rest } = value;
    const batch: IStatementImportBatch = { _id: _id || `imp_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`, ...rest, createdAt: new Date().toISOString() };
    data.importBatches.push(batch);
    saveData(data);
    return { ...batch, transactionIds: [...batch.transactionIds] };
  },
  async markReverted(id: string, userId: string): Promise<IStatementImportBatch | null> {
    const data = loadData();
    const batch = (data.importBatches || []).find((item: IStatementImportBatch) => item._id === id && item.userId === userId);
    if (!batch) return null;
    batch.status = 'reverted';
    batch.revertedAt = new Date().toISOString();
    saveData(data);
    return { ...batch, transactionIds: [...(batch.transactionIds || [])] };
  }
};

const MongoRepository = {
  async findByUser(userId: string) { return await Mongo.find({ userId }).sort({ createdAt: -1 }).lean() as IStatementImportBatch[]; },
  async findById(id: string) { return await Mongo.findById(id).lean() as IStatementImportBatch | null; },
  async deleteByUser(userId: string) { const result = await Mongo.deleteMany({ userId }); return result.deletedCount || 0; },
  async create(value: Omit<IStatementImportBatch, '_id' | 'createdAt'> & { _id?: string }) {
    const { _id, ...rest } = value;
    const batch = await Mongo.create({ _id: _id || `imp_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`, ...rest, createdAt: new Date().toISOString() });
    return batch.toObject() as IStatementImportBatch;
  },
  async markReverted(id: string, userId: string) {
    return await Mongo.findOneAndUpdate({ _id: id, userId }, { $set: { status: 'reverted', revertedAt: new Date().toISOString() } }, { new: true }).lean() as IStatementImportBatch | null;
  }
};

export const StatementImportBatchModel = new Proxy(JsonRepository, {
  get(target, key) { return isUsingMongo() && key in MongoRepository ? (MongoRepository as any)[key] : (target as any)[key]; }
}) as typeof JsonRepository;
