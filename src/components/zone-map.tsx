'use client';
import {useEffect, useRef, useState} from 'react';
import {Button} from './ui/button';
import {errorMessage} from '../lib/api';
import {geoapifyTileUrl, MAP_ATTRIBUTION, searchAddresses, validPoint, type AddressResult, type MapPoint} from '../lib/geoapify';
import {loadLeaflet, type LeafletAPI, type LeafletCircle, type LeafletMapInstance, type LeafletMarker} from '../lib/leaflet-loader';
import styles from './zone-map.module.css';

type Props = {point: MapPoint | null; radius: number; onPoint: (point: MapPoint) => void; onReady: (ready: boolean) => void};

export function GeoapifyMap({point, radius, onPoint, onReady}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMapInstance | null>(null);
  const api = useRef<LeafletAPI | null>(null);
  const marker = useRef<LeafletMarker | null>(null);
  const circle = useRef<LeafletCircle | null>(null);
  const pointCallback = useRef(onPoint);
  const readyCallback = useRef(onReady);
  const latest = useRef({point, radius});
  const searchRequest = useRef<AbortController | null>(null);
  const searchInFlight = useRef(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState('');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AddressResult[]>([]);
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [empty, setEmpty] = useState(false);
  const [reload, setReload] = useState(0);
  const key = process.env.NEXT_PUBLIC_GEOAPIFY_API_KEY?.trim() ?? '';
  pointCallback.current = onPoint;
  readyCallback.current = onReady;
  latest.current = {point, radius};

  function syncOverlay() {
    const current = latest.current;
    if (!map.current || !api.current) return;
    if (!current.point) {
      marker.current?.remove(); circle.current?.remove();
      marker.current = null; circle.current = null;
      return;
    }
    if (!marker.current) {
      const icon = api.current.divIcon({className: styles.marker, html: '<span aria-hidden="true"></span>', iconSize: [26, 26], iconAnchor: [13, 13]});
      marker.current = api.current.marker(current.point, {draggable: true, icon, keyboard: true, title: 'Центр места практики: перетащите маркер'}).addTo(map.current);
      marker.current.on('dragend', () => {
        const p = marker.current?.getLatLng();
        if (validPoint(p)) pointCallback.current({lat: p.lat, lng: p.lng});
      });
    } else marker.current.setLatLng(current.point);
    if (!circle.current) circle.current = api.current.circle(current.point, {radius: current.radius, color: '#0875ee', weight: 2, fillColor: '#0875ee', fillOpacity: 0.15, interactive: false}).addTo(map.current);
    else circle.current.setLatLng(current.point).setRadius(current.radius);
  }

  useEffect(() => {
    let alive = true;
    let resizeObserver: ResizeObserver | undefined;
    let tileTimeout: ReturnType<typeof setTimeout> | undefined;
    let tileLoaded = false;
    const notifyReady = (ready: boolean) => {
      if (!alive) return;
      setMapReady(ready);
      readyCallback.current(ready);
    };
    notifyReady(false);
    setMapError('');
    if (!key) {
      setMapError('Карта не подключена. Добавьте NEXT_PUBLIC_GEOAPIFY_API_KEY в .env.local и перезапустите сайт. Сохранённая зона не изменена.');
      return () => {alive = false; readyCallback.current(false);};
    }
    loadLeaflet().then(L => {
      if (!alive || !container.current) return;
      api.current = L;
      const current = latest.current;
      const center = current.point ?? {lat: 42.8746, lng: 74.5698};
      map.current = L.map(container.current, {scrollWheelZoom: false, attributionControl: true}).setView(center, current.point ? 16 : 6);
      const tiles = L.tileLayer(geoapifyTileUrl(key), {minZoom: 3, maxZoom: 19, attribution: MAP_ATTRIBUTION, crossOrigin: 'anonymous', referrerPolicy: 'strict-origin-when-cross-origin', updateWhenIdle: true, keepBuffer: 1});
      tiles.on('tileload', () => {
        if (!alive) return;
        tileLoaded = true;
        clearTimeout(tileTimeout);
        setMapError('');
        notifyReady(true);
      });
      tiles.on('tileerror', () => {
        if (!alive) return;
        if (!tileLoaded) notifyReady(false);
        setMapError('Часть карты не загрузилась. Проверьте соединение, ключ Geoapify и его квоту. Сохранённая зона не изменена.');
      });
      tiles.addTo(map.current);
      tileTimeout = setTimeout(() => {
        if (alive && !tileLoaded) {notifyReady(false); setMapError('Карта не загрузилась. Проверьте ключ Geoapify, ограничения доступа и подключение к интернету.');}
      }, 20000);
      map.current.on('click', event => {
        if (!validPoint(event.latlng)) return;
        const p = {lat: event.latlng.lat, lng: event.latlng.lng};
        pointCallback.current(p);
        setResults([]);
        if (map.current && map.current.getZoom() < 14) map.current.setView(p, 16);
      });
      syncOverlay();
      if (circle.current) map.current.fitBounds(circle.current.getBounds(), {padding: [24, 24], maxZoom: 17, animate: false});
      resizeObserver = new ResizeObserver(() => map.current?.invalidateSize());
      resizeObserver.observe(container.current);
      map.current.invalidateSize();
    }).catch(() => {
      if (alive) {notifyReady(false); setMapError('Не удалось загрузить карту. Проверьте доступ к cdn.jsdelivr.net и повторите загрузку.');}
    });
    return () => {
      alive = false;
      clearTimeout(tileTimeout);
      resizeObserver?.disconnect();
      searchRequest.current?.abort();
      searchRequest.current = null;
      searchInFlight.current = false;
      map.current?.remove();
      map.current = null; api.current = null; marker.current = null; circle.current = null;
      readyCallback.current(false);
    };
    // Lifecycle belongs to a map instance. Point/radius are synchronized separately.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, reload]);

  useEffect(() => {syncOverlay();}, [point, radius]);

  async function find() {
    if (!key || !mapReady || searchInFlight.current || query.trim().length < 3) return;
    searchInFlight.current = true;
    const controller = new AbortController();
    searchRequest.current?.abort();
    searchRequest.current = controller;
    setSearchBusy(true); setSearchError(''); setResults([]); setEmpty(false);
    try {
      const found = await searchAddresses(query, key, controller.signal);
      if (controller.signal.aborted || searchRequest.current !== controller) return;
      setResults(found); setEmpty(found.length === 0);
    } catch (error) {
      if (!controller.signal.aborted && searchRequest.current === controller) setSearchError(errorMessage(error));
    } finally {
      if (searchRequest.current === controller) {searchInFlight.current = false; setSearchBusy(false);}
    }
  }

  function choose(result: AddressResult) {
    pointCallback.current({lat: result.lat, lng: result.lng});
    map.current?.setView(result, 16);
    setResults([]); setEmpty(false);
  }

  return <>
    <div className={styles.searchRow}>
      <label className={styles.searchLabel}>Адрес места практики
        <input aria-label="Адрес места практики" placeholder="Например: Бишкек, проспект Чуй" value={query} maxLength={200} disabled={!mapReady || searchBusy}
          onChange={event => {setQuery(event.target.value); setResults([]); setEmpty(false); setSearchError('');}}
          onKeyDown={event => {if (event.key === 'Enter') {event.preventDefault(); void find();}}}/>
      </label>
      <Button variant="secondary" disabled={!mapReady || searchBusy || query.trim().length < 3} onClick={() => void find()}>{searchBusy ? 'Ищем…' : 'Найти адрес'}</Button>
    </div>
    {results.length > 0 && <div className={styles.results} aria-label="Результаты поиска адреса"><p>Выберите подходящий адрес:</p><ul>{results.map((result, index) => <li key={index}><button type="button" onClick={() => choose(result)}>{result.label}</button></li>)}</ul></div>}
    {empty && <p className="small-note" role="status">Адрес не найден. Уточните его или выберите точку на карте.</p>}
    {searchError && <p className="auth-error" role="alert">{searchError}</p>}
    <div ref={container} className={'google-map ' + styles.map} role="region" aria-label="Карта места практики"/>
    {mapError && <div className={'auth-error ' + styles.error} role="alert"><p>{mapError}</p><Button variant="secondary" onClick={() => {setSearchBusy(false); setResults([]); setReload(value => value + 1);}}>Повторить загрузку карты</Button></div>}
    {!mapReady && !mapError && <p className="small-note" role="status">Загружаем карту…</p>}
    <p className={'small-note ' + styles.note}>{point ? `Выбранный центр: ${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}. Радиус: ${radius} м.` : 'Центр ещё не выбран. Нажмите на карту или найдите адрес.'} Изменения применятся только после сохранения зоны.</p>
    <p className={'small-note ' + styles.note}>Поиск выполняется только по кнопке «Найти адрес». Адрес запроса и загрузка карты обрабатываются Geoapify. Проверьте положение точки: точность адресов может различаться.</p>
  </>;
}
