import { useEffect, useState } from 'react';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { request } from '../../platform/network';
import { appleMap } from '../../platform/appleMap';
import { nativeSettings } from '../../platform/settings';
import { useAmapKey } from './AmapKey';
import type { Vehicle } from '../../data/types';

type Point = { lat: number; lon: number };
export type AmapPlace = { name: string; address: string; point: Point & { poiId?: string } };
const locationValue = ({ lat, lon }: Point) => `${lon.toFixed(5)},${lat.toFixed(5)}`;
const service = 'https://restapi.amap.com/v3/';
const regionLifetime = 24 * 60 * 60_000;
const weatherInterval = 30 * 60_000;
const weatherLifetime = 2 * 60 * 60_000;
const addressCache = ['amap', 'address'] as const;
const regionCache = ['amap', 'vehicle-region'] as const;
const regionKey = (revision: number, scope: string) => [...regionCache, revision, scope] as const;
type VehicleRegion = { point: Point; adcode: string; at: number };
type Weather = { weather: string; temperature: number; at: number };
type WeatherResult = { reading?: Weather; cached: boolean };
export const amapVehicleScope = (profile: string, vehicle?: Vehicle) =>
  vehicle ? JSON.stringify([profile, vehicle.id, vehicle.vin]) : '';

export function parseAmapPoint(value: unknown): Point | undefined {
  if (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?$/.test(value)) return undefined;
  const [lon, lat] = value.split(',').map(Number);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || !lat && !lon) return undefined;
  return { lat, lon };
}

export function useAmapAddress(point: Point | null | undefined, enabled = true, vehicleScope = '') {
  const config = useAmapKey();
  return useAddressAt(point, enabled, config, vehicleScope);
}

// Reuse addresses already resolved in the detail view. Browsing a list must
// not send every past trip's start and end coordinates to the map provider.
export function useCachedAddressLookup(enabled: boolean) {
  const client = useQueryClient();
  const { key, revision, appleMaps } = useAmapKey(enabled);
  if (!key && !appleMaps) return;
  return (point: Point) => client.getQueryData<{ address: string }>([...addressCache, revision, appleMaps, locationValue(point)])?.address;
}

export async function clearAmapAddressCache(client: QueryClient) {
  const filters = [addressCache, regionCache].map(queryKey => ({ queryKey }));
  await Promise.all(filters.map(filter => client.cancelQueries(filter)));
  let removed = false;
  for (const filter of filters) {
    if (client.getQueriesData(filter).some(([, data]) => data !== undefined)) removed = true;
    client.removeQueries(filter);
  }
  return removed;
}

function useAddressAt(point: Point | null | undefined, enabled: boolean, { key, revision, appleMaps }: ReturnType<typeof useAmapKey>, vehicleScope = '') {
  const qc = useQueryClient();
  const lat = point?.lat, lon = point?.lon;
  const location = lat != null && lon != null ? locationValue({ lat, lon }) : '';
  const query = useQuery({ queryKey: [...addressCache, revision, appleMaps, location], enabled: enabled && (!!key || appleMaps) && !!location,
    staleTime: 15 * 60_000, gcTime: 30 * 60_000, retry: false, queryFn: async ({ signal }) => {
      if (appleMaps) {
        const { address } = await appleMap.address({ lat: lat!, lon: lon! });
        return { address, city: undefined, adcode: undefined };
      }
      const params = new URLSearchParams({ location, key: key! });
      const reply = await request<{ status: string; regeocode?: { formatted_address?: string; addressComponent?: { citycode?: unknown; adcode?: unknown } } }>(service + 'geocode/regeo?' + params, { signal });
      if (reply.status !== '1') throw new Error('地址解析失败，请检查高德 Key。');
      const address = reply.regeocode?.formatted_address;
      const area = reply.regeocode?.addressComponent;
      const city = [area?.citycode, area?.adcode].find((v): v is string => typeof v === 'string' && !!v.trim());
      const adcode = typeof area?.adcode === 'string' && /^\d{6}$/.test(area.adcode) ? area.adcode : undefined;
      return { address: typeof address === 'string' ? address.trim() : '', city, adcode };
    } });
  const adcode = query.data?.adcode;
  const at = query.dataUpdatedAt;
  useEffect(() => {
    if (!enabled || !key || !vehicleScope || lat == null || lon == null || !adcode || !at) return;
    qc.setQueryDefaults(regionCache, { gcTime: regionLifetime });
    qc.setQueryData<VehicleRegion>(regionKey(revision, vehicleScope), previous =>
      previous && previous.at >= at ? previous : { point: { lat, lon }, adcode, at });
  }, [enabled, key, revision, vehicleScope, lat, lon, adcode, at, qc]);
  return { hasKey: !!key || appleMaps, data: key || appleMaps ? query.data?.address : undefined, city: key ? query.data?.city : undefined, loading: query.isLoading, isError: (!!key || appleMaps) && query.isError };
}

