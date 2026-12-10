"use client";

import { useActionState, useState, useEffect, useRef } from "react";
import { CalendarPlus, Clock, Loader2, XCircle } from "lucide-react";
import { createPatientAppointment } from "../actions";
import { cn, doctorDisplayName } from "@/lib/utils";
import { HolidayBadge } from "@/components/integrations/holiday-badge";

type Doctor = {
  id: number;
  name: string;
  qualification: string | null;
  registrationNumber: string | null;
  salutation: string | null;
  profilePhotoPath: string | null;
  city: string | null;
  state: string | null;
  clinicName: string | null;
  clinicAddress: string | null;
  consultationFee: string | null;
};

/** One chip on the slot board — see SlotCell in lib/queries/available-slots. */
type SlotCell = { time: string; available: boolean; reason: "booked" | "past" | null };

const initialState = { error: null as string | null };

/** Quick-select day offsets for the date chips (Today … +5). */
const QUICK_DAYS = [0, 1, 2, 3, 4, 5] as const;

export function BookAppointmentForm({ doctor }: { doctor: Doctor }) {
  const [state, formAction, pending] = useActionState(createPatientAppointment, initialState);
  const [date, setDate] = useState("");
  const [slots, setSlots] = useState<SlotCell[]>([]);
  const [fetchedKey, setFetchedKey] = useState("");
  const [selectedSlot, setSelectedSlot] = useState("");
  const [slotMessage, setSlotMessage] = useState<string | null>(null);
  const displayName = doctorDisplayName(doctor.salutation, doctor.name);
  // Native <input type=date> calendar indicator (Chrome's "Show date picker")
  // does nothing in some mobile webviews (patient booking audit §4), so an
  // explicit button opens the same picker via showPicker(); unsupported
  // browsers fall back to focusing the field (opens the keyboard entry).
  const dateInputRef = useRef<HTMLInputElement>(null);
  const openDatePicker = () => {
    const el = dateInputRef.current;
    if (!el) return;
    try {
      el.showPicker();
    } catch {
      el.focus();
    }
  };
  const today = new Date().toLocaleDateString("en-CA");

  const requestKey = date ? `${doctor.id}:${date}` : "";
  const loadingSlots = !!requestKey && fetchedKey !== requestKey;

  // Fetch the full slot board when the date changes.
  useEffect(() => {
    if (!requestKey) return;
    let cancelled = false;
    fetch(`/api/patient/available-slots?doctor_id=${doctor.id}&date=${date}`, { credentials: "include" })
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        setSlots(data.slots ?? []);
        const holidayNote = data.holiday ? ` Holiday: ${data.holiday.name} — emergency-only.` : "";
        setSlotMessage(data.message ? `${data.message}${holidayNote}` : holidayNote || null);
        setSelectedSlot("");
        setFetchedKey(requestKey);
      })
      .catch(() => {
        if (cancelled) return;
        setSlotMessage("Could not load available slots.");
        setSlots([]);
        setSelectedSlot("");
        setFetchedKey(requestKey);
      });
    return () => { cancelled = true; };
  }, [requestKey, doctor.id, date]);

  return (
    <div className="space-y-6">
      {/* Booking form — for the one doctor chosen in Find a Doctor */}
      <form action={formAction} className="card space-y-5 p-7">
        <input type="hidden" name="doctor_id" value={doctor.id} />
        <div className="rounded-xl bg-brand-50 px-4 py-3 text-sm text-brand-900">
          <span className="font-semibold">{displayName}</span>
          {doctor.qualification ? ` · ${doctor.qualification}` : ""}
          {doctor.clinicName ? ` · ${doctor.clinicName}` : ""}
          {doctor.consultationFee ? ` · ₹${Number(doctor.consultationFee).toLocaleString("en-IN")}` : ""}
        </div>
        <p className="-mt-3 text-xs text-slate-400">
          Fields marked <span aria-hidden="true" className="font-semibold text-red-500">*</span> are required.
        </p>

        {/* Visit type — patients self-book clinic visits only (audit item 10
            follow-up): home, online and on-call visits are arranged by the
            clinic, so the chip selector is gone and the type is fixed. */}
        <div>
          <label className="label">
            Visit type
          </label>
          <input type="hidden" name="case_type" value="clinical_visit" />
          <p className="rounded-xl border border-slate-200 bg-slate-50/60 px-4 py-3 text-sm text-slate-600">
            You will visit the doctor&apos;s clinic. For home or online visits, please contact the
            clinic directly.
          </p>
        </div>

        <div>
          <label className="label">
            Date <span aria-hidden="true" className="text-red-500">*</span>
          </label>
          {/* Quick-day chips (booking audit round 3, item 2): the native date
              picker is unusable on some mobile webviews — the chips always
              work, and the native input stays for any other date. */}
          <div className="mb-2 flex flex-wrap gap-2">
            {QUICK_DAYS.map((offset) => {
              const d = new Date();
              d.setDate(d.getDate() + offset);
              const value = d.toLocaleDateString("en-CA");
              const label = offset === 0 ? "Today" : offset === 1 ? "Tomorrow" : d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
              return (
                <button
                  key={offset}
                  type="button"
                  onClick={() => setDate(value)}
                  aria-pressed={date === value}
                  className={cn(
                    "rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors",
                    date === value
                      ? "border-brand-600 bg-brand-50 text-brand-700"
                      : "border-slate-200 bg-white text-slate-500 hover:border-brand-300"
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            <input
              id="date"
              name="date"
              type="date"
              required
              min={today}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              ref={dateInputRef}
              className="input"
            />
            <button
              type="button"
              onClick={openDatePicker}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-ink transition hover:border-brand-300"
              aria-label="Open the calendar to pick a date"
            >
              <CalendarPlus className="h-3.5 w-3.5 text-slate-500" />
              Open calendar
            </button>
          </div>
          <HolidayBadge date={date} />
        </div>

        {/* Slot board: every schedule slot, with booked/past ones visibly disabled */}
        <input type="hidden" name="time" value={selectedSlot} />
        <div>
          <label className="label">
            Available time slots <span aria-hidden="true" className="text-red-500">*</span>
          </label>
          {!date ? (
            <p className="rounded-xl bg-slate-50 px-4 py-3 text-center text-xs text-slate-400">
              Choose a date to see available slots.
            </p>
          ) : loadingSlots ? (
            <div className="flex items-center justify-center gap-2 rounded-xl bg-slate-50 px-4 py-6 text-sm text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading available slots…
            </div>
          ) : slotMessage ? (
            <p className="rounded-xl bg-amber-50 px-4 py-3 text-center text-sm text-amber-800">
              {slotMessage}
            </p>
          ) : slots.length === 0 ? (
            <div className="rounded-xl bg-slate-50 px-4 py-3 text-center">
              <p className="text-sm text-slate-400">No slots on this date.</p>
              {/* Slot data can go stale between fetch and booking (another
                  patient may have taken the slot) — offer a quick retry. */}
              <button
                type="button"
                onClick={() => setFetchedKey("")}
                className="mt-1 text-xs font-semibold text-brand-700 hover:text-brand-600"
              >
                Refresh slots
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                {slots.map((cell) => {
                  // The display string is both the label and the submitted
                  // value — comparing like-for-like keeps the selected state
                  // in sync (the old code stored a 24h conversion and then
                  // compared it against the "2:05 PM" label, so nothing ever
                  // looked selected).
                  const isSelected = selectedSlot === cell.time;
                  if (!cell.available) {
                    return (
                      <span
                        key={cell.time}
                        title={cell.reason === "booked" ? "Already booked" : "Time has passed"}
                        aria-disabled="true"
                        className="flex cursor-not-allowed items-center gap-1.5 rounded-xl border border-slate-100 bg-slate-50 px-4 py-2.5 text-sm font-medium text-slate-300 line-through"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        {cell.time}
                      </span>
                    );
                  }
                  return (
                    <button
                      key={cell.time}
                      type="button"
                      onClick={() => setSelectedSlot(cell.time)}
                      aria-pressed={isSelected}
                      className={cn(
                        "flex items-center gap-1.5 rounded-xl border-2 px-4 py-2.5 text-sm font-semibold transition-colors",
                        isSelected
                          ? "border-accent-500 bg-accent-50 text-accent-800"
                          : "border-slate-200 text-slate-600 hover:border-slate-300"
                      )}
                    >
                      <Clock className="h-3.5 w-3.5" />
                      {cell.time}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => setFetchedKey("")}
                className="mt-2 text-xs font-semibold text-slate-400 hover:text-brand-700"
              >
                Refresh slots
              </button>
            </>
          )}
        </div>

        <div>
          <label htmlFor="reason" className="label">Reason for visit (optional)</label>
          <textarea
            id="reason"
            name="reason"
            rows={2}
            className="input resize-none"
            placeholder="Briefly describe your concern…"
          />
        </div>

        <div>
          <label htmlFor="intake_notes" className="label">Additional notes for the doctor (optional)</label>
          <textarea
            id="intake_notes"
            name="intake_notes"
            rows={2}
            className="input resize-none"
            placeholder="Symptoms, allergies, current medications, or anything the doctor should know…"
          />
        </div>

        {state.error && (
          <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {state.error}
          </p>
        )}

        <button
          type="submit"
          disabled={pending || !selectedSlot}
          className="btn-primary w-full !rounded-xl !py-3.5 disabled:opacity-50"
        >
          <CalendarPlus className="h-4 w-4" />
          {pending ? "Booking…" : "Book appointment"}
        </button>
      </form>
    </div>
  );
}
