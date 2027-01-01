import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { api } from '../services/api';
import { useAuth } from './AuthContext';

export interface AppNotification {
  id: string;
  type: 'budget_warning' | 'budget_exceeded' | 'bill_due' | 'bill_overdue' | 'goal_achieved' | 'info';
  title: string;
  message: string;
  timestamp: string;
  read: boolean;
  linkTab?: string;
}

interface NotificationContextType {
  notifications: AppNotification[];
  unreadCount: number;
  markAsRead: (id: string) => void;
  markAllAsRead: () => void;
  clearNotification: (id: string) => void;
  refreshNotifications: () => Promise<void>;
  addToast: (title: string, message: string, type?: 'success' | 'error' | 'info') => void;
  toast: { title: string; message: string; type: 'success' | 'error' | 'info' } | null;
}

const NotificationContext = createContext<NotificationContextType | undefined>(undefined);

export const NotificationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [toast, setToast] = useState<{ title: string; message: string; type: 'success' | 'error' | 'info' } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const readIdsRef = useRef<Set<string>>(new Set());
  const dismissedIdsRef = useRef<Set<string>>(new Set());

  const refreshNotifications = async () => {
    if (!user) return;
    try {
      const budgetEnabled = localStorage.getItem('fintrack_notif_budget') !== 'false';
      const billEnabled = localStorage.getItem('fintrack_notif_bill') !== 'false';
      const [budgetAlerts, dueBills] = await Promise.all([
        budgetEnabled ? api.budgets.getAlerts().catch(() => []) : Promise.resolve([]),
        billEnabled ? api.recurring.getReminders().catch(() => []) : Promise.resolve([])
      ]);

      const items: AppNotification[] = [];

      // Budget notifications
      budgetAlerts.forEach((b: any) => {
        const id = `bgt_${b.id}_${b.status}`;
        if (dismissedIdsRef.current.has(id)) return;
        items.push({
          id,
          type: b.status === 'exceeded' ? 'budget_exceeded' : 'budget_warning',
          title: b.status === 'exceeded' ? '⚠️ Vượt hạn mức ngân sách' : '⚡ Cảnh báo ngân sách',
          message: b.message,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          read: readIdsRef.current.has(id),
          linkTab: 'budgets'
        });
      });

      // Recurring bills notifications
      dueBills.forEach((r: any) => {
        const id = `rec_${r._id}_${r.nextDueDate}`;
        if (dismissedIdsRef.current.has(id)) return;
        const isOverdue = r.isOverdue;
        items.push({
          id,
          type: isOverdue ? 'bill_overdue' : 'bill_due',
          title: isOverdue ? '🚨 Hóa đơn đã quá hạn' : '⏰ Nhắc nhở thanh toán đến hạn',
          message: `${r.title} - ${Number(r.amount).toLocaleString('vi-VN')} đ (Hạn: ${r.nextDueDate})`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          read: readIdsRef.current.has(id),
          linkTab: 'recurring'
        });
      });

      setNotifications(items);
    } catch (err) {
      console.error('Notification refresh error:', err);
    }
  };

  useEffect(() => {
    readIdsRef.current.clear();
    dismissedIdsRef.current.clear();
    if (user) {
      refreshNotifications();
      const interval = setInterval(refreshNotifications, 60000); // 1 minute
      return () => clearInterval(interval);
    } else {
      setNotifications([]);
    }
  }, [user]);

  useEffect(() => () => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
  }, []);

  const addToast = (title: string, message: string, type: 'success' | 'error' | 'info' = 'success') => {
    setToast({ title, message, type });
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4000);
  };

  const markAsRead = (id: string) => {
    readIdsRef.current.add(id);
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: true } : n));
  };

  const markAllAsRead = () => {
    setNotifications(prev => prev.map(n => {
      readIdsRef.current.add(n.id);
      return { ...n, read: true };
    }));
  };

  const clearNotification = (id: string) => {
    dismissedIdsRef.current.add(id);
    setNotifications(prev => prev.filter(n => n.id !== id));
  };

  const unreadCount = notifications.filter(n => !n.read).length;

  return (
    <NotificationContext.Provider
      value={{
        notifications,
        unreadCount,
        markAsRead,
        markAllAsRead,
        clearNotification,
        refreshNotifications,
        addToast,
        toast
      }}
    >
      {children}
      {/* Toast popup */}
      {toast && (
        <div
          id="toast-notification"
          className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:bottom-6 z-50 flex items-center gap-3 bg-slate-900 text-white px-4 sm:px-5 py-3.5 rounded-xl shadow-2xl border border-slate-700 animate-in fade-in slide-in-from-bottom-5 duration-300 sm:max-w-md"
        >
          <div className={`w-2.5 h-2.5 rounded-full shrink-0 animate-pulse ${toast.type === 'error' ? 'bg-rose-400' : toast.type === 'info' ? 'bg-sky-400' : 'bg-emerald-400'}`} />
          <div className="flex-1 min-w-0">
            <h4 className="text-sm font-semibold text-white truncate">{toast.title}</h4>
            <p className="text-xs text-slate-300 line-clamp-2">{toast.message}</p>
          </div>
          <button
            onClick={() => setToast(null)}
            className="text-slate-400 hover:text-white text-xs px-1.5 py-1 rounded"
          >
            ✕
          </button>
        </div>
      )}
    </NotificationContext.Provider>
  );
};

export const useNotification = () => {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error('useNotification must be used within a NotificationProvider');
  }
  return context;
};
