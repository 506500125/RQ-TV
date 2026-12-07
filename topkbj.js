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
//         <iframe src="/api/video-player?url=<编码的 playerrecord 地址>">，
//         取该地址返回的 HTML 里有直链 master.m3u8（so279tk.cc，
//         实测 200、真 #EXTM3U 清单）。每次点播现取现解。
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
    const detailUrl = normalizeUrl(href)
    cards.push({
      vod_id: detailUrl,
      vod_name: title,
      vod_pic: normalizeUrl(img.attr('src') || ''),
      vod_remarks: duration,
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
