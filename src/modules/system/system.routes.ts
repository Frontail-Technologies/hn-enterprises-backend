import { Elysia, t } from "elysia";
import { auth } from "@plugins";
import type { AuthTokenPayload } from "@types";
import { errorMessage, ok, statusFromError } from "@utils";
import { systemController } from "./system.controller";
import { getMaintenance, setMaintenance } from "./maintenance.service";
import { getAiUsage, setAiCredit } from "./ai-usage.service";

export const systemRoutes = new Elysia({ prefix: "/system" })
  .get("/health", () => systemController.health())
  .get("/ready", () => systemController.ready())
  // Public: the mobile app checks this on start / resume (also before login).
  .get("/status", async () => {
    const maintenance = await getMaintenance();
    return ok({ maintenance: { enabled: maintenance.enabled, message: maintenance.message } });
  })
  .use(auth)
  .get("/maintenance", async () => ok(await getMaintenance()), { requireRole: ["super_admin", "admin"] })
  .put(
    "/maintenance",
    async ({ body, currentUser, set }) => {
      try {
        const state = await setMaintenance(body, (currentUser as AuthTokenPayload).id);
        return ok(state, state.enabled ? "Maintenance mode is on: the mobile app is blocked" : "Maintenance mode is off");
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to change maintenance mode") };
      }
    },
    {
      body: t.Object({ enabled: t.Boolean(), message: t.Optional(t.String({ maxLength: 300 })) }),
      requireRole: ["super_admin", "admin"],
    },
  )
  // AI meter scan usage + the Anthropic credit estimate (admin dashboard).
  .get(
    "/ai-usage",
    async ({ query, set }) => {
      try {
        const to = query.to ? new Date(query.to) : new Date();
        const from = query.from ? new Date(query.from) : new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);
        if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw new Error("Invalid date range");
        return ok(await getAiUsage({ from, to }));
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to load AI usage") };
      }
    },
    {
      query: t.Object({ from: t.Optional(t.String()), to: t.Optional(t.String()) }),
      requireRole: ["super_admin", "admin"],
    },
  )
  .put(
    "/ai-credit",
    async ({ body, currentUser, set }) => {
      try {
        return ok(await setAiCredit(body, (currentUser as AuthTokenPayload).id), "AI credit balance saved");
      } catch (error) {
        set.status = statusFromError(error);
        return { success: false, message: errorMessage(error, "Unable to save the AI credit balance") };
      }
    },
    {
      body: t.Object({ balanceUsd: t.Number({ minimum: 0, maximum: 100000 }), asOf: t.Optional(t.String()) }),
      requireRole: ["super_admin", "admin"],
    },
  );
