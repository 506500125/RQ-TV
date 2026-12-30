'use strict';
// 本机验证：用 Node vm 沙箱模拟 JavaScriptCore，真实跑 XPTV 源。
// 沙箱里只有 Swift 侧要注入的 native 桥（__nativeFetch/__nativeSetTimeout/
// __nativeClearTimeout/__nativeLog），不给 console/Buffer/process/require/
// setTimeout/fetch 等 Node 全局；其余全靠 cheerio.bundle.js + xptv-shim.js。
// 加载顺序与 Swift 侧约定一致：cheerio.bundle.js -> xptv-shim.js -> 源文件。
//
// 用法：npm run verify            （默认 cableav、thebjav、skbj）
//       node tools/verify-jsc-sim.js sexkbj 91porna
// 每源跑 getConfig + getCards(第一分类第1页) + search(一个词)，
// skbj 额外试 getTracks+getPlayinfo（验证 fetch redirect:manual 解 gofile）。
const vm = require('vm');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC_DIR = '/home/hatch/workspace/your_files/xptv-sexkbj';
const KEYWORDS = {
  cableav: '国产', thebjav: 'BJ', skbj: 'BJ', sexkbj: 'BJ',
  sexkbj2: 'BJ', koreanbj: 'BJ', topkbj: 'BJ', '91porna': '国产',
  '51cg': '网红', xnxsz: '丝袜',
};

function loadInJscSim(sourceFile) {
  const logs = [];
  const hostTimers = new Map();
  const sandbox = {};
  // ---- Swift 侧 native 桥的 Node 实现（严格按 xptv-shim.js 头注释约定） ----
  sandbox.__nativeLog = (text) => logs.push(String(text));
  sandbox.__nativeSetTimeout = (id, ms) => {
    hostTimers.set(id, setTimeout(() => {
      hostTimers.delete(id);
      sandbox.__timerFire(id);
    }, ms));
  };
  sandbox.__nativeClearTimeout = (id) => {
    if (hostTimers.has(id)) {
      clearTimeout(hostTimers.get(id));
      hostTimers.delete(id);
    }
  };
  sandbox.__nativeFetch = (id, method, url, body, headersJSON, optionsJSON) => {
    const headers = JSON.parse(headersJSON);
    const options = JSON.parse(optionsJSON);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), (options.timeoutMs || 30000) + 2000);
    (async () => {
      try {
        const res = await fetch(url, {
          method,
          headers,
          body: body === null ? undefined : body,
          redirect: options.redirect === 'manual' ? 'manual' : 'follow',
          signal: ctrl.signal,
        });
        const buf = Buffer.from(await res.arrayBuffer());
        const respHeaders = {};
        res.headers.forEach((v, k) => { respHeaders[k] = v; });
        sandbox.__fetchResolve(id, JSON.stringify({
          ok: true,
          status: res.status,
          url: res.url,
          headers: respHeaders,
          data: buf.toString('utf8'),
          dataBase64: buf.toString('base64'),
        }));
      } catch (e) {
        const cause = e && e.cause ? ' (' + (e.cause.code || e.cause.message || e.cause) + ')' : '';
        sandbox.__fetchResolve(id, JSON.stringify({
          ok: false,
          error: String((e && e.message) || e) + cause,
        }));
      } finally {
        clearTimeout(timer);
      }
    })();
  };

  vm.createContext(sandbox);
  const t0 = Date.now();
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'Resources/cheerio.bundle.js'), 'utf8'),
    sandbox, { filename: 'cheerio.bundle.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'Resources/xptv-shim.js'), 'utf8'),
    sandbox, { filename: 'xptv-shim.js' });
  const loadMs = Date.now() - t0;
  vm.runInContext(fs.readFileSync(sourceFile, 'utf8'), sandbox, { filename: sourceFile });
  return { sandbox, logs, loadMs };
}

async function callSource(sandbox, name, ext, timeoutMs) {
  const fn = sandbox[name];
  if (typeof fn !== 'function') throw new Error('源没有 ' + name + ' 函数');
  const t0 = Date.now();
  let timer;
  try {
    const raw = await Promise.race([
      Promise.resolve(fn(JSON.stringify(ext || {}))),
      new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('调用超时 ' + timeoutMs + 'ms')), timeoutMs); }),
    ]);
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return { data, ms: Date.now() - t0 };
  } finally {
    clearTimeout(timer);
  }
}

function realCards(list) {
  const all = Array.isArray(list) ? list : [];
  const diag = all.find((c) => c && c.vod_id === 'diag');
  return {
    cards: all.filter((c) => c && c.vod_id !== 'diag'),
    diag: diag ? String(diag.vod_name || '') : '',
  };
}

