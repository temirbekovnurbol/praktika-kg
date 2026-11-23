import type {MapPoint} from './geoapify';

type LatLngInput = MapPoint | [number, number];
type MapEvent = {latlng?: MapPoint};
export interface LeafletMapInstance {
  setView(point: LatLngInput, zoom: number): this;
  getZoom(): number;
  fitBounds(bounds: unknown, options?: Record<string, unknown>): this;
  invalidateSize(): this;
  on(name: string, fn: (event: MapEvent) => void): this;
  remove(): void;
}
export interface LeafletMarker {
  addTo(map: LeafletMapInstance): this;
  setLatLng(point: LatLngInput): this;
  getLatLng(): MapPoint;
  on(name: string, fn: () => void): this;
  remove(): this;
}
export interface LeafletCircle {
  addTo(map: LeafletMapInstance): this;
  setLatLng(point: LatLngInput): this;
  setRadius(radius: number): this;
  getBounds(): unknown;
  remove(): this;
}
export interface LeafletTileLayer {
  addTo(map: LeafletMapInstance): this;
  on(name: string, fn: () => void): this;
  off(): this;
}
export interface LeafletAPI {
  version: string;
  map(container: HTMLElement, options?: Record<string, unknown>): LeafletMapInstance;
  tileLayer(url: string, options?: Record<string, unknown>): LeafletTileLayer;
  marker(point: LatLngInput, options?: Record<string, unknown>): LeafletMarker;
  circle(point: LatLngInput, options?: Record<string, unknown>): LeafletCircle;
  divIcon(options: Record<string, unknown>): unknown;
}
declare global {interface Window {L?: LeafletAPI;}}

let pending: Promise<LeafletAPI> | null = null;
const SCRIPT_ID = 'praktika-leaflet-js';
const STYLE_ID = 'praktika-leaflet-css';
const SCRIPT_URL = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';
const STYLE_URL = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css';
const SCRIPT_HASH = 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=';
const STYLE_HASH = 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=';

// A version-pinned CDN build with SRI avoids changing npm dependencies/lockfiles.
// Script and stylesheet must both load. Rejecting clears the cache for a real retry.
export function loadLeaflet(): Promise<LeafletAPI> {
  if (pending) return pending;
  const attempt = new Promise<LeafletAPI>((resolve, reject) => {
    let scriptReady = window.L?.version === '1.9.4';
    let styleReady = (document.getElementById(STYLE_ID) as HTMLLinkElement | null)?.dataset.loaded === 'true';
    let settled = false;
    const finish = () => {
      if (settled || !scriptReady || !styleReady) return;
      if (!window.L || window.L.version !== '1.9.4') {fail(); return;}
      settled = true;
      clearTimeout(timer);
      resolve(window.L);
    };
    const fail = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      document.getElementById(SCRIPT_ID)?.remove();
      document.getElementById(STYLE_ID)?.remove();
      reject(new Error('Не удалось загрузить Leaflet. Проверьте соединение и доступ к cdn.jsdelivr.net.'));
    };
    const timer = window.setTimeout(fail, 20000);
    if (!styleReady) {
      document.getElementById(STYLE_ID)?.remove();
      const link = document.createElement('link');
      link.id = STYLE_ID;
      link.rel = 'stylesheet';
      link.href = STYLE_URL;
      link.integrity = STYLE_HASH;
      link.crossOrigin = 'anonymous';
      link.onload = () => {link.dataset.loaded = 'true'; styleReady = true; finish();};
      link.onerror = fail;
      document.head.appendChild(link);
    }
    if (!scriptReady) {
      document.getElementById(SCRIPT_ID)?.remove();
      const script = document.createElement('script');
      script.id = SCRIPT_ID;
      script.src = SCRIPT_URL;
      script.integrity = SCRIPT_HASH;
      script.crossOrigin = 'anonymous';
      script.async = true;
      script.onload = () => {scriptReady = true; finish();};
      script.onerror = fail;
      document.head.appendChild(script);
    }
    finish();
  });
  pending = attempt;
  void attempt.catch(() => {if (pending === attempt) pending = null;});
  return attempt;
}
