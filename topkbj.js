// topkbj.js — TopKBJ 的 XPTV JS 扩展源
// 站点：https://topkbj.com ，Next.js 服务端渲染
// 实测结构（2026-11-27）：
//   列表：/latest?page=N（共约 10659 条），卡片 .video-grid a[href^="/video/"]，
//         img alt=标题、src=封面（相对路径）、时长徽标、演员、日期。
//         分类：/tag/pandatv（PandaTV）；站方 sitemap 列出的平台 tag
//         共 5 个（2026-12-04 核实）：pandatv、flextv、popkontv、
//         sooplive、twitch，全部已做成 tab（flextv 仅 13 条、popkontv
//         仅 8 条，第 2 页为空即到底）。站方无热门排行：/popular、
//         /trending、/most-viewed、/hot、/top 均为 404，/latest?sort=*
//         参数被忽略、顺序与最新完全相同，所以加不了最热。
//   搜索：/search?q=<关键词>，同一套卡片。
//   详情：/video/<slug>，播放器是
//         <iframe src="/api/video-player?url=<编码的 playerrecord 地址>">。
//         2026-12-10 故障：/api/video-player 返回 200 但正文不再含 m3u8，
//         页面里写死 "StreamOrigin API returned HTTP 404"（站方服务端
//         解析挂了，fresh=1 也一样），老正则提不到直链；旧 m3u8 宿主
//         so279tk.cc 根域名也已不通。真正能走通的是播放页自己的客户端
//         流程：直取 video.playerrecord.cfd/e/<code> 拿到 ad 令牌，再带
//         ad+ref 取一遍，读 <script id="so-play"> 里 data.hls（带签名的
//         master.m3u8，在 o11/t3.so279tk.cc 上，实测 200、真 #EXTM3U）。
//         getPlayinfo 先走老路，提不到再走这条兜底。
//   2026-12-19 故障：播放全灭。实测播放页第一遍 #so-play 的
//         data.hls/mp4 为空字符串，同时给 data.ad（adgate 令牌）和
//         新增的 data.view（view 令牌）；只带 ad+ref 再取返回
//         {"error":"The player has not checked in yet, please try
//         again"}。站方客户端 JS 的兜底是把 view 也带上再取一遍，
//         实测 ad+view（带不带 ref 都行）即返回 data.hls 带签名
//         master.m3u8（o17.so279tk.cc，仍是 so279tk.cc 子域）。
//         所以兜底请求必须 ad+view 一起带，缺 view 必失败。
//   2026-12-20 故障：站方又改一层，光带 ad+view 取链回
//         {"error":"...link has expired..."}，必须先按站方网页
//         自己的流程打卡：POST https://embedorigin.cc/app/v1/play/
//         <code>/beat，JSON 体带 view 令牌（session 随机串、
//         watched_sec/adblock/ref/pos/len 照客户端填），打卡成功
//         （204）后再带 ad+view+ref 取一遍才返回 hls。实测最新
//         两条+老视频均通，流域名仍 so279tk.cc 子域。
//
// 依赖：运行环境提供的 createCheerio()、$fetch、jsonify、argsify、$print。

const cheerio = createCheerio()
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

const appConfig = {
  ver: 1,
  title: 'TopKBJ',
  site: 'https://topkbj.com',
  tabs: [
    {
      name: '最新',
      ext: {
        id: '/latest',
      },
    },
    {
      name: 'PandaTV',
      ext: {
        id: '/tag/pandatv',
      },
    },
    {
      name: 'FlexTV',
      ext: {
        id: '/tag/flextv',
      },
    },
    {
      name: 'PopkonTV',
      ext: {
        id: '/tag/popkontv',
      },
    },
    {
      name: 'SoopLive',
      ext: {
        id: '/tag/sooplive',
      },
    },
    {
      name: 'Twitch',
      ext: {
        id: '/tag/twitch',
      },
    },
  ],
}

