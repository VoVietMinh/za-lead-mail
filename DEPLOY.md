# Lead Email Extractor — Production Deployment Guide (Ubuntu + Docker)

---

## 1. Server Requirements

| Item | Minimum |
|---|---|
| OS | Ubuntu 20.04 LTS or 22.04 LTS |
| CPU | 1 vCPU |
| RAM | 2 GB (4 GB recommended for Puppeteer) |
| Disk | 20 GB |
| Ports | 80 open (+ 443 if using HTTPS) |

---

## 2. Install Docker on the Server

SSH into your server, then run:

```bash
# Update packages
sudo apt update && sudo apt upgrade -y

# Install prerequisites
sudo apt install -y ca-certificates curl gnupg

# Add Docker's official GPG key
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg \
  | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg

# Add Docker repository
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] \
https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

# Install Docker Engine + Compose plugin
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin

# Allow running docker without sudo (re-login after this)
sudo usermod -aG docker $USER
newgrp docker

# Verify
docker --version
docker compose version
```

---

## 3. Clone the Repository

```bash
cd /opt
sudo mkdir lead-mail && sudo chown $USER:$USER lead-mail
git clone https://github.com/YOUR_USERNAME/YOUR_REPO.git lead-mail
cd lead-mail
```

---

## 4. Configure Environment Variables

```bash
cp .env.example .env
nano .env
```

Set these values in `.env`:

```env
APP_PORT=80

# Generate a strong secret:  openssl rand -hex 32
JWT_SECRET=<paste output of: openssl rand -hex 32>
JWT_EXPIRES_IN=8h

ADMIN_USERNAME=admin
ADMIN_PASSWORD=<your strong password>

SCRAPE_TIMEOUT_MS=15000
SCRAPE_CONCURRENCY=3
```

---

## 5. Build and Start (HTTP on port 80)

```bash
docker compose up -d --build
```

Check everything is running:

```bash
docker compose ps
docker compose logs -f        # watch logs (Ctrl+C to exit)
```

Open your browser: `http://YOUR_SERVER_IP`

---

## 6. HTTPS with SSL — Certbot + Host Nginx (Recommended)

If you have a domain name pointed at your server, set up HTTPS using
Certbot and a host-level nginx that terminates SSL and proxies into Docker.

### 6a. Change Docker to use port 8080 (avoid conflict with host nginx)

Edit `.env`:
```env
APP_PORT=8080
```

Restart Docker:
```bash
docker compose up -d
```

### 6b. Install nginx and Certbot on the host

```bash
sudo apt install -y nginx certbot python3-certbot-nginx
```

### 6c. Create the nginx site config

```bash
sudo nano /etc/nginx/sites-available/lead-mail
```

Paste the following (replace `yourdomain.com`):

```nginx
server {
    listen 80;
    server_name yourdomain.com www.yourdomain.com;

    client_max_body_size 100M;

    location / {
        proxy_pass         http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header   Upgrade    $http_upgrade;
        proxy_set_header   Connection 'upgrade';
        proxy_set_header   Host       $host;
        proxy_set_header   X-Real-IP  $remote_addr;
        proxy_set_header   X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;
        proxy_buffering    off;
    }
}
```

Enable the site:
```bash
sudo ln -s /etc/nginx/sites-available/lead-mail /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

### 6d. Obtain SSL certificate

```bash
sudo certbot --nginx -d yourdomain.com -d www.yourdomain.com
```

Certbot will automatically update the nginx config to use HTTPS and
set up auto-renewal. Test renewal with:

```bash
sudo certbot renew --dry-run
```

Your app is now live at `https://yourdomain.com`.

---

## 7. Auto-start on Server Reboot

Docker containers already restart automatically via `restart: unless-stopped`
in `docker-compose.yml`. Ensure the Docker service itself starts on boot:

```bash
sudo systemctl enable docker
```

---

## 8. Deploying Updates

After pushing new code to git, run on the server:

```bash
cd /opt/lead-mail
./deploy.sh
```

The script pulls, rebuilds images, and restarts containers in one step.

---

## 9. Useful Commands

```bash
# View live logs
docker compose logs -f

# View logs for one service only
docker compose logs -f backend

# Restart a single service (e.g. after a config change)
docker compose restart backend

# Stop everything
docker compose down

# Stop and delete volumes (WARNING: deletes all uploads and results)
docker compose down -v

# Open a shell inside the backend container
docker compose exec backend sh

# Check disk usage
docker system df
```

---

## 10. Firewall Setup (UFW)

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp     # only if using HTTPS
sudo ufw enable
sudo ufw status
```

---

## 11. File Persistence

Uploaded Excel files and generated result files are stored in Docker named volumes:

| Volume | Purpose |
|---|---|
| `lead_extractor_uploads` | Uploaded `.xlsx` input files |
| `lead_extractor_outputs` | Generated result `.xlsx` files |

These survive container restarts and rebuilds. To back them up:

```bash
# Backup outputs to current directory
docker run --rm \
  -v lead-mail_backend_outputs:/data \
  -v $(pwd):/backup \
  alpine tar czf /backup/outputs_backup.tar.gz -C /data .
```

---

## 12. Security Checklist

- [ ] Strong `JWT_SECRET` (32+ random chars via `openssl rand -hex 32`)
- [ ] Changed `ADMIN_PASSWORD` from default
- [ ] UFW firewall enabled
- [ ] HTTPS configured (Certbot)
- [ ] Server kept updated (`sudo apt update && sudo apt upgrade`)
