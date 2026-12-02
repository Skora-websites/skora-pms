"use server";

import { revalidatePath } from "next/cache";
import { and, eq, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { businesses, sosSettings } from "@/lib/db/schema";
import { requireAdminPermission } from "@/lib/auth/guard";
import { getBusinessScope } from "@/lib/auth/scope";
import { audit } from "@/lib/security/audit-log";
import { isDupKey } from "@/lib/db/dup";
import { slugify } from "@/lib/utils";
import { isValidGstin } from "@/lib/billing/gst";

export type SettingsActionResult = { error: string | null };

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Update the owner's business profile. Editable fields match what the page
 * shows (name, email, phone, address) plus the unique slug and the active
 * toggle. Slug is validated ([a-z0-9-], no leading/trailing dash) and
 * collision-checked; leaving it blank auto-generates it from the name
 * (mirrors how the seed derives the slug).
 */
export async function updateBusiness(
  _prev: SettingsActionResult,
  formData: FormData
): Promise<SettingsActionResult> {
  const guard = await requireAdminPermission("business-settings", { ownerOnly: true });
  if (!guard) return { error: "Only the business owner can edit business settings." };

  const businessId = Number(formData.get("id"));
  if (!Number.isInteger(businessId) || businessId <= 0) return { error: "Invalid business." };

  const scope = await getBusinessScope();
  if (!scope.businessIds.includes(businessId)) {
    return { error: "That business is not yours to edit." };
  }

  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim().toLowerCase() || null;
  const phone = String(formData.get("phone") ?? "").trim() || null;
  const address = String(formData.get("address") ?? "").trim() || null;
  const isActive = formData.get("is_active") === "true";
  const slugRaw = String(formData.get("slug") ?? "").trim().toLowerCase();
  // GSTIN (migration 0033): the seller GSTIN snapshotted onto invoices.
  const gstinRaw = String(formData.get("gstin") ?? "").trim().toUpperCase();
  const gstin = gstinRaw || null;

  if (!name) return { error: "Business name is required." };
  if (name.length > 255) return { error: "Business name must be at most 255 characters." };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: "Enter a valid email." };
  }
  if (phone && phone.length > 20) return { error: "Phone must be at most 20 characters." };
  if (gstin && !isValidGstin(gstin)) {
    return { error: "GSTIN must be 15 characters (2-digit state code + PAN + entity code + Z + checksum)." };
  }

  const slug = slugRaw || slugify(name);
  if (!slug) return { error: "Slug is required (or provide a business name to auto-generate it)." };
  if (slug.length > 255) return { error: "Slug must be at most 255 characters." };
  if (!SLUG_RE.test(slug)) {
    return { error: "Slug may only contain lowercase letters, numbers and single dashes." };
  }

  const [existing] = await db
    .select({ id: businesses.id })
    .from(businesses)
    .where(eq(businesses.id, businessId))
    .limit(1);
  if (!existing) return { error: "Business not found." };

  // Uniqueness for the slug (skipping this business's own row).
  const [dup] = await db
    .select({ id: businesses.id })
    .from(businesses)
    .where(and(eq(businesses.slug, slug), ne(businesses.id, businessId)))
    .limit(1);
  if (dup) return { error: "That slug is already taken by another business." };

  // Deactivating the last active business would lock the owner out of the
  // whole panel (scope resolves to empty) — block it with a clear message.
  if (!isActive && scope.businessIds.length === 1) {
    return { error: "You cannot deactivate your only business — it would lock you out of the panel." };
  }

  try {
    await db
      .update(businesses)
      .set({
        name,
        slug,
        email,
        phone,
        address,
        gstin,
        isActive,
        updatedAt: new Date(),
      })
      .where(eq(businesses.id, businessId));
  } catch (err) {
    if (isDupKey(err)) return { error: "That slug is already taken by another business." };
    return { error: "Could not update business settings. Please try again." };
  }

  audit.settingsUpdated(guard.user.id, {
    action: "business_settings_updated",
    businessId,
    slug,
    isActive,
    gstinSet: gstin !== null,
  });

  revalidatePath("/admin/settings");
  revalidatePath("/admin");
  return { error: null };
}

export type SosPricingActionResult = { error: string | null };

/**
 * Owner-editable SOS pricing (migration 0034, spec Flow 5). One row per
 * business; deleting the values is not offered — set them back to the
 * defaults instead (base 100, per-km 25, min 100, surge off).
 */
export async function updateSosPricing(
  _prev: SosPricingActionResult,
  formData: FormData
): Promise<SosPricingActionResult> {
  const guard = await requireAdminPermission("business-settings", { ownerOnly: true });
  if (!guard) return { error: "Only the business owner can edit SOS pricing." };

  const businessId = Number(formData.get("id"));
  if (!Number.isInteger(businessId) || businessId <= 0) return { error: "Invalid business." };

  const scope = await getBusinessScope();
  if (!scope.businessIds.includes(businessId)) {
    return { error: "That business is not yours to edit." };
  }

  const numField = (key: string, min: number, max: number): number | null => {
    const n = Number(formData.get(key));
    if (!Number.isFinite(n) || n < min || n > max) return null;
    return n;
  };

  const baseFare = numField("base_fare", 0, 1_000_000);
  const perKm = numField("per_km", 0, 100_000);
  const minFare = numField("min_fare", 0, 1_000_000);
  const surgeMultiplier = numField("surge_multiplier", 1, 5);
  const surgeActive = formData.get("surge_active") === "true";
  if (baseFare === null || perKm === null || minFare === null || surgeMultiplier === null) {
    return { error: "Fare fields must be valid numbers (surge between 1.00 and 5.00)." };
  }

  const [owned] = await db
    .select({ id: businesses.id })
    .from(businesses)
    .where(eq(businesses.id, businessId))
    .limit(1);
  if (!owned) return { error: "Business not found." };

  try {
    // Upsert keyed on the UNIQUE business_id: INSERT ... ON DUPLICATE KEY
    // UPDATE is atomic in MySQL, so two rapid saves cannot create two rows.
    await db
      .insert(sosSettings)
      .values({
        businessId,
        baseFare: baseFare.toFixed(2),
        perKm: perKm.toFixed(2),
        minFare: minFare.toFixed(2),
        surgeMultiplier: surgeMultiplier.toFixed(2),
        surgeActive,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .onDuplicateKeyUpdate({
        set: {
          baseFare: baseFare.toFixed(2),
          perKm: perKm.toFixed(2),
          minFare: minFare.toFixed(2),
          surgeMultiplier: surgeMultiplier.toFixed(2),
          surgeActive,
          updatedAt: new Date(),
        },
      });
  } catch {
    return { error: "Could not save SOS pricing. Please try again." };
  }

  audit.settingsUpdated(guard.user.id, {
    action: "sos_pricing_updated",
    businessId,
    baseFare,
    perKm,
    minFare,
    surgeActive,
    surgeMultiplier,
  });

  revalidatePath("/admin/settings");
  return { error: null };
}
