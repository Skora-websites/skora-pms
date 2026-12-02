# Cloudflare Edge Gateway & Zero-Trust Production Guide

This guide details the complete Cloudflare Edge Gateway setup for **SkoraCare** (`pms.skorainfotech.com` and `/api/v1/*` mobile gateway) to achieve sub-60ms global latency and handle 10,000+ active users across India and international regions.

---

## 1. Architecture Overview

```
[ Mobile 4G/5G / Web Clients Worldwide ]
                   │
                   ▼ (TLS 1.3 / HTTP/3)
[ Cloudflare Global Edge (300+ Cities) ]
   ├── Edge WAF & DDoS Mitigation
   ├── Bot Management & Rate Limiting (/api/v1/auth/*)
   ├── Tiered Caching & Argo Smart Routing
   └── SSL Termination & Header Enrichment (CF-Connecting-IP, CF-IPCountry)
                   │
                   ▼ (Encrypted Origin Transit)
[ aaPanel / VPS Origin (Nginx Reverse Proxy) ]
                   │
                   ▼ (127.0.0.1:3000)
[ Next.js 16 Standalone Cluster (PM2) ]
   ├── Unified /api/v1/* Gateway (rewrites to /api/mobile/*)
   ├── Connection Pool (MySQL pool: 25, keepalive: 10s)
   └── Redis Cache-Aside & SOS Dispatch Hub
```

---

## 2. Cloudflare Dashboard Settings

### 2.1 SSL / TLS Encryption
- **Encryption Mode:** `Full (Strict)` (requires a valid SSL certificate on the aaPanel origin or Cloudflare Origin CA certificate).
- **Minimum TLS Version:** `TLS 1.2` (Default: TLS 1.3 enabled).
- **Automatic HTTPS Rewrites:** `ON`.
- **Always Use HTTPS:** `ON`.

### 2.2 Speed & Network Optimization
- **HTTP/3 (with QUIC):** `ON` (crucial for zero-RTT mobile connections on mobile 4G/5G networks).
- **0-RTT Connection Resumption:** `ON`.
- **Argo Smart Routing:** `ON` (routes traffic through Cloudflare's private optical network, reducing transit latency between India, Middle East, and Europe by up to 60%).
- **Brotli Compression:** `ON`.
- **Early Hints:** `ON`.

### 2.3 Cloudflare Cache Rules (Caching Strategy)
Navigate to **Caching > Cache Rules** and configure these rules in order:

#### Rule 1: Bypass API & Auth (Highest Priority)
- **Condition:** 
  `URI Path starts_with "/api/"` OR `URI Path starts_with "/_next/data"` OR `URI Path starts_with "/doctor"` OR `URI Path starts_with "/patient"` OR `URI Path starts_with "/admin"`
- **Action:**
  - Cache Eligibility: **Bypass Cache**
  - Origin Cache Control: **Respect Origin**

#### Rule 2: Long-Term Static Assets
- **Condition:**
  `URI Path starts_with "/_next/static/"` OR `URI Path starts_with "/images/"` OR `URI Path ends_with ".svg"` OR `URI Path ends_with ".png"` OR `URI Path ends_with ".woff2"`
- **Action:**
  - Cache Eligibility: **Eligible for Cache**
  - Edge Cache TTL: **30 days**
  - Browser Cache TTL: **7 days**

#### Rule 3: Public Catalogs (Doctor directories, clinic profiles)
- **Condition:**
  `URI Path starts_with "/clinics"` OR `URI Path starts_with "/about"` OR `URI Path starts_with "/pricing"`
- **Action:**
  - Cache Eligibility: **Eligible for Cache**
  - Edge Cache TTL: **2 hours** (stale-while-revalidate)

---

## 3. Web Application Firewall (WAF) & Rate Limiting

Navigate to **Security > WAF**:

### 3.1 Rate Limiting Rules
1. **Protect Login Endpoints:**
   - **URI Path:** `/api/v1/auth/login` and `/login`
   - **Limit:** 10 requests per 1 minute per IP.
   - **Action:** Block for 5 minutes (or Managed Challenge).
2. **Protect Signup & OTP:**
   - **URI Path:** `/api/v1/auth/signup` and `/api/v1/auth/otp`
   - **Limit:** 5 requests per 1 minute per IP.
   - **Action:** Managed Challenge.

### 3.2 Bot Management & DDoS
- **Bot Fight Mode:** `ON`.
- **Browser Integrity Check:** `ON`.

---

## 4. Origin Server Configuration (aaPanel / Nginx)

In aaPanel, edit the Nginx Virtual Host configuration for `pms.skorainfotech.com`:

```nginx
# Restore Real Visitor IP from Cloudflare
set_real_ip_from 173.245.48.0/20;
set_real_ip_from 103.21.244.0/22;
set_real_ip_from 103.22.200.0/22;
set_real_ip_from 103.31.4.0/22;
set_real_ip_from 141.101.64.0/18;
set_real_ip_from 108.162.192.0/18;
set_real_ip_from 190.93.240.0/20;
set_real_ip_from 188.114.96.0/20;
set_real_ip_from 197.234.240.0/22;
set_real_ip_from 198.41.128.0/17;
set_real_ip_from 162.158.0.0/15;
set_real_ip_from 104.16.0.0/13;
set_real_ip_from 104.24.0.0/14;
set_real_ip_from 172.64.0.0/13;
set_real_ip_from 131.0.72.0/22;
real_ip_header CF-Connecting-IP;

server {
    listen 80;
    listen 443 ssl http2;
    server_name pms.skorainfotech.com;

    # SSL Certs (Let's Encrypt or Cloudflare Origin CA)
    # ssl_certificate ...
    # ssl_certificate_key ...

    # Client upload limit for medical scans/PDFs
    client_max_body_size 200M;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header CF-Connecting-IP $http_cf_connecting_ip;
        proxy_set_header CF-IPCountry $http_cf_ipcountry;
        proxy_cache_bypass $http_upgrade;
        
        # Buffer tuning for high throughput
        proxy_buffers 16 32k;
        proxy_buffer_size 64k;
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
    }
}
```

---

## 5. Application `.env` Verification

In the production `.env`:
```env
# Tell SkoraCare to trust Cloudflare's CF-Connecting-IP header
TRUSTED_PROXY_HEADER="cf-connecting-ip"

# Enable Redis for cross-instance rate limiting and real-time SSE dispatch
REDIS_URL="redis://127.0.0.1:6379"

# MySQL Connection Pool (tuned for 10k+ users)
DB_POOL_CONNECTION_LIMIT=25
DB_POOL_QUEUE_LIMIT=100
```
