// kbjfree.js — KBJFree（kbjfree.com）的 XPTV JS 扩展源
// 站点：https://kbjfree.com ，Next.js 站，韩国 BJ 录播档案。
// 重要（2026-12-22 核查）：
//   虚拟机出口被 Cloudflare 拦（403 Just a moment，iPhone/桌面 UA
//   均如此），同 SexBJCam/SpankBang，列表/播放以电视家宽实测为准；
//   本源按存档页结构编写 + 多 UA 重试 + 全空返回诊断卡。
//   第三方评测（2026-10）称该站现为付费档案：无账号打开的录播多被
//   Standard 计划锁住，Premium 录播需更高档。列表里带 Premium 标记
//   的卡片直接过滤（播不了不展示）；若电视上全是锁定的，分类会为空
//   或只剩诊断卡，届时应考虑撤源。
// 结构（2026-11 存档首页实测）：
//   最新 /videos?sort=recent、最热 /videos?sort=popular、
//   趋势 /trending（站方真有此排序/榜单）；分类页 /categories、
//   标签 /tags、主播 /models、主播页 /model/{名字}。
//   卡片 a.video-card[href=/watch/{id}]，封面 storage.marshlecdn.com
//   的 webp，标题在 img alt（如 eve7777_2026_09_24_12_23_30），
//   时长在卡片文字里。搜索 /search?q=关键词（站内 SearchAction）。
//   翻页参数未实测（被拦），按 Next.js 常见 ?page=N 写，电视验证。
// 依赖：createCheerio()、$fetch、jsonify、argsify、$print。

const cheerio = createCheerio()
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const appConfig = {
  ver: 1,
  title: 'KBJFree',
  site: 'https://kbjfree.com',
  tabs: [
    { name: '最新', ext: { id: '/videos?sort=recent' } },
    { name: '最热', ext: { id: '/videos?sort=popular' } },
    { name: '趋势', ext: { id: '/trending' } },
  ],
}

async function getConfig() {
  return jsonify(appConfig)
}

