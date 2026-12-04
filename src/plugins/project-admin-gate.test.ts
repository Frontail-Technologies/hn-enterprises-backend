import { expect, test } from "bun:test";
import { apiModules } from "@modules";
import { PROJECT_ADMIN_ROUTES, projectAdminRuleKey } from "./project-admin-gate";

const keys = new Set(apiModules.routes.map((route) => projectAdminRuleKey(route.method, route.path)));

test("every project admin rule is a real route", () => {
  expect(Object.keys(PROJECT_ADMIN_ROUTES).filter((key) => !keys.has(key))).toEqual([]);
});

test("company-wide areas stay closed to project admins", () => {
  const closed = /^(GET|POST|PUT|PATCH|DELETE) \/(staff|wages|recycle-bin|audit-logs|announcements|system|master-import)(\/|$)/;
  const companyWide = /^(POST|PUT|PATCH|DELETE) \/(users|masters|plumbers|report-templates)(\/|$)|^(POST|DELETE) \/projects(\/:id)?$|^POST \/projects\/bulk|\/import\//;
  expect(Object.keys(PROJECT_ADMIN_ROUTES).filter((key) => closed.test(key) || companyWide.test(key))).toEqual([]);
});
