import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { SettingsPage } from '../settings/SettingsPage';
import { useModelContext, useVehicleRefreshing } from '../context';
import { CabinMap, useCabinDraft, useVehicleControls, VehicleShortcuts } from '../vehicle/controls';
import { useCommands } from '../vehicle/commands';
import { Tires } from '../vehicle/Tires';
import { ParkingPhoto } from '../vehicle/ParkingPhoto';
import {
  amapVehicleScope, openDrivingDirections, placeDistance, useAmapAddress, useAmapWeather, useNearbyChargingStations,
} from '../vehicle/amapServices';
import type { ChargingStation } from '../vehicle/amapServices';
import { mapPoint } from '../vehicle/mapPoint';
import { useSetting } from '../../data/preferences';
import { Seg, Sheet, stamp } from '../../ui/components';
import { ChildPageLink } from '../../ui/pageNavigation';
import { Icon } from '../../ui/Icon';
import { brand } from '../../brand';
import {
  A10_COLORS, A10_HIGHLIGHTS, A10_TABS, A10_TRIMS, AC_POWER_OPTIONS, CHARGE_STATE_LABELS, DC_POWER_OPTIONS, DEFAULT_TRIM_ID,
  ELECTRICITY_PRICE_PRESETS, TIRE_POSITIONS, TIRE_STATUS_LABELS, averageDcPowerKw, batterySnapshot, chargeTypeLabel,
  clampSoc, energyBetween, estimateCharge, estimateRemainingRange, findTrim, formatDuration, guessTrimId, isA10Vehicle,
  tireStatus,
} from './a10Model';
import { appendA10History, readA10History } from './a10History';
import type { A10Tab, A10Trim, ChargeMode } from './a10Model';
import './a10.css';

const DEFAULT_PRICE: Record<ChargeMode, number> = { ac: 0.3, dc: 1.2 };

const CLIMATE_MODE_LABELS: Record<string, string> = { cool: '制冷', heat: '制热', vent: '通风', auto: '自动', def: '风挡除霜' };

const DEMO_STATIONS = [
  { id: 'demo-station-1', name: '龙阳路充电站（示例）', address: '浦东新区龙阳路 · 快充 8 桩', lat: 31.2033, lon: 121.5578 },
  { id: 'demo-station-2', name: '世纪公园充电站（示例）', address: '浦东新区锦绣路 · 快充 6 桩', lat: 31.2135, lon: 121.5548 },
  { id: 'demo-station-3', name: '花木路充电站（示例）', address: '浦东新区花木路 · 快充 4 桩', lat: 31.2162, lon: 121.5602 },
] as const;

const num = (input: number | null | undefined, digits = 0) => input == null ? '未上报' : input.toFixed(digits);

// ── 简易趋势折线图（电池温度 / 电压 / 胎压历史）──
function A10Trend({ title, unit, samples, color = 'var(--accent)' }: {
  title: string; unit: string; samples: { at: number; value: number | null }[]; color?: string;
}) {
  const points = samples.filter(s => s.value != null);
  if (points.length < 2) return <div className="a10-trend" data-empty>
    <div className="a10-trend-head"><b>{title}</b><span>{unit}</span></div>
    <p className="a10-tiny">采样不足 2 点，刷新车况后将逐步累积趋势。</p>
  </div>;
  const values = points.map(p => p.value!);
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const pad = span * 0.12;
  const lo = min - pad, hi = max + pad;
  const W = 300, H = 72, L = 6, R = 6, T = 8, B = 8;
  const x = (i: number) => L + i * (W - L - R) / (points.length - 1);
  const y = (v: number) => T + (hi - v) / (hi - lo) * (H - T - B);
  const path = points.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p.value!).toFixed(1)).join(' ');
  const last = points.at(-1)!;
  const first = points[0];
  return <div className="a10-trend">
    <div className="a10-trend-head">
      <b>{title}</b><span>{last.value?.toFixed(1) + ' ' + unit} · 共 {points.length} 点</span>
    </div>
    <svg className="a10-trend-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title + ' 趋势，' + first.value + ' 到 ' + last.value + ' ' + unit}>
      <line x1={L} x2={W - R} y1={y(hi)} y2={y(hi)} stroke="var(--line)" />
      <line x1={L} x2={W - R} y1={y(lo)} y2={y(lo)} stroke="var(--line)" />
      <path d={path} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(points.length - 1)} cy={y(last.value!)} r={2.8} fill={color} />
    </svg>
  </div>;
}

