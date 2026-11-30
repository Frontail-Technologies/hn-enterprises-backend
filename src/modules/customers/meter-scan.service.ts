import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { and, eq, ne, sql } from "drizzle-orm";
import sharp from "sharp";
import { z } from "zod";
import { getDb } from "@db";
import { aiScanLogs, customers, masterValues } from "@db/schema";
import { accessibleProjectIds } from "@modules/projects/project-access.service";
import type { AuthTokenPayload } from "@types";

/**
 * AI meter scan: a photo of a gas meter (and its regulator) -> meter number,
 * counter reading, meter type and regulator number, for the app to show for
 * the supervisor to confirm. Claude Haiku reads it; when it isn't sure of the
 * meter number or reading, Claude Sonnet reads the same photo again.
 */

const FAST_MODEL = "claude-haiku-5-5";
const CAREFUL_MODEL = "claude-sonnet-5-5";
const DAILY_LIMIT = Number(process.env.METER_SCAN_DAILY_LIMIT || 100);
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

const Confidence = z.enum(["high", "medium", "low"]);

export const MeterReadSchema = z.object({
  isGasMeter: z.boolean().describe("true when the photo shows a gas meter or its label"),
  meterNo: z.string().describe('Meter serial number, spaces removed, e.g. "7ELS2539812099". "" when not readable.'),
  meterNoConfidence: Confidence,
  reading: z.string().describe('The black / white counter wheels (whole cubic metres), digits only, leading zeros kept, e.g. "00439". "" when not readable.'),
  readingRed: z.string().describe('The red counter wheels after them (litres), digits only, e.g. "037". "" when the meter has none or they are not readable.'),
  readingConfidence: Confidence,
  meterType: z.string().describe('Meter size, exactly one of the allowed types given, e.g. "G4". "" when not printed or not in the list.'),
  regulatorNo: z.string().describe('Serial number of the gas regulator if one is visible in the photo, spaces removed. "" otherwise.'),
  regulatorNoConfidence: Confidence,
  regulatorPressure: z.string().describe('Outlet pressure printed on the regulator label (Pout / outlet), exactly one of the allowed pressures given, e.g. "21 mbar". "" when no regulator label is visible.'),
  notes: z.string().describe("One short line on anything unclear (glare, blur, a digit between two numbers). \"\" if all clear."),
});
export type MeterRead = z.infer<typeof MeterReadSchema>;

const SYSTEM_PROMPT = `You read photos of domestic / commercial PNG gas meters in India (diaphragm meters such as Honeywell / Elster BK-G4, Itron, Pietro Fiorentini, Raychem) for a field app. A supervisor checks every value you return against the meter, so give your best reading even when it is partly unclear (glare, blur, a photo of a screen) and mark it with a low confidence - return "" only when the value is not in the photo at all. Say what was unclear in notes.

Meter number (serial): the meter's own serial, usually near "S/N", "Sr. No.", "Meter No.", or printed under / beside a barcode or QR code (smart meters often have only that), sometimes in groups ("7 ELS25 3981 2099") - join the groups without spaces. It can mix letters and digits (e.g. "70726D74231108DA"). It is not the year of manufacture, the approval / type-approval code (e.g. "DE-07-MI002-PTB001", "NO-4701BM0443"), a standard (e.g. "EN 1359"), Qmax / Qmin, pressure or the pulse value.

Reading: the counter wheels, in two parts - "reading" = the black (or white-on-black) wheels before the red ones / decimal mark (whole m3), "readingRed" = the red wheels after them. Keep leading zeros. If a wheel is between two digits, use the lower digit and lower the confidence.

Meter type: the size printed on the meter (G1.6, G2.5, G4, G6 ...), returned exactly as written in the allowed list. "BK-G4M" means G4.

Regulator number and pressure: only if a gas regulator with its own label is visible. The pressure is the outlet one (Pout, e.g. "6 bar / 21 mbar" -> 21 mbar), never the inlet.`;

/** USD per million tokens (input, output). Unknown models (a fallback) are priced like Sonnet. */
const RATES: Array<[prefix: string, input: number, output: number]> = [
  ["claude-haiku-5", 0.1, 0.5],
  ["claude-sonnet-5", 2, 10],
  ["claude-opus-5", 4, 20],
];
export function costUsd(model: string, inputTokens: number, outputTokens: number) {
  const [, input, output] = RATES.find(([prefix]) => model.startsWith(prefix)) ?? RATES[1]!;
  return (inputTokens * input + outputTokens * output) / 1_000_000;
}

type CallUsage = { model: string; inputTokens: number; outputTokens: number; costUsd: number };

