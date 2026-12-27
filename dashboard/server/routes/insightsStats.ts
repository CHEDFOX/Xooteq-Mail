// App insights' numbers: the overview, the pipelines, the models and the costs.
// Anyone with a login may read them. `days` is the window, as one of 1, 7, 30 or 90.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireMember } from "../auth.ts";
import { costsPage } from "../insights/costs.ts";
import { modelsPage } from "../insights/models.ts";
import { overview } from "../insights/overview.ts";
import { pipelinesPage } from "../insights/pipelines.ts";
import { clampDays } from "../insights/source.ts";

const days = (req: FastifyRequest, fallback: number) => clampDays((req.query as { days?: unknown }).days, fallback);

export async function insightStatsRoutes(app: FastifyInstance) {
  app.get("/api/insights/overview", { preHandler: requireMember }, async (req) => overview(days(req, 30)));

  app.get("/api/insights/pipelines", { preHandler: requireMember }, async (req) => pipelinesPage(days(req, 30)));

  app.get("/api/insights/models", { preHandler: requireMember }, async (req) => modelsPage(days(req, 7)));

  // The people who cost most are named only to someone the People pages are open to.
  app.get("/api/insights/costs", { preHandler: requireMember }, async (req) => costsPage(days(req, 30), req.owner!.canPeople));
}
