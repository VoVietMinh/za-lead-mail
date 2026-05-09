const EventEmitter = require('events');
const { extractEmail } = require('./emailExtractor');
const { writeResultExcel } = require('./excelService');

const CONCURRENCY = parseInt(process.env.SCRAPE_CONCURRENCY || '3');

class JobQueue extends EventEmitter {
  constructor() {
    super();
    this.jobs = new Map();
    this.setMaxListeners(100);
  }

  createJob(config) {
    const job = {
      id: config.id,
      status: 'queued',
      inputFile: config.inputFile,
      originalName: config.originalName,
      sheetName: config.sheetName,
      rows: config.rows,
      prefilledRows: config.prefilledRows || [],
      emailKeys: config.emailKeys || [],
      totalRows: config.totalRows,
      outputFile: config.outputFile,
      processedCount: 0,
      foundCount: 0,
      progress: 0,
      currentRow: null,
      results: [],
      error: null,
      createdAt: new Date().toISOString(),
      completedAt: null,
    };
    this.jobs.set(config.id, job);
    return job;
  }

  getJob(id) {
    return this.jobs.get(id) || null;
  }

  listJobs() {
    return [...this.jobs.values()].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  async processJob(jobId) {
    const job = this.getJob(jobId);
    if (!job) return;

    job.status = 'processing';
    const rows = job.rows;
    const total = rows.length;

    this.emit('progress', {
      jobId,
      status: 'processing',
      progress: 0,
      processedCount: 0,
      foundCount: 0,
      currentRow: null,
    });

    // Process with concurrency limit
    const websiteKey = Object.keys(rows[0] || {}).find(k => k.toLowerCase() === 'website') || 'Website';
    const nameKey = Object.keys(rows[0] || {}).find(k => k.toLowerCase() === 'name') || 'Name';

    let cursor = 0;
    const runWorker = async () => {
      while (cursor < total) {
        const idx = cursor++;
        const row = rows[idx];
        const website = String(row[websiteKey] || '').trim();
        const name = String(row[nameKey] || website).trim();

        job.currentRow = { name, website, index: idx + 1, total };
        this.emit('progress', {
          jobId,
          status: 'processing',
          progress: Math.round((job.processedCount / total) * 100),
          processedCount: job.processedCount,
          foundCount: job.foundCount,
          currentRow: job.currentRow,
        });

        let foundEmail = null;
        try {
          foundEmail = await extractEmail(website);
        } catch (err) {
          console.error(`Row ${idx} error: ${err.message}`);
        }

        job.processedCount++;
        if (foundEmail) job.foundCount++;

        job.results.push({
          rowIndex: row.__rowIndex,
          name,
          website,
          email: foundEmail,
        });

        job.progress = Math.round((job.processedCount / total) * 100);
        this.emit('progress', {
          jobId,
          status: 'processing',
          progress: job.progress,
          processedCount: job.processedCount,
          foundCount: job.foundCount,
          currentRow: job.currentRow,
          lastResult: { name, website, email: foundEmail },
        });
      }
    };

    // Launch concurrent workers
    const workers = Array.from({ length: Math.min(CONCURRENCY, total) }, runWorker);

    try {
      await Promise.all(workers);

      // Build prefilled results: copy existing email from Email/Email_1/... columns into Email Search
      const WAITING_MARKER = '*** Waiting for processing ***';
      const prefilledResults = job.prefilledRows.map(function(row) {
        const existingEmail = job.emailKeys
          .map(function(ek) { return String(row[ek] || '').trim(); })
          .find(function(v) { return v && v !== WAITING_MARKER; }) || '';
        return { rowIndex: row.__rowIndex, email: existingEmail };
      });

      // Merge: scraped results + prefilled rows (all go into "Email Search" column)
      const allResults = job.results.concat(prefilledResults);

      // Write result Excel
      writeResultExcel(job.inputFile, job.outputFile, allResults);

      job.status = 'completed';
      job.progress = 100;
      job.completedAt = new Date().toISOString();
      job.currentRow = null;

      this.emit('done', {
        jobId,
        status: 'completed',
        processedCount: job.processedCount,
        foundCount: job.foundCount,
        progress: 100,
      });

      console.log(`✅ Job ${jobId} completed: ${job.foundCount}/${job.processedCount} emails found`);
    } catch (err) {
      job.status = 'failed';
      job.error = err.message;
      job.completedAt = new Date().toISOString();
      console.error(`❌ Job ${jobId} failed: ${err.message}`);

      this.emit('done', {
        jobId,
        status: 'failed',
        error: err.message,
      });
    }
  }
}

module.exports = new JobQueue();
