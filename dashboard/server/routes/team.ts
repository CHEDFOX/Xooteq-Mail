// The team: who has a login to this dashboard, and what each may open. Owners only.
import type { FastifyInstance } from "fastify";
import { requireOwner } from "../auth.ts";
import { addMember, changeMember, listMembers, removeMember } from "../team.ts";

type Body = { email?: unknown; name?: unknown; password?: unknown; role?: unknown; canPeople?: unknown };

export async function teamRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireOwner);

  app.get("/api/team", async () => listMembers());

  app.post("/api/team", async (req) => addMember((req.body ?? {}) as Body));

  app.patch("/api/team/:id", async (req, reply) => {
    const out = changeMember(Number((req.params as { id: string }).id), (req.body ?? {}) as Body);
    return out ?? reply.code(404).send({ error: "No such member." });
  });

  app.delete("/api/team/:id", async (req, reply) => {
    if (!removeMember(Number((req.params as { id: string }).id), req.owner!.id)) return reply.code(404).send({ error: "No such member." });
    return { ok: true };
  });
}
