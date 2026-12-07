# aaPanel Git Manager Deployment — Runbook

**Deployment mechanism:** aaPanel Git Manager pulls `main` from GitHub and runs
the deploy script (`skoracare-deploy.sh`). GitHub Actions is the quality gate
only (verify + 199-test suite on a MariaDB container) — it does **not** deploy.

## ⛔ PREREQUISITE before the next deploy: migration reconciliation

Migrations 0030–0038 were applied to the production database **manually**
(`fix-prod-schema.sql` pasted into phpMyAdmin), so the `migration_log` table
never recorded them. Now that 0030–0044 are tracked in git, the deploy
script's `npm run db:migrate` would **re-apply 0030 and abort on "duplicate
column"** — which would also block 0039–0044 (the migrations production has
NEVER received) and leave the server running new code against an old schema
(a guaranteed crash on the first query touching `is_also_doctor`,
`business_registrations`, the ledger, or vendor payment methods).

**Before deploying, on the production DB:**

1. Open `doc/deployment/prod-migration-reconciliation.sql`.
2. Run the VERIFICATION block — every query must return `1`.
   If any returns `0`, that migration was never applied; do NOT log it
   (let `db:migrate` apply it normally).
3. If all verified, run the INSERT block (marks 0030–0038 in `migration_log`).
4. Then deploy. `db:migrate` will apply 0039–0044 for the first time.

## Hardened deploy script

Drop-in replacement for the current aaPanel script — adds the migration-log
sanity check, a post-deploy health probe, and a rollback hint on failure:

```bash
#!/bin/bash
set -e

echo "🚀 Starting SkoraCare deployment..."
cd /www/wwwroot/skora-pms

echo "📥 Resetting & syncing latest code..."
git reset --hard HEAD
git pull origin main

echo "📦 Installing dependencies..."
npm install --production=false

# ── Migration-log sanity guard (add after the reconciliation is done) ──
# 0030-0038 were applied manually; the log must know, or db:migrate will
# abort on duplicate columns. Remove this guard once the log is reconciled.
for f in 0030_invariant_columns 0031_sos_device_id 0032_ledger_transactions \
         0033_gst_invoice_fields 0034_sos_settings 0035_masked_calls \
         0036_normalize_new_table_collations 0037_abdm_registry_ids 0038_sos_emr; do
  HAS=$(mysql -N -B -e "SELECT COUNT(*) FROM \`$DB_NAME\`.migration_log WHERE filename='$f.sql'" 2>/dev/null || echo 0)
  if [ "$HAS" = "0" ]; then
    echo "⛔ migration_log is missing $f — run doc/deployment/prod-migration-reconciliation.sql first (see doc/deployment/aaPanel-runbook.md)."
    exit 1
  fi
done

echo "🗄️ Running database migrations..."
npm run db:migrate

echo "🔨 Compiling Next.js production build..."
npm run build

echo "🔒 Setting correct permissions on .next folder..."
chown -R www:www /www/wwwroot/skora-pms/.next
chmod -R 755 /www/wwwroot/skora-pms/.next

echo "🔄 Reloading PM2 process..."
pm2 reload skoracare || pm2 restart skoracare

# ── Post-deploy health gate ────────────────────────────────────────────
# /api/health checks DB + storage and returns 503 on failure.
sleep 3
PORT=$(grep -oE 'PORT=[0-9]+' .env | head -1 | cut -d= -f2 || echo 3000)
HEALTH=$(curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:${PORT:-3000}/api/health" || echo 000)
if [ "$HEALTH" != "200" ]; then
  echo "❌ Health check failed ($HEALTH) after deploy!"
  echo "   Rollback hint: git reset --hard <previous-sha> && npm install --production=false && npm run build && pm2 reload skoracare"
  exit 1
fi
echo "✅ SkoraCare deployed & healthy (health=$HEALTH)."
```

(If aaPanel cannot export `$DB_NAME`, set it at the top: `DB_NAME=skoracares` —
the name from your `DATABASE_URL`.)

## Notes

- **Keep one PM2 process.** `pm2 reload` preserves single-instance (the rate
  limiter and SOS hub are in-memory; `instrumentation.ts` refuses multi-worker
  starts without `REDIS_URL`).
- **Migrations are applied by the script**, in filename order via
  `migration_log` — never paste manual ALTERs; add a `drizzle/00NN_*.sql`
  file instead (the `*.sql` gitignore rule is now scoped to root dumps, so
  migration files are tracked automatically).
- **Retention jobs** (`scripts/rotate-audit-logs.mjs`,
  `scripts/prune-expired-auth.mjs`) should be scheduled in aaPanel cron next
  to the SOS expiry sweep — both are dry-run by default.