type LiveWeather = { adcode?: unknown; weather?: unknown; temperature?: unknown; reporttime?: unknown };
function parseWeather(row: LiveWeather | undefined, adcode: string): Weather | undefined {
  if (!row || row.adcode !== adcode || typeof row.weather !== 'string' || !row.weather.trim() ||
      typeof row.temperature !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(row.temperature) ||
      typeof row.reporttime !== 'string' || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(row.reporttime)) return;
  const at = Date.parse(row.reporttime.replace(' ', 'T') + '+08:00');
  if (Number.isFinite(at) && at <= Date.now() + 5 * 60_000) return { weather: row.weather.trim(), temperature: Number(row.temperature), at };
}

export function useAmapWeather(point: Point | null, scope: string, parked: boolean) {
  const config = useAmapKey();
  const qc = useQueryClient();
  const [active, setActive] = useState(!document.hidden);
  const [, updateClock] = useState(0);
  useEffect(() => {
    const visible = () => setActive(!document.hidden);
    document.addEventListener('visibilitychange', visible);
    const listener = Capacitor.isNativePlatform() ? App.addListener('appStateChange', event => setActive(event.isActive && !document.hidden)) : undefined;
    return () => {
      document.removeEventListener('visibilitychange', visible);
      void listener?.then(handle => handle.remove()).catch(() => {});
    };
  }, []);
  const now = Date.now();
  const { data: region } = useQuery<VehicleRegion>({ queryKey: regionKey(config.revision, scope), queryFn: skipToken,
    gcTime: regionLifetime });
  const eligible = !!config.key && !!point && !!scope;
  const nearby = eligible && region && now - region.at < regionLifetime && placeDistance(region.point, point) <= 2000 ? region : undefined;
  const locate = eligible && active && parked && !nearby;
  useAddressAt(locate ? point : null, locate, { ...config, appleMaps: false }, scope);
  const adcode = nearby?.adcode;
  const queryKey = ['amap', 'weather', config.revision, active ? adcode : undefined] as const;
  const { data } = useQuery<WeatherResult>({
    queryKey, enabled: active && !!adcode, staleTime: weatherInterval, gcTime: weatherLifetime,
    retry: false, refetchInterval: active && adcode ? weatherInterval : false,
    queryFn: async () => {
      const previous = qc.getQueryData<WeatherResult>(queryKey)?.reading;
      try {
        const params = new URLSearchParams({ key: config.key!, city: adcode!, extensions: 'base' });
        const reply = await request<{ status?: string; lives?: LiveWeather[] }>(service + 'weather/weatherInfo?' + params);
        const reading = reply.status === '1' && Array.isArray(reply.lives) ? parseWeather(reply.lives.find(row => row?.adcode === adcode), adcode!) : undefined;
        if (reading && (!previous || reading.at >= previous.at)) return { reading, cached: false };
      } catch { /* A brief outage can reuse the last valid report for this district. */ }
      // Cache the attempt even on failure so returning to the page cannot use extra quota.
      return { reading: previous, cached: true };
    },
  });
  const expires = data?.reading ? data.reading.at + weatherLifetime : undefined;
  const regionExpires = region ? region.at + regionLifetime : undefined;
  const weatherExpired = expires != null && now >= expires;
  const regionExpired = regionExpires != null && now >= regionExpires;
  useEffect(() => {
    const next = Math.min(!weatherExpired && expires != null ? expires : Infinity,
      !regionExpired && regionExpires != null ? regionExpires : Infinity);
    if (!active || !Number.isFinite(next)) return;
    const timer = setTimeout(() => updateClock(clock => clock + 1), next - Date.now() + 1);
    return () => clearTimeout(timer);
  }, [active, expires, regionExpires, weatherExpired, regionExpired]);
  return adcode && data?.reading && !weatherExpired ? { ...data.reading, cached: data.cached } : undefined;
}

type PlaceResult = { name?: unknown; id?: unknown; location?: unknown; address?: unknown; district?: unknown; cityname?: unknown; adname?: unknown };
function mapPlaces(rows?: PlaceResult[]): AmapPlace[] {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row): AmapPlace[] => {
    const point = parseAmapPoint(row.location);
    if (!point || typeof row.name !== 'string' || !row.name.trim()) return [];
    const address = [row.district ?? row.cityname, row.adname, row.address]
      .filter((part): part is string => typeof part === 'string' && !!part.trim()).join('');
    const name = row.name.trim();
    return [{ name, address: address || name, point: { ...point, poiId: typeof row.id === 'string' && row.id ? row.id : undefined } }];
  }).slice(0, 8);
}

