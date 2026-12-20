import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { SettingsPage } from '../settings/SettingsPage';
import { Icon } from '../../ui/Icon';
import { useModelContext } from '../context';
import {
  useMg4Credentials, Mg4VehicleClient, Mg4ApiError, mapChargeStatus, mg4VehicleOf,
} from '../../data/mg4';
import type { CarState } from '../../data/types';
import './mg4.css';

const chargeLabel: Record<CarState['charging'], string> = {
  unplugged: '未插枪', plugged: '已插枪', charging: '充电中', done: '已充满', unknown: '未知',
};

function fmt(value: number | null | undefined, unit = '', digits = 0) {
  return value == null ? '—' : value.toFixed(digits) + unit;
}

/** MG4 连接设置：录入抓包凭证、测试国内接口连通性、展示车况。仅个人自用。 */
export function Mg4Connect() {
  const model = useModelContext();
  const navigate = useNavigate();
  const { credentials, loading, save, clear } = useMg4Credentials();
  const [token, setToken] = useState('');
  const [vin, setVin] = useState('');
  const [userId, setUserId] = useState('');
  const [pin, setPin] = useState('');
  const [testing, setTesting] = useState(false);
  const [state, setState] = useState<CarState | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (credentials) {
      setToken(credentials.token);
      setVin(credentials.vin);
      setUserId(credentials.userId ?? '');
      setPin(credentials.pin ?? '');
    }
  }, [credentials]);

  async function onSave(event: React.FormEvent) {
    event.preventDefault();
    setError(''); setNotice('');
    try {
      await save({ token, vin, userId, pin });
      model.chooseMode('mg4');
      navigate('/home', { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败');
    }
  }

  async function onTest() {
    setError(''); setNotice(''); setState(null);
    if (!credentials) { setError('请先保存凭证。'); return; }
    setTesting(true);
    try {
      const vehicle = mg4VehicleOf(credentials);
      const client = new Mg4VehicleClient(credentials, vehicle);
      const result = await client.getState(vehicle.id, 0, true);
      setState(result);
      setNotice(result.reportedAt ? '连接成功 · 车辆上报于 ' + new Date(result.reportedAt).toLocaleString('zh-CN') : '连接成功。');
    } catch (e) {
      if (e instanceof Mg4ApiError) {
        setError(e.kind === 'auth' ? '凭证已失效，请重新抓包获取 Token。'
          : e.kind === 'network' ? '网络不通或网关拒绝，请检查网络。'
          : e.message);
      } else setError(e instanceof Error ? e.message : '测试失败');
    } finally {
      setTesting(false);
    }
  }

  async function onClear() {
    await clear();
    if (model.mode === 'mg4') await model.logout();
    setState(null); setToken(''); setVin(''); setUserId(''); setPin('');
    setNotice('凭证已清除。');
    navigate('/welcome', { replace: true });
  }

  return <SettingsPage title="MG4 连接" back="/mine" parent="我的" className="mg4-connect-page">
    <section className="a10-card mg4-intro">
      <div className="a10-card-head"><h3>国内版名爵 APP 数据接入</h3><span className="a10-ribbon">个人自用</span></div>
      <p className="mg4-note">MG4 国内版没有开放登录接口，需从官方「名爵 APP」抓包获取 Token 与 VIN。凭证等同于车控权限，仅保存在本机安全存储，请勿外泄。</p>
      <p className="mg4-note">抓包方法：手机安装抓包工具（如 HttpCanary）并安装证书 → 打开名爵 APP 登录并刷新车况 → 找到 <code>mp.ebanma.com</code> 的 <code>getVehicleStatus</code> 请求 → 复制请求参数中的 <code>token</code> 与 <code>vin</code>。</p>
    </section>

    <form className="a10-card mg4-form" onSubmit={onSave}>
      <div className="a10-card-head"><h3>连接凭证</h3><span className="a10-ribbon">{credentials ? '已配置' : '未配置'}</span></div>
      <label className="mg4-field">
        <span>ACCESS_TOKEN</span>
        <input value={token} onChange={e => setToken(e.target.value)} placeholder="抓包得到的 token，形如 xxx-prod_SAIC" autoComplete="off" />
      </label>
      <label className="mg4-field">
        <span>车架号 VIN</span>
        <input value={vin} onChange={e => setVin(e.target.value)} placeholder="17 位，以 LSJ 开头" autoComplete="off" />
      </label>
      <label className="mg4-field">
        <span>用户 ID（可选）</span>
        <input value={userId} onChange={e => setUserId(e.target.value)} placeholder="官方 APP 的 user_id，用于数据隔离" autoComplete="off" />
      </label>
      <label className="mg4-field">
        <span>远控 PIN（可选，当前只读不需要）</span>
        <input value={pin} onChange={e => setPin(e.target.value)} type="password" placeholder="官方 APP 远程控车安全码" autoComplete="off" />
      </label>
      <div className="mg4-actions">
        <button type="submit" className="btn primary"><Icon name="check" size={16} />保存凭证</button>
        <button type="button" className="btn secondary" onClick={onTest} disabled={testing || loading}>
          <Icon name="refresh" size={16} />{testing ? '正在读取车况…' : '测试连接'}
        </button>
        <button type="button" className="btn secondary" onClick={onClear} disabled={!credentials}>清除</button>
      </div>
      {notice && <p className="mg4-ok" role="status">{notice}</p>}
      {error && <p className="mg4-error" role="alert">{error}</p>}
    </form>

    {state && <section className="a10-card mg4-result">
      <div className="a10-card-head"><h3>实时车况</h3><span className="a10-ribbon">{chargeLabel[state.charging]}</span></div>
      <div className="mg4-grid">
        <div><span>剩余电量</span><b>{fmt(state.soc, '%')}</b></div>
        <div><span>续航里程</span><b>{fmt(state.rangeKm, ' km')}</b></div>
        <div><span>车内温度</span><b>{fmt(state.insideTempC, '°C', 1)}</b></div>
        <div><span>车外温度</span><b>{fmt(state.outsideTempC, '°C', 1)}</b></div>
        <div><span>总里程</span><b>{fmt(state.odometer, ' km')}</b></div>
        <div><span>充电状态</span><b>{chargeLabel[state.charging]}</b></div>
        <div><span>车门/锁</span><b>{state.locked === true ? '已锁' : state.locked === false ? '未锁' : '—'}</b></div>
        <div><span>剩余充电</span><b>{fmt(state.remainingChargeMinutes, ' 分钟')}</b></div>
      </div>
      <p className="mg4-note">胎压（kPa）：左前 {fmt(state.tirePressureKpa[0])} · 右前 {fmt(state.tirePressureKpa[1])} · 左后 {fmt(state.tirePressureKpa[2])} · 右后 {fmt(state.tirePressureKpa[3])}</p>
      {state.latitude != null && state.longitude != null && <p className="mg4-note">位置：{state.latitude.toFixed(5)}, {state.longitude.toFixed(5)}</p>}
      <p className="mg4-note mg4-disclaimer">每次读取都会唤醒车辆，本页已内置 10 分钟请求间隔保护，避免耗尽 12V 小电瓶。远控（锁车/空调）当前版本不支持。</p>
    </section>}

    <p className="mg4-note">充电状态映射规则：0=未插枪、1=充电中、2=已充满、3=已插枪未充。若与实车不符，改一处映射即可。</p>
  </SettingsPage>;
}
