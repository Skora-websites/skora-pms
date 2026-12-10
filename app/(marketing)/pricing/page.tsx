import type { Metadata } from "next";
import { Check } from "lucide-react";
import { PageHeader } from "@/components/marketing/page-header";
import { PricingWithCheckout } from "./checkout-resolver";
import { getPricingPageItems } from "@/lib/queries/packages";

export const metadata: Metadata = { title: "Pricing" };

export const dynamic = "force-dynamic";

export default async function PricingPage() {
  // The DB catalog is the live source (what the super admin curates at
  // /super-admin/packages); the helper itself falls back to the bootstrap
  // plans, so the page never goes blank.
  const items = await getPricingPageItems();

  return (
    <>
      <PageHeader
        badge="Pricing"
        title="Simple pricing that grows with your clinic"
        subtitle="Start with a free trial — no credit card required. Pick a plan when you're ready; upgrade or downgrade anytime."
      />

      <section className="py-20">
        <div className="mx-auto max-w-7xl px-5 lg:px-8">
          <PricingWithCheckout items={items} />
        </div>
      </section>

      <section className="border-t border-brand-900/5 bg-surface py-14">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-12 gap-y-3 px-5 text-sm text-ink-muted">
          <span className="flex items-center gap-2"><Check className="h-4 w-4 text-accent-600" /> Free 15-day trial</span>
          <span className="flex items-center gap-2"><Check className="h-4 w-4 text-accent-600" /> No credit card required</span>
          <span className="flex items-center gap-2"><Check className="h-4 w-4 text-accent-600" /> Cancel anytime</span>
          <span className="flex items-center gap-2"><Check className="h-4 w-4 text-accent-600" /> Support in English & Hindi</span>
        </div>
      </section>
    </>
  );
}
