/**
 * Approval of the customer sections a supervisor fills in the mobile app.
 *
 * draft      - being filled; the supervisor can change it
 * submitted  - sent for approval; only an admin can change it now
 * approved   - an admin approved it (and the section is marked done)
 * sent_back  - an admin sent it back with a reason; the supervisor fixes it and submits again
 *
 * The state is kept in each section's JSON as `approvalStatus` (the survey keeps its
 * older capitalised values: "Submitted", "Approved", "Sent Back").
 */

export const REVIEW_SECTIONS = {
  survey: "Survey",
  giMeasurements: "GI Measurements",
  valvesRegulators: "Isolation & Regulators",
  fittingsAccessories: "Fittings & Accessories",
  lmcPipelineWork: "LMC Civil Work",
  mdpeFittings: "MDPE Fittings",
  commissioningConversion: "Meter & Commissioning",
  billingCompletion: "Billing & Remarks",
} as const;

export type ReviewSectionKey = keyof typeof REVIEW_SECTIONS;
export type ReviewState = "draft" | "submitted" | "approved" | "sent_back";

export function isReviewSection(key: string): key is ReviewSectionKey {
  return Object.prototype.hasOwnProperty.call(REVIEW_SECTIONS, key);
}

/** The approval state of a section, from whatever value it holds. */
export function reviewState(section: unknown): ReviewState {
  const raw = (section as { approvalStatus?: unknown } | null | undefined)?.approvalStatus;
  const value = String(raw ?? "").trim().toLowerCase().replace(/\s+/g, "_");
  if (value === "submitted" || value === "in_review") return "submitted";
  if (value === "approved") return "approved";
  if (value === "sent_back" || value === "rejected") return "sent_back";
  return "draft";
}

const SURVEY_VALUES: Record<ReviewState, string> = {
  draft: "Draft",
  submitted: "Submitted",
  approved: "Approved",
  sent_back: "Sent Back",
};

/** The value stored for a state in this section. */
export function reviewValue(key: ReviewSectionKey, state: ReviewState) {
  return key === "survey" ? SURVEY_VALUES[state] : state;
}

/**
 * A supervisor's change to a section: refused while it waits for approval or once it is
 * approved; they may only keep it a draft or submit it. Returns the stamps to add when it
 * is being submitted (who and when, for the admin and for the reply).
 */
export function checkSupervisorSectionChange(
  key: ReviewSectionKey,
  oldSection: unknown,
  incoming: Record<string, unknown>,
  submitter: { id: string; name: string | null },
) {
  const label = REVIEW_SECTIONS[key];
  const current = reviewState(oldSection);
  if (current === "submitted") {
    throw new Error(`${label} is waiting for approval. It can be changed again after an admin approves it or sends it back.`);
  }
  if (current === "approved") {
    throw new Error(`${label} is approved. Ask an admin to send it back if it needs a change.`);
  }
  if (!Object.prototype.hasOwnProperty.call(incoming, "approvalStatus")) return {};
  const next = reviewState(incoming);
  if (next === "approved" || next === "sent_back") {
    throw new Error(`Only admins can approve or send back ${label}`);
  }
  if (next !== "submitted") return { approvalStatus: reviewValue(key, next) };
  return {
    approvalStatus: reviewValue(key, "submitted"),
    submittedAt: new Date().toISOString(),
    submittedById: submitter.id,
    submittedByName: submitter.name,
  };
}

const REVIEW_FIELDS = ["approvalStatus", "approvalComments", "submittedAt", "submittedById", "submittedByName", "reviewedAt", "reviewedByName"];

/** The approval fields as they are now (an admin's edit of the section doesn't change them). */
export function keepReviewFields(oldSection: unknown) {
  const old = (oldSection ?? {}) as Record<string, unknown>;
  return Object.fromEntries(REVIEW_FIELDS.map((field) => [field, old[field] ?? null]));
}

/** SQL (on the customers table): some section is waiting for an admin's approval. */
export const PENDING_SECTION_APPROVAL_SQL = `(${[
  "survey->>'approvalStatus' IN ('Submitted', 'In Review')",
  ...["gi_measurements", "valves_regulators", "fittings_accessories", "lmc_pipeline_work", "mdpe_fittings", "commissioning_conversion", "billing_completion"].map(
    (column) => `${column}->>'approvalStatus' = 'submitted'`,
  ),
].join(" OR ")})`;
