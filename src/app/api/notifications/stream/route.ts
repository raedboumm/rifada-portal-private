import { userFromRequest } from "@/server/auth/session";
import { subscribeUser, type SignalKind } from "@/server/realtime";
import { bellView } from "@/server/services/notifications";

// Live notifications for the signed-in user as Server-Sent Events (D-111): a snapshot on connect,
// then an update after each change to their notifications. Signals travel in memory
// (src/server/realtime.ts); bursts are coalesced, and a heartbeat keeps proxies open.

const HEARTBEAT_MS = 25_000;
const COALESCE_MS = 300;
const MAX_STREAMS_PER_USER = 4;
// In-process, like the rate limiter and the notification bus: a single Node instance is a hard
// requirement (docs/DEPLOYMENT.md §12.5). Several instances would each count streams separately.
const open = new Map<string, number>();

export async function GET(request: Request) {
  const session = await userFromRequest(request);
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (session.user.mustChangePassword) return new Response("Forbidden", { status: 403 });
  const userId = session.user.id;
  // A few tabs per user is normal; beyond that it is a way to pin the single process.
  const live = open.get(userId) ?? 0;
  if (live >= MAX_STREAMS_PER_USER) {
    return new Response("Too Many Requests", { status: 429, headers: { "Retry-After": "30" } });
  }
  open.set(userId, live + 1);
  const encoder = new TextEncoder();

  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let pendingNew = false;

      const send = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          cleanup();
        }
      };
      const push = async (fresh: boolean) => {
        if (closed) return;
        try {
          send("update", { ...(await bellView(userId)), fresh });
        } catch {
          // A failed read is skipped; the next signal or reconnect brings the bell up to date.
        }
      };

      const unsubscribe = subscribeUser(userId, (kind: SignalKind) => {
        if (kind === "new") pendingNew = true;
        if (timer) return;
        timer = setTimeout(() => {
          timer = null;
          const fresh = pendingNew;
          pendingNew = false;
          void push(fresh);
        }, COALESCE_MS);
      });
      const heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          cleanup();
        }
      }, HEARTBEAT_MS);

      cleanup = () => {
        if (closed) return;
        closed = true;
        const left = (open.get(userId) ?? 1) - 1;
        if (left > 0) open.set(userId, left);
        else open.delete(userId);
        unsubscribe();
        clearInterval(heartbeat);
        if (timer) clearTimeout(timer);
        try {
          controller.close();
        } catch {
          // Already closed by the client.
        }
      };
      request.signal.addEventListener("abort", () => cleanup());

      // The browser waits 15 s before reconnecting after a drop, so a failing server is not hammered.
      controller.enqueue(encoder.encode("retry: 15000\n\n"));
      await push(false);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
