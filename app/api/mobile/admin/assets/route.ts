import { NextRequest } from "next/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { clinicAssets, assetMaintenanceLogs } from "@/lib/db/schema";
import { apiOk, apiError, requireAdminActor } from "@/app/api/mobile/_helpers";

export const runtime = "nodejs";

export type AssetCategory =
  | "diagnostic"
  | "sterilization"
  | "imaging"
  | "life_support"
  | "laboratory"
  | "surgical"
  | "general";

export type AssetStatus =
  | "operational"
  | "calibration_due"
  | "under_maintenance"
  | "breakdown"
  | "decommissioned";

export type ServiceType =
  | "calibration"
  | "preventive_amc"
  | "breakdown_repair"
  | "safety_inspection";

const ASSET_STATUSES: AssetStatus[] = [
  "operational",
  "calibration_due",
  "under_maintenance",
  "breakdown",
  "decommissioned",
];

/**
 * Honest row shapes: a field stays null when the record does not know it.
 * The previous version invented departments, vendors, "operational" status
 * for unknown equipment and defaulted unknown calibration results to PASSED —
 * all removed. A missing fact renders as missing, never as a plausible lie.
 */
type AssetRow = {
  id: string;
  clinicId: number | null;
  name: string;
  category: string;
  model: string | null;
  serialNumber: string;
  department: string | null;
  vendorName: string | null;
  purchaseDate: string | null;
  amcContractNumber: string | null;
  amcVendor: string | null;
  amcExpiryDate: string | null;
  calibrationFrequencyMonths: number | null;
  lastCalibrationDate: string | null;
  nextCalibrationDate: string | null;
  status: string;
  location: string | null;
  notes: string | null;
  createdAt: string | null;
};

type MaintenanceLogRow = {
  id: string;
  assetId: string;
  serviceType: string;
  serviceDate: string;
  performedBy: string | null;
  vendorName: string | null;
  cost: number;
  notes: string | null;
  calibrationPassed: boolean | null;
  nextScheduledDate: string | null;
  certificateUrl: string | null;
  status: string;
  createdAt: string | null;
};

/**
 * GET /api/mobile/admin/assets
 * Retrieve clinic biomedical equipment register, calibration alerts, and
 * service history — scoped to the actor's real clinics. A database failure
 * is a 503, never silently-served demo equipment.
 */
export async function GET(req: NextRequest) {
  const actor = await requireAdminActor("/admin");
  if (actor instanceof Response) return actor;

  const { searchParams } = req.nextUrl;
  const statusFilter = searchParams.get("status");
  const categoryFilter = searchParams.get("category");
  const clinicIds = actor.scope.clinicIds;

  if (clinicIds.length === 0) {
    return apiOk({
      assets: [],
      logs: [],
      summary: {
        totalAssets: 0,
        operationalCount: 0,
        calibrationDueCount: 0,
        underMaintenanceCount: 0,
        breakdownCount: 0,
        totalMaintenanceLogs: 0,
      },
    });
  }

  let rows, logRows;
  try {
    rows = await db
      .select()
      .from(clinicAssets)
      .where(inArray(clinicAssets.clinicId, clinicIds))
      .orderBy(desc(clinicAssets.createdAt));

    logRows =
      rows.length > 0
        ? await db
            .select()
            .from(assetMaintenanceLogs)
            .where(
              inArray(
                assetMaintenanceLogs.assetId,
                rows.map((r) => r.id),
              ),
            )
            .orderBy(desc(assetMaintenanceLogs.createdAt))
        : [];
  } catch {
    return apiError("Assets database unavailable", 503);
  }

  const assets: AssetRow[] = rows.map((r) => ({
    id: String(r.id),
    clinicId: r.clinicId,
    name: r.name,
    category: r.category,
    model: r.model,
    serialNumber: r.serialNumber,
    department: r.department,
    vendorName: r.vendorName,
    purchaseDate: r.purchaseDate,
    amcContractNumber: r.amcContractNumber,
    amcVendor: r.amcVendor,
    amcExpiryDate: r.amcExpiryDate,
    calibrationFrequencyMonths: r.calibrationFrequencyMonths,
    lastCalibrationDate: r.lastCalibrationDate,
    nextCalibrationDate: r.nextCalibrationDate,
    status: r.status,
    location: r.location,
    notes: r.notes,
    createdAt: r.createdAt ? r.createdAt.toISOString() : null,
  }));

  const logs: MaintenanceLogRow[] = logRows.map((l) => ({
    id: String(l.id),
    assetId: String(l.assetId),
    serviceType: l.serviceType,
    serviceDate: l.serviceDate,
    performedBy: l.performedBy,
    vendorName: l.vendorName,
    cost: l.cost ?? 0,
    notes: l.notes,
    calibrationPassed: l.calibrationPassed,
    nextScheduledDate: l.nextScheduledDate,
    certificateUrl: l.certificateUrl,
    status: l.status,
    createdAt: l.createdAt ? l.createdAt.toISOString() : null,
  }));

  // Filter if requested
  let filtered = assets;
  if (statusFilter && statusFilter !== "all") {
    filtered = filtered.filter((a) => a.status === statusFilter);
  }
  if (categoryFilter && categoryFilter !== "all") {
    filtered = filtered.filter((a) => a.category === categoryFilter);
  }

  // Summary metrics from the UNFILTERED register — the counts describe the
  // whole fleet, not the current filter.
  const summary = {
    totalAssets: assets.length,
    operationalCount: assets.filter((a) => a.status === "operational").length,
    calibrationDueCount: assets.filter((a) => a.status === "calibration_due").length,
    underMaintenanceCount: assets.filter((a) => a.status === "under_maintenance").length,
    breakdownCount: assets.filter((a) => a.status === "breakdown").length,
    totalMaintenanceLogs: logs.length,
  };

  return apiOk({
    assets: filtered,
    logs,
    summary,
  });
}