function A10StatusPanel() {
  const m = useModelContext();
  const c = useVehicleControls();
  const comfort = useCabinDraft();
  const refreshing = useVehicleRefreshing();
  const [tiresOpen, setTiresOpen] = useState(false);
  const cur = m.current;
  const permitted = m.canSee('location');
  const rawPoint = permitted && cur.location && cur.location.coordinate !== 'unknown' ? mapPoint(cur.location) : null;
  const weather = useAmapWeather(rawPoint, amapVehicleScope(m.profileScope, m.vehicle), !m.simulated && m.canResolveVehicleAddress);
  const tempC = cur.batteryTemperature?.celsius ?? null;
  const heating = cur.batteryTemperature?.heating ?? null;
  const snap = batterySnapshot({
    soc: cur.soc, capacityKwh: m.energySettings.capacityKwh ?? 0, temperatureC: tempC,
    heating: cur.batteryTemperature?.heating ?? null, voltageV: cur.batteryVoltage, currentA: cur.batteryCurrent,
    charging: cur.charging, powerKw: cur.power,
  });
  const powerHint = cur.charging === 'charging' ? '充电中' : snap.powerKw != null && snap.powerKw > 0.05 ? '由电压 × 电流折算' : '车辆静置';
  const range = m.tireRange;
  const tires = TIRE_POSITIONS.map((label, index) => {
    const kpa = cur.tires[index] ?? null;
    return { label, kpa, status: tireStatus(kpa, range.min, range.max) };
  });
  const tireAlerts = tires.filter(t => t.status === 'low' || t.status === 'high').length;
  const stateLabel = m.scenario === 'offline' ? '车辆离线' : m.scenario === 'stale' ? '数据可能过期'
    : cur.driving == null ? '状态未知' : cur.driving ? '行驶中' : '已驻车';
  const updated = m.simulated ? (m.debug.updated ? '演示数据 · 已刷新' : '演示数据') : cur.at ? stamp(cur.at) + ' 更新' : '暂无车况';
  const outside = cur.outside;
  const outsideIsWeather = outside == null && weather != null;
  const writable = m.cabin.action(170);
  const blockedReason = c.reason('climate');
  const canPower = writable && !blockedReason;
  const tempRange = m.vehicle?.hvac?.temperature ?? { min: 16, max: 32 };
  const target = c.targetTemp;
  const step = target != null && !Number.isInteger(target) ? 0.5 : 1;
  const adjustTemp = (delta: number) => {
    if (target == null) return;
    c.adjustTemperature(Math.min(tempRange.max, Math.max(tempRange.min, target + delta)));
  };
  const targetText = target == null ? '未上报' : target.toFixed(1).replace(/\.0$/, '') + '°C';
  const climateSub = c.climateOn
    ? [CLIMATE_MODE_LABELS[c.climate.mode] ?? '空调', m.cabin.fanControl === 'manual' ? '风量 ' + c.climate.fan + ' 档' : ''].filter(Boolean).join(' · ')
    : '目标温度';

  return <>
    <section className="a10-card a10-live" aria-label="实时车况">
      <div className="a10-card-head">
        <h3>实时车况</h3>
        <button type="button" className="a10-refresh" aria-label="刷新车况" disabled={refreshing} onClick={() => void m.refresh(true)}>
          <Icon name="refresh" size={15} />{refreshing ? '刷新中' : '刷新'}
        </button>
      </div>
      <p className="a10-live-state">
        <i className="a10-state-dot" data-warn={m.scenario === 'offline' || m.scenario === 'stale' || undefined} aria-hidden="true" />
        {stateLabel} · {updated}
      </p>
      <div className="a10-stats">
        <div className="a10-stat"><span>电量</span><b>{cur.soc == null ? '未上报' : <>{num(cur.soc)}<small>%</small></>}</b></div>
        <div className="a10-stat"><span>续航</span><b>{cur.range == null ? '未上报' : <>{num(cur.range)}<small> km</small></>}</b></div>
        <div className="a10-stat"><span>电池温度</span><b>{tempC == null ? '未上报' : <>{num(tempC, 1)}<small>°C</small></>}</b><em>{snap.temperatureLabel}</em></div>
        <div className="a10-stat"><span>车内温度</span><b>{cur.inside == null ? '未上报' : <>{num(cur.inside, 1)}<small>°C</small></>}</b></div>
        <div className="a10-stat"><span>{outsideIsWeather ? '车外天气' : '车外温度'}</span><b>{outsideIsWeather && weather ? <>{weather.temperature}<small>°C</small></>
          : outside == null ? '未上报' : <>{num(outside, 1)}<small>°C</small></>}</b>{outsideIsWeather && weather && <em>{weather.weather}</em>}</div>
        <div className="a10-stat"><span>总里程</span><b>{cur.odometer == null ? '未上报' : <>{num(cur.odometer)}<small> km</small></>}</b></div>
      </div>
    </section>

    <section className="a10-card a10-energy" aria-label="电池与能耗">
      <div className="a10-card-head">
        <h3>电池与能耗</h3>
        <span className="a10-ribbon">{snap.currentLabel}</span>
      </div>
      <div className="a10-energy-grid">
        <div className="a10-energy-item">
          <span><Icon name="thermometer" size={15} />电池温度</span>
          <b>{tempC == null ? '未上报' : num(tempC, 1) + '°C'}</b>
          <small>{snap.temperatureLabel}{heating === true ? ' · 加热中' : ''}</small>
        </div>
        <div className="a10-energy-item">
          <span><Icon name="plug" size={15} />电流</span>
          <b>{cur.batteryCurrent == null ? '未上报' : num(cur.batteryCurrent, 1) + ' A'}</b>
          <small>{snap.currentLabel}</small>
        </div>
        <div className="a10-energy-item">
          <span><Icon name="bolt" size={15} />电压</span>
          <b>{cur.batteryVoltage == null ? '未上报' : num(cur.batteryVoltage, 1) + ' V'}</b>
          <small>实时信号 1177</small>
        </div>
        <div className="a10-energy-item">
          <span><Icon name="gauge" size={15} />{cur.batteryCurrent != null && cur.batteryCurrent > 0.3 ? '耗电功率' : '充电功率'}</span>
          <b>{snap.powerKw == null ? '未上报' : num(snap.powerKw, 1) + ' kW'}</b>
          <small>{cur.batteryCurrent != null && cur.batteryCurrent > 0.3 ? '放电中' : powerHint}</small>
        </div>
      </div>
      <p className="a10-tiny">电流正值 = 放电（耗电），负值 = 充电。功率由电压 × 电流折算，静置时接近 0。更完整的电池详情见「电池」页签。</p>
    </section>

    <section className="a10-card a10-temp" aria-label="温度与胎压">
      <div className="a10-card-head">
        <h3>温度与胎压</h3>
        <span className="a10-ribbon" data-warn={tireAlerts > 0 || undefined}>{tireAlerts > 0 ? tireAlerts + ' 个胎压异常' : '提醒范围 ' + range.min + '–' + range.max + ' kPa'}</span>
      </div>
      <div className="a10-temp-grid">
        <div className="a10-temp-item">
          <span><Icon name="thermometer" size={17} />车内温度</span>
          <b>{cur.inside == null ? '未上报' : num(cur.inside, 1) + '°C'}</b>
          <small>{m.simulated ? '演示数据' : '车况上报'}</small>
        </div>
        <div className="a10-temp-item">
          <span><Icon name="sun" size={17} />{outsideIsWeather ? '车外天气' : '车外温度'}</span>
          <b>{outsideIsWeather && weather ? weather.temperature + '°C' : outside == null ? '未上报' : num(outside, 1) + '°C'}</b>
          <small>{outsideIsWeather && weather ? weather.weather + ' · 天气' : outside != null ? '车况上报' : '未上报'}</small>
        </div>
      </div>
      <div className="a10-tire-grid" role="list" aria-label="四轮胎压">
        {tires.map(tire => <div key={tire.label} role="listitem" className="a10-tire" data-status={tire.status}>
          <span>{tire.label}</span>
          <b>{tire.kpa == null ? '未上报' : <>{num(tire.kpa)}<small> kPa</small></>}</b>
          <em>{TIRE_STATUS_LABELS[tire.status]}</em>
        </div>)}
      </div>
      <div className="a10-btn-row">
        <button type="button" className="btn secondary a10-link-btn" aria-label="胎压与提醒范围" onClick={() => setTiresOpen(true)}>
          <Icon name="tirePressure" size={18} />胎压提醒范围 {range.min}–{range.max} kPa
        </button>
      </div>
    </section>

    <section className="a10-card a10-climate" aria-label="空调控制">
      <div className="a10-card-head">
        <h3>空调控制</h3>
        <span className="a10-pill" data-on={c.climateOn === true || undefined}>{c.climateOn == null ? '状态未知' : c.climateOn ? '已开启' : '已关闭'}</span>
      </div>
      <div className="a10-climate-row">
        <button type="button" className="a10-round" aria-label="调低温度" disabled={!canPower || !c.climateOn || target == null || target <= tempRange.min}
          onClick={() => adjustTemp(-step)}><Icon name="minus" size={18} /></button>
        <div className="a10-climate-temp"><b>{targetText}</b><span>{climateSub}</span></div>
        <button type="button" className="a10-round" aria-label="调高温度" disabled={!canPower || !c.climateOn || target == null || target >= tempRange.max}
          onClick={() => adjustTemp(step)}><Icon name="plus" size={18} /></button>
      </div>
      <div className="a10-btn-row">
        {writable && <button type="button" className="btn ink-button a10-climate-power" aria-label="空调电源" aria-pressed={!!c.climateOn}
          disabled={!canPower} onClick={() => c.toggleClimate()}>
          <Icon name={c.climateOn ? 'fanOff' : 'climateFan'} size={18} />{c.climateOn ? '关闭空调' : '开启空调'}
        </button>}
        <ChildPageLink className="btn secondary a10-link-btn" to="/climate"><Icon name="climatePresets" size={18} />更多空调设置</ChildPageLink>
      </div>
      {blockedReason ? <p className="a10-tiny">{blockedReason[0]}</p>
        : <p className="a10-tiny">车内 {cur.inside == null ? '温度未上报' : num(cur.inside, 1) + '°C'} · 温度范围 {tempRange.min}–{tempRange.max}°C · 指令发送前会二次确认。</p>}
    </section>

    <section className="a10-card a10-comfort" aria-label="座椅与加热">
      <div className="a10-card-head"><h3>座椅与加热</h3>
        {comfort.commands.length > 0
          ? <button type="button" className="a10-send" disabled={!!c.reason('seat')} onClick={() => c.askSettings(comfort.commands)}>发送座舱设置</button>
          : <span className="a10-ribbon">{c.hasComfort ? '点按切档，长按直选' : '当前车辆无座舱舒适配置'}</span>}
      </div>
      {c.hasComfort ? <CabinMap draft={comfort} />
        : <p className="a10-tiny">车辆未上报座椅加热/通风或方向盘/后视镜加热能力。</p>}
      <div className="a10-btn-row">
        <ChildPageLink className="btn secondary a10-link-btn" to="/control"><Icon name="seatComfort" size={18} />更多座舱控制</ChildPageLink>
        {c.hasComfort && <ChildPageLink className="btn secondary a10-link-btn" to="/control/remote"><Icon name="steering" size={18} />方向盘与后视镜</ChildPageLink>}
      </div>
    </section>

    <section className="a10-card a10-windows" aria-label="车窗遮阳帘与哨兵">
      <div className="a10-card-head"><h3>车窗 · 遮阳帘 · 哨兵</h3></div>
      <VehicleShortcuts compact />
      <div className="a10-btn-row">
        {m.cabin.action(240) && <button type="button" className="btn secondary a10-link-btn" disabled={!!c.reason('shade')} onClick={c.shade}>
          <Icon name={c.shadeOpen ? 'roofShadeOpen' : 'roofShade'} size={18} />{c.shadeOpen ? '关闭遮阳帘' : '打开遮阳帘'}</button>}
        {c.sentry != null ? <button type="button" className={'btn a10-link-btn ' + (c.sentryActive ? 'secondary' : 'ink-button')}
          disabled={!!c.reason('sentry')} aria-pressed={!!c.sentryActive} onClick={() => c.toggleSentry(!c.sentry)}>
          <Icon name="shield" size={18} />{c.sentryActive ? '关闭哨兵模式' : '开启哨兵模式'}</button> : null}
      </div>
    </section>

    {tiresOpen && <Tires close={() => setTiresOpen(false)} />}
  </>;
}

