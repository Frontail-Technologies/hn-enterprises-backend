import { desc, eq, sql } from "drizzle-orm";
import { Elysia, t } from "elysia";
import { getDb } from "@db";
import { drawingSymbols, materials } from "@db/schema";
import { auth } from "@plugins";
import { auditService } from "@services";
import type { AuthTokenPayload } from "@types";
import { errorMessage, ok, statusFromError } from "@utils";

/**
 * Drawing symbols uploaded by admins (Masters -> Isometric symbols). The image is kept as a data
 * URL (an SVG, or a PNG whose background the app removed): small, works in the sheet, the PDF and
 * offline, and the upload optimizer (which turns PNG into JPEG) can't drop its transparency.
 */
const ADMINS: ["super_admin", "admin"] = ["super_admin", "admin"];
const MAX_IMAGE = 400_000;
type SetContext = { status?: number | string };

async function run<T>(set: SetContext, fallback: string, action: () => Promise<T>, message?: string) {
  try {
    return ok(await action(), message);
  } catch (error) {
    set.status = statusFromError(error);
    return { success: false, message: errorMessage(error, fallback) };
  }
}

const body = t.Object({
  name: t.String({ minLength: 1, maxLength: 80 }),
  image: t.String({ minLength: 20, maxLength: MAX_IMAGE }),
  turns: t.Optional(t.Boolean()),
  scale: t.Optional(t.Number({ minimum: 0.5, maximum: 3 })),
  tint: t.Optional(t.Union([t.Literal("asImage"), t.Literal("pipeColour")])),
});

const checkImage = (image: string) => {
  if (!/^data:image\/(svg\+xml|png|jpeg|webp)[;,]/.test(image)) throw new Error("The symbol must be an SVG, PNG, JPG or WEBP image");
};

export const drawingSymbolsRoutes = new Elysia({ prefix: "/drawing-symbols" })
  .use(auth)
  .get("/", ({ set }) => run(set, "Unable to load the symbols", () => getDb().select().from(drawingSymbols).orderBy(desc(drawingSymbols.createdAt))), { requireAuth: true })
  .post(
    "/",
    ({ body, currentUser, set }) =>
      run(set, "Unable to save the symbol", async () => {
        checkImage(body.image);
        const user = currentUser as AuthTokenPayload;
        const [row] = await getDb()
          .insert(drawingSymbols)
          .values({ name: body.name, fileUrl: body.image, turns: body.turns ?? false, scale: String(body.scale ?? 1), tint: body.tint ?? "asImage", createdBy: user.id })
          .returning();
        await auditService.log({ userId: user.id, module: "Inventory", action: "Added Drawing Symbol", recordId: row.id, description: `Added drawing symbol "${row.name}"` });
        return row;
      }, "Symbol saved"),
    { body, requireRole: ADMINS },
  )
  .patch(
    "/:id",
    ({ params, body, set }) =>
      run(set, "Unable to save the symbol", async () => {
        if (body.image) checkImage(body.image);
        const [row] = await getDb()
          .update(drawingSymbols)
          .set({
            ...(body.name ? { name: body.name } : {}),
            ...(body.image ? { fileUrl: body.image } : {}),
            ...(body.turns !== undefined ? { turns: body.turns } : {}),
            ...(body.scale !== undefined ? { scale: String(body.scale) } : {}),
            ...(body.tint ? { tint: body.tint } : {}),
            updatedAt: new Date(),
          })
          .where(eq(drawingSymbols.id, params.id))
          .returning();
        if (!row) throw new Error("Symbol not found");
        return row;
      }, "Symbol saved"),
    { params: t.Object({ id: t.String({ format: "uuid" }) }), body: t.Partial(body), requireRole: ADMINS },
  )
  .delete(
    "/:id",
    ({ params, currentUser, set }) =>
      run(set, "Unable to delete the symbol", async () => {
        const [used] = await getDb()
          .select({ value: sql<number>`count(*)::int` })
          .from(materials)
          .where(sql`${materials.drawing}->>'symbol' = ${`upload:${params.id}`}`);
        if (Number(used?.value ?? 0)) throw new Error(`${used.value} material${used.value === 1 ? " uses" : "s use"} this symbol; give them another symbol first`);
        const [row] = await getDb().delete(drawingSymbols).where(eq(drawingSymbols.id, params.id)).returning();
        if (!row) throw new Error("Symbol not found");
        await auditService.log({ userId: (currentUser as AuthTokenPayload).id, module: "Inventory", action: "Deleted Drawing Symbol", recordId: row.id, description: `Deleted drawing symbol "${row.name}"` });
        return { id: row.id };
      }, "Symbol deleted"),
    { params: t.Object({ id: t.String({ format: "uuid" }) }), requireRole: ADMINS },
  );
