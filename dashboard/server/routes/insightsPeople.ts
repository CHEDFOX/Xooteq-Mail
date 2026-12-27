// App insights' People pages: everyone who uses the app, one person, and their
// timeline. Open to an owner, and to a team member an owner let in. Each
// opening of a person's page or timeline is written down (insights/views.ts),
// and so is every answer that carries words the app calls private.
import type { FastifyInstance } from "fastify";
import { requirePeople } from "../auth.ts";
import { labelOf, peoplePage } from "../insights/people.ts";
import { personPage } from "../insights/person.ts";
import { kindsOf } from "../insights/surfaces.ts";
import { timelineOf } from "../insights/timeline.ts";
import { noteView } from "../insights/views.ts";

type Query = Record<string, string | undefined>;

/** Is this one of the surfaces the app tells people only they can see. */
const isPrivate = (surface: string): boolean => kindsOf(surface).some((k) => k.visibility === "private");

export async function insightPeopleRoutes(app: FastifyInstance) {
  app.get("/api/insights/people", { preHandler: requirePeople }, async (req) => {
    const q = req.query as Query;
    return peoplePage({ q: q.q, sort: q.sort, filter: q.filter, page: q.page });
  });

  app.get("/api/insights/people/:id", { preHandler: requirePeople }, async (req) => {
    const { id } = req.params as { id: string };
    const page = await personPage(id);
    noteView(req.owner!, page.person.id, labelOf(page.person), "profile");
    return page;
  });

  app.get("/api/insights/people/:id/timeline", { preHandler: requirePeople }, async (req) => {
    const { id } = req.params as { id: string };
    const q = req.query as Query;
    const { label, timeline } = await timelineOf(id, { before: q.before, surface: q.surface, q: q.q });
    const person = id.toLowerCase();
    noteView(req.owner!, person, label, "timeline");
    if (timeline.items.some((i) => isPrivate(i.surface))) noteView(req.owner!, person, label, "private");
    return timeline;
  });
}