let client: Anthropic | null = null;
function anthropic() {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error("AI meter scan is not set up on the server yet (ANTHROPIC_API_KEY is missing)");
  }
  client ??= new Anthropic();
  return client;
}

const usage = new Map<string, { day: string; count: number }>();
function takeDailyQuota(userId: string) {
  const day = new Date().toISOString().slice(0, 10);
  const entry = usage.get(userId);
  const count = entry?.day === day ? entry.count : 0;
  if (count >= DAILY_LIMIT) throw new Error(`Daily AI scan limit (${DAILY_LIMIT}) reached - type the values in, or try again tomorrow`);
  usage.set(userId, { day, count: count + 1 });
}

/** Phone photos are 3-12 MB; the model needs ~1500 px. */
export async function toModelImage(file: File) {
  if (!file.type.startsWith("image/")) throw new Error("Meter scan needs a photo (JPG / PNG)");
  if (file.size > MAX_UPLOAD_BYTES) throw new Error("Photo must be under 15 MB");
  const output = await sharp(Buffer.from(await file.arrayBuffer()), { failOn: "none" })
    .rotate()
    .resize({ width: 1568, height: 1568, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();
  return output.toString("base64");
}

/** Values the model must pick from (Masters): meter types and regulator pressures. */
export type ScanLists = { meterTypes: string[]; pressures: string[] };

export async function loadScanLists(): Promise<ScanLists> {
  const rows = await getDb()
    .select({ category: masterValues.category, value: masterValues.value })
    .from(masterValues)
    // Compared as text: works before the regulator_pressures enum value is migrated.
    .where(and(sql`${masterValues.category}::text in ('meter_types', 'regulator_pressures')`, eq(masterValues.status, "active")));
  return {
    meterTypes: rows.filter((row) => row.category === "meter_types").map((row) => row.value),
    pressures: rows.filter((row) => row.category === "regulator_pressures").map((row) => row.value),
  };
}

export async function readWith(
  model: typeof FAST_MODEL | typeof CAREFUL_MODEL,
  image: string,
  lists: ScanLists,
  calls: CallUsage[],
): Promise<MeterRead> {
  const isSonnet = model === CAREFUL_MODEL;
  const response = await anthropic().beta.messages.parse({
    model,
    max_tokens: 4000,
    // Sonnet: if its safety check declines, the API retries on another model.
    ...(isSonnet ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    system: SYSTEM_PROMPT,
    output_config: { effort: "low", format: betaZodOutputFormat(MeterReadSchema) },
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } },
          {
            type: "text",
            text: [
              `Allowed meter types: ${lists.meterTypes.length ? lists.meterTypes.join(", ") : "(none set up - return the size as printed)"}.`,
              `Allowed regulator pressures: ${lists.pressures.length ? lists.pressures.join(", ") : "(none set up - return it as printed)"}.`,
              "Read this meter photo.",
            ].join("\n"),
          },
        ],
      },
    ],
  });

  calls.push({
    model: response.model,
    inputTokens: response.usage.input_tokens,
    outputTokens: response.usage.output_tokens,
    costUsd: costUsd(response.model, response.usage.input_tokens, response.usage.output_tokens),
  });
  console.info("[meter-scan]", {
    model: response.model,
    stop: response.stop_reason,
    inputTokens: response.usage.input_tokens,
    outputTokens: response.usage.output_tokens,
  });
  if (response.parsed_output) {
    const { meterNo, meterNoConfidence, reading, readingConfidence, meterType, notes } = response.parsed_output;
    console.info("[meter-scan] read", { model: response.model, meterNo, meterNoConfidence, reading, readingConfidence, meterType, notes });
  }
  if (response.stop_reason === "refusal") throw new Error("Couldn't read this photo - please type the values in");
  if (!response.parsed_output) throw new Error("Couldn't read this photo - try again with the meter face filling the frame");
  return response.parsed_output;
}

/** The app's reading box: 8 wheels (5 black + 3 red). */
const READING_DIGITS = 8;

/**
 * Clean what the model returned: the reading as the whole counter (black +
 * red wheels, as the app's 8-digit box shows it), no spaces, type only from the list.
 */