function normalizeUrl(raw) {
  let u = String(raw || '').trim()
  if (!u) return ''
  if (/^https?:\/\//i.test(u)) return u
  if (u.startsWith('//')) return 'https:' + u
  if (u.startsWith('/')) return appConfig.site + u
  return appConfig.site + '/' + u
}

function parseCards($) {
  const cards = []
  const seen = {}
  $('a[href]').each((_, el) => {
    const a = $(el)
    const href = String(a.attr('href') || '').trim()
    const m = href.match(/\/(?:watch|video|videos|v)\/([A-Za-z0-9_-]+)/) || href.match(/[?&]v=([A-Za-z0-9_-]+)/)
    if (!m) return
    const detailUrl = appConfig.site + '/watch/' + m[1]
    if (seen[detailUrl]) return
    const img = a.find('img').first()
    const boxText = a.text().replace(/\s+/g, ' ').trim()
    // 付费锁定卡过滤：播不了的不进列表
    if (/locked|members only|upgrade to|premium only/i.test(boxText)) return
    let title = String(img.attr('alt') || a.attr('title') || '').trim()
    if (!title) {
      title = boxText.replace(/\d{1,2}:\d{2}(:\d{2})?/g, '').replace(/\s+/g, ' ').trim()
    }
    if (!title) title = m[1]
    let pic = String(img.attr('src') || img.attr('data-src') || img.attr('data-lazy-src') || (img.attr('srcset')||'').split(',')[0].trim().split(' ')[0] || '').trim()
    if (/^data:image\//i.test(pic)) pic = ''
    const dm = boxText.match(/(\d{1,2}:\d{2}(?::\d{2})?)/)
    seen[detailUrl] = true
    cards.push({
      vod_id: detailUrl,
      vod_name: title,
      vod_pic: normalizeUrl(pic),
      vod_remarks: dm ? dm[1] : '',
      ext: { url: detailUrl },
    })
  })
  return cards
}

// 正则兜底：扫各种形态的视频链接（href/JSON转义/RSC数据）+就近封面
function parseCardsByRegex(html) {
  const cards = []
  const seen = {}
  const clean = String(html||'').replace(/\\u002F/gi,'/').replace(/\\\//g,'/').replace(/\\"/g,'"')
  const re = /\/(?:watch|video|videos|v)\/([A-Za-z0-9_-]{3,})/g
  let m
  while ((m = re.exec(clean)) !== null) {
    if (/^(recent|popular|trending|categories|tags|models)$/i.test(m[1])) continue
    const detailUrl = appConfig.site + '/watch/' + m[1]
    if (seen[detailUrl]) continue
    const around = clean.slice(Math.max(0, m.index - 600), m.index + 900)
    // 只看链接附近小窗口的明确锁定字样，避免邻卡Premium误杀
    const near = clean.slice(m.index, m.index + 350).replace(/<[^>]+>/g,' ')
    if (/locked|upgrade to|premium only/i.test(near)) { seen[detailUrl]=true; continue }
    seen[detailUrl] = true
    const pm = around.match(/https?:\/\/[^\s"'<>]+?\.(?:webp|jpg|jpeg|png)(?:\?[^\s"'<>]*)?/i)
    const am = around.match(/alt="([^"]{2,})"/) || around.match(/"(?:title|name)"\s*:\s*"([^"]{2,})"/)
    const dm = around.match(/(\d{1,2}:\d{2}(?::\d{2})?)/)
    cards.push({
      vod_id: detailUrl,
      vod_name: am ? am[1] : m[1],
      vod_pic: pm ? pm[0] : '',
      vod_remarks: dm ? dm[1] : '',
      ext: { url: detailUrl },
    })
  }
  return cards
}

function diagnose(html) {
  const title = (String(html || '').match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || ''
  let kind = '未知页面'
  if (/just a moment|cf-browser-verification|checking your browser|attention required/i.test(html)) kind = 'Cloudflare拦截'
  else if (/\/watch\//.test(html)) kind = '有视频链接'
  else if (/login|sign in|upgrade|premium/i.test(html)) kind = '疑似付费墙/登录墙'
  const h=String(html||'')
  const wl=(h.match(/\/(?:watch|video|videos|v)\/[A-Za-z0-9_-]{3,}/g)||[]).length
  const imgs=(h.match(/<img/gi)||[]).length
  const prem=(h.match(/premium|locked|upgrade/gi)||[]).length
  const nd=/__NEXT_DATA__|self\.__next_f|buildId/.test(h)?1:0
  return kind + ' len=' + h.length + ' 链接=' + wl + ' 图=' + imgs + ' 付费词=' + prem + ' Next数据=' + nd + ' title=' + title.slice(0, 40)
}

async function fetchHtml(url, ua, cookie) {
  const headers = {
    'User-Agent': ua,
    'Referer': appConfig.site + '/',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  }
  if (cookie) headers['Cookie'] = cookie
  const { data } = await $fetch.get(url, { headers })
  return typeof data === 'string' ? data : JSON.stringify(data || '')
}

async function fetchCards(url, withDiag) {
  // 多 UA/cookie 重试（同 spankbang.js 做法），任一出卡即停
  const attempts = [
    [UA, ''],
    [UA_DESKTOP, ''],
    [UA, 'country=US'],
    [UA_DESKTOP, 'country=US'],
  ]
  let lastDiag = ''
  for (const [ua, cookie] of attempts) {
    let html = ''
    try {
      html = await fetchHtml(url, ua, cookie)
    } catch (e) {
      lastDiag = '请求失败 ' + String(e).slice(0, 60)
      $print('尝试 UA=' + (ua === UA ? 'iPhone' : '桌面') + ' cookie=' + (cookie || '无') + ' ' + lastDiag)
      continue
    }
    const clean = html.replace(/\\\//g, '/')
    let cards = parseCards(cheerio.load(clean))
    if (!cards.length) cards = parseCardsByRegex(clean)
    $print('尝试 UA=' + (ua === UA ? 'iPhone' : '桌面') + ' cookie=' + (cookie || '无') + ' 卡片=' + cards.length + ' ' + diagnose(html))
    if (cards.length) return cards
    lastDiag = diagnose(html)
  }
  if (!withDiag) return []
  return [{
    vod_id: 'diag',
    vod_name: '诊断(无视频): ' + lastDiag,
    vod_pic: '',
    vod_remarks: '把这行字告诉助手',
    ext: { url: '' },
  }]
}

function listPageUrl(id, page) {
  if (page <= 1) return appConfig.site + id
  const sep = id.indexOf('?') !== -1 ? '&' : '?'
  return appConfig.site + id + sep + 'page=' + page
}

async function getCards(ext) {
  ext = argsify(ext)
  let cards = []
  const { page = 1, id } = ext
  try {
    cards = await fetchCards(listPageUrl(String(id || '/videos?sort=recent'), page), true)
    $print('抓到视频数量: ' + cards.length + '（第 ' + page + ' 页）')
  } catch (e) {
    $print('getCards 错误: ' + e)
  }
  return jsonify({ list: cards })
}

async function getTracks(ext) {
  ext = argsify(ext)
  return jsonify({
    list: [{
      title: '在线播放',
      tracks: [{ name: '播放', pan: '', ext: { url: ext.url, referer: ext.url || (appConfig.site + '/') } }],
    }],
  })
}

function unpackPackedJs(html) {
  try {
    const m = html.match(/\}\('((?:\\.|[^'\\])*)',(\d+),(\d+),'((?:\\.|[^'\\])*)'\.split\('\|'\)/)
    if (!m) return ''
    const p = m[1]
    const a = parseInt(m[2], 10)
    const c = parseInt(m[3], 10)
    const k = m[4].split('|')
    const d = {}
    for (let i = 0; i < c; i++) d[i.toString(a)] = k[i] || i.toString(a)
    return p.replace(/\b\w+\b/g, function (w) {
      return Object.prototype.hasOwnProperty.call(d, w) ? d[w] : w
    })
  } catch (e) {
    return ''
  }
}

function pickStream(text) {
  const clean = String(text || '').replace(/\\\//g, '/').replace(/\\u002F/gi, '/')
  let all = clean.match(/(?:https?:)?\/\/[^"'\\\s<>]+?\.(?:m3u8|mp4)(?:[?#][^"'\\\s<>]*)?/gi) || []
  all = [...new Set(all)].map((u) => {
    const c = u.replace(/['")\]}>]+$/, '')
    return c.startsWith('//') ? 'https:' + c : c
  })
  const filtered = all.filter((u) => !/(ad|preroll|midroll|postroll|promo|sponsor|vast|thumb|poster|splash)/i.test(u))
  return (
    filtered.find((u) => /master\.m3u8/i.test(u)) ||
    filtered.find((u) => /\.m3u8/i.test(u)) ||
    filtered[0] ||
    ''
  )
}

async function getPlayinfo(ext) {
  ext = argsify(ext)
  const targetUrl = ext.url
  const referer = ext.referer || targetUrl || (appConfig.site + '/')
  let finalUrl = ''
  let effectiveReferer = referer
  try {
    if (targetUrl && /\.(m3u8|mp4)(\?|#|$)/i.test(targetUrl)) {
      finalUrl = targetUrl
    } else if (targetUrl) {
      const html = await fetchHtml(targetUrl, UA, '')
      finalUrl = pickStream(html)
      if (!finalUrl) {
        const unpacked = unpackPackedJs(html)
        if (unpacked) finalUrl = pickStream(unpacked)
      }
      if (!finalUrl) {
        // 详情页嵌播放器 iframe 时跟一层
        const im = html.match(/<iframe[^>]+(?:src|data-src)=["']([^"']+)["']/i)
        if (im && im[1] && !/magsrv|ads/i.test(im[1])) {
          const iframeUrl = normalizeUrl(im[1])
          const subHtml = await fetchHtml(iframeUrl, UA, '')
          finalUrl = pickStream(subHtml)
          if (!finalUrl) {
            const subUnpacked = unpackPackedJs(subHtml)
            if (subUnpacked) finalUrl = pickStream(subUnpacked)
          }
          if (finalUrl) effectiveReferer = iframeUrl
        }
      }
      if (finalUrl && effectiveReferer === referer) effectiveReferer = targetUrl
      if (!finalUrl) $print('未找到直链（可能付费锁定）: ' + diagnose(html))
    }
    $print(finalUrl ? '提取到直链: ' + finalUrl : '未找到直链，返回空列表')
  } catch (e) {
    $print('getPlayinfo 错误: ' + e)
  }
  let origin = ''
  const om = String(effectiveReferer).match(/^(https?:\/\/[^/]+)/i)
  if (om) origin = om[1]
  const headerObj = { 'User-Agent': UA, 'Referer': effectiveReferer }
  if (origin) headerObj['Origin'] = origin
  return jsonify({
    urls: finalUrl ? [finalUrl] : [],
    headers: [headerObj],
  })
}

async function search(ext) {
  ext = argsify(ext)
  let cards = []
  const text = String(ext.text || '').trim()
  if (!text) return jsonify({ list: cards })
  if ((ext.page || 1) > 1) return jsonify({ list: cards })
  // 聚合搜索：不依赖电视翻页、不设页数上限，25 秒截断返回已抓到的；
  // Premium 锁定卡在 parseCards 已过滤。
  const seen = {}
  const T0 = Date.now()
  for (let p = 1; ; p++) {
    if (Date.now() - T0 > 25000) break
    const url = appConfig.site + '/search?q=' + encodeURIComponent(text) + (p > 1 ? '&page=' + p : '')
    try {
      const got = await fetchCards(url, false)
      let added = 0
      got.forEach((c) => { if (!seen[c.vod_id]) { seen[c.vod_id] = true; cards.push(c); added++ } })
      $print('搜索第 ' + p + ' 页: ' + got.length + ' 条，新增 ' + added + ' 条')
      if (added === 0) break
    } catch (e) {
      $print('search 第 ' + p + ' 页错误: ' + e)
      break
    }
  }
  $print('搜索到视频数量: ' + cards.length)
  return jsonify({ list: cards })
}
