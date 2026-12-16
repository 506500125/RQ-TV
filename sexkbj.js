// sexkbj.js — SexKBJ 的 XPTV JS 扩展源
// 站点：https://sexkbj.tv ，API 驱动（与 koreanbj.tv 同一套后端）
// 注意：本文件原来对应 sexkbj.com（WordPress 站），2026-11-27 起改成
// sexkbj.tv；sexkbj.com 仍由 sexkbj2.js 覆盖。
// 实测结构（2026-11-27）：
//   列表 API：GET /api/videos?sort=newest|trending&limit=N&page=N
//     返回 {videos:[{id,slug,title,thumbnailUrl,coverUrl,durationSeconds,views,
//     creditCost,isPremium,actorName,...}], page}
//     sort 只接受 newest / trending；offset 参数无效，用 page 翻页。
//   搜索：网页版搜索页 /search?q=<关键词>&type=free（与 koreanbj.tv
//     同款，2026-12-16 改）。不要用搜索 API /api/search：硬上限 12 条
//     且不认 page，2026-12-16 实测搜 BJ 的 12 条里 11 条
//     creditCost:0,isPremium:true、1 条收费，免费过滤后 0 条，
//     搜索直接变空。搜索页 type=free 每页 24 条全免费，卡片结构与
//     标签页相同，复用 parseTagCards，25 秒聚合返回。
//   详情页：https://sexkbj.tv/videos/<slug>（服务端渲染），免费视频在页面里有
//     videoUrl:"https://store*.gofile.io/download/direct/<id>/<file>.mp4"
//     和 <video src="同地址">；收费视频 videoUrl:null 且无 <video> 标签，
//     只有预览片段。
//   平台分类：与 koreanbj.tv 同一套后端，同样无平台字段/参数
//     （2026-12-04 核实，见 koreanbj.js 头注），Soop/Panda TV 等
//     平台分类做不了；sort=views 排行前列免费过滤后第 1 页 0 条，
//     「最多观看」tab 会是空页，故不加。
//   内容标签分类（2026-12-04）：站方 /tags 页有 3059 个标签，取与
//     SKBJ 同款 5 个（Cosplay、低胸、巨乳、短裙、内衣），走 HTML
//     列表页 /videos?tag=<slug>&type=free（API 不认 tag）；未加
//     type=free 时每页 24 条只有 1 条免费，加后 24 条全免费，
//     第 1/2 页 0 重叠、封面全在。价格字段是 RSC 写法
//     creditCost:0,isPremium:!0（不是 JSON 的 "creditCost":0），
//     按 slug 锚定解析，实测 24/24 配对正确。
//   gofile 直链注意：store*.gofile.io 的 mp4 地址会 302 跳到
//   file-*.gofile.io，且跳转后的地址仍校验 Referer 必须是详情页地址；
//   播放器跟随跳转时可能丢 Referer 导致 403 黑屏，所以 getPlayinfo 里
//   先用 $fetch 跟随一次跳转，把最终地址连同 Referer 一起返回。
//
// 依赖：运行环境提供的 createCheerio()、$fetch、jsonify、argsify、$print。

const cheerio = createCheerio()
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

const appConfig = {
  ver: 1,
  title: 'SexKBJ',
  site: 'https://sexkbj.tv',
  tabs: [
    {
      name: '最新',
      ext: {
        sort: 'newest',
      },
    },
    {
      name: '最热',
      ext: {
        sort: 'trending',
      },
    },
    {
      name: 'Cosplay',
      ext: {
        tag: 'cosplay',
      },
    },
    {
      name: '低胸',
      ext: {
        tag: 'cleavage',
      },
    },
    {
      name: '巨乳',
      ext: {
        tag: 'large-breasts',
      },
    },
    {
      name: '短裙',
      ext: {
        tag: 'skirt',
      },
    },
    {
      name: '内衣',
      ext: {
        tag: 'underwear',
      },
    },
    {
      name: '臀部',
      ext: {
        tag: 'ass',
      },
    },
  ],
}

function fmtDuration(sec) {
  sec = parseInt(sec, 10) || 0
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  const mm = (h > 0 ? String(m).padStart(2, '0') : String(m))
  const ss = String(s).padStart(2, '0')
  return h > 0 ? h + ':' + mm + ':' + ss : mm + ':' + ss
}

