const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const {
  getUnreadCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} = require('../controllers/notificationController');

router.use(authenticate);
router.get('/unread-count', getUnreadCount);
router.get('/', listNotifications);
router.patch('/read-all', markAllNotificationsRead);
router.patch('/:id/read', markNotificationRead);

module.exports = router;
