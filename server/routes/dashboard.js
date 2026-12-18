const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const { getDashboardSummary } = require('../controllers/dashboardController');

router.use(authenticate);
router.get('/summary', getDashboardSummary);

module.exports = router;