function normalizeUrl(rawUrl, baseUrl) {
  let u = String(rawUrl || '').trim()
  if (!u) return ''
  if (u.startsWith('http://') || u.startsWith('https://')) return u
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
  $('.video-grid a[href^="/video/"]').each((_, el) => {
    const a = $(el)
    const href = a.attr('href') || ''
    if (!href || seen[href]) return
    const img = a.find('img').first()
    const title = (img.attr('alt') || a.find('h3').first().text() || '').trim()
    if (!title) return
    seen[href] = true
    let duration = ''
    a.find('div').each((_, dv) => {
      const t = $(dv).text().trim()
      if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(t)) duration = t
    })
    // 上传日期：卡片底部 text-gray-500 的 span（如 2026-12-08），
    // 是传到站上的时间；标题末尾的日期（如 2026-12-01）是原视频
    // 自己的日期，两者不一样，不能拿标题日期当上传日期
    let date = ''
    const dateText = a.find('span.text-gray-500').first().text().trim()
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateText)) date = dateText
    const remarks = [date, duration].filter(Boolean).join(' · ')
    const detailUrl = normalizeUrl(href)
    cards.push({
      vod_id: detailUrl,
      vod_name: title,
      vod_pic: normalizeUrl(img.attr('src') || ''),
      vod_remarks: remarks,
      ext: {
        url: detailUrl,
      },
    })
  })
  return cards
}

async function getCards(ext) {
  ext = argsify(ext)
  let cards = []
  let { page = 1, id } = ext
  let url = appConfig.site + id
  if (page > 1) {
    url = url + (id.indexOf('?') !== -1 ? '&page=' + page : '?page=' + page)
  }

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
    cards = parseCards($)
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
  let tracks = []

  try {
    const { data } = await $fetch.get(url, {
      headers: {
        'User-Agent': UA,
        'Referer': appConfig.site + '/',
      },
    })
    const html = typeof data === 'string' ? data : JSON.stringify(data || '')
    const $ = cheerio.load(html)
    let playerUrl = ''
    $('iframe').each((_, el) => {
      const src = $(el).attr('src') || ''
      if (src.indexOf('video-player?url=') !== -1) playerUrl = normalizeUrl(src, url)
    })
    if (!playerUrl) {
      const firstSrc = $('iframe').first().attr('src') || ''
      if (firstSrc) playerUrl = normalizeUrl(firstSrc, url)
    }
    // 2026-12-16 改版：详情页 RSC 嵌多段 videoUrl（playerrecord，
    // 每段约 1 小时，长视频十几段）。拆成多个选项逐段播，
    // 不拆只能播第一段。按出现顺序去重（contentUrl 会重复第一段）。
    const segRe = /videoUrl\\?":\\?"(https?:\/\/[^"\\]*playerrecord[^"\\]*)\\?"/g
    const segs = []
    const seenSeg = {}
    let sm
    while ((sm = segRe.exec(html)) !== null) {
      if (sm[1] && !seenSeg[sm[1]]) { seenSeg[sm[1]] = true; segs.push(sm[1]) }
    }
    if (segs.length > 1) {
      segs.forEach((seg, i) => {
        tracks.push({
          name: '第' + (i + 1) + '段',
          pan: '',
          ext: { url: seg, referer: url },
        })
      })
      return jsonify({ list: [{ title: '在线播放', tracks: tracks }] })
    }
    if (segs.length === 1 && !playerUrl) playerUrl = segs[0]
    tracks.push({
      name: '播放',
      pan: '',
      ext: {
        url: playerUrl || url,
        referer: url,
      },
    })
  } catch (e) {
    $print('getTracks 错误: ' + e)
    tracks.push({
      name: '播放',
      pan: '',
      ext: {
        url: url,
        referer: appConfig.site + '/',
      },
    })
  }

  return jsonify({
    list: [
      {
        title: '在线播放',
        tracks: tracks,
      },
    ],
  })
}

