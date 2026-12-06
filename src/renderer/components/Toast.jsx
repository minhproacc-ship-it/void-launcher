import React, { useCallback, useState } from 'react';
import { Icon } from './icons.jsx';

export function useToasts() {
  const [toasts, setToasts] = useState([]);

  const pushToast = useCallback((kind, title, detail = '') => {
    const id = Math.random().toString(36).slice(2);
    setToasts((list) => [...list.slice(-3), { id, kind, title, detail }]);
    setTimeout(() => {
      setToasts((list) => list.filter((toast) => toast.id !== id));
    }, 4500);
  }, []);

  return { toasts, pushToast };
}

const ICONS = {
  success: 'check',
  error: 'alert',
  info: 'download'
};

export function ToastStack({ toasts }) {
  if (!toasts.length) return null;
  return (
    <div className="toast-stack">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast toast-${toast.kind}`}>
          <Icon name={ICONS[toast.kind] || 'info'} size={16} />
          <div className="toast-text">
            <span className="toast-title">{toast.title}</span>
            {toast.detail && <span className="toast-detail">{toast.detail}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}
