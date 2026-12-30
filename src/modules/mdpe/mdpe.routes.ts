import { Elysia, t } from "elysia";
import { auth } from "@plugins";
import type { AuthTokenPayload } from "@types";
import { errorMessage, ok, statusFromError } from "@utils";
import { parseHddWorkbook } from "./hdd-import";
import { lineBodySchema, shotBodySchema, shotPatchSchema } from "./mdpe.schema";
import { mdpeService } from "./mdpe.service";
import { mapShareToken } from "./map-share";
import { roadRoute } from "./road-route";
import { assertProjectAccess } from "@modules/projects/project-access.service";
import { auditService } from "@services";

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
 * /mdpe-lines/:id/move       move the line to another project
 * /mdpe-lines/:id/shots      add a shot;     /hdd-shots/:id   get / patch / delete
 * /hdd-shots/import          read the client's "HDD DRILL PATH" workbook (nothing is saved)
 */
const latitude = t.Number({ minimum: -90, maximum: 90 });
const longitude = t.Number({ minimum: -180, maximum: 180 });

export const mdpeRoutes = new Elysia()
  .use(auth)
  // The road between an HDD shot's pits (OSRM, one request a second): coordinates only.
  .get(
    "/hdd-road-route",
    ({ query, set }) =>
      run(set, "Unable to get the road", () => {
        // "via": up to 8 "lat,lng" pairs split by ";" (a line's road through the points the user added).
        const via = (query.via ?? "")
          .split(";")
          .filter((pair) => pair.trim())
          .map((pair) => pair.split(",").map(Number))
          .map(([lat, lng]) => ({ lat, lng }));
        if (via.length > 8 || via.some(({ lat, lng }) => !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)) throw new Error("Via points must be up to 8 lat,lng pairs");
        return roadRoute({ lat: query.entryLat, lng: query.entryLng }, { lat: query.exitLat, lng: query.exitLng }, via);
      }),
    {
      query: t.Object({ entryLat: t.Numeric(latitude), entryLng: t.Numeric(longitude), exitLat: t.Numeric(latitude), exitLng: t.Numeric(longitude), via: t.Optional(t.String({ maxLength: 400 })) }),
      requireRole: ADMINS,
    },
  )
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
      // A view-only link to the project's Network Map that anyone can open (see map-share.ts).
      .post(
        "/share-link",
        ({ body, currentUser, request, set }) =>
          run(set, "Unable to make the link", async () => {
            const viewer = currentUser as AuthTokenPayload;
            await assertProjectAccess(viewer, body.projectId);
            const expiresAt = new Date(Date.now() + body.days * 86_400_000);
            const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "";
            const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
            const proto = request.headers.get("x-forwarded-proto") ?? (local ? "http" : "https");
            await auditService.log({ userId: viewer.id, module: "MDPE", action: "Shared Network Map", recordId: body.projectId, description: `View-only Network Map link made, valid for ${body.days} days`, projectId: body.projectId });
            return { url: `${proto}://${host}/share/map/${mapShareToken(body.projectId, expiresAt)}`, expiresAt: expiresAt.toISOString() };
          }),
        { body: t.Object({ projectId: t.String({ format: "uuid" }), days: t.Number({ minimum: 1, maximum: 365 }) }), requireRole: ADMINS },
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
      // Added under the wrong project: the line goes to the right one with its shots and map marks.
      .post("/:id/move", ({ params, body, currentUser, set }) => run(set, "Unable to move the MDPE line", () => mdpeService.moveLine(params.id, body.projectId, currentUser as AuthTokenPayload), "MDPE line moved"), {
        params: id,
        body: t.Object({ projectId: t.String({ format: "uuid" }) }),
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
