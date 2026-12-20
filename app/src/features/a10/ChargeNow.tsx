import { useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { SettingsPage } from '../settings/SettingsPage';
import { useModelContext } from '../context';
import { useCommands } from '../vehicle/commands';
import {
  amapVehicleScope, openDrivingDirections, placeDistance, useNearbyChargingStations,
} from '../vehicle/amapServices';
import type { ChargingStation } from '../vehicle/amapServices';
import { mapPoint } from '../vehicle/mapPoint';
import { usePreheatSchedules } from '../vehicle/chargeSchedules';
import type { PreheatSchedule } from '../../data/cloud/preheat';
import { ChildPageLink } from '../../ui/pageNavigation';
import { Icon } from '../../ui/Icon';
import { stamp } from '../../ui/components';
import './a10.css';

/** 电池温度低于该值且未加热时，提示用户充电前先预热。 */
const COLD_BATTERY_C = 10;

const DEMO_STATIONS: ChargingStation[] = [
  { id: 'demo-1', name: '滴滴充电·紫竹国际快充站', address: '芳甸路1088号紫竹国际大厦 B2 层', point: { lat: 31.2033, lon: 121.5578 }, distanceM: 404, brand: '滴滴充电', openTime: '24 小时营业', rating: '3.6', powerLevel: '快充' },
  { id: 'demo-2', name: '理想超充·喜马拉雅中心站', address: '花木街道石楠路证大喜马拉雅中心', point: { lat: 31.2135, lon: 121.5548 }, distanceM: 635, brand: '理想超充', openTime: '24 小时营业', rating: '3.8', powerLevel: '超充' },
  { id: 'demo-3', name: '极氪能源·花木路极充站', address: '浦东新区花木路 · 快充 4 桩', point: { lat: 31.2162, lon: 121.5602 }, distanceM: 980, brand: '极氪能源', openTime: '06:00-24:00', rating: '4.5', powerLevel: '超充' },
];

const num = (v: number | null | undefined, digits = 0) => v == null ? '未上报' : v.toFixed(digits);
const distanceText = (m: number) => m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m';

/** 生成"当前时间 + 10 分钟"的 HH:mm，作为一键预热预约的开始时间。 */
function preheatStartTime(now = Date.now()): string {
  const d = new Date(now + 10 * 60_000);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

export function ChargeNow() {
  const m = useModelContext();
  const command = useCommands();
  const qc = useQueryClient();
  const cur = m.current;
  const permitted = m.canSee('location');
  const rawPoint = permitted && cur.location && cur.location.coordinate !== 'unknown' ? mapPoint(cur.location) : null;
  const point = useMemo(() => rawPoint, [rawPoint?.lat, rawPoint?.lon]);

  const stations = useNearbyChargingStations(point, !m.simulated && permitted && !!point);
  const realList = stations.stations;
  const list = m.simulated ? [...DEMO_STATIONS].sort((a, b) => a.distanceM - b.distanceM) : realList;

  const tempC = cur.batteryTemperature?.celsius ?? null;
  const heating = cur.batteryTemperature?.heating ?? null;
  const lowBattery = tempC != null && tempC < COLD_BATTERY_C;
  const showHeatTip = lowBattery && heating !== true;
  const chargeState = cur.charging === 'charging' ? '充电中' : cur.charging === 'unplugged' ? '未插枪'
    : cur.charging === 'plugged' ? '已插枪' : '状态未知';

  // 一键电池预热：复用现有 161 预约预热命令，预约约 10 分钟后开始（给下发留时间）。
  // 协议只有定时预约、没有即时加热命令，所以这里明确是"预约预热"，不伪造即时指令。
  const preheat = usePreheatSchedules();
  const preheatPlans = preheat.schedules.data ?? [];
  const preheatReady = preheat.permitted && preheat.schedules.data !== undefined && (m.simulated || preheat.canRead);
  const preheatBlocked = !preheatReady || preheat.schedules.isError || !!command.reason('preheat');
  const startAt = useMemo(() => preheatStartTime(), []);

  function oneTapPreheat() {
    if (preheatBlocked) return;
    const previous = preheatPlans[0];
    const next = { enabled: true, start: startAt, days: previous?.days ?? [] };
    void command.ask({
      kind: 'preheat', title: '一键电池预热', icon: 'flame',
      description: '预约 ' + startAt + ' 开始预热 · 约 10 分钟后 · 可提前为电池升温，提升充电效率',
      remote: { kind: 'preheat', edit: { ...next, previous } },
      apply: () => qc.setQueryData<PreheatSchedule[]>(preheat.key, current => {
        const plan = { ...next, id: previous?.id ?? 'demo-preheat' };
        return previous ? (current ?? []).map(row => row.id === previous.id ? plan : row) : [plan];
      }),
    });
  }

  const navToVehicle = (spot: ChargingStation) => command.ask({
    kind: 'navigation', title: '发送导航到车机', icon: 'paperPlane',
    description: spot.name + ' · ' + spot.address,
    remote: { kind: 'navigation', destination: { name: spot.name, address: spot.address, lat: spot.point.lat, lon: spot.point.lon, poiId: spot.point.poiId } },
  });
  const navBlocked = command.reason('navigation');
  const refresh = () => window.location.reload();

  const renderStation = (spot: ChargingStation) => <li key={spot.id} className="a10-station charge-now-station">
    <div className="a10-station-info">
      <b>{spot.name}</b>
      <span className="charge-now-addr">{spot.address}</span>
      <span className="charge-now-meta">
        {spot.powerLevel && <em className="charge-now-power">{spot.powerLevel}</em>}
        {spot.brand && <em className="charge-now-brand">{spot.brand}</em>}
        {spot.rating && <em>★ {spot.rating}</em>}
        {spot.openTime && <em>{spot.openTime}</em>}
      </span>
    </div>
    <div className="a10-station-side">
      <em>{distanceText(spot.distanceM)}</em>
      <button type="button" className="a10-nav-btn" aria-label={'导航到车机 · ' + spot.name} disabled={!!navBlocked}
        onClick={() => navToVehicle(spot)}>发车机</button>
      <button type="button" className="a10-nav-btn a10-nav-phone" aria-label={'手机导航到 ' + spot.name}
        onClick={() => void openDrivingDirections(spot.point, spot.name, stations.appleMaps).catch(() => m.setToast('暂时无法打开地图'))}>导航</button>
    </div>
  </li>;

  return <SettingsPage title="我要充电" back="/home" parent="车辆" className="a10-page charge-now-page">
    <section className="a10-card charge-now-battery" aria-label="电池状态">
      <div className="a10-card-head"><h3>当前电池</h3><span className="a10-ribbon">{chargeState}</span></div>
      <div className="charge-now-stats">
        <div><span>剩余电量</span><b>{cur.soc == null ? '未上报' : num(cur.soc) + '%'}</b></div>
        <div><span>电池温度</span><b>{tempC == null ? '未上报' : num(tempC, 1) + '°C'}</b></div>
        <div><span>电池加热</span><b>{heating == null ? '未上报' : heating ? '加热中' : '未加热'}</b></div>
        <div><span>剩余续航</span><b>{cur.range == null ? '未上报' : num(cur.range) + ' km'}</b></div>
      </div>
      <button type="button" className="charge-now-preheat" disabled={preheatBlocked} onClick={oneTapPreheat}>
        <span className="charge-now-preheat-ic"><Icon name="flame" size={20} /></span>
        <span className="charge-now-preheat-text">
          <b>一键电池预热</b>
          <small>{command.reason('preheat') ? '预热预约未授权' : '预约 ' + startAt + ' 开始 · 充电前先为电池升温'}</small>
        </span>
        <Icon name="chevron" size={18} />
      </button>
      {showHeatTip && <div className="charge-now-tip" role="status">
        <Icon name="thermometer" size={18} />
        <div>
          <b>电池温度偏低（{num(tempC, 1)}°C）</b>
          <p>低温会影响充电速度和功率。建议先点上方「一键电池预热」，或将充电站导航发到车机，车机通常会在导航至充电站时自动规划电池预热。</p>
          {heating === false && <p className="charge-now-tip-note">当前未加热。电池预热为定时预约命令，约 10 分钟后开始，非即时加热。</p>}
        </div>
      </div>}
      {heating === true && <div className="charge-now-tip charge-now-tip-ok" role="status">
        <Icon name="check" size={18} /><div><b>电池正在加热</b><p>达到适宜温度后充电效率更高。</p></div>
      </div>}
      <p className="a10-tiny">{cur.at ? '车况更新于 ' + stamp(cur.at) : '暂无车况时间'} · 温度来自电池最低单体信号 1182</p>
    </section>

    <section className="a10-card charge-now-stations" aria-label="附近充电站">
      <div className="a10-card-head">
        <h3>附近充电站</h3>
        <span className="a10-ribbon">{m.simulated ? '演示数据' : '5 km 内'}</span>
      </div>
      <div className="a10-btn-row">
        <ChildPageLink className="btn secondary a10-link-btn" to="/amap"><Icon name="map" size={17} />{stations.hasKey ? '高德 Key 已配置' : '配置高德 Key'}</ChildPageLink>
        <button type="button" className="btn secondary a10-link-btn" onClick={refresh} disabled={stations.loading}>
          <Icon name="refresh" size={17} />{stations.loading ? '查询中…' : '刷新站点'}
        </button>
      </div>
      {(() => {
        if (m.simulated) return <>
          <ul className="a10-station-list">{list.map(renderStation)}</ul>
          <p className="a10-tiny">演示数据。配置高德 Web 服务 Key 后自动查询车辆附近 5 km 的真实充电站。</p>
        </>;
        if (!permitted) return <p className="a10-hint">车辆定位未授权，无法查询附近充电站。<ChildPageLink className="link" to="/vehicle-access">查看车辆授权</ChildPageLink></p>;
        if (!point) return <p className="a10-hint">暂无车辆定位，请先刷新车况。</p>;
        if (!stations.hasKey) return <p className="a10-hint">尚未配置高德 Web 服务 Key。<ChildPageLink className="link" to="/amap">去配置高德 Key</ChildPageLink></p>;
        if (stations.loading) return <p className="a10-hint" role="status">正在查询附近充电站…</p>;
        if (stations.failed) return <p className="a10-hint">充电站查询失败，请稍后重试或检查高德 Key 配额。</p>;
        if (list.length === 0) return <p className="a10-hint">附近 5 公里内未找到充电站。</p>;
        return <>
          <ul className="a10-station-list">{list.map(renderStation)}</ul>
          <p className="a10-tiny">站点信息来自高德地图，按距离排序。功率等级由站名推断，营业时间/评分以高德数据为准；具体收费请以站点现场公示为准。</p>
        </>;
      })()}
    </section>
  </SettingsPage>;
}
