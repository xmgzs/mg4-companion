import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { Capacitor } from '@capacitor/core';
import { focusManager, useQueries } from '@tanstack/react-query';
import { ChildPageLink, useReturnToParent } from '../../ui/pageNavigation';
import { SettingsPage } from './SettingsPage';
import licenseText from '../../../../LICENSE?raw';
import { useSetting } from '../../data/preferences';
import { brand } from '../../brand';
import {
  UpdateChannelError, fetchUpdateInfo, formatFileSize, isNewerUpdate,
  type DownloadOption, type UpdateInfo, type UpdatePlatform,
} from '../../data/updateChannel';
import { updateChannelConfig, updateChannelConfigured, updateChannelRepository, effectiveUpdateChannelConfig, readManifestUrlOverride, writeManifestUrlOverride } from '../../data/updateChannelConfig';
import { checkLinkAccess } from '../../platform/linkAccess';
import { useExternalLink } from './useExternalLink';
import { asset, Sheet, SheetButtons, Switch } from '../../ui/components';
import { Icon } from '../../ui/Icon';

export const aboutPath = '/mine/about';

const platform: UpdatePlatform = (() => {
  const value = Capacitor.getPlatform();
  return value === 'ios' ? 'ios' : value === 'openharmony' ? 'openharmony' : 'android';
})();
const packageFormats: Record<UpdatePlatform, string> = { android: 'APK', ios: 'IPA', openharmony: 'HAP' };
const platformLabels: Record<UpdatePlatform, string> = { android: 'Android', ios: 'iOS', openharmony: 'HarmonyOS' };
const currentVersion = __LEAPMORE_VERSION__;
const currentBuild = Number(__LEAPMORE_BUILD__) || 0;
const packageFormat = packageFormats[platform];

const UpdateContext = createContext<{
  notify: boolean;
  setNotify: (value: boolean) => void;
  available: UpdateInfo | null;
  notice: UpdateInfo | null;
  manualCheck: () => Promise<UpdateInfo | null>;
  dismiss: () => void;
  skip: (versionCode: number) => void;
} | null>(null);

/** 当前安装版本是否已低于清单要求的最低支持版本（需强制升级）。 */
export function requiresUpdate(info: UpdateInfo): boolean {
  const payload = info.payload;
  return payload.forceUpdate || (payload.minSupportedVersionCode !== undefined && currentBuild < payload.minSupportedVersionCode);
}

async function queryChannel(): Promise<UpdateInfo | null> {
  if (!updateChannelConfigured) return null;
  return fetchUpdateInfo(effectiveUpdateChannelConfig(), platform);
}

export function AppUpdateProvider({ children }: { children: ReactNode }) {
  const [notify, setNotify] = useSetting('notifyUpdates', true);
  const [skippedCode, setSkippedCode] = useSetting('skippedUpdateCode', 0);
  const [available, setAvailable] = useState<UpdateInfo | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const generation = useRef(0);

  useEffect(() => {
    if (!updateChannelConfigured) return;
    let active: boolean | undefined;
    function onFocus(focused: boolean) {
      if (focused === active) return;
      active = focused;
      const attempt = ++generation.current;
      if (!focused) return;
      setDismissed(false);
      void queryChannel().then(result => {
        if (attempt === generation.current) setAvailable(result);
      }).catch(() => { /* 自动检查失败不打扰用户，手动检查时才提示。 */ });
    }
    const unsubscribe = focusManager.subscribe(onFocus);
    onFocus(focusManager.isFocused());
    return () => { generation.current++; unsubscribe(); };
  }, []);

  const manualCheck = useCallback(async () => {
    const attempt = ++generation.current;
    setDismissed(true);
    const result = await queryChannel();
    if (attempt === generation.current) setAvailable(result);
    return result;
  }, []);

  const newer = available && isNewerUpdate(available.payload, currentBuild) ? available : null;
  const notice = notify && !dismissed && newer &&
    (requiresUpdate(newer) || skippedCode !== newer.payload.versionCode) ? newer : null;

  return <UpdateContext.Provider value={{
    notify, setNotify, available, notice, manualCheck,
    dismiss: () => setDismissed(true),
    skip: versionCode => setSkippedCode(versionCode),
  }}>{children}</UpdateContext.Provider>;
}

