// MG4 模式路由冒烟：遍历主要页面，确认不崩、不白屏、报错可追踪
import { browser, wait } from './cdp.mjs';

const BASE = process.env.MG4_BASE ?? 'http://127.0.0.1:5177/';
const routes = ['/home', '/location', '/charging', '/charge-now', '/records', '/energy', '/mine', '/mg4-connect', '/vehicle-manage', '/appearance', '/states'];
const b = await browser(BASE, 390, 844);
try {
  const mock = `(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes('mp.ebanma.com')) {
        const body = { code: 0, data: { battery_pack_prc: 78, battery_pack_range: 312, driving_range: 312,
          odometer: 12345, interior_temperature: 24, exterior_temperature: 15, chrgng_rmnng_time: 0,
          charge_status: 1, speed: 0, lock: 1, door: 0, boot: 0, window: 0, climate: 0,
          front_left_tyre_pressure: 245, front_right_tyre_pressure: 246, rear_left_tyre_pressure: 248,
          rear_right_tyre_pressure: 249, latitude: 31.2304, longitude: 121.4737, update_time: ${Math.floor(Date.now() / 1000)} } };
        return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return original(input, options);
    };
  })()`;
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: mock });
  await b.run(`(async () => { localStorage.clear(); await Promise.race([new Promise(r => { const q = indexedDB.deleteDatabase('leapmore-records'); q.onsuccess = q.onerror = q.onblocked = () => r(); }), new Promise(r => setTimeout(r, 800))]); })()`);
  await b.reload();
  await wait(1800);
  await b.run(`(() => { for (const el of document.querySelectorAll('button')) if (el.textContent.trim() === '我知道了') el.click(); })()`);
  await b.run(`(() => { for (const el of document.querySelectorAll('.login-alternatives button.link')) if (el.textContent.includes('连接 MG4')) el.click(); })()`);
  await wait(900);
  const setVal = (i, v) => b.run(`(() => { const el = document.querySelectorAll('.mg4-field input')[${i}]; const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await setVal(0, 'mock-token-prod_SAIC-1234567890');
  await setVal(1, 'LSJAB123456789012');
  await b.run(`(() => { for (const el of document.querySelectorAll('.mg4-actions button')) if (el.textContent.includes('保存凭证')) el.click(); })()`);
  await wait(2000);
  const results = [];
  for (const route of routes) {
    const errorsBefore = b.errors.length;
    await b.run(`window.location.hash = '#${route}'`);
    await wait(900);
    const info = await b.run(`({ hash: location.hash, text: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 180), nodes: document.querySelectorAll('#root *').length })`);
    results.push({ route, hash: info.hash, nodes: info.nodes, newErrors: b.errors.slice(errorsBefore), preview: info.text.slice(0, 110) });
  }
  console.log(JSON.stringify(results, null, 2));
} finally {
  await b.close();
}
