// 解析逻辑验证脚本（自造样例，域名全部 example.com，无真实源地址）
// 运行：node ~/workspace/yingcang-app/tests/parse-fixtures.mjs
import assert from 'node:assert/strict';

// ---------- 样例 1：苹果CMS type1 JSON 详情（ac=detail） ----------
const cmsDetail = {
  code: 1, msg: '数据列表', page: 1, pagecount: 1, limit: 20, total: 1,
  class: [
    { type_id: 1, type_name: '电影' },
    { type_id: 2, type_name: '电视剧' },
  ],
  list: [{
    vod_id: 1001, type_id: 2, vod_name: '示例剧', vod_pic: 'https://example.com/pic/1001.jpg',
    vod_remarks: '更新至第2集', vod_year: '2026', vod_area: '中国大陆',
    vod_actor: '演员甲,演员乙', vod_director: '导演甲', vod_content: '示例简介',
    vod_play_from: '线路A$$$线路B',
    vod_play_url:
      '第01集$https://example.com/a/01.m3u8#第02集$https://example.com/a/02.m3u8' +
      '$$$' +
      '第01集$https://example.com/b/01.mp4#第02集$https://example.com/b/02.mp4#花絮$https://example.com/b/extra.mp4',
  }],
};

// ---------- 样例 2：TVBox 单仓配置 ----------
const tvboxConfig = {
  spider: 'https://example.com/spider.jar;md5;00000000000000000000000000000000',
  sites: [
    { key: 'cms_json', name: '示例JSON采集', type: 1, api: 'https://example.com/api.php/provide/vod/', searchable: 1, quickSearch: 1 },
    { key: 'cms_xml', name: '示例XML采集', type: 0, api: 'https://example.com/api.php/provide/vod/at/xml/', searchable: 1 },
    { key: 'csp_demo', name: '示例Jar爬虫', type: 3, api: 'csp_Demo', ext: 'https://example.com/ext.json', searchable: 1 },
    { key: 'js_demo', name: '示例JS爬虫', type: 3, api: 'https://example.com/lib/drpy2.min.js', ext: 'https://example.com/js/demo.js', searchable: 1 },
    { key: 'unknown', name: '示例未知类型', type: 9, api: 'https://example.com/unknown', searchable: 0 },
  ],
  lives: [{ name: '示例直播', type: 0, url: 'https://example.com/live.txt' }],
  parses: [{ name: '示例解析', type: 1, url: 'https://example.com/jx?url=', ext: { flag: ['demo'] } }],
};

// ---------- 样例 3：多仓 txt（三种行格式 + 空行 + 注释行） ----------
const multiWarehouseTxt = [
  '仓库一,https://example.com/repo1.json',
  '仓库二$https://example.com/repo2.json',
  'https://example.com/repo3.json',
  '',
  '# 临时禁用,https://example.com/disabled.json',
  '  仓库四 , https://example.com/repo4.json  ',
].join('\n');

// ---------- 解析函数（与 Swift 版应保持同一逻辑） ----------
// vod_play_from / vod_play_url：$$$ 分线路，# 分集，第一个 $ 分集名与地址
export function parsePlayLines(playFrom, playUrl) {
  const froms = String(playFrom ?? '').split('$$$');
  const groups = String(playUrl ?? '').split('$$$');
  return groups.map((group, i) => ({
    name: (froms[i] ?? '').trim() || `线路${i + 1}`,
    episodes: group.split('#').filter(Boolean).map((ep) => {
      const idx = ep.indexOf('$');
      if (idx < 0) return { title: ep.trim(), url: '' };
      return { title: ep.slice(0, idx).trim(), url: ep.slice(idx + 1).trim() };
    }).filter((e) => e.url),
  })).filter((l) => l.episodes.length);
}

// CMS 一条记录 -> 统一卡片模型
export function toCard(vod) {
  return {
    vod_id: String(vod.vod_id ?? ''),
    vod_name: vod.vod_name ?? '',
    vod_pic: vod.vod_pic ?? '',
    vod_remarks: vod.vod_remarks ?? '',
    lines: parsePlayLines(vod.vod_play_from, vod.vod_play_url),
  };
}

// TVBox sites 分类：可用 / 二期(JS) / 标灰(跑不了)
export function classifySite(site) {
  const api = String(site.api ?? '');
  if (site.type === 1) return { status: '可用', reason: 'type1 JSON采集接口' };
  if (site.type === 0) return { status: '可用', reason: 'type0 XML采集接口' };
  if (site.type === 3 && /^csp_/i.test(api)) return { status: '标灰', reason: 'type3 Java jar爬虫，苹果跑不了' };
  if (site.type === 3 && (/\.js(\?|$)/i.test(api) || /drpy/i.test(api))) return { status: '二期', reason: 'type3 JS(drpy)爬虫，需JS引擎' };
  return { status: '标灰', reason: `未知type=${site.type}` };
}

// 多仓 txt：名称,地址 / 名称$地址 / 纯地址；跳过空行与 # 注释行
export function parseMultiWarehouse(text) {
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^https?:\/\//i);
    if (m) { out.push({ name: '', url: line }); continue; }
    const sep = line.search(/[,，$]/); // 兼容误打的中文逗号
    if (sep < 0) continue;
    const name = line.slice(0, sep).trim();
    const url = line.slice(sep + 1).trim();
    if (/^https?:\/\//i.test(url)) out.push({ name, url });
  }
  return out;
}

// ---------- 验证 ----------
const card = toCard(cmsDetail.list[0]);
console.log('【CMS详情拆线路/集数】');
for (const l of card.lines) console.log(`  ${l.name}: ${l.episodes.length}集 ->`, l.episodes.map(e => `${e.title}=${e.url}`).join(' | '));
assert.equal(card.lines.length, 2);
assert.equal(card.lines[0].episodes.length, 2);
assert.equal(card.lines[1].episodes.length, 3);
assert.equal(card.lines[0].episodes[1].url, 'https://example.com/a/02.m3u8');
assert.equal(card.vod_name, '示例剧');

console.log('【TVBox sites分类】');
const classified = tvboxConfig.sites.map(s => ({ name: s.name, type: s.type, ...classifySite(s) }));
for (const c of classified) console.log(`  ${c.name} (type=${c.type}) -> ${c.status}：${c.reason}`);
assert.deepEqual(classified.map(c => c.status), ['可用', '可用', '标灰', '二期', '标灰']);

console.log('【多仓txt解析】');
const repos = parseMultiWarehouse(multiWarehouseTxt);
for (const r of repos) console.log(`  名称="${r.name || '(无)'}" 地址=${r.url}`);
assert.equal(repos.length, 4);
assert.deepEqual(repos.map(r => r.name), ['仓库一', '仓库二', '', '仓库四']);

console.log('\n全部断言通过 ✅');
