import { Elysia, t } from "elysia";
import { auth } from "@plugins";
import type { AuthTokenPayload } from "@types";
import { errorMessage, ok, statusFromError } from "@utils";
import { parseHddWorkbook } from "./hdd-import";
import { lineBodySchema, shotBodySchema, shotPatchSchema } from "./mdpe.schema";
import { mdpeService } from "./mdpe.service";

const ADMINS: ["super_admin", "admin"] = ["super_admin", "admin"];
const id = t.Object({ id: t.String({ format: "uuid" }) });

async function run<T>(set: { status?: number | string }, fallback: string, work: () => Promise<T>, message?: string) {
  try {
    return ok(await work(), message);
  } catch (error) {
    set.status = statusFromError(error);
    return { success: false, message: errorMessage(error, fallback) };
  }
}

/**
 * MDPE lines (roads / sections of the network) and their HDD shots:
 * /mdpe-lines?projectId      list / create;  /mdpe-lines/:id  get (with shots) / patch / delete
 * /mdpe-lines/:id/shots      add a shot;     /hdd-shots/:id   get / patch / delete
 * /hdd-shots/import          read the client's "HDD DRILL PATH" workbook (nothing is saved)
 */
export const mdpeRoutes = new Elysia()
  .use(auth)
  .group("/mdpe-lines", (app) =>
    app
      .get("/", ({ query, currentUser, set }) => run(set, "Unable to load the MDPE lines", () => mdpeService.listLines(query.projectId, currentUser as AuthTokenPayload)), {
        query: t.Object({ projectId: t.String({ format: "uuid" }) }),
        requireRole: ADMINS,
      })
      .post(
        "/",
        ({ body, currentUser, set }) => run(set, "Unable to add the MDPE line", () => mdpeService.createLine(body.projectId, body, currentUser as AuthTokenPayload), "MDPE line added"),
        { body: t.Intersect([t.Object({ projectId: t.String({ format: "uuid" }) }), lineBodySchema]), requireRole: ADMINS },
      )
      .get("/:id", ({ params, currentUser, set }) => run(set, "Unable to load the MDPE line", () => mdpeService.getLine(params.id, currentUser as AuthTokenPayload)), {
        params: id,
        requireRole: ADMINS,
      })
      .patch("/:id", ({ params, body, currentUser, set }) => run(set, "Unable to save the MDPE line", () => mdpeService.updateLine(params.id, body, currentUser as AuthTokenPayload), "MDPE line saved"), {
        params: id,
        body: t.Partial(lineBodySchema),
        requireRole: ADMINS,
      })
      .delete("/:id", ({ params, currentUser, set }) => run(set, "Unable to delete the MDPE line", () => mdpeService.deleteLine(params.id, currentUser as AuthTokenPayload), "MDPE line deleted"), {
        params: id,
        requireRole: ADMINS,
      })
      .post("/:id/shots", ({ params, body, currentUser, set }) => run(set, "Unable to add the HDD shot", () => mdpeService.createShot(params.id, body, currentUser as AuthTokenPayload), "HDD shot added"), {
        params: id,
        body: shotBodySchema,
        requireRole: ADMINS,
      }),
  )
  .group("/hdd-shots", (app) =>
    app
      .post(
        "/import",
        async ({ body, set }) =>
          run(set, "Unable to read the workbook", async () => {
            const buffer = Buffer.from(await body.file.arrayBuffer());
            const shots = await parseHddWorkbook(buffer);
            if (!shots.length) throw new Error("No rod table (Sl.No / Distance / Angle / Depth) was found in the workbook");
            return shots;
          }),
        { body: t.Object({ file: t.File({ maxSize: "20m" }) }), requireRole: ADMINS },
      )
      .get("/:id", ({ params, currentUser, set }) => run(set, "Unable to load the HDD shot", () => mdpeService.getShot(params.id, currentUser as AuthTokenPayload)), {
        params: id,
        requireRole: ADMINS,
      })
      .patch("/:id", ({ params, body, currentUser, set }) => run(set, "Unable to save the HDD shot", () => mdpeService.updateShot(params.id, body, currentUser as AuthTokenPayload), "HDD shot saved"), {
        params: id,
        body: shotPatchSchema,
        requireRole: ADMINS,
      })
      .delete("/:id", ({ params, currentUser, set }) => run(set, "Unable to delete the HDD shot", () => mdpeService.deleteShot(params.id, currentUser as AuthTokenPayload), "HDD shot deleted"), {
        params: id,
        requireRole: ADMINS,
      }),
  );