const contextValue = {
  notify: true, setNotify: () => {}, available: null as UpdateInfo | null, notice: null as UpdateInfo | null,
  manualCheck: async () => null as UpdateInfo | null, dismiss: () => {}, skip: (_versionCode: number) => {},
};

export function AppUpdateNotice() {
  const { notice, dismiss } = useContext(UpdateContext) ?? contextValue;
  const [available, setAvailable] = useState(false);
  useLayoutEffect(() => {
    const update = () => setAvailable(!document.querySelector('dialog[open]') &&
      !document.activeElement?.matches('input, select, textarea, [contenteditable]'));
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', update);
    update();
    return () => {
      observer.disconnect();
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', update);
    };
  }, []);
  if (!notice || !available) return null;
  return <div className="app-update-notice">
    <span role="status">发现新版本 v{notice.payload.versionName}</span>
    <ChildPageLink className="link" to={aboutPath} onClick={dismiss}>查看更新</ChildPageLink>
    {!requiresUpdate(notice) && <button type="button" className="iconbtn" aria-label="稍后提醒" onClick={dismiss}><Icon name="x" size={16} /></button>}
  </div>;
}

function noteText(text: string) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g).map((part, index) => {
    if (index % 2 === 0) return part;
    if (part.startsWith('**')) return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('`')) return <code key={index}>{part.slice(1, -1)}</code>;
    return <em key={index}>{part.slice(1, -1)}</em>;
  });
}

function ReleaseNotes({ body }: { body: string }) {
  const id = useId();
  const preview = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflow, setOverflow] = useState(false);
  useLayoutEffect(() => {
    const box = preview.current!;
    if (expanded) return;
    const measure = () => setOverflow(box.scrollHeight > box.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(box.firstElementChild!);
    return () => observer.disconnect();
  }, [expanded, body]);
  const content: ReactNode[] = [];
  const lines = body.split(/\r?\n/);
  const bullet = /^\s*[-+*]\s+/;
  const heading = /^(#{1,6})\s+/;
  let items: ReactNode[] = [];
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (bullet.test(line)) {
      items.push(<li key={index}>{noteText(line.replace(bullet, ''))}</li>);
      continue;
    }
    if (items.length) {
      content.push(<ul key={'list-' + index}>{items}</ul>);
      items = [];
    }
    if (!line) continue;
    content.push(heading.test(line) ? <h4 key={index}>{noteText(line.replace(heading, ''))}</h4> :
      <p key={index}>{noteText(line)}</p>);
  }
  if (items.length) content.push(<ul key="last-list">{items}</ul>);
  return <section className="about-release-notes" aria-label="更新说明">
    <div className="about-notes-header">
      <h3>更新说明</h3>
      {overflow && <button type="button" className="link" aria-expanded={expanded} aria-controls={id}
        onClick={() => setExpanded(value => !value)}>{expanded ? '收起' : '展开全部'}<Icon name="chevron" size={14} /></button>}
    </div>
    <div ref={preview} id={id} className={expanded ? '' : 'about-notes-preview'} data-overflow={overflow}>
      <div className="about-notes-body">{content}</div>
    </div>
  </section>;
}

function UpdateLink({ link, open }: { link: DownloadOption; open: (event: MouseEvent<HTMLAnchorElement>) => void }) {
  return <a className="btn update-destination secondary" href={link.url} onClick={open} target="_blank" rel="noreferrer">
    <span>{link.label}</span><Icon name="download" size={15} /></a>;
}

type ReleaseCheck = 'idle' | 'checking' | 'done';

