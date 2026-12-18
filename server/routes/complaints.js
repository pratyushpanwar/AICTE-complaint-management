const router = require('express').Router();
const {
  createComplaint,
  getComplaintById,
  getComplaintHistory,
  getComplaintOptions,
  getComplaints,
  addComplaintRemark,
  updateComplaintStatus,
} = require('../controllers/complaintController');
const { authenticate, requireRole } = require('../middleware/auth');
const { listOverlaps, detectAllOverlaps, startOverlapReview, assignCoordinatingOfficer, resolveOverlap } = require('../controllers/overlapController');

const complaintManagers = requireRole('admin', 'rb_officer', 'pgrc_officer', 'bureau_officer', 'regional_officer');

router.use(authenticate);
router.get('/options', getComplaintOptions);
router.get('/overlaps', listOverlaps);
router.post('/overlaps/detect', requireRole('admin'), detectAllOverlaps);
router.patch('/overlaps/:id/coordinator', requireRole('admin'), assignCoordinatingOfficer);
router.post('/overlaps/:id/start-review', startOverlapReview);
router.patch('/overlaps/:id', resolveOverlap);
router.get('/', getComplaints);
router.post('/', complaintManagers, createComplaint);
router.get('/:id/history', getComplaintHistory);
router.post('/:id/remarks', complaintManagers, addComplaintRemark);
router.get('/:id', getComplaintById);
router.patch('/:id/status', complaintManagers, updateComplaintStatus);

module.exports = router;
