// App insights, the parts every page stands on: which database is connected
// (anyone signed in may see that; only an owner connects, renames or removes
// it), reading the provider's model list now, and who opened whose pages.
import type { FastifyInstance } from "fastify";
import { requireMember, requireOwner } from "../auth.ts";
import { checkCatalog } from "../insights/catalog.ts";
import { connect, disconnect, savedConnections, sourceOf } from "../insights/source.ts";
import { listViews } from "../insights/views.ts";
import type { PrivateSurface } from "../insights/types.ts";

export async function insightRoutes(app: FastifyInstance) {
  app.get("/api/insights/source", { preHandler: requireMember }, async () => sourceOf());

  // The Users-tab connections already saved, so the same database need not be pasted twice.
  app.get("/api/insights/source/saved", { preHandler: requireOwner }, async () => savedConnections());

  app.put("/api/insights/source", { preHandler: requireOwner }, async (req) => {
    const b = (req.body ?? {}) as { url?: unknown; reuse?: unknown; name?: unknown; show?: unknown };
    const str = (v: unknown) => (typeof v === "string" ? v : undefined);
    return connect({
      url: str(b.url), reuse: str(b.reuse), name: str(b.name),
      show: b.show && typeof b.show === "object" ? b.show as Partial<Record<PrivateSurface, boolean>> : undefined,
    });
  });

  app.delete("/api/insights/source", { preHandler: requireOwner }, async () => {
    disconnect();
    return { ok: true };
  });

  app.post("/api/insights/catalog/refresh", { preHandler: requireMember }, async () => checkCatalog());

  app.get("/api/insights/views", { preHandler: requireOwner }, async (req) =>
    listViews(Number((req.query as { limit?: string }).limit) || 200));
}