export function cleanMeterRead(read: MeterRead, lists: ScanLists) {
  const squash = (value: string) => value.toLowerCase().replace(/\s/g, "");
  const pick = (options: string[], value: string) =>
    options.length ? (options.find((option) => squash(option) === squash(value)) ?? "") : value.trim();
  const code = (value: string) => value.toUpperCase().replace(/[^A-Z0-9/-]/g, "");
  const black = read.reading.replace(/\D/g, "");
  const red = read.readingRed.replace(/\D/g, "");
  // Unreadable red wheels count as 0 litres so the black digits stay in their places.
  const reading = black ? (black + (red || "0".repeat(Math.max(READING_DIGITS - black.length, 0)))).slice(0, READING_DIGITS) : "";
  return {
    isGasMeter: read.isGasMeter,
    meterNo: code(read.meterNo),
    reading,
    meterType: pick(lists.meterTypes, read.meterType),
    regulatorNo: code(read.regulatorNo),
    regulatorPressure: read.regulatorPressure ? pick(lists.pressures, read.regulatorPressure) : "",
    confidence: {
      meterNo: read.meterNo ? read.meterNoConfidence : "low",
      reading: reading ? read.readingConfidence : "low",
      regulatorNo: read.regulatorNo ? read.regulatorNoConfidence : "low",
    },
    notes: read.notes.trim(),
  };
}

/** Sonnet re-reads when Haiku isn't sure of the two values that matter most. */
export function needsCarefulRead(read: MeterRead) {
  return read.isGasMeter && (read.meterNoConfidence !== "high" || read.readingConfidence === "low" || !read.meterNo || !read.reading);
}

/**
 * Is this meter number already on another customer? Customers outside the
 * user's projects are reported only as "on another project" (no name).
 */
async function findMeterOwner(meterNo: string, excludeCustomerId: string | undefined, currentUser: AuthTokenPayload) {
  if (!meterNo) return null;
  const [row] = await getDb()
    .select({ id: customers.id, name: customers.customerName, trBpNumber: customers.trBpNumber, projectId: customers.projectId })
    .from(customers)
    .where(
      and(
        sql`upper(regexp_replace(${customers.commissioningConversion}->>'meterNo', '[^A-Za-z0-9/-]', '', 'g')) = ${meterNo}`,
        excludeCustomerId ? ne(customers.id, excludeCustomerId) : undefined,
      ),
    )
    .limit(1);
  if (!row) return null;
  const projectIds = await accessibleProjectIds(currentUser);
  const visible = projectIds === null || (row.projectId != null && projectIds.includes(row.projectId));
  return visible
    ? { customerId: row.id, name: row.name ?? "", trBpNumber: row.trBpNumber ?? "", otherProject: false }
    : { customerId: null, name: "", trBpNumber: "", otherProject: true };
}

/** Never fails the scan: the log table may not be migrated yet. */
async function logScan(entry: {
  userId: string;
  customerId?: string;
  status: "success" | "failed";
  calls: CallUsage[];
  result?: unknown;
  error?: string;
}) {
  try {
    await getDb().insert(aiScanLogs).values({
      userId: entry.userId,
      customerId: entry.customerId ?? null,
      status: entry.status,
      models: [...new Set(entry.calls.map((call) => call.model))].join(" + "),
      inputTokens: entry.calls.reduce((sum, call) => sum + call.inputTokens, 0),
      outputTokens: entry.calls.reduce((sum, call) => sum + call.outputTokens, 0),
      costUsd: entry.calls.reduce((sum, call) => sum + call.costUsd, 0).toFixed(6),
      result: entry.result ?? null,
      error: entry.error ?? null,
    });
  } catch (error) {
    console.error("[meter-scan] log failed", error);
  }
}

export const meterScanService = {
  async scan(file: File, customerId: string | undefined, currentUser: AuthTokenPayload) {
    anthropic(); // fail fast when not set up, before using up the quota
    takeDailyQuota(currentUser.id);
    const calls: CallUsage[] = [];
    try {
      const [image, lists] = await Promise.all([toModelImage(file), loadScanLists()]);

      let read = await readWith(FAST_MODEL, image, lists, calls);
      if (needsCarefulRead(read)) {
        try {
          read = await readWith(CAREFUL_MODEL, image, lists, calls);
        } catch (error) {
          console.warn("[meter-scan] careful read failed, keeping the fast read", error);
        }
      }

      const result = cleanMeterRead(read, lists);
      if (!result.isGasMeter) throw new Error("This doesn't look like a gas meter - take the photo of the meter face");
      const duplicate = await findMeterOwner(result.meterNo, customerId, currentUser);
      const model = calls.at(-1)?.model ?? FAST_MODEL;
      await logScan({ userId: currentUser.id, customerId, status: "success", calls, result: { ...result, duplicate: Boolean(duplicate) } });
      return { ...result, model, duplicate };
    } catch (error) {
      await logScan({
        userId: currentUser.id,
        customerId,
        status: "failed",
        calls,
        error: error instanceof Error ? error.message.slice(0, 300) : "Unknown error",
      });
      throw error;
    }
  },
};
