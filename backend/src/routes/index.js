const express = require('express');
const multer = require('multer');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const router = express.Router();

const authController = require('../controllers/authController');
const jobController = require('../controllers/jobController');
const authMiddleware = require('../middleware/auth');

// Multer setup
const storage = multer.diskStorage({
  destination: path.join(__dirname, '../../uploads'),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `upload_${uuidv4()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
  fileFilter: (req, file, cb) => {
    const allowed = ['.xlsx', '.xls', '.xlsm'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) cb(null, true);
    else cb(new Error('Only Excel files (.xlsx, .xls) are allowed'));
  },
});

// Auth routes
router.post('/auth/login', authController.login);
router.get('/auth/me', authMiddleware, authController.me);

// Job routes (all protected)
router.get('/jobs', authMiddleware, jobController.listJobs);
router.post('/jobs/upload', authMiddleware, upload.single('file'), jobController.upload);
router.get('/jobs/:id', authMiddleware, jobController.getJob);
router.get('/jobs/:id/stream', authMiddleware, jobController.streamJob);
router.get('/jobs/:id/download', authMiddleware, jobController.download);

module.exports = router;
