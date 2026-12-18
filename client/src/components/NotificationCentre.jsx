import { useEffect, useState } from 'react';
import api from '../api/client.js';

function formatTime(value) {
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export default function NotificationCentre({ onOpenComplaint }) {
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  async function refreshCount() {
    try {
      const { data } = await api.get('/notifications/unread-count');
      setUnreadCount(data.unread_count);
    } catch {
      // Keep the last known count; opening the panel exposes its own error state.
    }
  }

  async function loadNotifications(nextPage = 1, append = false) {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get('/notifications', { params: { page: nextPage, limit: 20 } });
      setNotifications((current) => append ? [...current, ...data.notifications] : data.notifications);
      setPage(data.pagination.page);
      setHasMore(data.pagination.has_more);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Notifications could not be loaded.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refreshCount();
    const interval = window.setInterval(refreshCount, 60000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (open) loadNotifications();
  }, [open]);

  async function markRead(id) {
    setBusyId(id);
    try {
      await api.patch(`/notifications/${id}/read`);
      setNotifications((current) => current.map((item) => item.id === id ? { ...item, is_read: true } : item));
      setUnreadCount((count) => Math.max(0, count - 1));
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Notification could not be marked as read.');
    } finally {
      setBusyId(null);
    }
  }

  async function markAllRead() {
    setBusyId('all');
    try {
      await api.patch('/notifications/read-all');
      setNotifications((current) => current.map((item) => ({ ...item, is_read: true })));
      setUnreadCount(0);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Notifications could not be marked as read.');
    } finally {
      setBusyId(null);
    }
  }

  async function openNotification(notification) {
    if (!notification.is_read) await markRead(notification.id);
    if (notification.complaint_id) {
      setOpen(false);
      onOpenComplaint(notification.complaint_id);
    }
  }

  return (
    <div className="notification-centre">
      <button className="notification-trigger" type="button" aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
        {unreadCount > 0 && <span className="notification-count">{unreadCount > 99 ? '99+' : unreadCount}</span>}
      </button>
      {open && <section className="notification-panel" aria-label="Notifications">
        <header className="notification-panel-header"><div><h2>Notifications</h2><span>{unreadCount} unread</span></div><button type="button" disabled={!unreadCount || busyId === 'all'} onClick={markAllRead}>Mark all as read</button></header>
        {error && <p className="notification-error" role="alert">{error}</p>}
        {loading && notifications.length === 0 ? <p className="notification-state">Loading notifications…</p>
          : notifications.length === 0 ? <p className="notification-state">You’re all caught up.</p>
            : <ul className="notification-list">{notifications.map((item) => <li key={item.id} className={item.is_read ? 'notification-item' : 'notification-item is-unread'}>
              <button className="notification-message" type="button" onClick={() => openNotification(item)}>{item.message}<time>{formatTime(item.created_at)}</time>{item.complaint_id && <span className="notification-link-hint">Open complaint</span>}</button>
              {!item.is_read && <button className="notification-read-button" type="button" disabled={busyId === item.id} onClick={() => markRead(item.id)}>Mark read</button>}
            </li>)}</ul>}
        {hasMore && <button className="notification-load-more" type="button" disabled={loading} onClick={() => loadNotifications(page + 1, true)}>{loading ? 'Loading…' : 'Load more'}</button>}
      </section>}
    </div>
  );
}
