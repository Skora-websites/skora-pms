import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CalendarPlus, Phone, Mail, MapPin, Stethoscope, Pencil } from "lucide-react";
import { requireRole } from "@/lib/auth/guard";
import { canBookAppointments } from "@/lib/auth/user";
import { webMay } from "@/lib/authz/web";
import { getPatientById, getPatientPhotoPath, resolvePracticeDoctorId } from "@/lib/queries/doctor";
import { StatusBadge } from "@/components/ui/dashboard-ui";
import { formatDate, initials } from "@/lib/utils";
import { DeletePatientButton } from "./delete-button";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  return { title: `Patient #${id} · Doctor` };
}

export default async function PatientDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireRole(["doctor", "receptionist"]);
  const doctorId = resolvePracticeDoctorId(user);
  // Booking UI follows the "appointments-create" gate (roles/permissions audit §2.3).
  const canBook = await canBookAppointments(user);
  // specs/ui-permission-parity: the delete affordance follows the same
  // registrations authority deletePatient (requireWriteScope) enforces.
  const canDeletePatient = await webMay(user, "patients", "delete");
  const { id } = await params;
  const data = await getPatientById(doctorId, Number(id));
  if (!data) notFound();

  const { patient, appointments, consultations } = data;
  const photoPath = await getPatientPhotoPath(patient.id);

  return (
    <div className="mx-auto max-w-5xl">
      <Link
        href="/doctor/patients"
        className="mb-5 inline-flex items-center gap-2 text-sm font-semibold text-brand-800 hover:text-brand-600"
      >
        <ArrowLeft className="h-4 w-4" /> All patients
      </Link>

      {/* Profile card */}
      <div className="card overflow-hidden">
        <div className="h-24 bg-brand-800" />
        <div className="px-6 pb-6">
          <div className="-mt-10 flex flex-wrap items-end gap-4">
            {photoPath ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/doctor/patients/${patient.id}/photo`}
                alt={patient.name}
                className="h-20 w-20 rounded-2xl border-4 border-white object-cover shadow-lg"
              />
            ) : (
              <span className="flex h-20 w-20 items-center justify-center rounded-2xl border-4 border-white bg-brand-700 font-display text-xl font-bold text-white shadow-lg">
                {initials(patient.name)}
              </span>
            )}
            <div className="pb-1">
              <h1 className="font-display text-[26px] font-bold tracking-[-0.02em] text-ink">{patient.name}</h1>
              <p className="text-sm text-slate-400">
                Patient · {patient.gender ? <span className="capitalize">{patient.gender}</span> : "—"}
                {patient.dob ? ` · ${patient.dob}` : ""}
                {patient.registrationId ? ` · ${patient.registrationId}` : ""}
              </p>
            </div>
            <div className="ml-auto flex gap-2 pb-1">
              <a href={`tel:${patient.phone}`} className="btn-secondary !py-2 text-xs">
                <Phone className="h-3.5 w-3.5" /> Call
              </a>
              {patient.email && (
                <a href={`mailto:${patient.email}`} className="btn-secondary !py-2 text-xs">
                  <Mail className="h-3.5 w-3.5" /> Email
                </a>
              )}
              <Link href={`/doctor/patients/${patient.id}/edit`} className="btn-secondary !py-2 text-xs">
                <Pencil className="h-3.5 w-3.5" /> Edit
              </Link>
              {canDeletePatient && <DeletePatientButton patientId={patient.id} patientName={patient.name} />}
              {/* Booking is front-desk only — doctors and trimmed staff never see it. */}
              {canBook && (
                <Link href={`/doctor/appointments/book?patient=${patient.id}`} className="btn-primary !py-2 text-xs">
                  <CalendarPlus className="h-4 w-4" /> Book
                </Link>
              )}
            </div>
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-3.5">
              <Phone className="h-4 w-4 text-brand-700" />
              <div>
                <p className="text-xs text-slate-400">Phone</p>
                <p className="text-sm font-semibold text-ink">{patient.phone ?? "—"}</p>
              </div>
            </div>
            <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-3.5">
              <Mail className="h-4 w-4 text-brand-700" />
              <div>
                <p className="text-xs text-slate-400">Email</p>
                <p className="truncate text-sm font-semibold text-ink">{patient.email ?? "—"}</p>
              </div>
            </div>
            <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-3.5">
              <MapPin className="h-4 w-4 text-brand-700" />
              <div>
                <p className="text-xs text-slate-400">Location</p>
                <p className="text-sm font-semibold text-ink">
                  {[patient.city, patient.state].filter(Boolean).join(", ") || "—"}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Appointments */}
      <h2 className="mb-3 mt-8 text-[17px] font-semibold tracking-[-0.01em] text-ink">Appointment history</h2>
      <div className="table-shell">
        <table className="data-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Time</th>
              <th>Visit type</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {appointments.length === 0 && (
              <tr><td colSpan={4} className="py-8 text-center text-slate-400">No appointments yet.</td></tr>
            )}
            {appointments.map((a) => (
              <tr key={a.id}>
                <td>{formatDate(a.date)}</td>
                <td>{a.time}</td>
                <td className="capitalize">{a.caseType.replace(/_/g, " ")}</td>
                <td><StatusBadge status={a.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Consultations */}
      <h2 className="mb-3 mt-8 text-[17px] font-semibold tracking-[-0.01em] text-ink">Consultation history</h2>
      <div className="space-y-3">
        {consultations.length === 0 && (
          <p className="rounded-2xl border border-dashed border-slate-200 py-8 text-center text-sm text-slate-400">
            No consultations recorded yet.
          </p>
        )}
        {consultations.map((c) => (
          <div key={c.id} className="card flex flex-wrap items-center gap-4 p-5">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-100 text-brand-800">
              <Stethoscope className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-ink">
                {formatDate(c.consultationDate)}
                {c.followUpDate ? ` · Follow-up ${c.followUpDate}` : ""}
              </p>
              <p className="truncate text-sm text-slate-400">
                {c.diagnosisNote || c.symptomsNote || "Consultation notes"}
              </p>
            </div>
            {c.followUpDate && <StatusBadge status={c.followUpStatus ?? "pending"} />}
          </div>
        ))}
      </div>
    </div>
  );
}