function isFree(v) {
  return v && (v.creditCost === 0 || v.creditCost === null) && !v.isPremium
}

function mapVideo(v) {
  const detailUrl = appConfig.site + '/videos/' + v.slug
  // 发布日期：API 的 releasedAt（传到站上的时间）；标题里的日期是
  // 原视频自己的日期，两者不一样，不能拿标题日期当上传日期
  const date = String(v.releasedAt || '').slice(0, 10)
  const remarks = [date, fmtDuration(v.durationSeconds)].filter(Boolean).join(' · ')
  return {
    vod_id: detailUrl,
    vod_name: (v.title || v.slug || '').trim(),
    vod_pic: v.thumbnailUrl || v.coverUrl || '',
    vod_remarks: remarks,
    ext: {
      url: detailUrl,
      slug: v.slug,
    },
  }
}

function parseJson(data) {
  if (!data) return null
  if (typeof data === 'string') {
    try {
      return JSON.parse(data)
    } catch (e) {
      return null
    }
  }
  return data
}

// 从标签列表页的服务端数据（RSC payload）里按 slug 建价格表。
// 每个视频对象形如：
//   slug:"...",title:"...",thumbnailUrl:"...",coverUrl:"...",
//   previewVideoUrl:"...",durationSeconds:3122,...,creditCost:0,isPremium:!0
// 注意价格字段是 RSC 写法 creditCost:0,isPremium:!0，不是 JSON 的
// "creditCost":0。按 slug 锚定解析（实测标签页 24/24 配对正确，
// 与 type=free 页交叉验证过）；不要用 videos-media 锚定，它在
// 标签页上只能命中 0–2 条。
// 返回 { slug: { cost, premium } }。拿不到价格信息时返回空表，调用方
// 保留全部卡片（宁可多显示，不可误删）。
function buildCostMap(html) {
  var map = {}
  if (!html) return map
  var re = /slug:"([A-Za-z0-9\-_]+)"[\s\S]{0,900}?creditCost:(\d+),isPremium:(!0|!1)/g
  var m
  while ((m = re.exec(html)) !== null) {
    map[m[1]] = { cost: parseInt(m[2], 10) || 0, premium: m[3] === '!0' }
  }
  return map
}

// 从标签列表页的服务端数据里按 slug 建封面表（img 拿不到时的兜底）。
function buildCoverMap(html) {
  var map = {}
  if (!html) return map
  var re = /slug:"([A-Za-z0-9\-_]+)"[\s\S]{0,800}?coverUrl:"([^"]+)"/g
  var m
  while ((m = re.exec(html)) !== null) {
    if (m[2] && m[2].indexOf('http') === 0) map[m[1]] = m[2]
  }
  return map
}

