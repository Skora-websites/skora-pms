import { BookOpenCheck, FlaskConical, ShieldCheck } from "lucide-react";
import { requireRole } from "@/lib/auth/guard";
import { PageHeader } from "@/components/ui/dashboard-ui";
import { ReferenceSearch } from "@/components/integrations/reference-search";

export const dynamic = "force-dynamic";
export const metadata = { title: "Clinical Reference · Doctor" };

/**
 * Clinical Reference (dashboard audit §3.1) — a lookup tool a doctor uses
 * DURING a visit: search published medical literature for a topic, or check
 * a food's nutrition facts. Read-only reference material — never a
 * diagnosis, and no patient data is sent anywhere.
 */
export default async function ReferencePage() {
  await requireRole(["doctor"]);

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Clinical Reference"
        subtitle="Look up published medical evidence and nutrition data during a consultation — reference only, never a diagnosis."
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2">
        <div className="card flex gap-3 p-5">
          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
            <BookOpenCheck className="h-5 w-5" />
          </span>
          <div>
            <p className="text-sm font-semibold text-ink">Medical literature</p>
            <p className="mt-0.5 text-xs text-slate-500">
              Peer-reviewed papers and citations for a condition, drug or test — sourced from
              Europe PMC and OpenAlex.
            </p>
          </div>
        </div>
        <div className="card flex gap-3 p-5">
          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
            <FlaskConical className="h-5 w-5" />
          </span>
          <div>
            <p className="text-sm font-semibold text-ink">Food &amp; nutrition</p>
            <p className="mt-0.5 text-xs text-slate-500">
              Nutrition facts for a food item — sourced from the Open Food Facts database.
            </p>
          </div>
        </div>
      </div>

      <div className="card p-7">
        <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Search</h2>
        <p className="mt-1 text-xs text-slate-400">
          Type a clinical topic — for example <em>metformin</em>, <em>type 2 diabetes</em> or{" "}
          <em>paracetamol</em>. Never enter patient names or identifiers.
        </p>
        <div className="mt-4">
          <ReferenceSearch />
        </div>
      </div>

      <p className="mt-4 flex items-center gap-2 text-xs text-slate-400">
        <ShieldCheck className="h-4 w-4 flex-shrink-0" />
        Only your search topic is sent to the public reference databases — no patient data ever
        leaves this server.
      </p>
    </div>
  );
}
