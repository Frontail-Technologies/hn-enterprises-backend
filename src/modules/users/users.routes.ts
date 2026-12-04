import { Elysia, t } from "elysia";
import { auth } from "@plugins";
import { bulkDeleteByIdsBodySchema } from "@utils";
import { usersController, usersImportController } from "./users.controller";
import {
  createUserBodySchema,
  resetPasswordBodySchema,
  updateUserBodySchema,
  userListQuerySchema,
} from "./users.schema";

export const usersRoutes = new Elysia({ prefix: "/users" })
  .use(auth)
  .get("/", ({ query, currentUser, set }) => usersController.list({ query, currentUser, set }), {
    query: userListQuerySchema,
    requireRole: ["super_admin", "admin"],
  })
  .post(
    "/bulk/delete",
    ({ body, currentUser, set }) => usersController.bulkDelete({ body, currentUser, set }),
    { body: bulkDeleteByIdsBodySchema, requireRole: ["super_admin", "admin"] },
  )
  .post(
    "/import/preview",
    ({ body, currentUser, set }) => usersImportController.preview({ body: body as any, currentUser, set }),
    {
      body: t.Object({
        file: t.File(),
      }),
      requireRole: ["super_admin", "admin"],
    },
  )
  .post(
    "/import/confirm",
    ({ body, currentUser, set }) => usersImportController.confirm({ body: body as any, currentUser, set }),
    {
      body: t.Object({
        validRows: t.Array(
          t.Object({
            rowNumber: t.Number(),
            name: t.String(),
            username: t.String(),
            email: t.String(),
            mobile: t.String(),
            role: t.String(),
            password: t.String(),
          }),
        ),
      }),
      requireRole: ["super_admin", "admin"],
    },
  )
  .post(
    "/import/validate-row",
    ({ body, currentUser, set }) => usersImportController.validateRow({ body: body as any, currentUser, set }),
    {
      body: t.Object({
        data: t.Object({
          name: t.String(),
          username: t.String(),
          email: t.String(),
          mobile: t.String(),
          role: t.String(),
          password: t.String(),
        }),
      }),
      requireRole: ["super_admin", "admin"],
    },
  )
  .post(
    "/",
    ({ body, currentUser, set }) => usersController.create({ body, currentUser, set }),
    { body: createUserBodySchema, requireRole: ["super_admin", "admin"] },
  )
  .get(
    "/:id",
    ({ params, set }) => usersController.get({ params, set }),
    { params: t.Object({ id: t.String() }), requireRole: ["super_admin", "admin"] },
  )
  .patch(
    "/:id",
    ({ params, body, currentUser, set }) => usersController.update({ params, body, currentUser, set }),
    {
      params: t.Object({ id: t.String() }),
      body: updateUserBodySchema,
      requireRole: ["super_admin", "admin"],
    },
  )
  .post(
    "/:id/reset-password",
    ({ params, body, set }) => usersController.resetPassword({ params, body, set }),
    {
      params: t.Object({ id: t.String() }),
      body: resetPasswordBodySchema,
      requireRole: ["super_admin", "admin"],
    },
  )
  .get(
    "/:id/delete-impact",
    ({ params, set }) => usersController.deleteImpact({ params, set }),
    { params: t.Object({ id: t.String() }), requireRole: ["super_admin", "admin"] },
  )
  .delete(
    "/:id",
    ({ params, currentUser, set }) => usersController.delete({ params, currentUser, set }),
    { params: t.Object({ id: t.String() }), requireRole: ["super_admin", "admin"] },
  );
