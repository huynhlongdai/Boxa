// Toạ độ cho bản đồ đội box (Tổng quan). Khớp phép chiếu của public/fleet-map.svg (Mercator, kinh độ −168…192,
// vĩ độ 74…−47, khung 1000×461 — sinh từ Natural Earth 110m land, chấm 7px). Mã site = mã vùng provider bỏ số cuối
// (fsn1 → fsn), giống core/internal/manager/location.go. Site không biết toạ độ (vd sandbox không công bố vùng) → null.
import type { BoxLocation } from "./types";

export const MAP_W = 1000;
export const MAP_H = 461;
const L0 = -168;
const S = MAP_W / ((360 * Math.PI) / 180);
const YTOP = 1.9622571939843245;

/** [lon, lat] → [x, y] trong khung MAP_W × MAP_H. */
export function project(lon: number, lat: number): [number, number] {
  let l = lon;
  if (l < L0) l += 360;
  const m = Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  return [((l - L0) * Math.PI * S) / 180, (YTOP - m) * S];
}

/** Toạ độ theo mã site (IATA / mã vùng provider). */
const SITE: Record<string, [number, number]> = {
  fsn: [12.37, 50.48], nbg: [11.08, 49.45], nue: [11.08, 49.45], hel: [24.94, 60.17], ash: [-77.49, 39.04], hil: [-122.99, 45.52],
  sin: [103.82, 1.35], sgp: [103.82, 1.35], ams: [4.9, 52.37], fra: [8.68, 50.11], lhr: [-0.12, 51.5], lon: [-0.12, 51.5],
  cdg: [2.35, 48.86], par: [2.35, 48.86], waw: [21.01, 52.23], mad: [-3.7, 40.42], sto: [18.07, 59.33], man: [-2.24, 53.48],
  mil: [9.19, 45.46], vie: [16.37, 48.21], dus: [6.77, 51.23], muc: [11.58, 48.14], ewr: [-74.17, 40.74], nyc: [-74.0, 40.71],
  ord: [-87.63, 41.88], dfw: [-96.8, 32.78], sea: [-122.33, 47.61], lax: [-118.24, 34.05], atl: [-84.39, 33.75], mia: [-80.19, 25.76],
  sjc: [-121.89, 37.34], sfo: [-122.42, 37.77], hnl: [-157.86, 21.31], yto: [-79.38, 43.65], tor: [-79.38, 43.65], mex: [-99.13, 19.43],
  iad: [-77.04, 38.9], sao: [-46.63, -23.55], scl: [-70.67, -33.45], nrt: [139.69, 35.69], tyo: [139.69, 35.69], itm: [135.5, 34.69],
  icn: [126.98, 37.57], syd: [151.21, -33.87], mel: [144.96, -37.81], bom: [72.88, 19.08], del: [77.21, 28.61], blr: [77.59, 12.97],
  hkg: [114.17, 22.32], jnb: [28.05, -26.2], tlv: [34.78, 32.09], phx: [-112.07, 33.45], "us-phx": [-112.07, 33.45],
  "us-west": [-121.89, 37.34], "us-east": [-77.49, 39.04], "us-central": [-96.8, 32.78], eu: [8.68, 50.11], uk: [-0.12, 51.5],
  aus: [151.21, -33.87], jpn: [139.69, 35.69], ind: [72.88, 19.08], us: [-98.5, 39.5],
};

/** Tâm quốc gia (khi không biết site nhưng biết nước). */
const COUNTRY: Record<string, [number, number]> = {
  DE: [10.4, 51.1], FI: [25.7, 61.9], US: [-98.5, 39.5], SG: [103.82, 1.35], NL: [5.3, 52.1], GB: [-1.5, 52.4], FR: [2.2, 46.6],
  PL: [19.1, 52.0], ES: [-3.7, 40.4], SE: [15.0, 60.1], IT: [12.6, 42.8], AT: [14.5, 47.5], CA: [-79.4, 43.7], MX: [-99.1, 19.4],
  BR: [-46.6, -23.5], CL: [-70.7, -33.5], JP: [138.3, 36.2], KR: [127.8, 36.5], AU: [151.2, -33.9], IN: [78.9, 21.0],
  HK: [114.2, 22.3], ZA: [28.0, -26.2], IL: [34.8, 32.1],
};

export function siteKey(loc: Pick<BoxLocation, "site" | "provider">) {
  const pre = `${loc.provider}-`;
  const code = (loc.site.startsWith(pre) ? loc.site.slice(pre.length) : loc.site).toLowerCase().replace(/-+$/, "");
  return code;
}

/** [lon, lat] của một vị trí, hoặc null nếu không biết. */
export function lonLat(loc: Pick<BoxLocation, "site" | "provider" | "country">): [number, number] | null {
  const code = siteKey(loc);
  if (code && code !== loc.provider) {
    if (SITE[code]) return SITE[code];
    const trimmed = code.replace(/[0-9]+$/, "");
    if (SITE[trimmed]) return SITE[trimmed];
    const parts = trimmed.split("-");
    for (let i = parts.length; i > 0; i--) {
      const k = parts.slice(0, i).join("-");
      if (SITE[k]) return SITE[k];
    }
  }
  if (loc.country && COUNTRY[loc.country.toUpperCase()]) return COUNTRY[loc.country.toUpperCase()];
  return null;
}
