// spankbang.js — SpankBang（spankbang.com）的 XPTV JS 扩展源
// 站点：https://spankbang.com ，免费成人视频站，无需登录可播。
// 结构（2026-12-20 浏览器实测；虚拟机出口被 Cloudflare 拦 403，
//   同 SexBJCam/KoreanBJ2/XChina，列表/播放以电视实测为准）：
//   最新 /new_videos/、趋势 /trending_videos/、最热 /most_popular/
//   标签走搜索路径：高清 /s/hd+porn/、亚洲 /s/asian/、日本
//   /s/japanese/、韩国 /s/korean/、业余 /s/amateur/、
//   Cosplay /s/cosplay/、足(Feet) /s/feet/、臀(Big Ass) /s/big+ass/
//   分页 {路径}{n}/，第 1 页无页码，每页约 48 卡。
//   卡片主链接 /{id}/video/{slug}，封面 tbi.sb-cd.com；
//   LIVE 直播卡与广告卡过滤掉（无 /video/ 链接或标 LIVE）。
//   搜索 /s/{词空格转+}/，趋势排序 ?o=trending。
//   详情直链：内联脚本 stream_url_<清晰度> = '...' 变量
//   （含 m3u8 与各档 mp4，yt-dlp 提取器同法）；兜底详情页
//   data-streamkey POST /api/videos/stream 换直链 JSON。
// 依赖：createCheerio()、$fetch、jsonify、argsify、$print。

const cheerio = createCheerio()
// 桌面 UA：移动 UA 可能被站方跳移动版/年龄门，结构与桌面版不同
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const UA_MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

const appConfig = {
  ver: 1,
  title: 'SpankBang',
  site: 'https://spankbang.com',
  tabs: [
    { name: '最新', ext: { id: '/new_videos/' } },
    { name: '趋势', ext: { id: '/trending_videos/' } },
    { name: '最热', ext: { id: '/most_popular/' } },
    { name: '高清', ext: { id: '/s/hd+porn/' } },
    { name: '亚洲', ext: { id: '/s/asian/' } },
    { name: '日本', ext: { id: '/s/japanese/' } },
    { name: '韩国', ext: { id: '/s/korean/' } },
    { name: '业余', ext: { id: '/s/amateur/' } },
    { name: 'Cosplay', ext: { id: '/s/cosplay/' } },
    { name: '足', ext: { id: '/s/feet/' } },
    { name: '臀', ext: { id: '/s/big+ass/' } },
  ],
}

