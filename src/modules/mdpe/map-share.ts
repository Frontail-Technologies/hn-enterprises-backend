import { createHmac, timingSafeEqual } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { Elysia } from "elysia";
import { getDb } from "@db";
import { hddShots, mdpeLines, projectMarkers, projects } from "@db/schema";
import { JWT_ACCESS_SECRET } from "@constants";

/**
 * A view-only link to a project's Network Map that anyone can open (no login): the lines in their
 * size colours (their route, else the path through their HDD shots' pits) and the map marks, on a
 * street map. The link carries the project and an expiry, signed with the server's secret, so it
 * can't be changed to show another project; it stops working when it expires.
 */
const KEY = `${JWT_ACCESS_SECRET}:network-map-share`;
const b64 = (value: Buffer | string) => Buffer.from(value).toString("base64url");
const sign = (payload: string) => b64(createHmac("sha256", KEY).update(payload).digest());

export function mapShareToken(projectId: string, expiresAt: Date) {
  const payload = b64(JSON.stringify({ p: projectId, e: Math.floor(expiresAt.getTime() / 1000) }));
  return `${payload}.${sign(payload)}`;
}

function readToken(token: string): { projectId: string; expiresAt: Date } | null {
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const { p, e } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { p: string; e: number };
    if (typeof p !== "string" || typeof e !== "number" || e * 1000 < Date.now()) return null;
    return { projectId: p, expiresAt: new Date(e * 1000) };
  } catch {
    return null;
  }
}

const gps = (lat: unknown, lng: unknown): [number, number] | null => {
  const a = Number(lat);
  const b = Number(lng);
  return lat != null && lng != null && Number.isFinite(a) && Number.isFinite(b) && (a !== 0 || b !== 0) ? [a, b] : null;
};

/** What the shared page shows: nothing beyond the map (no customers, rates or people). */
async function shareData(projectId: string) {
  const db = getDb();
  const [project] = await db.select({ name: projects.name, client: projects.client, city: projects.city }).from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project) return null;
  const lines = await db.select({ id: mdpeLines.id, name: mdpeLines.name, area: mdpeLines.area, pipeSize: mdpeLines.pipeSize, graph: mdpeLines.graph }).from(mdpeLines).where(eq(mdpeLines.projectId, projectId)).orderBy(asc(mdpeLines.name));
  const shots = await db.select({ lineId: hddShots.lineId, shotNo: hddShots.shotNo, entryLat: hddShots.entryLat, entryLng: hddShots.entryLng, exitLat: hddShots.exitLat, exitLng: hddShots.exitLng }).from(hddShots).where(eq(hddShots.projectId, projectId));
  const marks = await db
    .select({ kind: projectMarkers.kind, size: projectMarkers.size, lineId: projectMarkers.lineId, date: projectMarkers.date, location: projectMarkers.location, latitude: projectMarkers.latitude, longitude: projectMarkers.longitude, remarks: projectMarkers.remarks })
    .from(projectMarkers)
    .where(eq(projectMarkers.projectId, projectId));
  return {
    project,
    lines: lines.map((line) => {
      const route = (line.graph as { route?: { points?: [number, number][] } } | null)?.route?.points ?? [];
      const pits = shots
        .filter((shot) => shot.lineId === line.id)
        .sort((a, b) => a.shotNo.localeCompare(b.shotNo, undefined, { numeric: true }))
        .flatMap((shot) => [gps(shot.entryLat, shot.entryLng), gps(shot.exitLat, shot.exitLng)])
        .filter((point): point is [number, number] => Boolean(point));
      return { id: line.id, name: line.name, area: line.area ?? "", size: line.pipeSize ?? "", points: route.length > 1 ? route : pits };
    }),
    marks: marks
      .map((mark) => ({ ...mark, point: gps(mark.latitude, mark.longitude) }))
      .filter((mark) => mark.point)
      .map((mark) => ({ kind: mark.kind, size: mark.size ?? "", lineId: mark.lineId, date: mark.date ? String(mark.date).slice(0, 10) : "", location: mark.location ?? "", note: mark.kind === "note" || mark.kind === "marker" ? (mark.remarks ?? "") : "", point: mark.point })),
  };
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

