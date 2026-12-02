"use client";

import { useEffect, useCallback, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Bell, BellOff, CheckCircle2, Loader2, MapPin, Phone, XCircle } from "lucide-react";
import {
  acceptSos,
  completeSos,
  declineSos,
  markSosArrived,
  requestMaskedCall,
  saveSosEmr,
  setDoctorOnDuty,
  updateDoctorLocation,
  verifySosOtp,
} from "@/lib/dispatch/actions";
import { subscribeToPush, unsubscribeFromPush } from "@/lib/push/actions";
import { urlBase64ToUint8Array } from "@/lib/push/client-utils";
import { SosLiveMap } from "@/components/sos/sos-live-map";
import { SOS_FARE, SOS_TTL_MIN } from "@/lib/config";
import { useWakeLock } from "@/components/sos/use-wake-lock";
import { primeAlarmAudio, startSosAlarm, stopSosAlarm } from "@/components/sos/sos-alarm";
import {
  useEmergencyAccess,
  useEmergencyGate,
  EmergencyAppOnly,
} from "@/components/emergency/app-only-notice";
import { useToast } from "@/components/ui/toast";

type Offer = {
  id: number;
  requestId: number;
  distanceKm: string | null;
  complaint: string | null;
  patient: string;
  createdAt: Date | null;
};

type ActiveCase = {
  sosRequestId: number;
  patientLatitude: string;
  patientLongitude: string;
  etaMinutes: number | null;
  distanceKm: string | null;
  arrivedAt: Date | null;
  otpVerifiedAt: Date | null;
};