// 离线单元检查：cheerio 选择器 + 定时器 + 沙箱纯净度（不联网）
async function unitChecks() {
  const { sandbox } = loadInJscSim(path.join(SRC_DIR, 'cableav.js'));
  const purity = vm.runInContext(
    '[typeof process, typeof require, typeof Buffer, typeof module, typeof createCheerio, typeof $fetch, typeof fetch, typeof setTimeout].join("/")',
    sandbox);
  console.log('[单元] 沙箱全局 process/require/Buffer/module/createCheerio/$fetch/fetch/setTimeout = ' + purity);
  const sel = vm.runInContext(`(function () {
    const cheerio = createCheerio();
    const $ = cheerio.load('<div class="wrap"><ul><li><a href="/v/1">甲</a></li><li><a href="/v/2">乙</a></li><li class="x"><a href="/v/3">丙</a></li></ul></div>');
    const out = [];
    out.push($('li').length);
    out.push($('li').first().find('a').attr('href'));
    out.push($('li').last().text());
    out.push($('li').filter('.x').find('a').text());
    out.push($('a[href="/v/2"]').closest('ul').find('li').length);
    let each = 0; $('li a').each(function () { each += $(this).text().length; });
    out.push(each);
    out.push(argsify('{"a":1}').a, jsonify({ b: 2 }));
    out.push(new TextDecoder().decode(new TextEncoder().encode('中文abc')));
    out.push(atob(btoa('hello')));
    return out.join('|');
  })()`, sandbox);
  console.log('[单元] cheerio 选择器/argsify/jsonify/TextCodec/atob-btoa = ' + sel);
  const timerResult = await vm.runInContext(`new Promise((resolve) => {
    const order = [];
    const dead = setTimeout(() => order.push('不该触发'), 10);
    clearTimeout(dead);
    setTimeout(() => { order.push('b'); resolve(order.join(',')); }, 60);
    setTimeout(() => order.push('a'), 20);
  })`, sandbox);
  console.log('[单元] setTimeout/clearTimeout 顺序 = ' + timerResult + '（期望 a,b）');

  // 垫片桥约定单元检查：stub native，离线验证 JSON 解析 / arrayBuffer 字节 /
  // redirect manual 透传 / 失败与超时拒绝
  const stub = {};
  const calls = [];
  stub.__nativeLog = () => {};
  stub.__nativeSetTimeout = (id, ms) => setTimeout(() => stub.__timerFire(id), ms);
  stub.__nativeFetch = (id, method, url, body, headersJSON, optionsJSON) => {
    calls.push({ method, url, body, headers: JSON.parse(headersJSON), options: JSON.parse(optionsJSON) });
    const reply = (obj) => setTimeout(() => stub.__fetchResolve(id, JSON.stringify(obj)), 1);
    if (url.endsWith('/json')) reply({ ok: true, status: 200, url, headers: { 'content-type': 'application/json' }, data: '{"a":1}' });
    else if (url.endsWith('/bin')) reply({ ok: true, status: 200, url, headers: {}, data: '\ufffd', dataBase64: Buffer.from([0, 255, 16, 128]).toString('base64') });
    else if (url.endsWith('/redir')) reply({ ok: true, status: 302, url, headers: { location: 'https://x.test/final' }, data: '' });
    else if (url.endsWith('/fail')) reply({ ok: false, error: 'boom' });
    // /slow 永不回复，靠垫片超时拒绝
  };
  vm.createContext(stub);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'Resources/xptv-shim.js'), 'utf8'), stub, { filename: 'xptv-shim.js' });
  const shimResult = await vm.runInContext(`(async () => {
    const out = [];
    const j = await $fetch.post('https://x.test/json', '{"q":1}', { headers: { 'Content-Type': 'application/json' } });
    out.push('postJson=' + j.data.a + '/' + j.status);
    const r = await fetch('https://x.test/redir', { redirect: 'manual' });
    out.push('manual=' + r.status + '/' + r.headers.get('Location'));
    const b = await fetch('https://x.test/bin');
    out.push('bytes=' + Array.from(new Uint8Array(await b.arrayBuffer())).join(','));
    try { await $fetch.get('https://x.test/fail'); out.push('fail=未拒绝'); }
    catch (e) { out.push('fail=' + e.message); }
    try { await $fetch.get('https://x.test/slow', { timeout: 50 }); out.push('slow=未拒绝'); }
    catch (e) { out.push('slow=' + (e.message.indexOf('超时') !== -1 ? '超时拒绝' : e.message)); }
    return out.join(' ');
  })()`, stub);
  console.log('[单元] 垫片桥 ' + shimResult);
  console.log('[单元] native 收到 options=' + JSON.stringify(calls.map((c) => c.options)) +
    '，POST body=' + calls[0].body + '，headers=' + JSON.stringify(calls[0].headers));

  // 降级：无 native 桥时 setTimeout 不触发、$fetch 明确拒绝
  const bare = { __nativeLog: () => {} };
  vm.createContext(bare);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'Resources/xptv-shim.js'), 'utf8'), bare, { filename: 'xptv-shim.js' });
  const bareResult = await vm.runInContext(`(async () => {
    let fired = false;
    setTimeout(() => { fired = true; }, 1);
    let fetchErr = '';
    try { await $fetch.get('https://x.test/'); } catch (e) { fetchErr = e.message; }
    return 'timerFired=' + fired + ' fetchErr含native提示=' + (fetchErr.indexOf('__nativeFetch') !== -1);
  })()`, bare);
  await new Promise((r) => setTimeout(r, 30));
  console.log('[单元] 无 native 降级 ' + bareResult);
}