// 从标签列表页的服务端数据（RSC payload）里按 slug 建发布日期表。
// 视频对象里 releasedAt 是 Date 引用（releasedAt:$R[20]），真实
// 日期在 payload 另一处：$R[20]=new Date("2026-12-10T...")。
// 两步拼起来：先按 slug 锚定取引用号，再按引用号取日期。
// 锚定时不能跨进下一个 slug 对象，否则会把别人的日期安到这条上。
// 返回 { slug: 'YYYY-MM-DD' }；拿不到时返回空表，调用方只显示时长。
function buildDateMap(html) {
  var map = {}
  if (!html) return map
  var defs = {}
  var reDef = /\$R\[(\d+)\]=new Date\("([^"]+)"\)/g
  var d
  while ((d = reDef.exec(html)) !== null) {
    defs[d[1]] = String(d[2] || '').slice(0, 10)
  }
  var re = /slug:"([A-Za-z0-9\-_]+)"((?:(?!slug:")[\s\S]){0,1500})?releasedAt:\$R\[(\d+)\]/g
  var m
  while ((m = re.exec(html)) !== null) {
    var date = defs[m[3]] || ''
    if (date) map[m[1]] = date
  }
  return map
}

// 封面优先级：img 的真实 src（非占位图）> RSC 的 coverUrl >
// srcSet 第一项；占位图（data: 或含 placeholder）不算。
function pickTagCover(img, rscCover) {
  var src = img ? String(img.attr('src') || '').trim() : ''
  if (src && src.indexOf('data:') !== 0 && src.indexOf('placeholder') === -1) return src
  if (rscCover) return rscCover
  var ss = img ? (img.attr('srcSet') || img.attr('srcset') || '') : ''
  if (ss) {
    var first = String(ss).split(',')[0].trim().split(/\s+/)[0]
    if (first && first.indexOf('http') === 0) return first
  }
  return ''
}

// 解析标签列表页卡片：<a aria-label="标题" href="/videos/<slug>">，内含
// <img> 封面和右下角时长徽标。按 slug 查价格表过滤收费/会员视频
// （creditCost>0 或 isPremium 的不显示，与 isFree 语义一致）；
// 价格表里没这个 slug 时保留。
function parseTagCards($, costMap, coverMap, dateMap) {
  const cards = []
  const seen = {}
  $('a[aria-label][href^="/videos/"]').each((_, el) => {
    const a = $(el)
    const href = a.attr('href') || ''
    if (!href || seen[href]) return
    const title = (a.attr('aria-label') || '').trim() || a.find('h3').first().text().trim()
    if (!title) return
    seen[href] = true
    const slug = href.replace(/^\/videos\//, '').replace(/\/$/, '')
    const info = (costMap && costMap[slug]) || null
    if (info && (info.cost > 0 || info.premium)) return
    const img = a.find('img').first()
    const cover = pickTagCover(img, (coverMap && coverMap[slug]) || '')
    let duration = ''
    a.find('span').each((_, sp) => {
      const t = $(sp).text().trim()
      if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(t)) duration = t
    })
    const detailUrl = appConfig.site + href
    const date = (dateMap && dateMap[slug]) || ''
    const remarks = [date, duration].filter(Boolean).join(' · ')
    cards.push({
      vod_id: detailUrl,
      vod_name: title,
      vod_pic: cover,
      vod_remarks: remarks,
      ext: {
        url: detailUrl,
        slug: slug,
      },
    })
  })
  return cards
}

async function getConfig() {
  return jsonify(appConfig)
}

async function getCards(ext) {
  ext = argsify(ext)
  let cards = []
  const page = ext.page || 1

  // 全部走 HTML 列表页 + type=free（2026-12-16 改）：
  // 标签分类 /videos?tag=<slug>&type=free；最新 /videos?type=free；
  // 最热 /videos?type=free&sort=trending。原列表 API /api/videos
  // 不认 type，48 条里免费只剩 0-14 条（最新第 2 页实测 0 条），
  // 列表又薄又会翻到空页；HTML 页 type=free 每页 24 条全免费
  // （实测 creditCost:0,isPremium:!1 共 24 条），代码付费过滤兜底。
  let url = appConfig.site + '/videos?type=free'
  if (ext.tag) url += '&tag=' + encodeURIComponent(ext.tag)
  else if (ext.sort === 'trending') url += '&sort=trending'
  if (page > 1) url += '&page=' + page

  try {
    const { data } = await $fetch.get(url, {
      headers: {
        'User-Agent': UA,
        'Referer': appConfig.site + '/',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    })
    const html = typeof data === 'string' ? data : JSON.stringify(data || '')
    const $ = cheerio.load(html)
    cards = parseTagCards($, buildCostMap(html), buildCoverMap(html), buildDateMap(html))
    $print('抓到视频数量: ' + cards.length)
  } catch (e) {
    $print('getCards 错误: ' + e)
  }

  return jsonify({
    list: cards,
  })
}

async function getTracks(ext) {
  ext = argsify(ext)
  const url = ext.url
  return jsonify({
    list: [
      {
        title: '在线播放',
        tracks: [
          {
            name: '播放',
            pan: '',
            ext: {
              url: url,
              referer: appConfig.site + '/',
            },
          },
        ],
      },
    ],
  })
}

// 从响应头里按名字取 Location（不区分大小写）
function pickHeader(headers, name) {
  if (!headers || typeof headers !== 'object') return ''
  if (headers[name]) return String(headers[name])
  var lower = name.toLowerCase()
  for (var k in headers) {
    if (k && k.toLowerCase() === lower) return String(headers[k])
  }
  return ''
}

// 从 $fetch 响应对象里能拿到的任何字段里找最终地址。
// 不同运行环境字段名不一样，这里把常见的都试一遍。
function finalUrlFromResponse(res) {
  if (!res || typeof res !== 'object') return ''
  var cands = [
    res.url, res.responseUrl, res.responseURL, res.finalUrl,
    res.finalURL, res.requestUrl, res.effectiveUrl,
  ]
  for (var i = 0; i < cands.length; i++) {
    if (cands[i] && String(cands[i]).indexOf('http') === 0) return String(cands[i])
  }
  var req = res.request
  if (req && typeof req === 'object') {
    if (req.url && String(req.url).indexOf('http') === 0) return String(req.url)
    if (req.responseURL && String(req.responseURL).indexOf('http') === 0) return String(req.responseURL)
    if (req.res && req.res.responseUrl && String(req.res.responseUrl).indexOf('http') === 0) return String(req.res.responseUrl)
  }
  return ''
}

// 把可能是相对地址的 Location 解析成绝对地址
function resolveLocation(base, loc) {
  if (!loc) return ''
  var l = String(loc).trim()
  if (!l) return ''
  if (l.indexOf('http://') === 0 || l.indexOf('https://') === 0) return l
  if (l.indexOf('//') === 0) return 'https:' + l
  var m = String(base).match(/^(https?:\/\/[^\/]+)/)
  var origin = m ? m[1] : ''
  if (l.charAt(0) === '/') return origin + l
  var b = String(base).split('?')[0]
  var slash = b.lastIndexOf('/')
  return (slash > 0 ? b.slice(0, slash + 1) : origin + '/') + l
}

async function resolveGofileRedirect(url, referer) {
  if (!url || url.indexOf('gofile.io') === -1) return url
  var headers = {
    'User-Agent': UA,
    'Referer': referer,
    'Range': 'bytes=0-0',
  }
  // gofile 跳转目标每个文件都不一样（实测有 file-na-chi-1、file-eu-par-1，
  // 还有 store-na-phx-4、store-eu-par-6、store10 等中间站），不能靠猜
  // 主机名，必须一跳一跳真拿到 Location。循环最多 5 跳：每跳都尽量
  // 不跟随跳转、直接读 302 的 Location；某跳无 Location 说明已直出，
  // 该跳地址就是最终地址。
  var current = url
  for (var hop = 0; hop < 5; hop++) {
    var loc = ''
    // a) 标准 fetch（若运行环境提供）
    try {
      if (typeof fetch === 'function') {
        var fr = await fetch(current, { method: 'GET', headers: headers, redirect: 'manual' })
        if (fr && fr.headers) {
          if (typeof fr.headers.get === 'function') loc = fr.headers.get('location') || fr.headers.get('Location') || ''
          else loc = pickHeader(fr.headers, 'location')
        }
        if (!loc && fr && fr.url && String(fr.url).indexOf('http') === 0 && fr.url !== current) return String(fr.url)
      }
    } catch (e) {}
    // b) $fetch 不跟随跳转
    if (!loc) {
      try {
        var res = await $fetch.get(current, { headers: headers, redirect: 'manual' })
        loc = pickHeader(res && res.headers, 'location')
        if (!loc) {
          var fin = finalUrlFromResponse(res)
          if (fin && fin !== current) return fin
        }
      } catch (e) {
        try {
          loc = pickHeader(e && e.response && e.response.headers, 'location')
        } catch (_) {}
      }
    }
    if (!loc) break
    var next = resolveLocation(current, loc)
    if (!next || next === current) break
    current = next
  }
  if (current !== url) return current
  // 跟随一次跳转，从响应对象里找最终地址（旧兜底）
  try {
    var res2 = await $fetch.get(url, { headers: headers })
    var fin2 = finalUrlFromResponse(res2)
    if (fin2 && fin2 !== url) return fin2
    var loc2 = pickHeader(res2 && res2.headers, 'location')
    if (loc2) {
      var n2 = resolveLocation(url, loc2)
      if (n2 && n2 !== url) return n2
    }
  } catch (e) {
    try {
      var loc3 = pickHeader(e && e.response && e.response.headers, 'location')
      if (loc3) {
        var n3 = resolveLocation(url, loc3)
        if (n3 && n3 !== url) return n3
      }
    } catch (_) {}
  }
  return url
}

function extractGofileMp4(html) {
  if (!html || typeof html !== 'string') return ''
  // 详情页 SSR 数据里的 videoUrl 是完整视频；收费视频这里是 null，
  // 预览地址在 previewVideoUrl / previewUrls 里，不取。
  const m = html.match(/videoUrl:"(https?:\/\/[^"]+\.mp4[^"]*)"/)
  if (m && m[1] && m[1].indexOf('preview') === -1) return m[1]
  // 兜底：主播放器 <video src="...gofile...mp4">
  const v = html.match(/<video[^>]*src="(https?:\/\/[^"]*gofile\.io[^"]+\.mp4[^"]*)"/i)
  if (v && v[1]) return v[1]
  return ''
}

async function getPlayinfo(ext) {
  ext = argsify(ext)
  let targetUrl = ext.url
  let referer = ext.referer || (appConfig.site + '/')
  let finalMediaUrl = ''

  try {
    if (targetUrl && /\.(m3u8|mp4)(\?|#|$)/i.test(targetUrl)) {
      finalMediaUrl = targetUrl
    } else if (targetUrl) {
      const { data } = await $fetch.get(targetUrl, {
        headers: {
          'User-Agent': UA,
          'Referer': referer,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      })
      const html = typeof data === 'string' ? data : JSON.stringify(data || '')
      finalMediaUrl = extractGofileMp4(html)
      if (finalMediaUrl && finalMediaUrl.indexOf('gofile.io') !== -1) {
        // 用详情页地址当 Referer 跟随一次 302，拿最终 file-*.gofile.io 地址
        finalMediaUrl = await resolveGofileRedirect(finalMediaUrl, targetUrl)
      }
    }

    if (finalMediaUrl) {
      $print('提取到直链: ' + finalMediaUrl)
    } else {
      $print('该视频需积分/未公开直链，返回空列表')
    }
  } catch (e) {
    $print('getPlayinfo 错误: ' + e)
  }

  return jsonify({
    urls: finalMediaUrl ? [finalMediaUrl] : [],
    headers: [{
      'User-Agent': UA,
      'Referer': targetUrl || (appConfig.site + '/'),
    }],
  })
}

async function search(ext) {
  ext = argsify(ext)
  let cards = []
  const text = ext.text || ''
  if (!text) return jsonify({ list: cards })

  // 搜索改走网页版搜索页 /search?q=<词>&type=free（2026-12-16，
  // 与 koreanbj.js 同款）：搜索 API /api/search 硬上限 12 条且不认
  // page，实测搜 BJ 的 12 条里 11 条是 creditCost:0,isPremium:true
  // 的会员视频、1 条收费，免费过滤后剩 0 条，搜索直接变空。
  // 搜索页 type=free 每页 24 条全免费（实测 creditCost:0,
  // isPremium:!1 共 24 条），卡片与标签页同结构，复用 parseTagCards，
  // RSC 付费过滤作兜底。电视不传 page，一次调用内 25 秒聚合，
  // page>1 返回空。page=1 不带 page 参数（带了会 307 跳规范地址）。
  const page = ext.page || 1
  if (page > 1) return jsonify({ list: cards })
  const seen = {}
  const T0 = Date.now()
  const TIME_BUDGET_MS = 25000

  for (let p = 1; ; p++) {
    if (Date.now() - T0 > TIME_BUDGET_MS) break
    let url = appConfig.site + '/search?q=' + encodeURIComponent(text) + '&type=free'
    if (p > 1) url += '&page=' + p
    try {
      const { data } = await $fetch.get(url, {
        headers: {
          'User-Agent': UA,
          'Referer': appConfig.site + '/',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
      })
      const html = typeof data === 'string' ? data : JSON.stringify(data || '')
      const $ = cheerio.load(html)
      const got = parseTagCards($, buildCostMap(html), buildCoverMap(html), buildDateMap(html))
      let added = 0
      got.forEach((c) => {
        if (!seen[c.vod_id]) { seen[c.vod_id] = true; cards.push(c); added++ }
      })
      $print('搜索第 ' + p + ' 页: ' + got.length + ' 条，新增 ' + added + ' 条')
      if (added === 0) break
    } catch (e) {
      $print('search 第 ' + p + ' 页错误: ' + e)
      break
    }
  }

  $print('搜索到视频数量: ' + cards.length)
  return jsonify({
    list: cards,
  })
}
