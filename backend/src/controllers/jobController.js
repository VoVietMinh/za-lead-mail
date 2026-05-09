const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const jobQueue = require('../services/jobQueue');
const excelService = require('../services/excelService');

const OUTPUTS_DIR = path.join(__dirname, '../../outputs');

// POST /api/jobs/upload
exports.upload = async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded. Please upload an Excel file.' });
  }

  try {
    const { rows, prefilledRows, sheetName, totalRows, emailKeys } = await excelService.readExcel(req.file.path);

    if (rows.length === 0 && prefilledRows.length === 0) {
      fs.unlinkSync(req.file.path);
      return res.status(400).json({
        error: 'No rows found with a Website column. Please ensure your Excel file has a "Website" column with URLs.',
        totalRows,
      });
    }

    const jobId = uuidv4();
    const job = jobQueue.createJob({
      id: jobId,
      inputFile: req.file.path,
      originalName: req.file.originalname,
      sheetName,
      rows,
      prefilledRows,
      emailKeys,
      totalRows,
      outputFile: path.join(OUTPUTS_DIR, `result_${jobId}.xlsx`),
    });

    // Start processing asynchronously
    jobQueue.processJob(jobId);

    res.status(201).json({
      jobId,
      status: job.status,
      totalRows,
      rowsToProcess: rows.length,
      prefilledCount: prefilledRows.length,
      message: `Job created. Scraping ${rows.length} rows, copying ${prefilledRows.length} existing emails.`,
    });
  } catch (err) {
    console.error('Upload error:', err);
    if (req.file?.path) {
      try { fs.unlinkSync(req.file.path); } catch (_) {}
    }
    res.status(500).json({ error: `Failed to read Excel file: ${err.message}` });
  }
};

// GET /api/jobs/:id
exports.getJob = (req, res) => {
  const job = jobQueue.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found' });

  res.json({
    jobId: job.id,
    status: job.status,
    progress: job.progress,
    totalRows: job.totalRows,
    rowsToProcess: job.rows.length,
    processedCount: job.processedCount,
    foundCount: job.foundCount,
    currentRow: job.currentRow,
    error: job.error,
    createdAt: job.createdAt,
    completedAt: job.completedAt,
    downloadReady: job.status === 'completed',
  });
};

// GET /api/jobs/:id/stream  (Server-Sent Events)
exports.streamJob = (req, res) => {
  const job = jobQueue.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);

  // Send current state immediately
  send({ type: 'status', job: { jobId: job.id, status: job.status, progress: job.progress, processedCount: job.processedCount, foundCount: job.foundCount, currentRow: job.currentRow, rowsToProcess: job.rows.length } });

  if (job.status === 'completed' || job.status === 'failed') {
    send({ type: 'done', status: job.status });
    return res.end();
  }

  const onProgress = (data) => {
    if (data.jobId !== req.params.id) return;
    send({ type: 'progress', ...data });
  };

  const onDone = (data) => {
    if (data.jobId !== req.params.id) return;
    send({ type: 'done', ...data });
    cleanup();
    res.end();
  };

  jobQueue.on('progress', onProgress);
  jobQueue.on('done', onDone);

  const cleanup = () => {
    jobQueue.off('progress', onProgress);
    jobQueue.off('done', onDone);
  };

  req.on('close', cleanup);
};

// GET /api/jobs/:id/download
exports.download = (req, res) => {
  const job = jobQueue.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  if (job.status !== 'completed') return res.status(400).json({ error: 'Job is not completed yet' });
  if (!fs.existsSync(job.outputFile)) return res.status(404).json({ error: 'Output file not found' });

  const filename = `email_results_${Date.now()}.xlsx`;
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  fs.createReadStream(job.outputFile).pipe(res);
};

// GET /api/jobs (list all jobs)
exports.listJobs = (req, res) => {
  const jobs = jobQueue.listJobs();
  res.json(jobs.map(j => ({
    jobId: j.id,
    status: j.status,
    originalName: j.originalName,
    rowsToProcess: j.rows.length,
    processedCount: j.processedCount,
    foundCount: j.foundCount,
    progress: j.progress,
    createdAt: j.createdAt,
    completedAt: j.completedAt,
  })));
};
