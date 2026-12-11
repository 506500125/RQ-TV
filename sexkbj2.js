// sexkbj2.js — SexKBJ 的 XPTV JS 扩展源
// 格式：XPTV 扩展（getConfig / getCards / getTracks / getPlayinfo / search），
// 与仓库里已有的 sexkbj.js 同一套写法，my.json 里用 api "csp_sexkbj2" 注册。
// 站点：https://sexkbj.com ，WordPress 视频站
// 实测结构（2026-11-27）：
//   列表：<article class="... thumb-block ...">，内含详情链接、标题、封面（data-src）、
//         时长 <span class="duration">
//   分类：/category/korean-bj/ /category/korean-amateur/ /category/afreecatv/
//         /category/premium/ ，翻页 /category/<slug>/page/<n>/；
//         首页（最新 tab）是 WP 自定义模板，/page/<n>/ 翻页被忽略、
//         第 2 页与第 1 页完全相同（2026-12-04 实测），最新 tab 已改走
//         WP REST API /wp-json/wp/v2/posts（实测第 2 页 0 重叠）。
//   搜索：/?s=<关键词>，翻页 /page/N/?s=<关键词>（站内分页链接的写法）；
//         电视实测（2026-12-04）确认 XPTV 搜索下拉不传 page，search() 已改
//         为服务端聚合：第 1 页调用内连拉 3 页、凑够 24 条一次返回。
//   详情：播放器是 <IFRAME SRC="https://hgcloud.to/e/<id>">（2026-12-04 起
//         站方改用 hgcloud 系，不再是 sexkbj.top/embed；hgcloud 页只有
//         452 字节 Loading 壳 + /main.js，main.js 只是 JS 跳转到主域名
//         hanerix.com / audinifer.com / vibuxer.com，同路径继续，
//         真播放页仍是 VidHide 式打包 JS，fetchEmbedM3u8 会按主域名
//         逐个试、解包取出 hls2 的带签名 master.m3u8 再交给播放器。
//         签名有时效（约 36 小时），每次播放都要现取现解，不能写死。
//         注意：这台服务器直接请求这条 m3u8 会返回 403（CDN 似乎按 IP/ASN 校验），
//         电视上的家宽 IP 不一定一样，到底能不能播要在电视上实测。
//
// 依赖：运行环境提供的 createCheerio()、$fetch、jsonify、argsify、$print。

const cheerio = createCheerio()
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

const appConfig = {
  ver: 1,
  title: 'SexKBJ2',
  site: 'https://sexkbj.com',
  tabs: [
    {
      name: '最新',
      ext: {
        id: '/',
      },
    },
    {
      name: '最热',
      ext: {
        id: '/?filter=most-viewed',
      },
    },
    {
      name: 'Korean BJ',
      ext: {
        id: '/category/korean-bj/',
      },
    },
    {
      name: 'Korean Amateur',
      ext: {
        id: '/category/korean-amateur/',
      },
    },
    {
      name: 'AFREECATV',
      ext: {
        id: '/category/afreecatv/',
      },
    },
    {
      name: 'Premium',
      ext: {
        id: '/category/premium/',
      },
    },
  ],
}

