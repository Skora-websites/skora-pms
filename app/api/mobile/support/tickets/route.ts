import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, inArray, asc, lt } from "drizzle-orm";
import { db } from "@/lib/db";
import { supportTickets, supportTicketMessages, users } from "@/lib/db/schema";
import { requireApiUser } from "@/lib/auth/guard";
import { apiOk, apiError } from "@/app/api/mobile/_helpers";
import { cursorMeta, cursorQuerySchema, decodeCursor } from "@/lib/api/pagination";
import { parseQuery } from "@/lib/api/validate";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

export type SupportTicketMessageItem = {
  id: number;
  supportTicketId: number;
  message: string;
  isAdminReply: boolean | null;
  createdAt: Date | string | null;
  senderName: string | null;
};

export type SupportTicketItem = {
  id: number;
  userId: number;
  subject: string;
  status: "open" | "closed" | null;
  priority: string | null;
  createdAt: Date | string | null;
  updatedAt: Date | string | null;
  messages: SupportTicketMessageItem[];
};

/**
 * GET /api/mobile/support/tickets
 * Lists the caller's support tickets, newest-first — keyset-cursor
 * paginated (`?cursor=` pages older tickets; specs/api-platform
 * pagination). The page size bounds the ticket list AND the messages
 * embedded in it, which previously loaded every ticket and message for the
 * user in one unbounded read. Without `?cursor=` the response is the same
 * full list as before (the legacy shape is preserved for existing clients).
 */
const TICKET_PAGE_SIZE = 20;

export async function GET(request: NextRequest) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;

  const gate = await authorizeFloor(user, "support", "list");
  if (!gate.ok) return denialResponse(gate);

  const { cursor } = parseQuery(request, cursorQuerySchema);
  let cursorId: number | null = null;
  if (cursor) {
    try {
      cursorId = decodeCursor(cursor)!.id;
    } catch {
      return apiError("Invalid cursor.", 400);
    }
  }

  const tickets = await db
    .select()
    .from(supportTickets)
    .where(
      cursorId
        ? and(eq(supportTickets.userId, user.id), lt(supportTickets.id, cursorId))
        : eq(supportTickets.userId, user.id)
    )
    .orderBy(desc(supportTickets.id))
    .limit(TICKET_PAGE_SIZE + 1);

  const hasMore = tickets.length > TICKET_PAGE_SIZE;
  const page = tickets.slice(0, TICKET_PAGE_SIZE);

  if (page.length === 0) {
    return apiOk([]);
  }

  const allMessages = await db
    .select({
      id: supportTicketMessages.id,
      supportTicketId: supportTicketMessages.supportTicketId,
      message: supportTicketMessages.message,
      isAdminReply: supportTicketMessages.isAdminReply,
      createdAt: supportTicketMessages.createdAt,
      senderName: users.name,
    })
    .from(supportTicketMessages)
    .innerJoin(users, eq(users.id, supportTicketMessages.senderId))
    .where(
      inArray(
        supportTicketMessages.supportTicketId,
        page.map((t) => t.id)
      )
    )
    .orderBy(asc(supportTicketMessages.createdAt));

  const byTicket = new Map<number, SupportTicketMessageItem[]>();
  for (const m of allMessages) {
    const list = byTicket.get(m.supportTicketId) ?? [];
    list.push(m);
    byTicket.set(m.supportTicketId, list);
  }

  const result: SupportTicketItem[] = page.map((t) => ({
    id: t.id,
    userId: t.userId,
    subject: t.subject,
    status: t.status,
    priority: t.priority,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    messages: byTicket.get(t.id) ?? [],
  }));

  if (!cursorId && !hasMore) return apiOk(result);
  return NextResponse.json({
    data: result,
    meta: cursorMeta(tickets.length, TICKET_PAGE_SIZE, page[page.length - 1]),
  });
}

/**
 * POST /api/mobile/support/tickets
 * Opens a new customer support ticket.
 * Body: {
 *   subject: string,
 *   message: string,
 *   priority?: "low" | "normal" | "high" | "urgent"
 * }
 */
export async function POST(req: NextRequest) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "support", "create");
  if (!gate.ok) return denialResponse(gate);

  let body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return apiError("Invalid JSON body.", 400);
  }

  const subject = String(body?.subject ?? "").trim();
  const message = String(body?.message ?? "").trim();
  const priorityRaw = String(body?.priority ?? "normal").toLowerCase();
  const priority = ["low", "normal", "high", "urgent"].includes(priorityRaw)
    ? priorityRaw
    : "normal";

  if (!subject || subject.length < 3) {
    return apiError("Subject must be at least 3 characters long.", 400);
  }

  if (!message || message.length < 5) {
    return apiError("Message must be at least 5 characters long.", 400);
  }

  const now = new Date();

  const [insertTicket] = await db.insert(supportTickets).values({
    userId: user.id,
    subject,
    status: "open",
    priority,
    createdAt: now,
    updatedAt: now,
  });

  const ticketId = Number(insertTicket.insertId);

  const [insertMsg] = await db.insert(supportTicketMessages).values({
    supportTicketId: ticketId,
    senderId: user.id,
    message,
    isAdminReply: false,
    createdAt: now,
    updatedAt: now,
  });

  const createdMessage: SupportTicketMessageItem = {
    id: Number(insertMsg.insertId),
    supportTicketId: ticketId,
    message,
    isAdminReply: false,
    createdAt: now,
    senderName: user.name,
  };

  const createdTicket: SupportTicketItem = {
    id: ticketId,
    userId: user.id,
    subject,
    status: "open",
    priority,
    createdAt: now,
    updatedAt: now,
    messages: [createdMessage],
  };

  return apiOk(createdTicket, { status: 201 });
}