async function verifySource(name) {
  const file = path.join(SRC_DIR, name + '.js');
  console.log('\n=== ' + name + ' ===');
  const { sandbox, logs, loadMs } = loadInJscSim(file);
  console.log('bundle+shim 加载 ' + loadMs + 'ms');

  const cfg = await callSource(sandbox, 'getConfig', {}, 60000);
  const tabs = (cfg.data && cfg.data.tabs) || [];
  console.log('getConfig: title=' + (cfg.data && cfg.data.title) + '，分类 ' + tabs.length +
    ' 个（' + tabs.slice(0, 5).map((t) => t.name).join('、') + '…），' + cfg.ms + 'ms');
  if (!tabs.length) throw new Error('getConfig 没返回分类');

  const first = tabs[0];
  const cardsExt = Object.assign({}, first.ext || {}, { page: 1 });
  const c1 = await callSource(sandbox, 'getCards', cardsExt, 120000);
  const r1 = realCards(c1.data && c1.data.list);
  console.log('getCards「' + first.name + '」第1页: ' + r1.cards.length + ' 条，' + c1.ms + 'ms' +
    (r1.diag ? '，诊断卡: ' + r1.diag : '') +
    (r1.cards[0] ? '，首条: ' + r1.cards[0].vod_name : ''));

  const kw = KEYWORDS[name] || 'BJ';
  const s1 = await callSource(sandbox, 'search', { text: kw, page: 1 }, 180000);
  const rs = realCards(s1.data && s1.data.list);
  console.log('search「' + kw + '」: ' + rs.cards.length + ' 条，' + s1.ms + 'ms' +
    (rs.diag ? '，诊断卡: ' + rs.diag : '') +
    (rs.cards[0] ? '，首条: ' + rs.cards[0].vod_name : ''));

  // skbj/thebjav 额外验证播放链路：getTracks -> getPlayinfo
  // （skbj 走 fetch redirect:manual 解 gofile；thebjav 走 $fetch.post beat 打卡，
  //   其播放在虚拟机上此前记为测不了，这里只报实际结果不下结论）
  if ((name === 'skbj' || name === 'thebjav') && r1.cards.length) {
    const card = r1.cards[0];
    try {
      const tr = await callSource(sandbox, 'getTracks', card.ext || {}, 120000);
      const groups = (tr.data && tr.data.list) || [];
      const tracks = groups.flatMap((gr) => gr.tracks || []);
      console.log('getTracks（首条卡）: ' + groups.length + ' 组 / ' + tracks.length + ' 条线路，' + tr.ms + 'ms');
      if (tracks.length) {
        const pi = await callSource(sandbox, 'getPlayinfo', tracks[0].ext || {}, 120000);
        const urls = (pi.data && pi.data.urls) || [];
        console.log('getPlayinfo: ' + urls.length + ' 个地址，' + pi.ms + 'ms' +
          (urls[0] ? '，首个域名: ' + new URL(urls[0]).host : ''));
      }
    } catch (e) {
      console.log('getTracks/getPlayinfo 失败: ' + e.message + '（播放链路问题，不影响上面三步结论）');
    }
  }

  if (logs.length) console.log('$print 日志 ' + logs.length + ' 条，如: ' + logs.slice(0, 3).join(' / '));
  return { name, tabs: tabs.length, cards: r1.cards.length, search: rs.cards.length, diag: r1.diag || rs.diag };
}

async function main() {
  await unitChecks();
  const names = process.argv.slice(2).length ? process.argv.slice(2) : ['cableav', 'thebjav', 'skbj'];
  const results = [];
  for (const name of names) {
    try {
      results.push(await verifySource(name));
    } catch (e) {
      console.log(name + ' 失败: ' + e.message);
      results.push({ name, error: e.message });
    }
  }
  console.log('\n=== 汇总 ===');
  for (const r of results) {
    console.log(r.error
      ? r.name + ': 失败 ' + r.error
      : r.name + ': 分类 ' + r.tabs + '，列表第1页 ' + r.cards + ' 条，搜索 ' + r.search + ' 条' +
        (r.diag ? '，诊断卡: ' + r.diag : ''));
  }
  if (results.some((r) => r.error || !r.cards)) process.exitCode = 1;
}

main();
