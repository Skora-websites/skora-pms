import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { requireApiUser } from "@/lib/auth/guard";
import { resolvePracticeDoctorId } from "@/lib/auth/user";
import { audit } from "@/lib/security/audit-log";
import { sanitizeSpreadsheetCell } from "@/lib/utils";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export async function GET(request: NextRequest) {
  // Role + module permission: the /doctor/patients page is gated on the
  // `registrations` module, so this data endpoint enforces the same — the
  // layout guard only runs on page renders (audit F-01).
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "patients", "list");
  if (!gate.ok) return denialResponse(gate);
  const doctorId = resolvePracticeDoctorId(user);

  const { searchParams } = new URL(request.url);
  const q = searchParams.get("q")?.trim() ?? "";
  const startDate = searchParams.get("start_date")?.trim() ?? "";
  const endDate = searchParams.get("end_date")?.trim() ?? "";

  const conds = [eq(users.referenceRoleId, doctorId), eq(users.role, "patient")];
  if (q) {
    const like = `%${q}%`;
    conds.push(sql`(${users.name} LIKE ${like} OR ${users.phone} LIKE ${like} OR ${users.email} LIKE ${like})`);
  }
  if (startDate && endDate) {
    conds.push(sql`${users.createdAt} >= ${startDate} 00:00:00`);
    conds.push(sql`${users.createdAt} <= ${endDate} 23:59:59`);
  }

  const rows = await db
    .select({
      id: users.id,
      registrationId: users.registrationId,
      name: users.name,
      email: users.email,
      phone: users.phone,
      gender: users.gender,
      dob: users.dob,
      address: users.address,
      city: users.city,
      state: users.state,
      pincode: users.pincode,
      aadhaarNo: users.aadhaarNo,
      status: users.status,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(and(...conds))
    .orderBy(desc(users.createdAt))
    // Hard cap (audit run-1 hardening): the export was unbounded. 10,000
    // covers any real practice roster while bounding a runaway query; the
    // audit row below reports the capped count.
    .limit(10000);

  // F-19: bulk PHI exports are audited — who exported how many records, with
  // which filters. Fire-and-forget, matching the other exporters.
  void audit.pdfDownloaded(user.id, {
    entity: "patients",
    entityId: 0,
    action: "export",
    description: `Patient roster exported (${rows.length} records, Aadhaar included)`,
    filters: { q, start_date: startDate, end_date: endDate },
  });

  const header = ["ID", "Registration ID", "Name", "Email", "Phone", "Gender", "DOB", "Address", "City", "State", "Pincode", "Aadhaar", "Status", "Registered On"];
  // esc: CSV quoting + spreadsheet formula neutralization (patient-controlled
  // name/address/aadhaar fields must never open as a live formula).
  const esc = (v: unknown) => {
    const s = sanitizeSpreadsheetCell(v == null ? "" : String(v));
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [header, ...rows.map((r) => [
    r.id, r.registrationId, r.name, r.email, r.phone, r.gender, r.dob,
    r.address, r.city, r.state, r.pincode, r.aadhaarNo, r.status,
    r.createdAt ? new Date(r.createdAt).toISOString().slice(0, 10) : "",
  ])].map((row) => row.map(esc).join(",")).join("\r\n");

  return new NextResponse(`\uFEFF${csv}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="patients-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}