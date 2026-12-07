import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requireAdminTier } from "@/lib/auth/guard";
import { hasPermission } from "@/lib/auth/user";
import { getBusinessScope } from "@/lib/auth/scope";
import { getAppointmentInPractice, getDoctorPatients } from "@/lib/queries/doctor";
import { PageHeader } from "@/components/ui/dashboard-ui";
import { EditAppointmentForm } from "@/app/doctor/appointments/[id]/edit/edit-form";
import { to24hTime } from "./time";

export const metadata: Metadata = { title: "Edit Appointment · Business" };

export default async function AdminEditAppointmentPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { user, viewerRole } = await requireAdminTier("/admin/appointments");
  // Editing is gated on the same "appointments-edit" action the save enforces
  // (roles/permissions audit §2.3). Owners bypass module permissions; a
  // manager without the edit action is bounced, matching the hidden row
  // button — direct URL access must not succeed where the UI is hidden.
  if (viewerRole === "manager" && !(await hasPermission(user.id, "appointments-edit"))) {
    redirect("/admin/appointments");
  }
  const scope = await getBusinessScope();
  const { id } = await params;

  const appointmentId = Number(id);
  if (!Number.isInteger(appointmentId)) notFound();

  // Scope-aware fetch: any in-scope doctor's appointment is editable.
  const appointment = await getAppointmentInPractice(scope.doctorIds, appointmentId);
  if (!appointment) notFound();

  const patients = await getDoctorPatients(scope.doctorIds[0] ?? 0);

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Edit appointment" subtitle="Update the appointment details." />
      <EditAppointmentForm
        appointment={{
          id: appointment.id,
          patientId: appointment.patientId,
          patientString: appointment.patientString,
          date: appointment.date,
          time: to24hTime(appointment.time),
          caseType: appointment.caseType,
          bloodGroup: appointment.bloodGroup,
          bp: appointment.bp,
          weight: appointment.weight,
          height: appointment.height,
          remarks: appointment.remarks,
          mobileNumber: appointment.mobileNumber,
          reason: appointment.reason,
          intakeNotes: appointment.intakeNotes,
        }}
        patients={patients}
      />
    </div>
  );
}
