const router = require('express').Router();
const { createInstitution, getInstitutionById, getInstitutions } = require('../controllers/institutionController');
const { authenticate, requireRole } = require('../middleware/auth');

router.use(authenticate);
router.get('/', getInstitutions);
router.post('/', requireRole('admin'), createInstitution);
router.get('/:id', getInstitutionById);

module.exports = router;