export function useAmapSuggestions(input: string, origin: Point | null, config: ReturnType<typeof useAmapKey>, enabled: boolean, resolveCity: boolean) {
  const { key, revision, appleMaps } = config;
  const { city, loading: locatingCity } = useAddressAt(resolveCity && !appleMaps ? origin : null, enabled, config);
  const keyword = input.trim();
  const [settled, setSettled] = useState(keyword);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(keyword), 240);
    return () => clearTimeout(timer);
  }, [keyword]);
  const location = origin ? locationValue(origin) : '';
  const ready = enabled && (appleMaps ? !!keyword && keyword === settled : !!key && (keyword ? keyword === settled && !locatingCity : !!location));
  const query = useQuery({
    queryKey: ['amap', 'places', revision, keyword ? settled : '', location, keyword ? city ?? '' : ''],
    enabled: ready, retry: false, staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => {
      if (appleMaps) return (await appleMap.search({ keyword: settled, lat: origin?.lat, lon: origin?.lon })).places;
      const params = new URLSearchParams({ key: key!, ...(location ? { location } : {}) });
      if (!keyword) {
        params.set('radius', '3000');
        params.set('sortrule', 'distance');
        params.set('offset', '8');
        const result = await request<{ status: string; pois?: PlaceResult[] }>(service + 'place/around?' + params, { signal });
        if (result.status !== '1') throw new Error('无法读取附近地点');
        return mapPlaces(result.pois);
      }
      params.set('keywords', settled);
      params.set('datatype', 'poi');
      if (city) params.set('city', city);
      const result = await request<{ status: string; tips?: PlaceResult[] }>(service + 'assistant/inputtips?' + params, { signal });
      if (result.status !== '1') throw new Error('无法读取地点建议');
      const tips = mapPlaces(result.tips);
      if (tips.length) return tips;
      // District and category hints can omit coordinates. Offer selectable POIs for that keyword.
      const search = new URLSearchParams({ key: key!, keywords: settled, offset: '8', ...(city ? { city } : {}) });
      const matches = await request<{ status: string; pois?: PlaceResult[] }>(service + 'place/text?' + search, { signal });
      if (matches.status !== '1') throw new Error('无法搜索地点');
      return mapPlaces(matches.pois);
    },
  });
  return { places: ready ? query.data ?? [] : [], failed: ready && query.isError,
    loading: enabled && (appleMaps ? !!keyword : !!key && (!!keyword || !!location)) && (!ready || query.isPending) };
}

export function placeDistance(origin: Point, point: Point) {
  const rad = Math.PI / 180;
  const hav = Math.sin((point.lat - origin.lat) * rad / 2) ** 2 +
    Math.cos(origin.lat * rad) * Math.cos(point.lat * rad) * Math.sin((point.lon - origin.lon) * rad / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, hav)));
}

export async function openWalkingDirections(point: Point, title: string, useApple = false) {
  if (useApple) return appleMap.navigate({ lat: point.lat, lon: point.lon, title, mode: 'walk' });
  const target = { dlat: point.lat.toFixed(6), dlon: point.lon.toFixed(6), dname: title, sourceApplication: 'A10 随行', dev: '0', t: '2' };
  const platform = Capacitor.getPlatform();
  const app = (platform === 'ios' ? 'iosamap://path?' : 'amapuri://route/plan/?') + new URLSearchParams(target);
  const web = 'https://uri.amap.com/navigation?' + new URLSearchParams({ to: `${target.dlon},${target.dlat}`, mode: 'walk', src: 'A10 随行',
    callnative: Capacitor.isNativePlatform() ? '0' : '1' });
  if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('LeapSettings')) {
    await nativeSettings.openAmap({ app, web });
  } else window.open(web, '_blank', 'noopener,noreferrer');
}

/** 驾车前往充电站等目的地；与步行导航共用高德/系统地图选择逻辑。 */
export async function openDrivingDirections(point: Point, title: string, useApple = false) {
  if (useApple) return appleMap.navigate({ lat: point.lat, lon: point.lon, title, mode: 'drive' });
  const target = { dlat: point.lat.toFixed(6), dlon: point.lon.toFixed(6), dname: title, sourceApplication: 'A10 随行', dev: '0', t: '0' };
  const platform = Capacitor.getPlatform();
  const app = (platform === 'ios' ? 'iosamap://path?' : 'amapuri://route/plan/?') + new URLSearchParams(target);
  const web = 'https://uri.amap.com/navigation?' + new URLSearchParams({ to: `${target.dlon},${target.dlat}`, mode: 'car', src: 'A10 随行',
    callnative: Capacitor.isNativePlatform() ? '0' : '1' });
  if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('LeapSettings')) {
    await nativeSettings.openAmap({ app, web });
  } else window.open(web, '_blank', 'noopener,noreferrer');
}

