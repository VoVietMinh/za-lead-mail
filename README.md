# Lead Email Extractor

A full-stack web app that reads Excel files containing business leads, visits each website, and automatically extracts contact emails — filling them into a new **Email Search** column in the output file.

## Stack

- **Backend**: Node.js + Express.js (MVC), Puppeteer, Cheerio
- **Frontend**: React 18 + Vite + Tailwind CSS
- **Deployment**: Docker + Docker Compose + Nginx

---

## Quick Start (Docker)

### 1. Clone / copy the project, then configure

```bash
cp .env.example .env
# Edit .env if you want to change admin password, port, etc.
```

### 2. Start everything

```bash
docker compose up --build -d
```

### 3. Open the app

```
http://localhost:8080
```

Login with:
- **Username**: `admin`
- **Password**: `Admin@2024`

---

## Local Dev (without Docker)

### Backend

```bash
cd backend
cp .env.example .env
npm install
npm run dev        # or: npm start
# Runs on http://localhost:3001
```

### Frontend

```bash
cd frontend
npm install
npm run dev
# Runs on http://localhost:5173
```

---

## How It Works

1. **Upload** your `.xlsx` file via the dashboard
2. System reads **all rows** and filters ones that have a **Website** URL but an empty or `*** Waiting for processing ***` **Email**
3. For each website:
   - Fetches the page with `axios` (fast, no browser overhead)
   - Parses HTML with `cheerio` — finds `mailto:` links and email regex
   - Checks `/contact`, `/contact-us`, `/about` sub-pages
   - Falls back to **Puppeteer** (headless Chrome) for JS-rendered sites
   - Scores email candidates and picks the best one
4. Results are written to a new **Email Search** column in the output file
5. **Download** the enriched Excel when done

---

## Excel Format

Your Excel file should have these columns (names are case-insensitive):

| Column    | Required | Notes                                              |
|-----------|----------|----------------------------------------------------|
| `Website` | ✅       | Full URL or domain (e.g. `https://example.com`)    |
| `Email`   | ✅       | Empty or `*** Waiting for processing ***` = process |
| `Name`    | Optional | Used in progress display                           |

**Output** adds a new `Email Search` column with the extracted email.

---

## Configuration (.env)

| Variable            | Default             | Description                          |
|---------------------|---------------------|--------------------------------------|
| `APP_PORT`          | `8080`              | Host port for the app                |
| `JWT_SECRET`        | (change me!)        | Secret for JWT tokens                |
| `ADMIN_USERNAME`    | `admin`             | Admin login username                 |
| `ADMIN_PASSWORD`    | `Admin@2024`        | Admin login password                 |
| `SCRAPE_TIMEOUT_MS` | `15000`             | Per-site timeout (ms)                |
| `SCRAPE_CONCURRENCY`| `3`                 | Parallel scraping workers            |

---

## Production Deployment Notes

- Change `JWT_SECRET` and `ADMIN_PASSWORD` in `.env` before deploying
- For HTTPS, put a reverse proxy (Cloudflare, Traefik, Caddy) in front
- Uploaded files and results persist in Docker volumes (`backend_uploads`, `backend_outputs`)
- Increase `SCRAPE_CONCURRENCY` for faster processing (watch memory usage)
