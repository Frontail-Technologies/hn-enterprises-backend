import { ROAD_ROUTER_URL } from "@constants";

/**
 * The road between an HDD shot's entry and exit pits, from an OSRM router (ROAD_ROUTER_URL), for the
 * shot sheet's "Road Layout (Map)" page. Only coordinates go in (never a URL); at most one request a
 * second leaves this server; the answer is passed on as the router gives it (geometry + junctions).
 * Answers are kept (same pits to the 6th decimal) so reopening a shot doesn't ask the router again.
 */

const USER_AGENT = "HN Enterprises CGD Admin (HDD road layout)";
let nextSlot = 0;

/** Waits its turn: requests to the router are at least one second apart. */
async function turn() {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + 1000;
  if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
}

export type RoadPoint = { lat: number; lng: number };

/** Router answers by pits (newest last), at most 2,000 kept for 30 days. */
const cache = new Map<string, { at: number; answer: unknown }>();
const KEEP_MS = 30 * 86_400_000;
const cacheKey = (stops: RoadPoint[]) => stops.flatMap((stop) => [stop.lat, stop.lng]).map((value) => value.toFixed(6)).join(",");

/** The road from `entry` to `exit`, through the `via` points in order (a line's road can have up to 8). */
export async function roadRoute(entry: RoadPoint, exit: RoadPoint, via: RoadPoint[] = []) {
  const stops = [entry, ...via, exit];
  const key = cacheKey(stops);
  const kept = cache.get(key);
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.answer;
  const answer = await ask(stops);
  cache.delete(key);
  cache.set(key, { at: Date.now(), answer });
  if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  return answer;
}

async function ask(stops: RoadPoint[]) {
  await turn();
  const base = ROAD_ROUTER_URL.endsWith("/") ? ROAD_ROUTER_URL : `${ROAD_ROUTER_URL}/`;
  const url = `${base}${stops.map((stop) => `${stop.lng},${stop.lat}`).join(";")}?overview=full&geometries=geojson&steps=true`;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A plain race as well as the abort: a router that never connects doesn't always end on abort alone.
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(Object.assign(new Error("timeout"), { name: "AbortError" }));
    }, 10_000);
  });
  try {
    const data = await Promise.race([
      late,
      (async () => {
        const response = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, signal: controller.signal });
        const body = (await response.json().catch(() => ({}))) as { code?: string; routes?: { geometry?: unknown; legs?: unknown }[] };
        return response.ok ? body : { code: "Error" };
      })(),
    ]);
    if (data.code !== "Ok" || !data.routes?.length) throw new Error("No road found between these two points");
    const route = data.routes[0];
    return { code: "Ok", routes: [{ geometry: route.geometry, legs: route.legs }] };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw new Error("The road service did not answer in time");
    if (error instanceof Error && /No road found/.test(error.message)) throw error;
    throw new Error("Could not reach the road service");
  } finally {
    clearTimeout(timer);
  }
}