function normalizeUrl(raw) {
  let u = String(raw || '').trim()
  if (!u) return ''
  if (/^https?:\/\//i.test(u)) return u
  if (u.startsWith('//')) return 'https:' + u
  if (u.startsWith('/')) return appConfig.site + u
  return appConfig.site + '/' + u
}

async function getConfig() {
  return jsonify(appConfig)
}

function parseCards($) {
  const cards = []
  const seen = {}
  $('a[href*="/video/"]').each((_, el) => {
    const a = $(el)
    const href = String(a.attr('href') || '').trim()
    // href 可能是相对 /{id}/video/{slug}，也可能是绝对 https://spankbang.com/{id}/video/{slug}
    const m = href.match(/(?:^|\/)([\da-z]+)\/video\/([^/?#]+)/i)
    if (!m) return
    const detailUrl = appConfig.site + '/' + m[1] + '/video/' + m[2]
    if (seen[detailUrl]) return
    // 卡片容器：向上找含 img 的祖先
    let box = a
    for (let i = 0; i < 4; i++) {
      const parent = box.parent()
      if (!parent.length) break
      // 只在父级仍只含本卡一条视频链接时上爬，避免串到别的卡
      const links = parent.find('a[href*="/video/"]').filter((_, e) => String($(e).attr('href') || '').indexOf('/' + m[1] + '/video/') !== -1)
      const others = parent.find('a[href*="/video/"]').length - links.length
      if (others > 0) break
      box = parent
      if (/\d{1,2}:\d{2}/.test(box.text())) break
    }
    const img = box.find('img').first()
    const boxText = box.text().replace(/\s+/g, ' ').trim()
    if (/\bLIVE\b/.test(boxText) && !/\d+:\d{2}/.test(boxText)) return
    let title = String(a.attr('title') || img.attr('alt') || '').trim()
    if (!title) title = box.find('a[href*="/video/"]').last().text().replace(/\s+/g, ' ').trim()
    title = title.replace(/\+/g, ' ')
    title = title.replace(/\+/g, ' ')
    if (!title) title = decodeURIComponent(m[2]).replace(/\+/g, ' ')
    let pic = String(img.attr('data-src') || img.attr('src') || '').trim()
    if (!pic || /^data:image\//i.test(pic)) {
      const ss = String(img.attr('srcset') || box.find('source').first().attr('srcset') || box.find('source').first().attr('data-src') || '')
      const sm = ss.match(/https?:\/\/[^\s,]+/)
      if (sm) pic = sm[0]
    }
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

// 正则兜底：cheerio 解析为 0 时直接扫 HTML 里的视频链接
function parseCardsByRegex(html) {
  const cards = []
  const seen = {}
  const re = /href\s*=\s*(["'])((?:https?:\/\/[^"']*?)?\/([\da-z]+)\/video\/([^"'/?#]+)[^"']*)\1/gi
  let m
  while ((m = re.exec(html)) !== null) {
    const detailUrl = appConfig.site + '/' + m[3] + '/video/' + m[4]
    if (seen[detailUrl]) continue
    seen[detailUrl] = true
    // 在链接附近找封面（tbi.sb-cd.com）
    const around = html.slice(Math.max(0, m.index - 800), m.index + 800)
    const pm = around.match(/https?:\/\/tbi\.sb-cd\.com\/[^\s"'<>]+/)
    let title = ''
    try { title = decodeURIComponent(m[4]).replace(/\+/g, ' ') } catch (e) { title = m[4].replace(/\+/g, ' ') }
    cards.push({ vod_id: detailUrl, vod_name: title, vod_pic: pm ? pm[0] : '', vod_remarks: '', ext: { url: detailUrl } })
  }
  return cards
}

async function fetchHtml(url, ua, cookie) {
  const headers = {
    'User-Agent': ua,
    'Referer': appConfig.site + '/',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
  }
  if (cookie) headers['Cookie'] = cookie
  const { data } = await $fetch.get(url, { headers })
  return typeof data === 'string' ? data : JSON.stringify(data || '')
}

function diagnose(html) {
  const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || ''
  let kind = '未知页面'
  if (/just a moment|cf-browser-verification|checking your browser|attention required/i.test(html)) kind = 'Cloudflare拦截'
  else if (/age|verify|18\+|adult/i.test(title + html.slice(0, 3000)) && !/\/video\//.test(html)) kind = '疑似年龄门'
  else if (/\/video\//.test(html)) kind = '有视频链接'
  return kind + ' len=' + html.length + ' title=' + title.slice(0, 60)
}

async function fetchCards(url, withDiag) {
  // 电视实测分类为空（2026-12-20 两版）：能用的源（XChina/SexBJCam）
  // 都用 iPhone UA；yt-dlp 提取器带 Cookie: country=US 绕地区年龄门
  // withholding。逐组合重试，任一出卡即停。
  const attempts = [
    [UA_MOBILE, 'country=US'],
    [UA, 'country=US'],
    [UA_MOBILE, ''],
    [UA, ''],
  ]
  let lastDiag = ''
  for (const [ua, cookie] of attempts) {
    const html = await fetchHtml(url, ua, cookie)
    const clean = html.replace(/\\\//g, '/')
    let cards = parseCards(cheerio.load(clean))
    if (!cards.length) cards = parseCardsByRegex(clean)
    $print('尝试 UA=' + (ua === UA_MOBILE ? 'iPhone' : '桌面') + ' cookie=' + (cookie || '无') + ' 卡片=' + cards.length + ' ' + diagnose(html))
    if (cards.length) return cards
    lastDiag = diagnose(html)
  }
  // 仍为空：返回一张诊断卡，电视上能直接看到被拦原因
  if (!withDiag) return []
  return [{
    vod_id: 'diag',
    vod_name: '诊断(无视频): ' + lastDiag,
    vod_pic: '',
    vod_remarks: '把这行字告诉助手',
    ext: { url: '' },
  }]
}

async function getCards(ext) {
  ext = argsify(ext)
  let cards = []
  const { page = 1, id } = ext
  const path = String(id || '/new_videos/')
  const url = appConfig.site + path + (page > 1 ? page + '/' : '')
  try {
    cards = await fetchCards(url, true)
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

// 直链提取：stream_url_<档位> = 'url'，优先 m3u8，其次 mp4 高档
function pickStream(map) {
  if (map.m3u8) return map.m3u8
  const order = ['4k', '2160p', '1440p', '1080p', '720p', '480p', '360p', '240p']
  for (const k of order) if (map[k]) return map[k]
  for (const k in map) if (map[k]) return map[k]
  return ''
}

function extractStreamMap(html) {
  const map = {}
  const re = /stream_url_([^\s=]+)\s*=\s*(["'])((?:(?!\2).)+)\2/g
  let m
  while ((m = re.exec(html)) !== null) {
    const u = m[3].replace(/\\\//g, '/')
    if (/^https?:\/\//i.test(u)) map[m[1].toLowerCase()] = u
  }
  return map
}

async function getPlayinfo(ext) {
  ext = argsify(ext)
  const targetUrl = ext.url
  const referer = ext.referer || targetUrl || (appConfig.site + '/')
  let finalMediaUrl = ''
  try {
    if (targetUrl && /\.(m3u8|mp4)(\?|#|$)/i.test(targetUrl)) {
      finalMediaUrl = targetUrl
    } else if (targetUrl) {
      const { data } = await $fetch.get(targetUrl, {
        headers: { 'User-Agent': UA, 'Referer': referer, 'Accept-Language': 'en-US,en;q=0.9' },
      })
      const html = typeof data === 'string' ? data : JSON.stringify(data || '')
      finalMediaUrl = pickStream(extractStreamMap(html))
      if (!finalMediaUrl) {
        // 兜底：data-streamkey 换直链
        const km = html.match(/data-streamkey\s*=\s*(["'])((?:(?!\1).)+)\1/)
        if (km) {
          const r = await $fetch.post(appConfig.site + '/api/videos/stream',
            'id=' + encodeURIComponent(km[2]) + '&data=0',
            { headers: { 'User-Agent': UA, 'Referer': targetUrl, 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/x-www-form-urlencoded' } })
          let obj = r.data
          if (typeof obj === 'string') { try { obj = JSON.parse(obj) } catch (e) { obj = {} } }
          const map = {}
          for (const k in (obj || {})) {
            let v = obj[k]
            if (Array.isArray(v)) v = v[0]
            if (typeof v === 'string' && /^https?:\/\//i.test(v)) map[k.toLowerCase()] = v
          }
          finalMediaUrl = pickStream(map)
        }
      }
      if (!finalMediaUrl) {
        const direct = html.match(/https?:\/\/[^\s"'<>\\]+\.m3u8(?:\?[^\s"'<>\\]*)?/i)
        if (direct) finalMediaUrl = direct[0]
      }
    }
    $print(finalMediaUrl ? '提取到直链: ' + finalMediaUrl : '未找到直链，返回空列表')
  } catch (e) {
    $print('getPlayinfo 错误: ' + e)
  }
  return jsonify({
    urls: finalMediaUrl ? [finalMediaUrl] : [],
    headers: [{ 'User-Agent': UA, 'Referer': referer }],
  })
}

async function search(ext) {
  ext = argsify(ext)
  let cards = []
  const text = String(ext.text || '').trim()
  if (!text) return jsonify({ list: cards })
  if ((ext.page || 1) > 1) return jsonify({ list: cards })
  // 聚合搜索：25 秒截断，拉多少给多少（同其他源规矩）
  const seen = {}
  const T0 = Date.now()
  const q = encodeURIComponent(text).replace(/%20/g, '+')
  for (let p = 1; ; p++) {
    if (Date.now() - T0 > 25000) break
    const url = appConfig.site + '/s/' + q + '/' + (p > 1 ? p + '/' : '') + '?o=trending'
    try {
      const got = await fetchCards(url)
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
