/**
 * Offline queue for the emergency EMR (spec Flow 6.3).
 *
 * Doctors record emergency notes in low-connectivity areas — basements,
 * rural roads, dead zones. The EMR write must NEVER be lost to a failed
 * fetch: it is queued durably in SecureStore and flushed whenever
 * connectivity returns (NetInfo listener) and at every app launch.
 *
 * Correctness:
 *  - The server upserts per case, so replaying a queued submission after
 *    connectivity returns is idempotent (last write wins per case — there
 *    is exactly one writer, the accepting doctor).
 *  - Queue entries survive app kills (SecureStore), are FIFO, and are
 *    removed only after a server-confirmed save.
 *  - A queued entry that the server rejects PERMANENTLY (400/403/404 — not
 *    a network error) is dropped with the reason preserved in the queue log
 *    line; retrying a rejected payload forever would only burn battery.
 */
import * as SecureStore from "expo-secure-store";
import { api } from "./api";

const QUEUE_KEY = "medswift_emr_outbox";

export type QueuedEmr = {
  requestId: number;
  payload: {
    vitals: { bp?: string; pulse?: string; spo2?: string; temp?: string };
    medications: string[];
    prescription: string;
    transferRecommended: boolean;
  };
  queuedAt: string;
};

async function readQueue(): Promise<QueuedEmr[]> {
  const raw = await SecureStore.getItemAsync(QUEUE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as QueuedEmr[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeQueue(queue: QueuedEmr[]): Promise<void> {
  await SecureStore.setItemAsync(QUEUE_KEY, JSON.stringify(queue));
}

/** Durably enqueue an EMR document for replay. */
export async function enqueueEmr(entry: Omit<QueuedEmr, "queuedAt">): Promise<void> {
  const queue = await readQueue();
  // Replace any prior entry for the same case — the newest local copy wins.
  const filtered = queue.filter((q) => q.requestId !== entry.requestId);
  filtered.push({ ...entry, queuedAt: new Date().toISOString() });
  await writeQueue(filtered);
}

export async function pendingEmrCount(): Promise<number> {
  return (await readQueue()).length;
}

export type FlushResult = { sent: number; dropped: number; stillQueued: number };

/**
 * Flush the outbox. Called on connectivity regain and app launch. Network
 * failures keep the entry queued; permanent rejections (4xx) drop it.
 */
export async function flushEmrQueue(): Promise<FlushResult> {
  const queue = await readQueue();
  if (queue.length === 0) return { sent: 0, dropped: 0, stillQueued: 0 };

  const remaining: QueuedEmr[] = [];
  let sent = 0;
  let dropped = 0;

  for (const entry of queue) {
    const res = await api.post(`/api/mobile/doctor/sos/${entry.requestId}/emr`, entry.payload);
    if (res.ok) {
      sent++;
    } else if (res.status >= 400 && res.status < 500 && res.status !== 408) {
      // Permanent rejection — drop, but leave a trace in the queue log.
      console.warn(`[emr-outbox] dropped request ${entry.requestId}: ${res.error}`);
      dropped++;
    } else {
      remaining.push(entry);
    }
  }

  await writeQueue(remaining);
  return { sent, dropped, stillQueued: remaining.length };
}
