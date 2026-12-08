import type { Metadata } from "next";
import { Mail } from "lucide-react";
import { requireRole } from "@/lib/auth/guard";
import { getCompanySettings, getMailSettings } from "@/lib/queries/admin";
import { PageHeader } from "@/components/ui/dashboard-ui";
import { formatDateTime } from "@/lib/utils";
import { MailSettingsForm } from "./mail-settings-form";

export const metadata: Metadata = { title: "Email Setup · Super Admin" };

export default async function EmailSetupPage() {
  await requireRole(["super_admin"]);
  const [mail, company] = await Promise.all([getMailSettings(), getCompanySettings()]);

  return (
    <div>
      <PageHeader
        title="Email setup"
        subtitle="SMTP configuration for transactional mail"
      />

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Last SMTP outcome (migration 0047): the admin could previously not
            see WHY mail failed without reading server logs on the box. */}
        {mail?.lastError && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm lg:col-span-2">
            <p className="font-semibold text-red-800">Last send attempt FAILED</p>
            <p className="mt-1 break-words font-mono text-xs text-red-700">{mail.lastError}</p>
            <p className="mt-1 text-xs text-red-600">
              {mail.lastAttemptAt ? `Attempted ${formatDateTime(mail.lastAttemptAt)}. ` : ""}
              Fix the config (host/port/encryption/credentials/verified From) and send a test email.
            </p>
          </div>
        )}
        {mail && !mail.lastError && mail.lastSuccessAt && (
          <div className="rounded-xl border border-accent-200 bg-accent-50 px-4 py-3 text-sm lg:col-span-2">
            <p className="font-semibold text-accent-800">SMTP is working</p>
            <p className="mt-1 text-xs text-accent-700">
              Last successful send {formatDateTime(mail.lastSuccessAt)}.
            </p>
          </div>
        )}
        <MailSettingsForm
          mail={
            mail
              ? {
                  host: mail.host,
                  port: mail.port,
                  username: mail.username,
                  encryption: mail.encryption,
                  fromAddress: mail.fromAddress,
                  fromName: mail.fromName,
                }
              : null
          }
          defaults={{
            fromAddress: company?.companyEmail1 ?? null,
            fromName: company?.companyName ?? null,
          }}
        />

        <div className="card p-7">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-100 text-brand-800">
              <Mail className="h-5 w-5" />
            </span>
            <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Sender identity</h2>
          </div>
          {/* The effective sender resolves as: SMTP form's From fields FIRST,
              Company Settings as fallback (mail audit: the old copy claimed
              emails come from the company identity, so updates to it looked
              like they "did nothing" whenever the SMTP From was set). */}
          <div className="mt-3 rounded-xl border border-brand-100 bg-brand-50/60 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Effective sender</p>
            <p className="mt-1 text-sm font-semibold text-ink">
              {mail?.fromName || company?.companyName || "SkoraCare"}{" "}
              &lt;{mail?.fromAddress || company?.companyEmail1 || "not configured"}&gt;
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Source: {mail?.fromAddress ? "SMTP settings (From / From name above — these override Company)" : "Company Settings fallback"}.
              {" "}
              Many providers (Gmail, SendGrid, SES…) also require this address to be a
              verified sender, or they reject the message.
            </p>
          </div>
          <p className="mt-2 text-sm text-slate-500">
            Company fallback identity, used only when the SMTP From fields above are empty:
          </p>
          <div className="mt-5 space-y-3 text-sm">
            {[
              ["Company", company?.companyName ?? "—"],
              ["Email", company?.companyEmail1 ?? "—"],
              ["Support email", company?.companyEmail2 ?? "—"],
              ["Trial days", company?.defaultTrialDays?.toString() ?? "15"],
            ].map(([label, value]) => (
              <div key={label} className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3">
                <span className="text-slate-400">{label}</span>
                <span className="font-semibold text-ink">{value}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}