function A10BatteryPanel({ trim, canSync, syncCapacity, history }: {
  trim: A10Trim; canSync: boolean; syncCapacity: () => void;
  history: ReturnType<typeof readA10History>;
}) {
  const m = useModelContext();
  const c = useVehicleControls();
  const cur = m.current;
  const tempC = cur.batteryTemperature?.celsius ?? null;
  const heating = cur.batteryTemperature?.heating ?? null;
  const snap = batterySnapshot({
    soc: cur.soc, capacityKwh: trim.batteryKwh, temperatureC: tempC, heating, voltageV: cur.batteryVoltage, currentA: cur.batteryCurrent, charging: cur.charging, powerKw: cur.power,
  });
  const soc = cur.soc == null ? 0 : clampSoc(cur.soc);
  const powerHint = cur.charging === 'charging' ? '车况上报 / 折算' : snap.powerKw != null && snap.powerKw > 0.05 ? '由电压 × 电流折算' : '车辆静置';
  const healthWritable = cur.healthCharging != null && !c.reason('charge');
  const toggleHealth = () => c.charging({ health: !cur.healthCharging }, cur.healthCharging ? '关闭健康充电' : '开启健康充电',
    cur.healthCharging ? '关闭后按普通模式充电。' : '开启后控制充电上限以养护电池。');
  const tempDetail = [tempC == null ? '未上报' : num(tempC, 1) + '°C', snap.temperatureLabel, heating === true ? '电池加热中' : heating === false ? '未加热' : '']
    .filter(Boolean).join(' · ');
  return <section className="a10-card a10-battery" aria-label="电池信息">
    <div className="a10-card-head"><h3>电池信息</h3><span className="a10-ribbon">{trim.batteryKwh} kWh · {trim.name}</span></div>
    <div className="a10-batt-head">
      <div className="a10-batt-soc">
        <b>{cur.soc == null ? '未上报' : Math.round(soc) + '%'}</b>
        <span>{snap.packKwh == null ? '当前电量对应能量未知' : '当前约 ' + snap.packKwh.toFixed(1) + ' kWh / ' + trim.batteryKwh + ' kWh'}</span>
      </div>
      <div className="a10-batt-bar" role="img" aria-label={'电池电量 ' + Math.round(soc) + '%'}><i style={{ width: soc + '%' }} /></div>
    </div>
    <div className="a10-batt-grid">
      <div className="a10-batt-item"><span><Icon name="thermometer" size={15} />电池温度</span><b>{tempC == null ? '未上报' : num(tempC, 1) + '°C'}</b><small>{tempDetail}</small></div>
      <div className="a10-batt-item"><span><Icon name="bolt" size={15} />电压</span><b>{cur.batteryVoltage == null ? '未上报' : num(cur.batteryVoltage, 1) + ' V'}</b><small>实时信号 1177</small></div>
      <div className="a10-batt-item"><span><Icon name="plug" size={15} />电流</span><b>{cur.batteryCurrent == null ? '未上报' : num(cur.batteryCurrent, 1) + ' A'}</b><small>{snap.currentLabel}</small></div>
      <div className="a10-batt-item"><span><Icon name="gauge" size={15} />充电功率</span><b>{snap.powerKw == null ? '未上报' : num(snap.powerKw, 1) + ' kW'}</b><small>{powerHint}</small></div>
      <div className="a10-batt-item"><span><Icon name="battery" size={15} />充电状态</span><b>{CHARGE_STATE_LABELS[cur.charging]}</b><small>{cur.charging === 'unplugged' || cur.charging === 'unknown' ? '未连接充电枪' : chargeTypeLabel(cur.chargeType)}</small></div>
      <div className="a10-batt-item"><span><Icon name="lock" size={15} />充电口锁</span><b>{cur.chargeConnectorLocked === true ? '已锁' : cur.chargeConnectorLocked === false ? '未锁' : '未上报'}</b><small>枪锁状态</small></div>
      <div className="a10-batt-item"><span><Icon name="clock" size={15} />剩余充满</span><b>{cur.remainingChargeMinutes == null ? '未上报' : formatDuration(cur.remainingChargeMinutes)}</b><small>{cur.charging === 'charging' ? '车端估算' : '仅充电时上报'}</small></div>
      <div className="a10-batt-item"><span><Icon name="shield" size={15} />健康充电</span><b>{cur.healthCharging == null ? '未上报' : cur.healthCharging ? '已开启' : '已关闭'}</b>
        <small>{healthWritable ? <button type="button" className="link" onClick={toggleHealth}>{cur.healthCharging ? '关闭' : '开启'}</button> : '电池养护'}</small></div>
    </div>
    <div className="a10-trends">
      <A10Trend title="电池温度" unit="°C" samples={history.batteryTemp} color="var(--stat-orange)" />
      <A10Trend title="电池电压" unit="V" samples={history.batteryVoltage} color="var(--stat-blue)" />
      {history.tires.filter(t => t.samples.some(s => s.value != null)).map(t =>
        <A10Trend key={t.label} title={t.label + '胎压'} unit="kPa" samples={t.samples} color="var(--stat-green)" />)}
    </div>
    <p className="a10-tiny">电池温度取车辆上报的最低单体温度（信号 1182），电压 / 电流来自 1177 / 1178；部分车型或数据源未上报时显示“未上报”。上方趋势为每次刷新车况在本地累积的采样（保留 7 天），供观察温度 / 电压 / 胎压变化。充到 100% 约需再充入 {snap.toFullKwh == null ? '—' : snap.toFullKwh.toFixed(1) + ' kWh'}。</p>
    <div className="a10-sync">
      <button type="button" className="btn secondary sm a10-sync-btn" disabled={!canSync} onClick={syncCapacity}>同步电池容量到车辆设置</button>
      <span className="a10-tiny">当前车辆设置：{m.energySettings.capacityKwh != null ? m.energySettings.capacityKwh + ' kWh' : '未设置'}</span>
      <ChildPageLink className="btn secondary sm a10-sync-btn" to="/charging"><Icon name="clock" size={15} />充电计划与预约</ChildPageLink>
    </div>
  </section>;
}