export type ChargingStation = {
  id: string; name: string; address: string; point: Point & { poiId?: string }; distanceM: number;
  /** 运营品牌（从 POI 名称提取，如滴滴充电/理想超充/极氪能源） */
  brand?: string;
  /** 营业时间（高德 biz_ext.open_time），无数据时不填 */
  openTime?: string;
  /** 评分（高德 biz_ext.rating），无数据时不填 */
  rating?: string;
  /** 充电功率等级（从 POI 名称推断，如超充/快充/慢充/换电），无法判断时留空 */
  powerLevel?: string;
};

type NearbyStationRow = PlaceResult & {
  id?: unknown; distance?: unknown;
  biz_ext?: { open_time?: unknown; open_time2?: unknown; rating?: unknown; cost?: unknown };
};

/** 从充电站 POI 名称提取运营品牌，方便识别运营商。 */
function stationBrand(name: string): string {
  const main = name.split(/[（(]/)[0].trim();
  const known = ['滴滴充电', '理想超充', '理想', '极氪能源', '极氪', '特来电', '星星充电', '国家电网', '南方电网',
    '依威能源', '蔚来', '小鹏超充', '特斯拉', '开迈斯', '延长壳牌', '壳牌', '浩瀚能源', '蔚景', '新电途'];
  return known.find(brand => main.includes(brand)) ?? main.slice(0, 10);
}

/** 从充电站名称推断功率等级。高德 POI 不返回 kW 数值，只能从名称中的"超充/快充/慢充/换电"字样判断。 */
function stationPowerLevel(name: string): string | undefined {
  if (/换电/.test(name)) return '换电站';
  if (/超充|极充|超冲|大功率/.test(name)) return '超充';
  if (/快充|直流/.test(name)) return '快充';
  if (/慢充|交流/.test(name)) return '慢充';
  return undefined;
}

/** 以车辆位置为圆心查询附近 5 km 的充电站，按距离排序；未配置高德 Key 且非 Apple 地图时返回空列表。 */
export function useNearbyChargingStations(point: Point | null | undefined, enabled = true) {
  const config = useAmapKey(enabled);
  const { key, revision, appleMaps } = config;
  const lat = point?.lat, lon = point?.lon;
  const location = lat != null && lon != null ? locationValue({ lat, lon }) : '';
  const ready = enabled && !!location && (!!key || appleMaps);
  const query = useQuery<ChargingStation[]>({
    queryKey: ['amap', 'charging-stations', revision, appleMaps ? 'apple' : 'amap', location],
    enabled: ready, retry: false, staleTime: 5 * 60_000, gcTime: 15 * 60_000,
    queryFn: async ({ signal }) => {
      const origin = { lat: lat!, lon: lon! };
      if (appleMaps) {
        const result = await appleMap.search({ keyword: '充电站', lat: origin.lat, lon: origin.lon });
        return result.places.slice(0, 8).map((place, index): ChargingStation => ({
          id: 'apple-station-' + index, name: place.name, address: place.address || place.name,
          point: place.point, distanceM: placeDistance(origin, place.point),
        })).sort((a, b) => a.distanceM - b.distanceM);
      }
      const params = new URLSearchParams({
        key: key!, location, keywords: '充电站', radius: '5000', sortrule: 'distance', offset: '20', page: '1', extensions: 'all',
      });
      const result = await request<{ status?: string; pois?: NearbyStationRow[] }>(service + 'place/around?' + params, { signal });
      if (result.status !== '1') throw new Error('无法查询附近充电站');
      return (result.pois ?? []).flatMap((row, index): ChargingStation[] => {
        const placePoint = parseAmapPoint(row.location);
        if (!placePoint || typeof row.name !== 'string' || !row.name.trim()) return [];
        const distance = typeof row.distance === 'number' || typeof row.distance === 'string' ? Number(row.distance) : Number.NaN;
        const address = [row.district ?? row.cityname, row.adname, row.address]
          .filter((part): part is string => typeof part === 'string' && !!part.trim()).join('');
        const name = row.name.trim();
        const ext = row.biz_ext ?? {};
        const openTime = typeof ext.open_time === 'string' && ext.open_time.trim() ? ext.open_time.trim() : undefined;
        const rating = typeof ext.rating === 'string' && ext.rating.trim() ? ext.rating.trim() : undefined;
        const powerLevel = stationPowerLevel(name);
        return [{
          id: typeof row.id === 'string' && row.id ? row.id : 'station-' + index,
          name, address: address || name, point: placePoint,
          distanceM: Number.isFinite(distance) ? distance : placeDistance(origin, placePoint),
          brand: stationBrand(name), openTime, rating, powerLevel,
        }];
      }).sort((a, b) => a.distanceM - b.distanceM).slice(0, 10);
    },
  });
  return {
    stations: ready ? query.data ?? [] : [],
    hasKey: !!key || appleMaps, appleMaps,
    loading: ready && query.isPending, failed: ready && query.isError,
  };
}