/**
 * POST /api/mobile/admin/assets
 * Actions:
 * - "add_asset": Register new equipment
 * - "log_maintenance": Log calibration / service work
 * - "update_status": Change equipment state (breakdown, operational, etc.)
 *
 * Every write is a real database write: a failed write is a 503, never a
 * success message backed by an in-memory array that vanishes on restart.
 */
export async function POST(req: NextRequest) {
  const actor = await requireAdminActor("/admin");
  if (actor instanceof Response) return actor;

  let body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return apiError("Invalid JSON body", 400);
  }

  const { action } = body;
  const clinicIds = actor.scope.clinicIds;

  if (action === "add_asset") {
    const {
      name,
      category = "diagnostic",
      model,
      serialNumber,
      department,
      vendorName,
      purchaseDate,
      amcContractNumber,
      amcVendor,
      amcExpiryDate,
      calibrationFrequencyMonths = 12,
      lastCalibrationDate,
      nextCalibrationDate,
      status = "operational",
      location,
      clinicId,
      notes,
    } = body;

    if (!name || !serialNumber) {
      return apiError("Asset name and serial number are required", 400);
    }
    if (!ASSET_STATUSES.includes(status)) {
      return apiError(`status must be one of: ${ASSET_STATUSES.join(", ")}`, 400);
    }
    // The asset belongs to a REAL clinic in the actor's scope — never a
    // hardcoded clinic 1.
    const targetClinicId =
      clinicId != null ? Number(clinicId) : clinicIds.length === 1 ? clinicIds[0] : null;
    if (targetClinicId == null || !clinicIds.includes(targetClinicId)) {
      return apiError(
        clinicIds.length > 1
          ? "clinicId is required when the practice has multiple clinics"
          : "No clinic in scope for this account",
        400,
      );
    }

    let insertId: number | null = null;
    try {
      const [result] = await db
        .insert(clinicAssets)
        .values({
          clinicId: targetClinicId,
          name: String(name),
          category: String(category),
          model: model ? String(model) : null,
          serialNumber: String(serialNumber),
          department: department ? String(department) : null,
          vendorName: vendorName ? String(vendorName) : null,
          purchaseDate: purchaseDate ? String(purchaseDate) : null,
          amcContractNumber: amcContractNumber || null,
          amcVendor: amcVendor || null,
          amcExpiryDate: amcExpiryDate || null,
          calibrationFrequencyMonths: Number(calibrationFrequencyMonths) || 12,
          lastCalibrationDate: lastCalibrationDate || null,
          nextCalibrationDate: nextCalibrationDate || null,
          status: String(status),
          location: location ? String(location) : null,
          notes: notes || null,
        });
      insertId = result.insertId;
    } catch {
      // No in-memory fallback: claiming success without persistence would
      // lose the equipment record on restart.
      return apiError("Assets database unavailable — asset was not registered", 503);
    }

    return apiOk({
      asset: { id: String(insertId), clinicId: targetClinicId, name, serialNumber },
      message: "Biomedical asset successfully registered.",
    });
  }

  if (action === "log_maintenance") {
    const {
      assetId,
      serviceType = "calibration",
      serviceDate = new Date().toISOString().slice(0, 10),
      performedBy,
      vendorName,
      cost = 0,
      notes,
      calibrationPassed,
      nextScheduledDate,
      certificateUrl,
    } = body;

    if (!assetId) {
      return apiError("assetId is required", 400);
    }
    const numericAssetId = Number(assetId);
    if (Number.isNaN(numericAssetId)) {
      return apiError("assetId must be a number", 400);
    }
    // A calibration result must be stated. Defaulting an unknown outcome to
    // "passed" on medical equipment is a safety lie.
    if (serviceType === "calibration" && typeof calibrationPassed !== "boolean") {
      return apiError("calibrationPassed (boolean) is required for calibration logs", 400);
    }

    // The asset must exist inside the actor's scope.
    let asset;
    try {
      [asset] = await db
        .select({ id: clinicAssets.id, clinicId: clinicAssets.clinicId })
        .from(clinicAssets)
        .where(
          and(
            eq(clinicAssets.id, numericAssetId),
            clinicIds.length > 0 ? inArray(clinicAssets.clinicId, clinicIds) : undefined,
          ),
        )
        .limit(1);
    } catch {
      return apiError("Assets database unavailable", 503);
    }
    if (!asset) {
      return apiError("Asset not found in your clinics", 404);
    }

    try {
      await db.insert(assetMaintenanceLogs).values({
        assetId: numericAssetId,
        serviceType: String(serviceType),
        serviceDate: String(serviceDate),
        performedBy: performedBy ? String(performedBy) : null,
        vendorName: vendorName ? String(vendorName) : null,
        cost: Number(cost) || 0,
        notes: notes ? String(notes) : null,
        calibrationPassed: typeof calibrationPassed === "boolean" ? calibrationPassed : null,
        nextScheduledDate: nextScheduledDate || null,
        certificateUrl: certificateUrl || null,
        status: "completed",
      });

      if (serviceType === "calibration" && typeof calibrationPassed === "boolean") {
        await db
          .update(clinicAssets)
          .set({
            ...(serviceDate ? { lastCalibrationDate: String(serviceDate) } : {}),
            ...(nextScheduledDate ? { nextCalibrationDate: String(nextScheduledDate) } : {}),
            status: calibrationPassed ? "operational" : "under_maintenance",
          })
          .where(eq(clinicAssets.id, numericAssetId));
      } else if (serviceType === "breakdown_repair") {
        await db
          .update(clinicAssets)
          .set({ status: "operational" })
          .where(eq(clinicAssets.id, numericAssetId));
      }
    } catch {
      return apiError("Assets database unavailable — maintenance log was not saved", 503);
    }

    return apiOk({ message: "Maintenance service record saved." });
  }

  if (action === "update_status") {
    const { assetId, status } = body;
    if (!assetId || !status) {
      return apiError("assetId and status are required", 400);
    }
    if (!ASSET_STATUSES.includes(status)) {
      return apiError(`status must be one of: ${ASSET_STATUSES.join(", ")}`, 400);
    }
    const numericAssetId = Number(assetId);
    if (Number.isNaN(numericAssetId)) {
      return apiError("assetId must be a number", 400);
    }

    try {
      const [asset] = await db
        .select({ id: clinicAssets.id })
        .from(clinicAssets)
        .where(
          and(
            eq(clinicAssets.id, numericAssetId),
            clinicIds.length > 0 ? inArray(clinicAssets.clinicId, clinicIds) : undefined,
          ),
        )
        .limit(1);
      if (!asset) {
        return apiError("Asset not found in your clinics", 404);
      }
      await db
        .update(clinicAssets)
        .set({ status: String(status) })
        .where(eq(clinicAssets.id, numericAssetId));
    } catch {
      return apiError("Assets database unavailable — status was not updated", 503);
    }

    return apiOk({ success: true, assetId, status });
  }

  return apiError("Unsupported action. Supported: add_asset, log_maintenance, update_status", 400);
}