function A10UsePanel() {
  const m = useModelContext();
  const c = useVehicleControls();
  const command = useCommands();
  const [photoOpen, setPhotoOpen] = useState(false);
  const permitted = m.canSee('location');
  const raw = permitted ? m.current.location : null;
  const point = raw && raw.coordinate !== 'unknown' ? mapPoint(raw) : null;
  const addressEnabled = !m.simulated && permitted && m.canResolveVehicleAddress;
  const address = useAmapAddress(addressEnabled ? point : null, addressEnabled, amapVehicleScope(m.profileScope, m.vehicle));
  const stations = useNearbyChargingStations(point, !m.simulated && permitted && !!point);
  const demoStations = useMemo<ChargingStation[]>(() => m.simulated
    ? DEMO_STATIONS.map(spot => ({
      id: spot.id, name: spot.name, address: spot.address, point: { lat: spot.lat, lon: spot.lon },
      distanceM: point ? placeDistance(point, { lat: spot.lat, lon: spot.lon }) : 0,
    })).sort((a, b) => a.distanceM - b.distanceM)
    : [], [m.simulated, point]);
  const mileagePermitted = m.canSee('mileage');
  const trips = useMemo(() => mileagePermitted
    ? [...m.records.trips].sort((a, b) => b.startedAt - a.startedAt).slice(0, 3) : [], [mileagePermitted, m.records.trips]);
  const findAllowed = m.canSee('control') && m.cabin.action(120);
  const placeTitle = m.simulated && point ? '上海市浦东新区花木路 · 世纪公园'
    : address.data || (point ? (address.hasKey ? '已定位，地址解析中' : '坐标位置（配置高德 Key 可解析地址）') : '暂无车辆定位');
  const coordText = point ? point.lat.toFixed(m.simulated ? 4 : 6) + ', ' + point.lon.toFixed(m.simulated ? 4 : 6) : '等待车辆定位上报';
  const ageText = raw ? (m.simulated ? '2 分钟前 · 演示定位' : raw.at ? stamp(raw.at) + ' 上报' : '') : '';
  const navToVehicle = (spot: ChargingStation) => {
    command.ask({
      kind: 'navigation', title: '发送导航到车机', icon: 'paperPlane',
      description: spot.name + ' · ' + spot.address,
      remote: { kind: 'navigation', destination: { name: spot.name, address: spot.address, lat: spot.point.lat, lon: spot.point.lon, poiId: spot.point.poiId } },
    });
  };
  const navBlocked = command.reason('navigation');

  const renderStation = (spot: ChargingStation, appleMaps = false) => <li key={spot.id} className="a10-station">
    <div className="a10-station-info"><b>{spot.name}</b><span>{spot.address}</span></div>
    <div className="a10-station-side">
      <em>{spot.distanceM >= 1000 ? (spot.distanceM / 1000).toFixed(1) + ' km' : Math.round(spot.distanceM) + ' m'}</em>
      <button type="button" className="a10-nav-btn" aria-label={'发送到车机 · ' + spot.name} disabled={!!navBlocked}
        onClick={() => navToVehicle(spot)}>发车机</button>
      <button type="button" className="a10-nav-btn a10-nav-phone" aria-label={'手机导航到 ' + spot.name}
        onClick={() => void openDrivingDirections(spot.point, spot.name, appleMaps).catch(() => m.setToast('暂时无法打开地图'))}>手机导航</button>
    </div>
  </li>;

  let stationsBody: ReactNode;
  if (m.simulated) {
    stationsBody = <>
      <ul className="a10-station-list">{demoStations.map(spot => renderStation(spot))}</ul>
      <p className="a10-tiny">演示数据。配置高德 Web 服务 Key 后可查询车辆附近 5 km 的真实充电站，并按距离排序。</p>
    </>;
  } else if (!permitted) {
    stationsBody = <p className="a10-hint">车辆定位未授权，无法查询附近充电站。<ChildPageLink className="link" to="/vehicle-access">查看车辆授权</ChildPageLink></p>;
  } else if (!point) {
    stationsBody = <p className="a10-hint">暂无车辆定位，刷新车况后再试。</p>;
  } else if (!stations.hasKey) {
    stationsBody = <p className="a10-hint">尚未配置高德 Web 服务 Key，无法查询附近充电站。<ChildPageLink className="link" to="/amap">去配置高德 Key</ChildPageLink></p>;
  } else if (stations.loading) {
    stationsBody = <p className="a10-hint" role="status">正在查询附近充电站…</p>;
  } else if (stations.failed) {
    stationsBody = <p className="a10-hint">充电站查询失败，请稍后重试或检查高德 Key 配额。</p>;
  } else if (stations.stations.length === 0) {
    stationsBody = <p className="a10-hint">附近 5 公里内未找到充电站。</p>;
  } else {
    stationsBody = <ul className="a10-station-list">{stations.stations.map(spot => renderStation(spot, stations.appleMaps))}</ul>;
  }

  return <>
    <section className="a10-card a10-place" aria-label="位置与驻车照片">
      <div className="a10-card-head">
        <h3>位置与驻车照片</h3>
        {raw && <span className="a10-pill">{m.simulated ? '演示位置' : '已定位'}</span>}
      </div>
      {!permitted ? <p className="a10-hint">车辆定位未授权。<ChildPageLink className="link" to="/vehicle-access">查看车辆授权</ChildPageLink></p> : <>
        <p className="a10-place-title">{placeTitle}</p>
        <p className="a10-place-coords">{coordText}{ageText ? ' · ' + ageText : ''}</p>
        <div className="a10-btn-row">
          <ChildPageLink className="btn secondary a10-link-btn" to="/location"><Icon name="map" size={18} />查看地图</ChildPageLink>
          <button type="button" className="btn ink-button a10-photo-btn" onClick={() => setPhotoOpen(true)}><Icon name="camera" size={18} />更新驻车照片</button>
          {findAllowed && <button type="button" className="btn secondary a10-link-btn" disabled={!!c.reason('find')} onClick={() => c.find()}><Icon name="carHorn" size={18} />鸣笛寻车</button>}
        </div>
      </>}
    </section>

    <section className="a10-card a10-trips" aria-label="最近行程">
      <div className="a10-card-head">
        <h3>最近行程</h3>
        {mileagePermitted && m.records.trips.length > 0 && <span className="a10-ribbon">共 {m.records.trips.length} 段</span>}
      </div>
      {!mileagePermitted ? <p className="a10-hint">行程数据未授权。<ChildPageLink className="link" to="/vehicle-access">查看车辆授权</ChildPageLink></p>
        : trips.length === 0 ? <p className="a10-hint">暂无行程记录。登录零跑账号或开启行程记录后会自动同步。</p> : <>
          <ul className="a10-trip-list">
            {trips.map(trip => <li key={trip.id} className="a10-trip">
              <div className="a10-trip-main">
                <b>{trip.distanceKm == null ? '未上报' : trip.distanceKm.toFixed(1) + ' km'}</b>
                <span>{stamp(trip.startedAt)}</span>
              </div>
              <div className="a10-trip-meta">
                {trip.durationMin != null && <span>{Math.round(trip.durationMin)} 分钟</span>}
                {trip.energyKwh != null && <span>{trip.energyKwh.toFixed(1)} kWh</span>}
                {trip.efficiency != null && <span>{trip.efficiency.toFixed(1)} kWh/100km</span>}
                {!trip.complete && <span>进行中</span>}
              </div>
              {trip.pointCount != null && trip.pointCount > 0 && <ChildPageLink className="a10-trip-track link" to={'/trips/' + trip.id}><Icon name="route" size={14} />轨迹</ChildPageLink>}
            </li>)}
          </ul>
          <div className="a10-btn-row">
            <ChildPageLink className="btn secondary a10-link-btn" to="/records"><Icon name="route" size={18} />查看全部行程与充电记录</ChildPageLink>
          </div>
          <div className="a10-btn-row">
            <ChildPageLink className="btn secondary a10-link-btn" to="/charging"><Icon name="calendar" size={18} />预约备车与预热</ChildPageLink>
            <ChildPageLink className="btn secondary a10-link-btn" to="/control/remote"><Icon name="climatePresets" size={18} />预约备车设置</ChildPageLink>
          </div>
        </>}
    </section>

    <section className="a10-card a10-stations" aria-label="附近充电站">
      <div className="a10-card-head">
        <h3>附近充电站</h3>
        <span className="a10-ribbon">{m.simulated ? '演示数据' : '5 km 内'}</span>
      </div>
      {stationsBody}
    </section>

    {photoOpen && permitted && <ParkingPhoto key={'a10-photo:' + m.profileScope + ':' + m.vehicleId} close={() => setPhotoOpen(false)} />}
  </>;
}

