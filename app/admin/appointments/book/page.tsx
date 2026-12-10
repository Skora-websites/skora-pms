import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireAdminTier } from "@/lib/auth/guard";
import { canBookAppointments } from "@/lib/auth/user";
import { getBusinessScope } from "@/lib/auth/scope";
import { listPatientOptions, listScopeDoctors } from "@/lib/queries/admin";
import { PageHeader } from "@/components/ui/dashboard-ui";
import { BookAppointmentForm } from "@/app/doctor/appointments/book/book-form";

export const metadata: Metadata = { title: "Book Appointment · Business" };

/**
 * Admin-tier booking: owners/managers book for any in-scope doctor (same
 * shared createAppointment action; the write scope validates doctor_id).
 */
export default async function AdminBookAppointmentPage({
  searchParams,
}: {
  searchParams: Promise<{ patient?: string }>;
}) {
  const { user } = await requireAdminTier("/admin/appointments");
  // Booking is a front-desk task: the Business Owner never books (the owner
  // tier's module-permission bypass does NOT extend to this flow), managers
  // don't either (live-site nav report 2026-12), and a receptionist trimmed
  // below the booking action is bounced too (roles/permissions audit §2.3 —
  // direct URL blocked, matching the hidden UI).
  if (!(await canBookAppointments(user))) {
    redirect("/admin/appointments");
  }
  const scope = await getBusinessScope();

  // Patients across the business: owned by ANY scoped doctor via the
  // reference_role_id semantic (fanned over scope.doctorIds, same as the
  // admin registrations list) — anchoring on doctorIds[0] alone would omit
  // patients of the business's other doctors from the dropdown entirely.
  const [patients, doctors] = await Promise.all([
    listPatientOptions(scope.doctorIds),
    listScopeDoctors(scope.doctorIds),
  ]);

  // Preselect support: "Book" on an admin patient page links here with
  // ?patient=<id>; only honor it when the patient is in business scope.
  const raw = (await searchParams).patient;
  const wanted = Number(raw);
  const preselectedPatientId =
    raw && Number.isInteger(wanted) && patients.some((p) => p.id === wanted)
      ? wanted
      : null;

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Book appointment" subtitle="Schedule a new appointment for a patient at one of your clinics." />
      <BookAppointmentForm patients={patients} doctors={doctors} preselectedPatientId={preselectedPatientId} />
    </div>
  );
}