function extractM3u8(html) {
  if (!html || typeof html !== 'string') return ''
  const m = html.match(/https?:\/\/[^\s"'<>\\]+?\.m3u8(?:[?#][^\s"'<>\\]*)?/)
  return m ? m[0] : ''
}

// StreamOrigin 播放页 ad 令牌："ad":"<base64>.<sig>"
function extractAdToken(html) {
  if (!html || typeof html !== 'string') return ''
  const m = html.match(/"ad"\s*:\s*"([^"]+)"/)
  return m ? m[1] : ''
}

// 播放页 <script id="so-play">{"data": {...hls/mp4...}}</script>
function extractSoPlay(html) {
  if (!html || typeof html !== 'string') return null
  const m = html.match(/<script[^>]*id=["']so-play["'][^>]*>([\s\S]*?)<\/script>/i)
  if (!m) return null
  try {
    const obj = JSON.parse(m[1])
    return (obj && obj.data) ? obj.data : obj
  } catch (e) {
    return null
  }
}

// 播放页客户端解析流程（2026-12-10 实测，2026-12-20 更新）：直取
// embed 页拿 ad/view 令牌，先 POST beat 打卡（2026-12-20 起站方
// 要求，不打卡带 ad+view 取链回 link has expired），再带
// ad+view+ref 取一遍，读 #so-play 里 data.hls（带签名
// master.m3u8）；rn/fb 若第一遍给了也照站方客户端一并带上。
async function beatCheckIn(embedUrl, so, referer) {
  try {
    const code = (so && so.file_code) || (embedUrl.match(/\/e\/([^/?#]+)/) || [])[1]
    if (!code || !so || !so.view) return false
    const session = Math.random().toString(36).slice(2) + Date.now().toString(36)
    const res = await $fetch.post(
      'https://embedorigin.cc/app/v1/play/' + encodeURIComponent(code) + '/beat',
      JSON.stringify({
        session: session,
        watched_sec: 0,
        adblock: false,
        ref: referer,
        pos: 0,
        len: Math.floor((so && so.duration) || 0),
        view: so.view,
      }),
      {
        headers: {
          'User-Agent': UA,
          'Referer': embedUrl,
          'Content-Type': 'application/json',
        },
      }
    )
    return !res || !res.status || res.status < 400
  } catch (e) {
    $print('beat 打卡错误: ' + e)
    return false
  }
}

async function resolveStreamOrigin(embedUrl, referer) {
  try {
    const { data } = await $fetch.get(embedUrl, {
      headers: {
        'User-Agent': UA,
        'Referer': referer,
      },
    })
    const html = typeof data === 'string' ? data : JSON.stringify(data || '')
    let found = extractM3u8(html)
    if (found) return found
    const so = extractSoPlay(html)
    if (so && (so.hls || so.mp4)) return so.hls || so.mp4
    const ad = (so && so.ad) || extractAdToken(html)
    if (!ad) return ''
    const sep = embedUrl.indexOf('?') !== -1 ? '&' : '?'
    let url2 = embedUrl + sep + 'ad=' + encodeURIComponent(ad) + '&ref=' + encodeURIComponent(referer)
    if (so && so.view) url2 += '&view=' + encodeURIComponent(so.view)
    if (so && so.rn) url2 += '&rn=' + encodeURIComponent(so.rn)
    if (so && so.fb) url2 += '&fb=' + encodeURIComponent(so.fb)
    // 先打卡再取链；取不到再打一次卡重试一遍（照站方客户端兜底）。
    for (let attempt = 0; attempt < 3; attempt++) {
      await beatCheckIn(embedUrl, so, referer)
      const res2 = await $fetch.get(url2, {
        headers: {
          'User-Agent': UA,
          'Referer': referer,
        },
      })
      const html2 = typeof res2.data === 'string' ? res2.data : JSON.stringify(res2.data || '')
      found = extractM3u8(html2)
      if (found) return found
      const so2 = extractSoPlay(html2)
      if (so2 && (so2.hls || so2.mp4)) return so2.hls || so2.mp4
    }
    return ''
  } catch (e) {
    $print('resolveStreamOrigin 错误: ' + e)
    return ''
  }
}

async function getPlayinfo(ext) {
  ext = argsify(ext)
  let targetUrl = ext.url
  let referer = ext.referer || (appConfig.site + '/')
  let finalMediaUrl = ''
  let playReferer = referer

  try {
    if (targetUrl && /\.m3u8(\?|#|$)/i.test(targetUrl)) {
      finalMediaUrl = targetUrl
    } else if (targetUrl) {
      // 目标是详情页：先找播放器 iframe，再取播放器页里的 m3u8
      let playerUrl = targetUrl
      if (targetUrl.indexOf('video-player?url=') === -1) {
        const { data } = await $fetch.get(targetUrl, {
          headers: {
            'User-Agent': UA,
            'Referer': referer,
          },
        })
        const html = typeof data === 'string' ? data : JSON.stringify(data || '')
        const $ = cheerio.load(html)
        let found = ''
        $('iframe').each((_, el) => {
          const src = $(el).attr('src') || ''
          if (src.indexOf('video-player?url=') !== -1) found = normalizeUrl(src, targetUrl)
        })
        if (found) playerUrl = found
        // 2026-12-16 站方改版：详情页不再有 video-player iframe，
        // RSC 数据里直接嵌多段 videoUrl:"https://video.playerrecord
        // .cfd/e/<code>"（每段约 1 小时）。取第一段当 embed 地址，
        // 后面走 StreamOrigin ad 令牌解析。注意只能播第一段，
        // 多段合并待后续（getTracks 拆分）。
        if (!found) {
          const vm = html.match(/videoUrl\\?":\\?"(https?:\/\/[^"\\]*playerrecord[^"\\]*)\\?"/)
          if (vm && vm[1]) playerUrl = vm[1]
        }
      }
      playReferer = playerUrl
      const { data } = await $fetch.get(playerUrl, {
        headers: {
          'User-Agent': UA,
          'Referer': referer,
        },
      })
      const html = typeof data === 'string' ? data : JSON.stringify(data || '')
      finalMediaUrl = extractM3u8(html)
      // 老路提不到直链（2026-12-10 起 /api/video-player 正文不再含
      // m3u8）：从 video-player?url= 参数里解出 StreamOrigin embed
      // 地址，走播放页 ad 令牌解析流程兜底。
      if (!finalMediaUrl) {
        let embedUrl = ''
        const qm = playerUrl.match(/[?&]url=([^&]+)/)
        if (qm) {
          try { embedUrl = decodeURIComponent(qm[1]) } catch (e) { embedUrl = qm[1] }
        } else if (playerUrl.indexOf('playerrecord') !== -1 || playerUrl.indexOf('streamorigin') !== -1) {
          embedUrl = playerUrl
        } else if (targetUrl.indexOf('playerrecord') !== -1 || targetUrl.indexOf('streamorigin') !== -1) {
          embedUrl = targetUrl
        }
        if (embedUrl) {
          $print('老路提不到直链，走 StreamOrigin 兜底: ' + embedUrl)
          finalMediaUrl = await resolveStreamOrigin(embedUrl, referer)
          if (finalMediaUrl) playReferer = embedUrl
        }
      }
    }

    if (finalMediaUrl) {
      $print('提取到直链: ' + finalMediaUrl)
    } else {
      $print('未能提取到 m3u8 直链，返回空列表')
    }
  } catch (e) {
    $print('getPlayinfo 错误: ' + e)
  }

  return jsonify({
    urls: finalMediaUrl ? [finalMediaUrl] : [],
    headers: [{
      'User-Agent': UA,
      'Referer': playReferer,
      'Origin': appConfig.site,
    }],
  })
}

async function search(ext) {
  ext = argsify(ext)
  let cards = []
  const text = ext.text || ''
  if (!text) return jsonify({ list: cards })
  const page = ext.page || 1

  // 服务端聚合搜索（2026-12-04）：电视实测确认 XPTV 在搜索结果往下翻时
  // 不给 search() 传 page，搜索只显示第 1 页。所以第 1 页调用内连续拉
  // 后面几页，把条目堆在一起一次返回；page>1 直接返回空（第 1 页
  // 已把聚合结果全给了，避免重复）。不设页数上限（2026-12-07 用户
  // 要求：有多少给多少），但按时间截断：电视等不了太久，25 秒内拉到
  // 多少就返回多少，小词本来就几页不受影响，照样全量。
  // 2026-12-04 用户要求拉满：免费的有多少给多少。
  // 本源无付费过滤：搜索卡片全部可播，直接全收。
  if (page > 1) return jsonify({ list: cards })
  const seen = {}
  const T0 = Date.now()
  const TIME_BUDGET_MS = 25000

  for (let p = 1; ; p++) {
    if (Date.now() - T0 > TIME_BUDGET_MS) break
    // 搜索翻页：&page=N，实测第 2 页 24 条全新、0 重叠。
    let url = appConfig.site + '/search?q=' + encodeURIComponent(text)
    if (p > 1) url += '&page=' + p

    try {
      const { data } = await $fetch.get(url, {
        headers: {
          'User-Agent': UA,
          'Referer': appConfig.site + '/',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      })
      const html = typeof data === 'string' ? data : JSON.stringify(data || '')
      const $ = cheerio.load(html)
      // parseCards 内已做页内去重；这里再做跨页去重。
      const pageCards = parseCards($)
      let added = 0
      pageCards.forEach((c) => {
        if (seen[c.vod_id]) return
        seen[c.vod_id] = true
        added++
        cards.push(c)
      })
      // 本页一个新条目都没加（已到底或无结果），不用再往后拉
      if (added === 0) break
    } catch (e) {
      $print('search 错误: ' + e)
      break
    }
  }

  return jsonify({
    list: cards,
  })
}