export function A10Page() {
  const m = useModelContext();
  const vehicleKey = m.vehicle?.id ?? 'none';
  const detected = isA10Vehicle(m.vehicle);
  const [trimByVehicle, setTrimByVehicle] = useSetting<Record<string, string>>('a10TrimByVehicle', {});
  const [socOverride, setSocOverride] = useState<number | null>(null);
  const [targetInput, setTargetInput] = useState(80);
  const [mode, setMode] = useState<ChargeMode>('dc');
  const [acPower, setAcPower] = useState<number>(7);
  const [dcPower, setDcPower] = useState<number>(120);
  const [price, setPrice] = useState<number>(DEFAULT_PRICE.dc);
  const [priceTouched, setPriceTouched] = useState(false);
  const [tab, setTab] = useState<A10Tab>('status');
  const [note, setNote] = useState('');
  const [history, setHistory] = useState(() => readA10History(vehicleKey));

  // 切换车辆 / 配置时，回到按车况推算的默认值。
  useEffect(() => { setSocOverride(null); setNote(''); setHistory(readA10History(vehicleKey)); }, [vehicleKey]);

  // 车况每次更新时，追加一条电压 / 胎压 / 电池温度采样点，形成本地趋势。
  const sampledAt = m.current.at;
  useEffect(() => {
    if (sampledAt == null) return;
    const tempC = m.current.batteryTemperature?.celsius ?? null;
    const voltage = m.current.batteryVoltage ?? null;
    const tires = m.current.tires;
    setHistory(appendA10History(vehicleKey, { batteryTempC: tempC, batteryVoltageV: voltage, tires }));
  }, [vehicleKey, sampledAt]);

  const savedTrimId = trimByVehicle[vehicleKey];
  const trimId = savedTrimId && A10_TRIMS.some(trim => trim.id === savedTrimId)
    ? savedTrimId : (m.current.range != null ? guessTrimId(m.current.range, m.current.soc) : DEFAULT_TRIM_ID);
  const trim = useMemo(() => findTrim(trimId), [trimId]);

  const reportedSoc = m.current.soc != null ? Math.round(clampSoc(m.current.soc)) : null;
  const soc = socOverride ?? reportedSoc ?? 60;
  const targetSoc = Math.max(soc, Math.min(100, Math.round(targetInput)));
  const range = estimateRemainingRange(trim, soc);
  const efficiency = (mode === 'ac' ? m.tariff.ac.efficiency : m.tariff.dc.efficiency) / 100;
  const power = mode === 'ac' ? acPower : dcPower;
  const charge = estimateCharge({ trim, fromSoc: soc, toSoc: targetSoc, mode, pileKw: power, efficiency, pricePerKwh: price });
  const addedForThirtyToEighty = energyBetween(trim, 30, 80);

  const chooseTrim = (id: string) => {
    setTrimByVehicle(current => ({ ...current, [vehicleKey]: id }));
    setNote('');
  };

  const syncCapacity = () => {
    if (!m.vehicle) return;
    m.setEnergySettings({ ...m.energySettings, capacityKwh: trim.batteryKwh, capacityBasis: 'published' });
    setNote('已将 ' + trim.batteryKwh + ' kWh 同步为当前车辆的电池容量');
  };

  const applyColor = (name: string, hex: string) => {
    if (!m.vehicle) return;
    m.setPaint(hex, name);
    setNote('已将「' + name + '」近似色设为当前车辆外观色');
  };

  const switchMode = (next: ChargeMode) => {
    setMode(next);
    if (!priceTouched) setPrice(DEFAULT_PRICE[next]);
  };

  const switchTab = (next: A10Tab) => {
    setTab(next);
    setNote('');
  };

  const canSyncCapacity = !!m.vehicle && m.mode !== 'ha' && m.canSee('mileage');

  return <SettingsPage title="A10 专区" back="/mine" parent="我的" className="a10-page">
    <section className="a10-hero" aria-label="A10 专属">
      <div className="a10-hero-top">
        <span className="a10-hero-tag">LEAPMOTOR A10 · 专属</span>
        <span className="a10-hero-mark" aria-hidden="true">A10</span>
      </div>
      <h2>{detected ? '已识别你的零跑 A10' : '零跑 A10 专属工具'}</h2>
      <p>{detected ? (m.name + ' · ' + trim.name + (trim.lidar ? ' · 激光雷达' : '')) : '当前车辆识别为 ' + (m.vehicle?.model || '未知车型') + '，以下 A10 车况、电池与补能工具仍可使用。'}</p>
      <div className="a10-hero-stats">
        <div><b>{trim.cltcKm}</b><span>km CLTC 续航</span></div>
        <div><b>{trim.dc30to80Min}</b><span>分钟 30%-80% 快充</span></div>
        <div><b>{trim.batteryKwh}</b><span>kWh 电池容量</span></div>
      </div>
      <div className="a10-btn-row a10-hero-cta">
        <ChildPageLink className="btn ink-button a10-link-btn" to="/charge-now"><Icon name="bolt" size={18} />我要充电 · 附近电站</ChildPageLink>
      </div>
    </section>

    <div className="a10-tabs" role="tablist" aria-label="A10 专区内容">
      {A10_TABS.map(([key, label]) => <button key={key} type="button" role="tab" id={'a10-tab-' + key}
        aria-selected={tab === key} aria-controls={'a10-panel-' + key} tabIndex={tab === key ? 0 : -1}
        className={'a10-tab' + (tab === key ? ' on' : '')} onClick={() => switchTab(key)}>{label}</button>)}
    </div>
    {note && <p className="a10-note" role="status">{note}</p>}

    <div id={'a10-panel-' + tab} role="tabpanel" aria-labelledby={'a10-tab-' + tab} className="a10-panel">
      {tab === 'status' && <A10StatusPanel />}
      {tab === 'battery' && <A10BatteryPanel trim={trim} canSync={canSyncCapacity} syncCapacity={syncCapacity} history={history} />}
      {tab === 'charge' && <section className="a10-card" aria-label="续航与补能估算">
        <h3>续航与补能估算</h3>
        <div className="a10-field">
          <div className="a10-field-head"><label htmlFor="a10-soc">当前电量</label><b>{soc}%</b></div>
          <input id="a10-soc" className="a10-range" type="range" min={0} max={100} step={1} value={soc}
            onChange={event => setSocOverride(Number(event.currentTarget.value))} aria-label="当前电量百分比" />
          {reportedSoc != null && <div className="a10-field-foot"><span>已按车况同步当前电量</span>
            {socOverride != null && <button type="button" className="link" onClick={() => setSocOverride(null)}>恢复车况值</button>}</div>}
        </div>
        <div className="a10-metrics">
          <div className="a10-metric"><span>按 CLTC 比例折算</span><b>{Math.round(range.cltcKm)}<small> km</small></b></div>
          <div className="a10-metric"><span>按 {trim.consumptionKwhPer100Km} kWh/100km 估算</span><b>{Math.round(range.byConsumptionKm)}<small> km</small></b></div>
        </div>
        {m.current.range != null && <p className="a10-tiny">车况显示续航：{Math.round(m.current.range)} km{reportedSoc != null ? '（' + reportedSoc + '%）' : ''}。以上为理论估算，受温度、车速、空调与驾驶习惯影响。</p>}

        <div className="a10-charge-head"><h4>充电到</h4><b>{targetSoc}%</b></div>
        <input className="a10-range" type="range" min={soc} max={100} step={1} value={targetSoc}
          onChange={event => setTargetInput(Number(event.currentTarget.value))} aria-label="目标电量百分比" disabled={soc >= 100} />
        <Seg options={[['dc', '直流快充'], ['ac', '交流慢充']]} current={mode} choose={switchMode} label="充电方式" />

        <div className="a10-choice-row" role="group" aria-label={mode === 'ac' ? '交流充电功率' : '直流充电桩最大功率'}>
          {(mode === 'ac' ? AC_POWER_OPTIONS : DC_POWER_OPTIONS).map(kw => <button key={kw} type="button"
            className={'a10-chip' + (power === kw ? ' on' : '')} aria-pressed={power === kw}
            onClick={() => mode === 'ac' ? setAcPower(kw) : setDcPower(kw)}>{kw} kW</button>)}
        </div>

        <div className="a10-price">
          <span className="a10-price-label">电价（元/kWh）</span>
          <input type="number" inputMode="decimal" min={0} max={9} step={0.01} value={price} aria-label="电价（元每千瓦时）"
            onChange={event => { const next = event.currentTarget.valueAsNumber; if (Number.isFinite(next)) { setPrice(Math.max(0, next)); setPriceTouched(true); } }} />
        </div>
        <div className="a10-choice-row" role="group" aria-label="电价快捷选项">
          {ELECTRICITY_PRICE_PRESETS.map(preset => <button key={preset.label} type="button"
            className={'a10-chip' + (Math.abs(price - preset.price) < 0.005 ? ' on' : '')}
            aria-pressed={Math.abs(price - preset.price) < 0.005}
            onClick={() => { setPrice(preset.price); setPriceTouched(true); }}>{preset.label} {preset.price}</button>)}
        </div>

        <div className="a10-result" role="status" aria-live="polite">
          {soc >= 100 || charge.addedKwh <= 0 ? <p className="a10-result-empty">电池已满电，无需补能。</p> : <>
            <div className="a10-result-main">
              <span>预计充电时间</span>
              <b>{formatDuration(charge.minutes)}</b>
              <small>{charge.usesOfficialTime ? '官方 30%-80% 参考值' : '按 ' + charge.effectivePowerKw.toFixed(1) + ' kW 平均功率估算'}</small>
            </div>
            <div className="a10-result-grid">
              <div><span>需充入电量</span><b>{charge.addedKwh.toFixed(1)} kWh</b></div>
              <div><span>电网取电（效率 {Math.round(efficiency * 100)}%）</span><b>{charge.gridKwh.toFixed(1)} kWh</b></div>
              <div><span>预计电费</span><b>¥ {charge.costYuan.toFixed(2)}</b></div>
              <div><span>{mode === 'ac' ? '官方交流 30%-80%' : '官方直流 30%-80%'}</span><b>{formatDuration(charge.officialMinutes)}</b></div>
            </div>
          </>}
        </div>
        <p className="a10-footnote">估算口径：直流按官方 30%-80% 时间折算平均功率（约 {averageDcPowerKw(trim).toFixed(1)} kW），受充电桩功率封顶；交流按桩功率 × 效率计算；效率取自「车辆管理 → 电池与充电」。30%-80% 窗口需充入约 {addedForThirtyToEighty.toFixed(1)} kWh。实际受温度、电量区间、桩功率与车端限制影响，仅供参考。</p>
      </section>}
      {tab === 'use' && <A10UsePanel />}
      {tab === 'trim' && <>
        <section className="a10-card" aria-label="我的 A10 配置">
          <div className="a10-card-head"><h3>我的 A10 配置</h3><span className="a10-ribbon">{trim.priceWan.toFixed(2)} 万</span></div>
          <p className="a10-hint">选择你的版本，用于续航与补能估算。{savedTrimId ? '' : '已根据车况续航推算默认项（505 激光雷达版），可手动修改。'}</p>
          <div className="a10-trims" role="radiogroup" aria-label="A10 配置版本">
            {A10_TRIMS.map(option => <button key={option.id} type="button" role="radio" aria-checked={option.id === trim.id}
              className={'a10-trim' + (option.id === trim.id ? ' on' : '')} onClick={() => chooseTrim(option.id)}>
              <span className="a10-trim-name">{option.name}</span>
              <span className="a10-trim-meta">{option.batteryKwh} kWh · {option.cltcKm} km</span>
              <span className="a10-trim-tag">{option.motorKw} kW · {option.tag}</span>
              {option.id === trim.id && <span className="a10-trim-check"><Icon name="check" size={13} /></span>}
            </button>)}
          </div>
          <p className="a10-tiny">电池容量同步按钮与电压、电流、温度等电池详情已移至「电池」页。</p>
        </section>

        <section className="a10-card" aria-label="A10 官方车色">
          <h3>六款自然灵感车色</h3>
          <p className="a10-hint">点击色块可将近似色设为当前车辆的自定义外观色。</p>
          <div className="a10-colors">
            {A10_COLORS.map(color => <button key={color.id} type="button" className="a10-color" disabled={!m.vehicle}
              onClick={() => applyColor(color.name, color.hex)} aria-label={'将外观色设为 ' + color.name}>
              <span className="a10-swatch" style={{ background: color.hex }} />
              <span className="a10-color-name">{color.name}</span>
              <span className="a10-color-note">{color.note}</span>
            </button>)}
          </div>
        </section>

        <section className="a10-card" aria-label="A10 参数亮点">
          <h3>参数速览</h3>
          <dl className="a10-facts">
            {A10_HIGHLIGHTS.map(item => <div key={item.title}><dt>{item.title}</dt><dd>{item.value}</dd></div>)}
          </dl>
        </section>
      </>}
    </div>

    <p className="a10-footnote a10-disclaimer">{brand.dataSourceNote} A10 随行 为非官方第三方工具，与零跑汽车无隶属关系。</p>
  </SettingsPage>;
}
