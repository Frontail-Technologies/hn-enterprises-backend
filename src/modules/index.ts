import { Elysia } from "elysia";
import { activityRoutes } from "./activity/activity.routes";
import { announcementsRoutes } from "./announcements/announcements.routes";
import { attendanceRoutes } from "./attendance/attendance.routes";
import { auditLogsRoutes } from "./audit-logs/audit-logs.routes";
import { authRoutes } from "./auth/auth.routes";
import { billsRoutes } from "./bills/bills.routes";
import { clientBillingRoutes } from "./client-billing/client-billing.routes";
import { complaintsRoutes } from "./complaints/complaints.routes";
import { customersRoutes } from "./customers/customers.routes";
import { dashboardRoutes } from "./dashboard/dashboard.routes";
import { documentsRoutes } from "./documents/documents.routes";
import { exportsRoutes } from "./exports/exports.routes";
import { locksRoutes } from "./locks/locks.routes";
import { masterImportRoutes } from "./master-import/master-import.routes";
import { mastersRoutes } from "./masters/masters.routes";
import { inventoryRoutes, materialsRoutes } from "./materials/materials.routes";
import { drawingSymbolsRoutes } from "./materials/drawing-symbols.routes";
import { notificationsRoutes, pushTokensRoutes } from "./notifications/notifications.routes";
import { paymentsRoutes } from "./payments/payments.routes";
import { planningRoutes } from "./planning/planning.routes";
import { plumbersRoutes } from "./plumbers/plumbers.routes";
import { projectsRoutes } from "./projects/projects.routes";
import { reportTemplatesRoutes } from "./report-templates/report-templates.routes";
import { reportsRoutes } from "./reports/reports.routes";
import { mdpeRoutes } from "./mdpe/mdpe.routes";
import { recycleBinRoutes } from "./recycle-bin/recycle-bin.routes";
import { staffRoutes } from "./staff/staff.routes";
import { statsRoutes } from "./stats/stats.routes";
import { systemRoutes } from "./system/system.routes";
import { uploadsRoutes } from "./uploads/uploads.routes";
import { usersRoutes } from "./users/users.routes";
import { wagesRoutes } from "./wages/wages.routes";
import { workProgressRoutes } from "./work-progress/work-progress.routes";

export const apiModules = new Elysia()
  .use(systemRoutes)
  .use(authRoutes)
  .use(masterImportRoutes)
  .use(projectsRoutes)
  .use(reportTemplatesRoutes)
  .use(reportsRoutes)
  .use(mdpeRoutes)
  .use(recycleBinRoutes)
  .use(customersRoutes)
  .use(locksRoutes)
  .use(uploadsRoutes)
  .use(usersRoutes)
  .use(attendanceRoutes)
  .use(planningRoutes)
  .use(plumbersRoutes)
  .use(billsRoutes)
  .use(clientBillingRoutes)
  .use(materialsRoutes)
  .use(drawingSymbolsRoutes)
  .use(inventoryRoutes)
  .use(paymentsRoutes)
  .use(wagesRoutes)
  .use(staffRoutes)
  .use(documentsRoutes)
  .use(exportsRoutes)
  .use(auditLogsRoutes)
  .use(mastersRoutes)
  .use(announcementsRoutes)
  .use(notificationsRoutes)
  .use(pushTokensRoutes)
  .use(workProgressRoutes)
  .use(complaintsRoutes)
  .use(statsRoutes)
  .use(dashboardRoutes)
  .use(activityRoutes);
