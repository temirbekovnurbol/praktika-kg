export type MapPoint = {lat: number; lng: number};
export type AddressResult = MapPoint & {label: string};

export const MAP_ATTRIBUTION = '<a href="https://www.geoapify.com/" target="_blank" rel="noopener noreferrer">Geoapify</a> | &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>';

export function validPoint(value: unknown): value is MapPoint {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<MapPoint>;
  return typeof p.lat === 'number' && Number.isFinite(p.lat) && Math.abs(p.lat) <= 90 && typeof p.lng === 'number' && Number.isFinite(p.lng) && Math.abs(p.lng) <= 180;
}

export function geoapifyTileUrl(key: string) {
  if (!key.trim()) throw new Error('Не настроен ключ Geoapify.');
  return 'https://' + 'maps.geoapify.com' + '/v1/tile/osm-carto/' + ['{z}', '{x}', '{y}.png'].join('/') + '?apiKey=' + encodeURIComponent(key.trim());
}

export function parseAddresses(payload: unknown): AddressResult[] {
  if (!payload || typeof payload !== 'object' || !Array.isArray((payload as {results?: unknown}).results)) throw new Error('Сервис поиска вернул некорректный ответ.');
  const source = (payload as {results: unknown[]}).results;
  const results: AddressResult[] = [];
  const seen = new Set<string>();
  for (const value of source) {
    if (!value || typeof value !== 'object') continue;
    const row = value as Record<string, unknown>;
    const point = {lat: row.lat, lng: row.lon};
    if (!validPoint(point) || typeof row.formatted !== 'string' || !row.formatted.trim()) continue;
    const label = row.formatted.trim().slice(0, 500);
    const id = point.lat + ',' + point.lng + ',' + label;
    if (seen.has(id)) continue;
    seen.add(id);
    results.push({...point, label});
    if (results.length === 5) break;
  }
  if (source.length && !results.length) throw new Error('Сервис поиска вернул некорректные координаты.');
  return results;
}

// Search only on explicit submission, never on each keystroke. No student GPS is sent.
export async function searchAddresses(query: string, key: string, signal?: AbortSignal): Promise<AddressResult[]> {
  const text = query.trim();
  if (text.length < 3 || text.length > 200) throw new Error('Введите адрес длиной от 3 до 200 символов.');
  if (!key.trim()) throw new Error('Не настроен ключ Geoapify.');
  signal?.throwIfAborted();
  const url = new URL('https://api.geoapify.com/v1/geocode/search');
  url.search = new URLSearchParams({text, apiKey: key.trim(), format: 'json', lang: 'ru', limit: '5', bias: 'countrycode:kg'}).toString();
  const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000);
  let response: Response;
  try {
    response = await fetch(url.toString(), {signal: requestSignal, credentials: 'omit', referrerPolicy: 'strict-origin-when-cross-origin', headers: {Accept: 'application/json'}});
  } catch {
    if (signal?.aborted) throw signal.reason;
    throw new Error(requestSignal.aborted ? 'Поиск адреса занял слишком много времени. Повторите запрос.' : 'Поиск адреса недоступен. Проверьте соединение или выберите точку на карте.');
  }
  if (response.status === 401 || response.status === 403) throw new Error('Geoapify отклонил ключ или ограничения доступа. Проверьте настройки ключа.');
  if (response.status === 429) throw new Error('Достигнут лимит Geoapify. Повторите позже или выберите точку на карте.');
  if (!response.ok) throw new Error('Сервис поиска временно недоступен. Выберите точку на карте или повторите позже.');
  let payload: unknown;
  try {payload = await response.json();} catch {throw new Error('Сервис поиска вернул некорректный ответ.');}
  signal?.throwIfAborted();
  return parseAddresses(payload);
}