export function EmergencyPanel({
  initialOffers,
  initialOnDuty,
  initialActiveCase,
}: {
  initialOffers: Offer[];
  initialOnDuty: boolean;
  /** The doctor's current open case, or null. Patient coordinates come with it. */
  initialActiveCase?: ActiveCase | null;
}) {
  const [offers, setOffers] = useState<Offer[]>(initialOffers);
  const [onDuty, setOnDuty] = useState(initialOnDuty);
  const [pushEnabled, setPushEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [activeCase, setActiveCase] = useState<number | null>(initialActiveCase?.sosRequestId ?? null);
  const [casePatient, setCasePatient] = useState<{ lat: string; lng: string } | null>(
    initialActiveCase
      ? { lat: initialActiveCase.patientLatitude, lng: initialActiveCase.patientLongitude }
      : null
  );
  const [ownPosition, setOwnPosition] = useState<{ lat: number; lng: number } | null>(null);
  // Arrival / identity / fare state — primed from the server case on mount so
  // a refresh mid-visit keeps the right step visible.
  const [arrived, setArrived] = useState<string | null>(initialActiveCase?.arrivedAt?.toISOString() ?? null);
  const [verified, setVerified] = useState<string | null>(
    initialActiveCase?.otpVerifiedAt?.toISOString() ?? null
  );
  const [otp, setOtp] = useState<string | null>(null);
  // Emergency EMR (migration 0038): the clinical record captured before
  // completion — same document the native EMR screen writes.
  const EMR_MEDS = [
    "Tab. Aspirin 300mg (Chewable STAT)",
    "Inj. Pantoprazole 40mg IV",
    "Nebulization (Salbutamol 2.5mg)",
    "IV Normal Saline 500ml",
  ];
  const [emrVitals, setEmrVitals] = useState({ bp: "", pulse: "", spo2: "", temp: "" });
  const [emrMeds, setEmrMeds] = useState<string[]>([]);
  const [emrRx, setEmrRx] = useState("");
  const [emrTransfer, setEmrTransfer] = useState(false);
  const [otpInput, setOtpInput] = useState("");
  const [eta, setEta] = useState<number | null>(initialActiveCase?.etaMinutes ?? null);
  const [fare, setFare] = useState<number | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const router = useRouter();
  // Emergency is native-app-only on every surface. `null` until the client
  // resolves the bridge (SSR + pre-hydration), so the gate must never flash
  // at a native user.
  const { available } = useEmergencyAccess();
  const gate = useEmergencyGate();
  const { notify, dismiss } = useToast();
  // Sticky incoming-request toasts keyed by requestId, each with the countdown
  // timer that expires it (held as a cancel fn). Stops duplicate frames stacking
  // a second toast and lets the effect cleanup clear every timer on unmount.
  const offerToastsRef = useRef(new Map<number, { toastId: number; cancel: () => void }>());

  /** Drop the sticky toast + countdown for one request (accept, decline, expiry, revoke). */
  const dropOfferToast = useCallback(
    (requestId: number) => {
      const tracked = offerToastsRef.current.get(requestId);
      if (!tracked) return;
      tracked.cancel();
      offerToastsRef.current.delete(requestId);
      dismiss(tracked.toastId);
    },
    [dismiss]
  );

  /** Clear every tracked toast + countdown (unmount). Stable for effect cleanup. */
  const clearAllOfferToasts = useCallback(() => {
    offerToastsRef.current.forEach((tracked) => {
      tracked.cancel();
      dismiss(tracked.toastId);
    });
    offerToastsRef.current.clear();
  }, [dismiss]);

  // Masked call to the patient (remediation S6): Exotel bridges both parties;
  // the patient's real number is never shown or dialed directly.
  const [calling, setCalling] = useState(false);
  const callPatient = useCallback(() => {
    if (activeCase == null || calling || busy) return;
    setCalling(true);
    void (async () => {
      const res = await requestMaskedCall(activeCase);
      setCalling(false);
      if (res.error) {
        notify({ title: "Call could not be connected", body: res.error, tone: "critical" });
      } else {
        notify({
          title: "Connecting your call…",
          body: "Answer the incoming call — you'll be bridged to the patient.",
          tone: "success",
        });
      }
    })();
  }, [activeCase, calling, busy, notify]);

  // Keep the screen awake while an emergency case is active so the 5s GPS
  // sharing loop isn't killed by the phone sleeping (Android + iOS 16.4+).
  useWakeLock(activeCase != null);

  // Resolve push subscription state (permission + subscription) on mount.
  useEffect(() => {
    const check = async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
        setPushEnabled(false);
        return;
      }
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      setPushEnabled(Notification.permission === "granted" && !!sub);
    };
    check().catch(() => setPushEnabled(false));
  }, []);

  /** Opt in/out of Web Push alerts for this device. */
  const togglePush = async () => {
    if (pushEnabled) {
      // Disable: unsubscribe this device.
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = reg ? await reg.pushManager.getSubscription() : null;
        if (sub) {
          await unsubscribeFromPush(sub.endpoint).catch(() => {});
          await sub.unsubscribe().catch(() => {});
        }
      } catch {
        /* ignore */
      }
      setPushEnabled(false);
      return;
    }
    // Enable: request permission + subscribe.
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return;
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      const sub =
        existing ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(
            process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ""
          ),
        }));
      const json = sub.toJSON();
      await subscribeToPush(json.endpoint!, json.keys?.auth ?? "", json.keys?.p256dh ?? "");
      setPushEnabled(true);
      router.refresh();
    } catch {
      /* permission denied or subscribe failed — leave disabled */
    }
  };

  // Declared before the SSE effect on purpose: the incoming-request toast's
  // actions call these, and a const referenced by a closure above its
  // declaration trips no-use-before-define.
  const accept = (requestId: number) => {
    setBusy(true);
    stopSosAlarm();
    dropOfferToast(requestId);
    startTransition(async () => {
      const res = await acceptSos(requestId);
      if (res.error) {
        notify({ title: "Emergency request unavailable", body: res.error, tone: "warning" });
        setOffers((prev) => prev.filter((o) => o.requestId !== requestId));
      } else {
        setOffers((prev) => prev.filter((o) => o.requestId !== requestId));
        setActiveCase(requestId);
        // Plaintext arrival code + ETA exist only in this return value.
        if (res.otp) setOtp(res.otp);
        if (res.etaMinutes != null) setEta(res.etaMinutes);
      }
      setBusy(false);
      router.refresh();
    });
  };

  const decline = (requestId: number) => {
    setBusy(true);
    stopSosAlarm();
    dropOfferToast(requestId);
    startTransition(async () => {
      await declineSos(requestId);
      setOffers((prev) => prev.filter((o) => o.requestId !== requestId));
      setBusy(false);
      router.refresh();
    });
  };

  // Live SSE subscription when on duty.
  useEffect(() => {
    if (!onDuty) return;
    const es = new EventSource("/api/doctor/sos/stream");
    es.onmessage = (e) => {
      try {
        const ev = JSON.parse(e.data);
        if (ev.type === "sos:new") {
          startSosAlarm();
          const createdAt = new Date();
          setOffers((prev) =>
            prev.some((o) => o.requestId === ev.requestId)
              ? prev
              : [
                  ...prev,
                  {
                    id: ev.requestId,
                    requestId: ev.requestId,
                    distanceKm: ev.distanceKm,
                    complaint: ev.complaint,
                    patient: ev.patient,
                    createdAt,
                  },
                ]
          );
          // Uber-driver-style sticky toast. A duplicate frame for a request
          // that already has a live toast must not stack a second one.
          if (offerToastsRef.current.has(ev.requestId)) return;
          // Remaining offer life from its creation time; clamped to >= 5s so
          // a late frame still shows a countdown instead of expiring instantly.
          const remainingMs = Math.max(
            5_000,
            SOS_TTL_MIN * 60_000 - (Date.now() - createdAt.getTime())
          );
          const body = [
            `${ev.patient} · ${ev.distanceKm} km away`,
            ev.complaint || null,
            `Expires in ${Math.max(1, Math.ceil(remainingMs / 60_000))}m`,
          ]
            .filter(Boolean)
            .join(" · ");
          const toastId = notify({
            title: "🚨 Emergency request nearby",
            body,
            tone: "critical",
            ttl: 0, // sticky — the countdown below governs dismissal
            actions: [
              { label: "Accept", onClick: () => accept(ev.requestId) },
              { label: "Decline", onClick: () => decline(ev.requestId) },
            ],
          });
          const expireOfferToast = setTimeout(() => {
            offerToastsRef.current.delete(ev.requestId);
            dismiss(toastId);
            // Dropping the last offer stops the alarm via the effect below.
            setOffers((prev) => prev.filter((o) => o.requestId !== ev.requestId));
          }, remainingMs);
          offerToastsRef.current.set(ev.requestId, {
            toastId,
            cancel: () => clearTimeout(expireOfferToast),
          });
        } else if (ev.type === "sos:taken" || ev.type === "sos:cancelled") {
          setOffers((prev) => prev.filter((o) => o.requestId !== ev.requestId));
          // Another doctor took it, or the patient cancelled: the sticky toast
          // and its countdown die with the offer.
          dropOfferToast(ev.requestId);
        }
      } catch {
        /* ignore malformed frames */
      }
    };
    return () => {
      es.close();
      // Toasts and countdowns must not leak past unmount.
      clearAllOfferToasts();
    };
    // accept/decline are intentionally omitted (recreated every render); the
    // subscription must not re-connect on each one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onDuty, dropOfferToast]);

  // Stop the alarm when no offers remain (e.g. TTL expiry on the status poll).
  useEffect(() => {
    if (offers.length === 0) stopSosAlarm();
  }, [offers.length]);

  // When an active case exists, share live GPS every 5s (Uber-style tracking)
  // and track own position for the doctor-side map.
  //
  // This panel only ever runs in a browser; live tracking goes through the
  // browser's own geolocation — there is no native bridge to consult here.
  useEffect(() => {
    if (activeCase == null) return;
    if (!navigator.geolocation) return;

    const share = (lat: number, lng: number) => {
      setOwnPosition({ lat, lng });
      void updateDoctorLocation(activeCase, lat, lng);
    };

    const send = () => {
      navigator.geolocation.getCurrentPosition(
        (pos) => share(pos.coords.latitude, pos.coords.longitude),
        () => {
          /* ignore — retry next tick */
        },
        { enableHighAccuracy: true, timeout: 8000 }
      );
    };
    send();
    const interval = setInterval(send, 5000);
    return () => {
      clearInterval(interval);
    };
  }, [activeCase]);

  // Native-app-only gate: in any browser (desktop or installed PWA) the entire
  // panel — duty and push toggles included — is replaced by the download
  // notice. `available === null` renders nothing so the gate never flashes.
  if (available === null) return null;
  if (!available) return <EmergencyAppOnly surface="doctor" />;

  const toggleDuty = () => {
    // Belt-and-braces: the panel itself is gated above, so a browser never
    // reaches this — keep the guard so a reverted gate still can't go on duty.
    if (!gate("doctor")) return;
    if (!onDuty) primeAlarmAudio(); // user gesture — unlocks iOS audio
    setBusy(true);
    startTransition(async () => {
      await setDoctorOnDuty(!onDuty);
      setOnDuty(!onDuty);
      setBusy(false);
      router.refresh();
    });
  };

  const complete = (requestId: number) => {
    setBusy(true);
    startTransition(async () => {
      // The clinical record goes first (migration 0038): if it cannot be
      // saved, completion aborts — the bill must never outrun the record.
      const emrRes = await saveSosEmr(requestId, {
        vitals: {
          bp: emrVitals.bp || undefined,
          pulse: emrVitals.pulse || undefined,
          spo2: emrVitals.spo2 || undefined,
          temp: emrVitals.temp || undefined,
        },
        medications: emrMeds,
        prescription: emrRx,
        transferRecommended: emrTransfer,
      });
      if (emrRes.error) {
        setErrorBanner(emrRes.error);
        setBusy(false);
        return;
      }
      const res = await completeSos(requestId);
      if (res.error) setErrorBanner(res.error);
      setActiveCase(null);
      setCasePatient(null);
      setOwnPosition(null);
      setOtp(null);
      setOtpInput("");
      setArrived(null);
      setVerified(null);
      setFare(null);
      setBusy(false);
      router.refresh();
    });
  };

  const markArrived = (requestId: number) => {
    setBusy(true);
    startTransition(async () => {
      const res = await markSosArrived(requestId);
      if (res.error) setErrorBanner(res.error);
      else setArrived(new Date().toISOString());
      setBusy(false);
      router.refresh();
    });
  };

  const verifyOtp = (requestId: number) => {
    setBusy(true);
    startTransition(async () => {
      const res = await verifySosOtp(requestId, otpInput);
      if (res.error) setErrorBanner(res.error);
      else {
        setVerified(new Date().toISOString());
        setOtpInput("");
        // Show the same number the bill will carry so the doctor can quote it.
        const km = Number(initialActiveCase?.distanceKm ?? 0);
        setFare(Math.max(SOS_FARE.minFare, SOS_FARE.baseFare + km * SOS_FARE.perKm));
      }
      setBusy(false);
      router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      {/* Active case banner — en route → arrived → identity verified */}
      {activeCase != null && (
        <div className="overflow-hidden rounded-3xl border-2 border-emerald-200 bg-white shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-lg">🚑</span>
              <div>
                <p className="font-bold text-emerald-700">
                  {verified ? "Visit in progress" : arrived ? "At the patient" : "En route — sharing live location"}
                </p>
                <p className="text-xs text-slate-500">
                  {eta != null && !arrived
                    ? `About ${eta} min to the patient. `
                    : "Your GPS position is visible to the patient (updated every 5s). "}
                  {initialActiveCase?.distanceKm
                    ? `Distance ${initialActiveCase.distanceKm} km.`
                    : ""}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-700">
                <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-600" /> LIVE
              </span>
              {!verified ? (
                <button
                  onClick={callPatient}
                  disabled={calling || busy}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-white px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-60"
                >
                  <Phone className="h-3.5 w-3.5" /> {calling ? "Calling…" : "Call patient"}
                </button>
              ) : null}
              {verified ? (
                <button
                  onClick={() => complete(activeCase)}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Complete visit
                  {fare != null ? ` · ₹${fare}` : ""}
                </button>
              ) : null}
            </div>
          </div>

          {/* Step 3 — emergency EMR before completion (migration 0038) */}
          {verified && (
            <div className="border-t border-emerald-100 space-y-3 p-5">
              <p className="text-sm font-semibold text-ink">Emergency EMR</p>
              <p className="text-xs text-slate-500">
                Vitals, medication administered and the e-Rx are saved with the case before
                completion — the clinical record travels with the bill.
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <input
                  value={emrVitals.bp}
                  onChange={(e) => setEmrVitals((v) => ({ ...v, bp: e.target.value }))}
                  placeholder="BP (mmHg)"
                  aria-label="Blood pressure"
                  className="input"
                />
                <input
                  value={emrVitals.pulse}
                  onChange={(e) => setEmrVitals((v) => ({ ...v, pulse: e.target.value }))}
                  placeholder="Pulse (bpm)"
                  aria-label="Pulse"
                  inputMode="numeric"
                  className="input"
                />
                <input
                  value={emrVitals.spo2}
                  onChange={(e) => setEmrVitals((v) => ({ ...v, spo2: e.target.value }))}
                  placeholder="SpO2 (%)"
                  aria-label="SpO2"
                  inputMode="numeric"
                  className="input"
                />
                <input
                  value={emrVitals.temp}
                  onChange={(e) => setEmrVitals((v) => ({ ...v, temp: e.target.value }))}
                  placeholder="Temp (°F)"
                  aria-label="Temperature"
                  className="input"
                />
              </div>
              <div className="space-y-1.5">
                {EMR_MEDS.map((m) => (
                  <label key={m} className="flex cursor-pointer items-center gap-2 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={emrMeds.includes(m)}
                      onChange={(e) =>
                        setEmrMeds((prev) => (e.target.checked ? [...prev, m] : prev.filter((x) => x !== m)))
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300 text-brand-700 focus:ring-brand-600"
                    />
                    {m}
                  </label>
                ))}
              </div>
              <textarea
                value={emrRx}
                onChange={(e) => setEmrRx(e.target.value)}
                placeholder="Quick e-Prescription (e-Rx) — medicine & sig"
                rows={2}
                className="input"
              />
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={emrTransfer}
                  onChange={(e) => setEmrTransfer(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-brand-700 focus:ring-brand-600"
                />
                Recommend hospital / ambulance transfer (triggers priority ER bed &amp; ALS dispatch)
              </label>
            </div>
          )}

          {/* Step 1 — mark arrival */}
          {!arrived && (
            <div className="border-t border-emerald-100 p-5">
              <button
                onClick={() => markArrived(activeCase)}
                disabled={busy}
                className="btn-primary !py-2 text-sm"
              >
                <MapPin className="h-4 w-4" /> I&apos;ve arrived
              </button>
            </div>
          )}

          {/* Step 2 — confirm the patient's identity with the arrival code */}
          {arrived && !verified && (
            <div className="border-t border-emerald-100 space-y-3 p-5">
              <div>
                <p className="text-sm font-semibold text-ink">Confirm the patient&apos;s identity</p>
                <p className="mt-1 text-xs text-slate-500">
                  Ask the patient for this code, then enter it below.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-xl border-2 border-dashed border-emerald-300 bg-emerald-50 px-4 py-2 font-mono text-2xl font-bold tracking-[0.3em] text-emerald-700">
                  {otp ?? "······"}
                </span>
                <input
                  value={otpInput}
                  onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  inputMode="numeric"
                  placeholder="6-digit code"
                  aria-label="Patient arrival code"
                  className="input w-40 font-mono text-lg tracking-widest"
                />
                <button
                  onClick={() => verifyOtp(activeCase)}
                  disabled={busy || otpInput.length !== 6}
                  className="btn-primary !py-2 text-sm disabled:opacity-50"
                >
                  Verify code
                </button>
              </div>
            </div>
          )}

          {/* Step 3 — fare, then complete */}
          {verified && (
            <div className="border-t border-emerald-100 space-y-2 p-5">
              <p className="text-sm font-semibold text-ink">Identity confirmed</p>
              <p className="text-xs text-slate-500">
                {fare != null
                  ? `Estimated fare ₹${fare} (base + distance, minimum ₹${SOS_FARE.minFare}). The bill is generated when you complete the visit.`
                  : "The bill is generated when you complete the visit."}
              </p>
            </div>
          )}

          {errorBanner && (
            <p className="border-t border-red-100 bg-red-50 px-5 py-3 text-sm font-medium text-red-700">
              {errorBanner}
            </p>
          )}

          {casePatient && (
            <SosLiveMap
              patientLat={Number(casePatient.lat)}
              patientLng={Number(casePatient.lng)}
              doctorLat={ownPosition?.lat ?? null}
              doctorLng={ownPosition?.lng ?? null}
              height={260}
            />
          )}
        </div>
      )}
      {/* On-duty toggle */}
      <div className="card flex items-center justify-between p-6">
        <div>
          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">On-duty status</h2>
          <p className="text-xs text-slate-500">Only on-duty doctors receive emergency alerts.</p>
        </div>
        <button
          onClick={toggleDuty}
          disabled={busy}
          className={`inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-bold transition ${
            onDuty ? "bg-red-600 text-white" : "bg-slate-200 text-slate-600"
          }`}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : onDuty ? "On Duty" : "Go On Duty"}
        </button>
      </div>

      {/* Push alerts toggle (browser notifications even when the tab is closed) */}
      {pushEnabled !== null && (
        <div className="card flex items-center justify-between p-6">
          <div>
            <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Push alerts</h2>
            <p className="text-xs text-slate-500">
              Get emergency alerts as browser notifications, even when this tab is closed.
            </p>
          </div>
          <button
            onClick={togglePush}
            className={`inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-bold transition ${
              pushEnabled ? "bg-emerald-600 text-white" : "bg-slate-200 text-slate-600"
            }`}
          >
            {pushEnabled ? (
              <>
                <Bell className="h-4 w-4" /> Alerts On
              </>
            ) : (
              <>
                <BellOff className="h-4 w-4" /> Enable Alerts
              </>
            )}
          </button>
        </div>
      )}

      {/* Incoming requests */}
      {offers.length === 0 ? (
        <div className="card p-10 text-center">
          <MapPin className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-3 text-sm text-slate-500">
            {onDuty
              ? "No emergency requests right now. You'll see them here live."
              : "Go on duty to receive emergency requests."}
          </p>
        </div>
      ) : (
        offers.map((o) => (
          <div
            key={o.requestId}
            className="card flex flex-wrap items-center justify-between gap-4 border-red-200 p-6"
          >
            <div>
              <p className="flex items-center gap-2 font-bold text-red-700">🚨 Emergency request</p>
              <p className="mt-1 text-sm text-slate-600">
                {o.patient} · {o.distanceKm ? `${o.distanceKm} km away` : "distance unknown"}
              </p>
              {o.complaint && <p className="mt-1 text-xs text-slate-500">{o.complaint}</p>}
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => decline(o.requestId)}
                disabled={busy}
                className="btn-secondary !py-2 text-xs"
              >
                <XCircle className="h-4 w-4" /> Decline
              </button>
              <button
                onClick={() => accept(o.requestId)}
                disabled={busy}
                className="btn-danger !py-2 text-xs"
              >
                <CheckCircle2 className="h-4 w-4" /> Accept
              </button>
            </div>
          </div>
        ))
      )}
    </div>
  );
}