export function AboutPage() {
  const close = useReturnToParent('/mine');
  const { manualCheck, notify, setNotify, available, dismiss, skip } = useContext(UpdateContext) ?? contextValue;
  const onOpen = useRef(dismiss);
  useEffect(() => onOpen.current(), []);
  const [phase, setPhase] = useState<ReleaseCheck>(available ? 'done' : 'idle');
  const [result, setResult] = useState<UpdateInfo | null>(available);
  const [failure, setFailure] = useState('');
  const [details, setDetails] = useState(false);
  const [copyNote, setCopyNote] = useState('');
  const [editingChannel, setEditingChannel] = useState(false);
  const [channelText, setChannelText] = useState(() => readManifestUrlOverride().join('\n'));
  const { open, error } = useExternalLink();

  const newer = result && isNewerUpdate(result.payload, currentBuild) ? result : null;
  const options = result?.options ?? [];
  const probes = useQueries({ queries: options.map(option => ({
    queryKey: ['update-link', result?.payload.sha256, option.url],
    queryFn: () => checkLinkAccess(option.url, true),
    enabled: details && !!option.url, staleTime: 60_000, retry: false,
    refetchOnWindowFocus: false, refetchOnReconnect: false, networkMode: 'always' as const,
  })) });
  const access = Object.fromEntries(options.map((option, index) => [option.url, probes[index].data ?? (probes[index].isError ? '无法连接' : '正在检测…')]));
  const checking = phase === 'checking';

  async function check() {
    if (checking || !updateChannelConfigured) return;
    setPhase('checking');
    setFailure('');
    setCopyNote('');
    try {
      const found = await manualCheck();
      setResult(found);
    } catch (caught) {
      setFailure(caught instanceof UpdateChannelError ? caught.message : '暂时无法获取更新，请稍后再试');
    } finally {
      setPhase('done');
    }
  }

  async function copyDigest() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.payload.sha256);
      setCopyNote('已复制 SHA-256');
    } catch {
      setCopyNote('复制失败，请手动选择文本复制');
    }
  }

  const status = !updateChannelConfigured ? '更新通道尚未配置（自建版本需先配置发布仓库与公钥）' :
    checking ? '正在查询更新清单并校验签名…' :
    failure ? failure :
    phase === 'done' ? (newer ? '发现新版本 v' + newer.payload.versionName + (newer.payload.forceUpdate ? ' · 强制更新' : '') : '当前已是最新版本') :
    '打开时自动检查更新，也可手动检查';

  return <SettingsPage title={'关于 ' + brand.name} className="about-sheet">
    <div className="about-brand">
      <img alt="" src={asset('leaplink-icon-simple.png')} width="66" height="66" />
      <div><strong>{brand.name}</strong><div>当前版本 v{currentVersion}（{currentBuild}） · {platformLabels[platform]}</div>
        {__LEAPMORE_COMMIT__ && <small>构建 {__LEAPMORE_COMMIT__}</small>}</div>
    </div>
    <p className="a10-about-tagline">{brand.tagline}</p>
    <div className="about-update-actions">
      <button className="btn ink-button" aria-busy={checking} onClick={() => void check()} disabled={checking || !updateChannelConfigured}>
        {checking ? '正在检查…' : '检查更新'}
      </button>
      {newer ? <a className="btn secondary update-destination" href={newer.options[0]?.url} onClick={open} target="_blank" rel="noreferrer">
        <span>下载 v{newer.payload.versionName} · {packageFormat}</span></a> :
        <button type="button" className="btn secondary update-destination" disabled>下载安装包</button>}
    </div>
    <div className="about-check-result">
      <span role="status">{status}</span>
      {(newer || failure) && <button type="button" className="link" onClick={() => setDetails(true)}>查看详情</button>}
    </div>

    {details && <Sheet className="about-check-details" title="更新详情" showClose close={() => { setDetails(false); setCopyNote(''); }}>
      <p className="sub">{status}</p>
      {newer && <>
        {newer.payload.releaseNote ? <ReleaseNotes key={newer.payload.versionCode} body={newer.payload.releaseNote} /> :
          <p className="sub">该版本未附带更新说明。</p>}
        <section aria-label="安装包信息">
          <h3>安装包信息</h3>
          <div className="about-probe"><span>文件名</span><small>{newer.fileName}</small></div>
          <div className="about-probe"><span>版本</span><small>v{newer.payload.versionName} · build {newer.payload.versionCode}</small></div>
          <div className="about-probe"><span>大小</span><small>{formatFileSize(newer.payload.fileSize)}</small></div>
          <div className="about-probe about-digest"><span>SHA-256</span><small>{newer.payload.sha256}</small></div>
          <button type="button" className="link about-copy-digest" onClick={() => void copyDigest()}>复制 SHA-256 校验值</button>
          <p className="tiny muted about-verify-note">更新清单已通过 RSA-2048 签名校验。下载后请核对安装包大小与 SHA-256 一致再安装。</p>
        </section>
        <section aria-label="下载渠道">
          <h3>下载渠道</h3>
          <div className="update-links">{options.map(option =>
            <UpdateLink key={option.url} link={option} open={open} />)}</div>
          {options.map(option => <div className="about-probe" key={option.url}>
            <span>{option.label}</span><small role="status">{access[option.url]}</small>
          </div>)}
        </section>
        {newer.payload.releaseNote && <p className="tiny muted">清单来源：{newer.manifestUrl}</p>}
        {notify && !requiresUpdate(newer) && <button type="button" className="link about-skip-update" onClick={() => {
          skip(newer.payload.versionCode); setDetails(false); close();
        }}>此版本不再提示</button>}
      </>}
      {copyNote && <p role="status" className="tiny">{copyNote}</p>}
    </Sheet>}

    <section className="about-channels" aria-label="更新通道">
      <h2>更新通道</h2>
      {updateChannelConfigured ? <>
        <div className="about-probe"><span>清单仓库</span><small>{updateChannelRepository}</small></div>
        <div className="about-probe"><span>签名校验</span><small>SHA256withRSA · RSA-2048</small></div>
        <div className="about-probe"><span>完整性校验</span><small>SHA-256 + 文件大小</small></div>
        <div className="about-probe"><span>下载镜像</span><small>{updateChannelConfig.downloadMirrors.length + 1} 个渠道</small></div>
        {readManifestUrlOverride().length > 0 && <div className="about-probe"><span>自定义清单</span><small>{readManifestUrlOverride().length} 个地址</small></div>}
      </> : <p className="tiny muted">自建版本尚未接入更新通道：请在 app/src/data/updateChannelConfig.ts 填写发布仓库，并执行 tools/update-channel/keygen.mjs --write-config 写入公钥。详见 docs/update-channel.md。</p>}
      <button type="button" className="link" onClick={() => { setChannelText(readManifestUrlOverride().join('\n')); setEditingChannel(true); }}>
        配置自定义更新地址</button>
    </section>

    {editingChannel && <Sheet title="自定义更新地址" close={() => setEditingChannel(false)} showClose>
      <p className="confirm-desc">填写更新清单地址（latest.json 的完整 URL），每行一个。保存后优先于仓库默认地址使用，适用于内网或自建通道调试。留空并保存即恢复默认。</p>
      <label className="field" style={{ height: 'auto', alignItems: 'flex-start', padding: '12px 16px', flexDirection: 'column', gap: 6 }}>清单地址（每行一个）
        <textarea aria-label="清单地址" rows={5} value={channelText} placeholder={'https://example.com/a10-updates/latest.json'}
          style={{ width: '100%', border: '0', background: 'transparent', resize: 'vertical', font: 'inherit', color: 'inherit' }}
          onChange={e => setChannelText(e.target.value)} /></label>
      <SheetButtons cancel={() => setEditingChannel(false)} label="保存" action={() => {
        const urls = channelText.split('\n').map(s => s.trim()).filter(Boolean);
        writeManifestUrlOverride(urls);
        setEditingChannel(false);
      }} />
    </Sheet>}

    <div className="about-update-settings row"><span className="t">打开时提醒新版本</span><Switch label="打开时提醒新版本" checked={notify} action={() => setNotify(!notify)} /></div>
    {error && <p role="status">{error}</p>}
    <details className="about-license">
      <summary>应用说明与开源许可<Icon name="chevron" size={15} /></summary>
      <p className="tiny muted">{brand.disclaimer}</p>
      <p className="tiny muted">上游项目：<a href={brand.upstream.repository} target="_blank" rel="noreferrer">{brand.upstream.name}</a>（{brand.upstream.license}）。本应用的全部修改同样以 {brand.upstream.license} 发布。</p>
      <b>{brand.upstream.license}</b>
      <pre className="about-license-text" tabIndex={0}>{licenseText}</pre>
    </details>
  </SettingsPage>;
}
