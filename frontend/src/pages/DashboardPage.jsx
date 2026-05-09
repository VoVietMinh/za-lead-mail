import { useState, useRef, useCallback, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { jobsApi } from '../services/api';

const STATUS_LABELS = {
  queued: { label: 'Queued', color: 'bg-yellow-100 text-yellow-800' },
  processing: { label: 'Processing', color: 'bg-blue-100 text-blue-800' },
  completed: { label: 'Completed', color: 'bg-green-100 text-green-800' },
  failed: { label: 'Failed', color: 'bg-red-100 text-red-800' },
};

function StatusBadge({ status }) {
  const s = STATUS_LABELS[status] || { label: status, color: 'bg-gray-100 text-gray-700' };
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${s.color}`}>
      {s.label}
    </span>
  );
}

function ProgressBar({ value }) {
  return (
    <div className="relative w-full bg-gray-200 rounded-full h-3 overflow-hidden">
      <div
        className={`h-full rounded-full transition-all duration-500 ${value < 100 ? 'progress-bar' : 'bg-green-500'}`}
        style={{ width: `${Math.max(2, value)}%` }}
      />
    </div>
  );
}

function DropZone({ onFileSelected, disabled }) {
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef();

  const handleDrop = useCallback((e) => {
    e.preventDefault();
    setDragging(false);
    if (disabled) return;
    const file = e.dataTransfer.files[0];
    if (file) onFileSelected(file);
  }, [onFileSelected, disabled]);

  const handleDragOver = (e) => { e.preventDefault(); if (!disabled) setDragging(true); };
  const handleDragLeave = () => setDragging(false);
  const handleClick = () => { if (!disabled) inputRef.current?.click(); };

  return (
    <div
      onClick={handleClick}
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      className={`relative border-2 border-dashed rounded-2xl p-12 text-center cursor-pointer transition-all
        ${disabled ? 'opacity-50 cursor-not-allowed border-gray-200 bg-gray-50' :
          dragging ? 'border-blue-500 bg-blue-50 drop-active' :
          'border-gray-300 bg-white hover:border-blue-400 hover:bg-blue-50'}`}
    >
      <input
        ref={inputRef}
        type="file"
        accept=".xlsx,.xls,.xlsm"
        className="hidden"
        onChange={e => e.target.files[0] && onFileSelected(e.target.files[0])}
        disabled={disabled}
      />
      <div className="text-5xl mb-4">📊</div>
      <p className="text-lg font-semibold text-gray-700">
        {dragging ? 'Drop your Excel file here' : 'Upload Excel File'}
      </p>
      <p className="text-sm text-gray-500 mt-1">
        Drag & drop or click to browse · .xlsx, .xls supported
      </p>
      <p className="text-xs text-gray-400 mt-3">
        System will find rows with <strong>Website</strong> but no <strong>Email</strong> and extract contact emails automatically
      </p>
    </div>
  );
}

function JobCard({ job, onDownload }) {
  return (
    <div className="card">
      <div className="flex items-start justify-between gap-4 mb-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="font-semibold text-gray-900 truncate">{job.originalName || 'Excel File'}</h3>
            <StatusBadge status={job.status} />
          </div>
          <p className="text-sm text-gray-500 mt-0.5">Job ID: {job.jobId}</p>
        </div>
        {job.status === 'completed' && (
          <button onClick={() => onDownload(job.jobId)} className="btn-primary shrink-0">
            ⬇ Download Result
          </button>
        )}
      </div>

      {/* Progress */}
      <div className="mb-4">
        <div className="flex justify-between text-sm text-gray-600 mb-2">
          <span>
            {job.status === 'processing' && job.currentRow
              ? `Processing: ${job.currentRow.name || job.currentRow.website}`
              : job.status === 'completed'
              ? `Done! Found ${job.foundCount} emails`
              : job.status === 'failed'
              ? 'Job failed'
              : 'Queued...'}
          </span>
          <span className="font-medium">{job.progress}%</span>
        </div>
        <ProgressBar value={job.progress} />
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-3">
        {[
          { label: 'To Process', value: job.rowsToProcess },
          { label: 'Processed', value: job.processedCount },
          { label: 'Emails Found', value: job.foundCount },
        ].map(({ label, value }) => (
          <div key={label} className="bg-gray-50 rounded-xl p-3 text-center">
            <div className="text-xl font-bold text-blue-600">{value ?? 0}</div>
            <div className="text-xs text-gray-500 mt-0.5">{label}</div>
          </div>
        ))}
      </div>

      {/* Current row detail */}
      {job.status === 'processing' && job.currentRow && (
        <div className="mt-4 flex items-center gap-2 text-xs text-gray-500 bg-blue-50 rounded-lg px-3 py-2">
          <svg className="animate-spin h-3 w-3 text-blue-500" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
          <span className="truncate">
            Row {job.currentRow.index}/{job.currentRow.total} · <span className="font-medium">{job.currentRow.website}</span>
          </span>
        </div>
      )}

      {job.error && (
        <div className="mt-3 text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{job.error}</div>
      )}
    </div>
  );
}

export default function DashboardPage() {
  const navigate = useNavigate();
  const user = JSON.parse(localStorage.getItem('user') || '{}');
  const [jobs, setJobs] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState('');
  const sseRef = useRef({});

  const token = localStorage.getItem('token');

  const logout = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    navigate('/login');
  };

  const fetchJob = useCallback(async (jobId) => {
    try {
      const { data } = await jobsApi.get(jobId);
      setJobs(prev => {
        const exists = prev.find(j => j.jobId === jobId);
        if (!exists) return [data, ...prev];
        return prev.map(j => j.jobId === jobId ? data : j);
      });
      return data;
    } catch { return null; }
  }, []);

  const startSSE = useCallback((jobId) => {
    if (sseRef.current[jobId]) return;

    const url = `/api/jobs/${jobId}/stream`;
    const es = new EventSource(`${url}?token=${token}`);

    // Since EventSource doesn't support custom headers, we'll use polling for SSE with auth
    // Instead, use polling every 2 seconds for job updates
    es.close();

    // Use polling fallback
    const interval = setInterval(async () => {
      const job = await fetchJob(jobId);
      if (job && (job.status === 'completed' || job.status === 'failed')) {
        clearInterval(interval);
        delete sseRef.current[jobId];
      }
    }, 2000);

    sseRef.current[jobId] = interval;
  }, [token, fetchJob]);

  // Load existing jobs on mount
  useEffect(() => {
    jobsApi.list()
      .then(({ data }) => {
        setJobs(data);
        data.forEach(job => {
          if (job.status === 'processing' || job.status === 'queued') {
            startSSE(job.jobId);
          }
        });
      })
      .catch(console.error);

    return () => {
      Object.values(sseRef.current).forEach(clearInterval);
    };
  }, [startSSE]);

  const handleFileSelected = async (file) => {
    setUploadError('');
    setUploading(true);
    setUploadProgress(0);

    try {
      const { data } = await jobsApi.upload(file, setUploadProgress);
      await fetchJob(data.jobId);
      startSSE(data.jobId);
    } catch (err) {
      const msg = err.response?.data?.error || 'Upload failed. Please try again.';
      setUploadError(msg);
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const handleDownload = (jobId) => {
    const url = `/api/jobs/${jobId}/download`;
    const a = document.createElement('a');
    a.href = url;
    a.setAttribute('download', '');

    // Need to fetch with auth header
    fetch(url, { headers: { Authorization: `Bearer ${token}` } })
      .then(res => res.blob())
      .then(blob => {
        const blobUrl = URL.createObjectURL(blob);
        a.href = blobUrl;
        a.download = `email_results_${jobId.slice(0, 8)}.xlsx`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(blobUrl);
      })
      .catch(() => alert('Download failed. Please try again.'));
  };

  const processingJobs = jobs.filter(j => j.status === 'processing' || j.status === 'queued');
  const hasActiveJob = processingJobs.length > 0;

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Top Nav */}
      <nav className="bg-white border-b border-gray-200 px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="text-2xl">📧</span>
            <div>
              <h1 className="font-bold text-gray-900 leading-none">Lead Email Extractor</h1>
              <p className="text-xs text-gray-500">Admin Dashboard</p>
            </div>
          </div>
          <div className="flex items-center gap-4">
            <span className="text-sm text-gray-600 hidden sm:block">
              👤 {user.name || user.username || 'Admin'}
            </span>
            <button onClick={logout} className="btn-secondary text-xs py-2 px-3">
              Sign Out
            </button>
          </div>
        </div>
      </nav>

      <div className="max-w-5xl mx-auto px-6 py-8 space-y-6">
        {/* Upload Section */}
        <div className="card">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Upload Excel File</h2>

          {uploading ? (
            <div className="py-12 text-center">
              <div className="text-4xl mb-4">⏫</div>
              <p className="font-medium text-gray-700 mb-3">Uploading file...</p>
              <div className="max-w-xs mx-auto">
                <ProgressBar value={uploadProgress} />
                <p className="text-sm text-gray-500 mt-2">{uploadProgress}%</p>
              </div>
            </div>
          ) : (
            <DropZone onFileSelected={handleFileSelected} disabled={uploading} />
          )}

          {uploadError && (
            <div className="mt-3 rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
              ❌ {uploadError}
            </div>
          )}
        </div>

        {/* Jobs List */}
        {jobs.length > 0 && (
          <div>
            <h2 className="text-lg font-semibold text-gray-900 mb-4">
              Jobs
              <span className="ml-2 text-sm font-normal text-gray-500">({jobs.length} total)</span>
            </h2>
            <div className="space-y-4">
              {jobs.map(job => (
                <JobCard key={job.jobId} job={job} onDownload={handleDownload} />
              ))}
            </div>
          </div>
        )}

        {/* Empty state */}
        {jobs.length === 0 && !uploading && (
          <div className="text-center py-12 text-gray-400">
            <div className="text-5xl mb-3">🗂</div>
            <p className="font-medium">No jobs yet</p>
            <p className="text-sm mt-1">Upload an Excel file above to get started</p>
          </div>
        )}

        {/* How it works */}
        <div className="card bg-blue-50 border-blue-100">
          <h3 className="font-semibold text-blue-900 mb-3">How it works</h3>
          <ol className="text-sm text-blue-800 space-y-2 list-decimal list-inside">
            <li>Upload your Excel file (.xlsx) with business data</li>
            <li>System finds all rows with a <strong>Website</strong> URL but missing email</li>
            <li>Each website is visited automatically to extract the contact email</li>
            <li>Results are saved to a new <strong>Email Search</strong> column in the output file</li>
            <li>Download the enriched Excel file when processing is complete</li>
          </ol>
        </div>
      </div>
    </div>
  );
}
