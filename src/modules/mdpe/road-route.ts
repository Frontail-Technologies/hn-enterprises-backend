import { ROAD_ROUTER_URL } from "@constants";

/**
 * The road between an HDD shot's entry and exit pits, from an OSRM router (ROAD_ROUTER_URL), for the
 * shot sheet's "Road Layout (Map)" page. Only coordinates go in (never a URL); at most one request a
 * second leaves this server; the answer is passed on as the router gives it (geometry + junctions).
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

export async function roadRoute(entry: RoadPoint, exit: RoadPoint) {
  await turn();
  const base = ROAD_ROUTER_URL.endsWith("/") ? ROAD_ROUTER_URL : `${ROAD_ROUTER_URL}/`;
  const url = `${base}${entry.lng},${entry.lat};${exit.lng},${exit.lat}?overview=full&geometries=geojson&steps=true`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, signal: controller.signal });
    const data = (await response.json().catch(() => ({}))) as { code?: string; routes?: { geometry?: unknown; legs?: unknown }[] };
    if (!response.ok || data.code !== "Ok" || !data.routes?.length) throw new Error("No road found between these two points");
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