function normalizeUrl(rawUrl, baseUrl) {
  let u = String(rawUrl || '').trim()
  if (!u) return ''
  u = u.replace(/\\\//g, '/')
  if (u.startsWith('http://') || u.startsWith('https://')) {
    return u
  }
  if (u.startsWith('//')) {
    return 'https:' + u
  }
  if (u.startsWith('/')) {
    const m = String(baseUrl || appConfig.site).match(/^(https?:\/\/[^/]+)/i)
    return (m ? m[1] : appConfig.site) + u
  }
  return appConfig.site + '/' + u.replace(/^\.?\//, '')
}

function isDirectMediaUrl(u) {
  if (!u || typeof u !== 'string') return false
  return /\.(m3u8|mp4)(\?|$)/i.test(u)
}

function extractStreamUrl(text) {
  if (!text || typeof text !== 'string') return ''
  const cleaned = text.replace(/\\\//g, '/')

  // 注意：站内封面叫 <名字>.mp4.jpg / <名字>.mp4-640x360.jpg，.mp4 后面必须
  // 是 ?、#、引号、空白或结尾才算真正的流地址，否则会把封面图当成视频。
  const patterns = [
    /(https?:\/\/[^"'\\\s<>]+?sexkbj\.top[^"'\\\s<>]*?\.m3u8(?=[?#"'\\\s<>]|$)[^"'\\\s<>]*)/i,
    /(https?:\/\/[^"'\\\s<>]+?index-v1-a1\.m3u8(?=[?#"'\\\s<>]|$)[^"'\\\s<>]*)/i,
    /(https?:\/\/[^"'\\\s<>]+?master\.m3u8(?=[?#"'\\\s<>]|$)[^"'\\\s<>]*)/i,
    /(https?:\/\/[^"'\\\s<>]+?\.m3u8(?=[?#"'\\\s<>]|$)[^"'\\\s<>]*)/i,
    /(https?:\/\/[^"'\\\s<>]+?\.mp4(?=[?#"'\\\s<>]|$)[^"'\\\s<>]*)/i,
  ]

  for (const reg of patterns) {
    const m = cleaned.match(reg)
    if (m && m[1]) {
      return m[1]
    }
  }
  return ''
}

// VidHide embed 页的播放地址藏在一段 Dean Edwards 打包代码里：
// eval(function(p,a,c,k,e,d){...}('...',36,603,'词|典'.split('|'),0,{}))
// 打包后的原文里根本没有完整的 m3u8 地址，所以上面那个正则在 embed 页上
// 永远匹配不到。把打包代码按字典一次还原，就能拿到 JWPlayer 的 links.hls2
//（带签名的 master.m3u8，签名里有生成时间 s 和 36 小时有效期 e，
// 每次播放都要现取现解，不能写死）。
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
    // 一次性按词替换，避免还原出来的词被二次替换
    return p.replace(/\b\w+\b/g, function (w) {
      return Object.prototype.hasOwnProperty.call(d, w) ? d[w] : w
    })
  } catch (e) {
    return ''
  }
}

function extractM3u8FromEmbed(html) {
  if (!html || typeof html !== 'string') return ''
  const unpacked = unpackPackedJs(html)
  if (!unpacked) return ''
  // 优先取带签名的 master.m3u8（hls2）；hls3 是 master.txt，不作首选
  const m = unpacked.match(/https?:\/\/[^\s"'<>]+?\.m3u8(?:[?#][^\s"'<>]*)?/)
  return m ? m[0] : ''
}

// hgcloud.to 系 embed 的跳转壳（2026-12-04 修）：详情页 iframe 是
// https://hgcloud.to/e/<id>，该页只有 Loading 壳 + /main.js，main.js
// （混淆代码，webcrack 解出）只是 JS 跳转：hostname 在
// hgcloud.to / hglink.to / dhcplay.com 时随机挑一个主域名
// hanerix.com / audinifer.com / vibuxer.com，同路径继续；
// 真播放页仍是 VidHide 式打包 JS，现有 unpackPackedJs 可直接解。
// 服务端 fetch 不执行 JS，所以这里直接按主域名逐个试；
// 旧的 sexkbj.top/embed 地址不受影响，走原路直接取。
const HG_SHELL_HOSTS = ['hgcloud.to', 'hglink.to', 'dhcplay.com']
const HG_MAIN_DOMAINS = ['hanerix.com', 'audinifer.com', 'vibuxer.com']

async function fetchEmbedM3u8(embedUrl) {
  let urls = [embedUrl]
  const hm = String(embedUrl || '').match(/^https?:\/\/([^\/]+)(\/[^?#]*)(\?[^#]*)?/i)
  if (hm && HG_SHELL_HOSTS.indexOf(hm[1].toLowerCase()) !== -1) {
    const path = (hm[2] || '') + (hm[3] || '')
    urls = HG_MAIN_DOMAINS.map((d) => 'https://' + d + path)
  }
  for (const url of urls) {
    try {
      const { data } = await $fetch.get(url, {
        headers: {
          'User-Agent': UA,
          'Referer': 'https://sexkbj.com/',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      })
      const m3u8 = extractM3u8FromEmbed(data)
      if (m3u8) return m3u8
    } catch (e) {}
  }
  return ''
}

async function getConfig() {
  return jsonify(appConfig)
}

// 列表翻页地址（2026-11-30 修）：WordPress 归档翻页用 /page/N/ 路径
// （或 ?paged=N），?page=N 会被忽略、永远返回第 1 页——之前最热
// 分类就是这么被卡在第 1 页的。带 ? 的 id（如 /?filter=most-viewed）
// 要把 /page/N/ 插到查询串前面：/page/2/?filter=most-viewed。
function listPageUrl(id, page) {
  if (page <= 1) return appConfig.site + id
  const q = id.indexOf('?')
  if (q !== -1) {
    const path = id.slice(0, q).replace(/\/?$/, '/')
    return appConfig.site + path + 'page/' + page + '/?' + id.slice(q + 1)
  }
  return appConfig.site + id.replace(/\/?$/, '/') + 'page/' + page + '/'
}

// 最新 tab（id '/'）走 WP REST API（2026-12-04 修）：首页是 WP 自定义模板，
// /page/N/ 翻页被忽略、第 2 页与第 1 页完全相同；REST 接口
// /wp-json/wp/v2/posts?per_page=30&page=N&_embed=1 实测第 2 页 0 重叠。
// 注意：REST 不给时长，vod_remarks 改用发布日期；封面取 _embedded 里
// wp:featuredmedia 的 source_url。
function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&#038;/g, '&')
    .replace(/&#(\d+);/g, function (_, n) {
      try { return String.fromCharCode(parseInt(n, 10)) } catch (e) { return _ }
    })
}

// 付费帖过滤（2026-12-04 用户要求滤掉）：站方把付费视频的 slug 末尾标
// _premium（如 kbj26112911_..._premium），REST 接口没有明确的付费字段，
// 只能从后缀认；这类视频要会员才能播，列表和搜索里不显示。
// Premium 分类本身就是放付费视频的地方，那个 tab 不过滤。
function isPremiumItem(slugOrHref) {
  const s = String(slugOrHref || '').replace(/\/+$/, '')
  return s.endsWith('_premium')
}

async function fetchRestLatest(page) {
  const url = appConfig.site + '/wp-json/wp/v2/posts?per_page=30&page=' + page + '&_embed=1'
  const { data } = await $fetch.get(url, {
    headers: {
      'User-Agent': UA,
      'Referer': 'https://sexkbj.com/',
      'Accept': 'application/json, */*',
    },
  })
  let posts = data
  if (typeof posts === 'string') {
    try { posts = JSON.parse(posts) } catch (e) { return [] }
  }
  if (!Array.isArray(posts)) return []
  const cards = []
  const seen = {}
  posts.forEach((p) => {
    if (!p || !p.link) return
    if (isPremiumItem(p.slug)) return
    const href = String(p.link)
    if (seen[href]) return
    seen[href] = true
    const title = decodeEntities((p.title && p.title.rendered) || '').replace(/<[^>]+>/g, '').trim()
    if (!title) return
    let cover = ''
    try {
      const media = p._embedded && p._embedded['wp:featuredmedia'] && p._embedded['wp:featuredmedia'][0]
      if (media && media.source_url) cover = String(media.source_url)
    } catch (e) {}
    const date = String(p.date || '').slice(0, 10)
    cards.push({
      vod_id: href,
      vod_name: title,
      vod_pic: cover,
      vod_remarks: date,
      ext: { url: href },
    })
  })
  return cards
}

async function getCards(ext) {
  ext = argsify(ext)
  let cards = []
  let { page = 1, id } = ext

  // 最新 tab（id '/'）走 REST API，首页 HTML 翻页已失效，见 fetchRestLatest
  if (String(id || '') === '/') {
    try {
      cards = await fetchRestLatest(page)
      $print('抓到视频数量: ' + cards.length)
    } catch (e) {
      $print('getCards 错误: ' + e)
    }
    return jsonify({ list: cards })
  }

  let url = listPageUrl(id, page)

  try {
    const { data } = await $fetch.get(url, {
      headers: {
        'User-Agent': UA,
        'Referer': 'https://sexkbj.com/',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    })

    if (data.includes('Just a moment') || data.includes('cf-browser-verification') || data.includes('Checking your browser')) {
      $print('被 Cloudflare 拦截了')
      return jsonify({ list: [] })
    }

    const $ = cheerio.load(data)
    let items = $('article.loop-video, article.thumb-block, .videos-list article, .thumb-block')

    // 站内每页有 6 条重复卡片（同一视频出现两次），seen 去重；
    // _premium 后缀的付费帖滤掉（Premium 分类本身除外）。
    const seen = {}
    const isPremiumTab = String(id || '').indexOf('/premium') !== -1
    items.each((_, el) => {
      const a = $(el).find('a').first()
      let href = a.attr('href') || ''
      let title = a.attr('data-title') || $(el).find('img').attr('alt') || a.attr('title') || ''
      let cover = $(el).find('img.video-main-thumb').attr('src') ||
                 $(el).find('img').attr('src') ||
                 $(el).find('img').attr('data-src') ||
                 $(el).find('img').attr('data-main-thumb') || ''
      let duration = $(el).find('.duration').text().trim() || $(el).find('span.duration').text().trim() || ''

      if (href && title) {
        if (!href.startsWith('http')) href = appConfig.site + href
        if (!isPremiumTab && isPremiumItem(href)) return
        if (seen[href]) return
        seen[href] = true
        // 上传日期：详情页地址里的 /YYYY/MM/DD/（WordPress 发帖日期，
        // 就是传到站上的时间；标题末尾的日期是原视频自己的日期）
        let date = ''
        const dm = href.match(/\/(\d{4})\/(\d{2})\/(\d{2})\//)
        if (dm) date = dm[1] + '-' + dm[2] + '-' + dm[3]
        const remarks = [date, duration].filter(Boolean).join(' · ')
        cards.push({
          vod_id: href,
          vod_name: title.trim(),
          vod_pic: cover,
          vod_remarks: remarks,
          ext: {
            url: href,
          },
        })
      }
    })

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
  let tracks = []
  const url = ext.url

  try {
    const { data } = await $fetch.get(url, {
      headers: {
        'User-Agent': UA,
        'Referer': 'https://sexkbj.com/',
      },
    })

    const directStream = extractStreamUrl(data)
    if (directStream) {
      tracks.push({
        name: '播放',
        pan: '',
        ext: {
          url: directStream,
          referer: 'https://sexkbj.com/',
        },
      })
    } else {
      const $ = cheerio.load(data)
      let candidates = []

      $('iframe').each((_, el) => {
        const src = normalizeUrl($(el).attr('src') || $(el).attr('data-src') || '', url)
        if (src) candidates.push(src)
      })

      $('video source, video').each((_, el) => {
        const src = normalizeUrl($(el).attr('src') || $(el).attr('data-src') || '', url)
        if (src) candidates.push(src)
      })

      $print('详情页候选地址: ' + JSON.stringify(candidates))

      tracks.push({
        name: '播放',
        pan: '',
        ext: {
          url: candidates[0] || url,
          referer: url,
        },
      })
    }
  } catch (e) {
    $print('getTracks 错误: ' + e)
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

async function getPlayinfo(ext) {
  ext = argsify(ext)
  let targetUrl = ext.url
  let referer = ext.referer || 'https://sexkbj.com/'
  let finalMediaUrl = ''
  let playReferer = referer

  try {
    if (isDirectMediaUrl(targetUrl)) {
      finalMediaUrl = targetUrl
    } else if (targetUrl) {
      // 1) 目标就是 embed 页：直接解包取 m3u8（sexkbj.top 的 /embed/
      //    或 hgcloud 系的 /e/<id> 跳转壳，见 fetchEmbedM3u8）
      const isEmbed = targetUrl.indexOf('/embed/') !== -1 ||
        HG_SHELL_HOSTS.some((h) => targetUrl.indexOf('://' + h + '/') !== -1)
      if (isEmbed) {
        finalMediaUrl = await fetchEmbedM3u8(targetUrl)
        playReferer = targetUrl
      }
      // 2) 目标是详情页：先找 iframe，再解包 embed 页
      if (!finalMediaUrl) {
        const { data } = await $fetch.get(targetUrl, {
          headers: {
            'User-Agent': UA,
            'Referer': referer,
          },
        })
        finalMediaUrl = extractStreamUrl(data)
        if (!finalMediaUrl && typeof data === 'string') {
          const $ = cheerio.load(data)
          const nextRaw = $('iframe').first().attr('src') || $('iframe').first().attr('data-src') || ''
          const nextUrl = normalizeUrl(nextRaw, targetUrl)
          if (nextUrl && nextUrl !== targetUrl) {
            $print('检查内层 iframe: ' + nextUrl)
            playReferer = nextUrl
            try {
              finalMediaUrl = await fetchEmbedM3u8(nextUrl)
            } catch (e) {
              finalMediaUrl = ''
            }
            if (!finalMediaUrl) {
              const subRes = await $fetch.get(nextUrl, {
                headers: {
                  'User-Agent': UA,
                  'Referer': targetUrl,
                },
              })
              finalMediaUrl = extractStreamUrl(subRes.data)
            }
          }
        }
      }
    }

    if (finalMediaUrl) {
      $print('提取到直链: ' + finalMediaUrl)
    } else {
      $print('未能提取到 m3u8 直链，返回空列表（播放会黑屏）')
    }
  } catch (e) {
    $print('getPlayinfo 错误: ' + e)
  }

  return jsonify({
    urls: finalMediaUrl ? [finalMediaUrl] : [],
    headers: [{
      'User-Agent': UA,
      'Referer': playReferer,
      'Origin': 'https://sexkbj.top',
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
  // 后面几页，把免费条目堆在一起一次返回；page>1 直接返回空（第 1 页
  // 已把聚合结果全给了，避免重复）。不设页数上限（2026-12-07 用户
  // 要求：有多少给多少），但按时间截断：电视等不了太久，25 秒内拉到
  // 多少就返回多少，小词本来就几页不受影响，照样全量。
  // 2026-12-04 用户要求拉满：免费的有多少给多少。
  // 本源搜索卡片要过 _premium 付费过滤（2026-12-04 用户要求滤掉），
  // 其余全部可播（embed 解包取 m3u8），直接全收。
  if (page > 1) return jsonify({ list: cards })
  const seen = {}
  const T0 = Date.now()
  const TIME_BUDGET_MS = 25000

  for (let p = 1; ; p++) {
    if (Date.now() - T0 > TIME_BUDGET_MS) break
    // 搜索翻页：站内分页链接是 /page/N/?s=<词>，
    // &paged=N 与它返回完全相同的内容，两者都可用，这里用站内链接的写法。
    let url = appConfig.site + '/?s=' + encodeURIComponent(text)
    if (p > 1) url = appConfig.site + '/page/' + p + '/?s=' + encodeURIComponent(text)

    try {
      const { data } = await $fetch.get(url, {
        headers: {
          'User-Agent': UA,
          'Referer': 'https://sexkbj.com/',
        },
      })

      const $ = cheerio.load(data)
      // 无结果时站方页面是 H1 "Nothing found"，但下面还会挂 30 条
      // “最新视频”推荐卡片（同款 article 结构），不拦就会把推荐
      // 当成搜索结果返回（2026-12-04 实测冷门词误返回 30 条）。
      // 第 2 页起无结果会变成 WP 404 页（"Oops! That page can't be
      // found."），同样挂 30 条推荐，一并拦掉。聚合时任一页判到
      // 无结果 H1 即停止继续拉。
      const h1 = $('h1').first().text().trim()
      if (/nothing found|can.t be found/i.test(h1)) break
      let items = $('article.loop-video, article.thumb-block, .videos-list article, .thumb-block')

      // 站内每页有重复卡片（同一视频出现两次），且页间仍有约 6 条重叠，
      // 是站方置顶帖每页都出现造成的；seen 跨页去重。
      let added = 0
      items.each((_, el) => {
        const a = $(el).find('a').first()
        let href = a.attr('href') || ''
        let title = a.attr('data-title') || $(el).find('img').attr('alt') || ''
        let cover = $(el).find('img').attr('src') || $(el).find('img').attr('data-src') || ''
        let duration = $(el).find('.duration').text().trim() || ''

        if (href && title) {
          if (!href.startsWith('http')) href = appConfig.site + href
          if (isPremiumItem(href)) return
          if (seen[href]) return
          seen[href] = true
          added++
          // 上传日期：详情页地址里的 /YYYY/MM/DD/（同上）
          let date = ''
          const dm = href.match(/\/(\d{4})\/(\d{2})\/(\d{2})\//)
          if (dm) date = dm[1] + '-' + dm[2] + '-' + dm[3]
          const remarks = [date, duration].filter(Boolean).join(' · ')
          cards.push({
            vod_id: href,
            vod_name: title.trim(),
            vod_pic: cover,
            vod_remarks: remarks,
            ext: {
              url: href,
            },
          })
        }
      })
      // 本页一个新条目都没加（已到底或结构变了），不用再往后拉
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