function page(data: NonNullable<Awaited<ReturnType<typeof shareData>>>, expiresAt: Date) {
  const title = `${data.project.name} · MDPE Network Map`;
  // JSON inside <script>: "<" escaped so text can't close the tag.
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" crossorigin="">
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" crossorigin=""></script>
<style>
*{box-sizing:border-box}html,body{margin:0;height:100%;font-family:Inter,Segoe UI,Arial,sans-serif;color:#111827}
#app{display:grid;grid-template-columns:300px 1fr;height:100%}#map{height:100%}
aside{overflow-y:auto;border-right:1px solid #e5e7eb;background:#fff}
header{padding:14px 14px 10px;border-bottom:1px solid #e5e7eb}h1{font-size:15px;margin:0 0 3px}
.sub{font-size:12px;color:#6b7280}.badge{display:inline-block;margin-top:6px;font-size:11px;background:#fff7ed;color:#c2410c;border-radius:6px;padding:2px 7px}
.legend{padding:8px 14px;font-size:12px;display:flex;flex-wrap:wrap;gap:4px 12px;border-bottom:1px solid #e5e7eb}
.sw{display:inline-block;width:16px;height:5px;border-radius:3px;vertical-align:middle;margin-right:5px}
.group{border-bottom:1px solid #f1f5f9;padding:4px 0}.gh{font-weight:700;font-size:13px;padding:6px 14px}
.row{display:flex;align-items:center;gap:8px;padding:5px 14px 5px 24px;font-size:13px;cursor:pointer}.row:hover{background:#f8fafc}
.row .n{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.row .m{font-size:11px;color:#6b7280}
.mark{padding-left:40px}.ic{width:18px;height:18px;flex:none}
@media (max-width:720px){#app{grid-template-columns:1fr;grid-template-rows:auto 1fr}aside{max-height:38vh;border-right:0;border-bottom:1px solid #e5e7eb}}
</style></head><body><div id="app"><aside><header><h1>${escapeHtml(data.project.name)}</h1>
<div class="sub">${escapeHtml([data.project.client, data.project.city].filter(Boolean).join(" · "))}</div>
<span class="badge">View only · link valid till ${expiresAt.toISOString().slice(0, 10).split("-").reverse().join(".")}</span></header>
<div class="legend" id="legend"></div><div id="list"></div></aside><div id="map"></div></div>
<script>
const DATA=${json};
const COLOURS={"20":"#f79646","32":"#7b2cbf","63":"#16a34a","90":"#1d4ed8","125":"#dc2626"};
const colour=(s)=>COLOURS[String(s||"").replace(/\\D/g,"")]||"#64748b";
const esc=(v)=>String(v??"").replace(/[&<>"']/g,(c)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const R=6371008.8,rad=(d)=>d*Math.PI/180;
const dist=(a,b)=>{const x=rad(b[1]-a[1])*Math.cos(rad((a[0]+b[0])/2)),y=rad(b[0]-a[0]);return Math.sqrt(x*x+y*y)*R};
const len=(p)=>p.reduce((s,q,i)=>i?s+dist(p[i-1],q):0,0);
function icon(kind,size){
  let svg;
  if(kind==="valve")svg='<circle cx="13" cy="13" r="10" fill="#dc2626" stroke="#fff" stroke-width="2"/><path d="M9 9 L17 17 M17 9 L9 17" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>';
  else if(kind==="note"||kind==="marker")svg='<path d="M13 25 C13 25 4 15.5 4 10 a9 9 0 0 1 18 0 c0 5.5 -9 15 -9 15z" fill="#dc2626" stroke="#fff" stroke-width="1.5"/><circle cx="13" cy="10" r="3.4" fill="#fff"/>';
  else if(kind==="chamber600"||kind==="chamber1000"){const big=kind==="chamber1000",o=big?2.5:5.5,w=big?21:15,st=w/3;svg='<rect x="'+o+'" y="'+o+'" width="'+w+'" height="'+w+'" rx="2" fill="#4b5563" stroke="#fff" stroke-width="2"/>'+[1,2].map(i=>'<path d="M'+(o+st*i)+' '+(o+2)+' V'+(o+w-2)+' M'+(o+2)+' '+(o+st*i)+' H'+(o+w-2)+'" stroke="#9ca3af" stroke-width="1.1"/>').join("")+'<rect x="'+(o+1.6)+'" y="'+(o+1.6)+'" width="'+(w-3.2)+'" height="'+(w-3.2)+'" rx="1" fill="none" stroke="#facc15" stroke-width="1.3"/>';}
  else if(kind==="routeMarker")svg='<path d="M8.5 9 H17.5 L18.5 23 H7.5 Z" fill="#9ca3af" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/><path d="M8 3.5 H18 L17.5 10 H8.5 Z" fill="#facc15" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/><path d="M10 6.8 H16" stroke="#dc2626" stroke-width="2"/>';
  else svg='<rect x="11.8" y="9" width="2.4" height="15" fill="#1f2937"/><rect x="4" y="2.5" width="18" height="10" rx="1.5" fill="#facc15" stroke="#fff" stroke-width="1.5"/><rect x="5.2" y="6.2" width="15.6" height="2.8" fill="#dc2626"/>';
  return '<svg viewBox="0 0 26 26" width="100%" height="100%">'+svg+'</svg>';
}
const LABEL={valve:"ball valve",note:"Note",marker:"Note",chamber600:"Valve chamber 600×600",chamber1000:"Valve chamber 1000×1000",routeMarker:"Route marker",poleMarker:"Pole marker"};
const markName=(m)=>m.kind==="valve"?(m.size?m.size+"mm ":"")+"ball valve":(m.note&&(m.kind==="note"||m.kind==="marker")?m.note:LABEL[m.kind]||m.kind);
const date=(d)=>d?d.split("-").reverse().join("."):"";
const map=L.map("map",{zoomControl:true});
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(map);
const all=[];const layers={};
for(const line of DATA.lines){if(line.points.length<2)continue;const pl=L.polyline(line.points,{color:colour(line.size),weight:5,opacity:.95}).addTo(map);
  pl.bindPopup("<b>"+esc(line.name)+"</b><br>"+esc([line.size?line.size+" mm":"",Math.round(len(line.points))+" m",line.area].filter(Boolean).join(" · ")));layers[line.id]=pl;all.push(...line.points);}
const markLayers=[];
for(const m of DATA.marks){const big=32;const anchor=(m.kind==="note"||m.kind==="marker")?[big/2,big*25/26]:m.kind==="routeMarker"?[big/2,big*23/26]:m.kind==="poleMarker"?[big/2,big*24/26]:[big/2,big/2];
  const mk=L.marker(m.point,{icon:L.divIcon({className:"",html:'<div style="width:'+big+'px;height:'+big+'px">'+icon(m.kind,m.size)+'</div>',iconSize:[big,big],iconAnchor:anchor})}).addTo(map);
  mk.bindPopup("<b>"+esc(markName(m))+"</b><br>"+esc([m.location,date(m.date)].filter(Boolean).join(" · ")));markLayers.push([m,mk]);all.push(m.point);}
if(all.length)map.fitBounds(L.latLngBounds(all).pad(.08));else map.setView([26.14,91.79],13);
const sizes=[...new Set(DATA.lines.map(l=>String(l.size||"").replace(/\\D/g,"")).filter(Boolean))].sort((a,b)=>a-b);
document.getElementById("legend").innerHTML=sizes.map(s=>'<span><span class="sw" style="background:'+colour(s)+'"></span>'+s+' MM</span>').join("")||'<span class="sub">No lines yet</span>';
const groups={};for(const line of DATA.lines){(groups[line.area||"Other lines"]??=[]).push(line);}
const lineArea=(m)=>{const l=DATA.lines.find(x=>x.id===m.lineId);return l?(l.area||"Other lines"):null};
const html=[];
for(const [area,lines] of Object.entries(groups).sort(([a],[b])=>a.localeCompare(b))){
  html.push('<div class="group"><div class="gh">'+esc(area)+'</div>');
  for(const line of lines){const m=line.points.length>1?Math.round(len(line.points))+" m":"no route";
    html.push('<div class="row" data-line="'+esc(line.id)+'"><span class="sw" style="background:'+colour(line.size)+'"></span><span class="n">'+esc(line.name)+'</span><span class="m">'+m+'</span></div>');
    markLayers.forEach(([mk],i)=>{if(mk.lineId===line.id)html.push('<div class="row mark" data-mark="'+i+'"><span class="ic">'+icon(mk.kind,mk.size)+'</span><span class="n">'+esc(markName(mk))+'</span><span class="m">'+esc(date(mk.date))+'</span></div>')});}
  markLayers.forEach(([mk],i)=>{if(!lineArea(mk)&&area===(Object.keys(groups).sort()[0]))html.push('<div class="row" data-mark="'+i+'"><span class="ic">'+icon(mk.kind,mk.size)+'</span><span class="n">'+esc(markName(mk))+'</span><span class="m">'+esc(date(mk.date))+'</span></div>')});
  html.push('</div>');}
document.getElementById("list").innerHTML=html.join("");
document.getElementById("list").addEventListener("click",(e)=>{const row=e.target.closest(".row");if(!row)return;
  if(row.dataset.line){const pl=layers[row.dataset.line];if(pl){map.fitBounds(pl.getBounds().pad(.2));pl.openPopup();}}
  else{const [,mk]=markLayers[Number(row.dataset.mark)];map.setView(mk.getLatLng(),18);mk.openPopup();}});
</script></body></html>`;
}

const expired = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Link expired</title></head>
<body style="font-family:Segoe UI,Arial,sans-serif;display:grid;place-items:center;height:100vh;margin:0;color:#374151"><div style="text-align:center"><h2>This map link has expired or is not valid</h2><p>Ask for a new link.</p></div></body></html>`;

/** Public: GET /share/map/:token, the view-only Network Map page. */
export const mapShareStaticRoutes = new Elysia().get("/share/map/:token", async ({ params, set }) => {
  set.headers["Content-Type"] = "text/html; charset=utf-8";
  set.headers["Cache-Control"] = "no-store";
  set.headers["X-Robots-Tag"] = "noindex, nofollow";
  const token = readToken(params.token);
  const data = token ? await shareData(token.projectId) : null;
  if (!token || !data) {
    set.status = 404;
    return expired;
  }
  return page(data, token.expiresAt);
});
