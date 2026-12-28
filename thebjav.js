// thebjav.js — TheBJAV（thebjav.com）的 XPTV JS 扩展源
// 站点：https://thebjav.com ，WordPress 站（与 SexBJCam 同主题），
//   韩国 BJ 整场录播，免费、无会员无积分（2026-12-22 实测）。
// 结构（2026-12-22 虚拟机实测真站，2026-12-28 修翻页）：
//   站方主题翻页坏了（实测）：最新 /?filter=latest 第1页跳过真正的
//   最新20条（显示第21-40条）、/page/2/?filter=latest 与第1页完全
//   相同；分类页混入侧栏6条推荐、页间大面积重叠。故最新与各分类
//   改走 wp-json 数据接口：/wp-json/wp/v2/posts?per_page=20&page=N，
//   分类加 categories=ID（韩国BJ=1、熊猫TV=3446、AfreecaTV=3449、
//   韩国素人=3705、PopkonTV=3448、FlexTV=3447、MafiaTV=3452，
//   2026-12-28 实测），_embed=wp:featuredmedia 取封面，翻页无重叠。
//   代价：接口无时长字段，最新/分类卡片备注只剩日期。
//   接口拉不到时回退旧 HTML 列表（翻页毛病会回来，但不至于空列表）。
//   最热无接口排序字段（观看量 meta 未暴露），保留 HTML
//   /?filter=most-viewed 并限定 main 区域去侧栏污染；其第2页起
//   重叠是站方问题，暂接受。搜索保留 HTML /?s=关键词，
//   翻页 /page/N/?s=关键词，parseCards 同样限定 main 区域。
//   卡片 article.loop-video > a[href=详情] > img.video-main-thumb，
//   标题在 a title / img alt，封面 wp-content/uploads 下 jpg。
//   详情页主播放器 iframe（广告 magsrv 在外）：新视频 embedorigin.cc
//   /e/{code}，老视频 streamtape.com/e/{code}/，个别 filemoon.to/e/。
//   embedorigin 取流（实测）：GET 播放页取 so-play JSON 里的 ad/view
//   令牌 → POST /app/v1/play/{code}/beat 打卡（带 view）→
//   GET /e/{code}?ref=详情页&ad=令牌，so-play 里出 hls
//   （s1.so279tk.cc 的 master.m3u8，Referer 用播放页）。
//   streamtape 取流：页面 robotlink 里的 get_video 地址即直链。
// 依赖：createCheerio()、$fetch、jsonify、argsify、$print。

const cheerio = createCheerio()
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

const appConfig = {
  ver: 1,
  title: 'TheBJAV',
  site: 'https://thebjav.com',
  // id 以 wp: 开头走 wp-json 接口（wp:最新全部、wp:数字=分类ID）；
  // 其余 id 是 HTML 路径（最热）。分类名全中文不变。
  tabs: [
    { name: '最新', ext: { id: 'wp:' } },
    { name: '最热', ext: { id: '/?filter=most-viewed' } },
    { name: '韩国BJ', ext: { id: 'wp:1' } },
    { name: '熊猫TV', ext: { id: 'wp:3446' } },
    { name: 'AfreecaTV', ext: { id: 'wp:3449' } },
    { name: '韩国素人', ext: { id: 'wp:3705' } },
    { name: 'PopkonTV', ext: { id: 'wp:3448' } },
    { name: 'FlexTV', ext: { id: 'wp:3447' } },
    { name: 'MafiaTV', ext: { id: 'wp:3452' } },
  ],
}

async function getConfig() {
  return jsonify(appConfig)
}

function normalizeUrl(rawUrl, baseUrl) {
  if (!rawUrl) return ''
  let u = String(rawUrl).trim()
  if (u.startsWith('http://') || u.startsWith('https://')) return u
  if (u.startsWith('//')) return 'https:' + u
  const base = (baseUrl || appConfig.site).replace(/\/+$/, '')
  return u.startsWith('/') ? base + u : base + '/' + u
}

function parseCards($) {
  const cards = []
  const seen = {}
  // 只取 main 正文区卡片：侧栏推荐也是 article.loop-video，
  // 不限定会每页混入 6 条（2026-12-28 实测）。搜索/最热同理受益。
  let items = $('main article.loop-video')
  if (!items.length) items = $('main article')
  if (!items.length) {
    items = $('article.loop-video').filter((_, el) => $(el).closest('aside').length === 0)
  }
  if (!items.length) items = $('article')

  items.each((_, el) => {
    const a = $(el).find('a').first()
    let href = a.attr('href') || ''
    if (!href) return
    href = normalizeUrl(href, appConfig.site)
    if (seen[href]) return
    let title = a.attr('title') || $(el).find('img').attr('alt') || $(el).find('.entry-header span').text().trim() || ''
    title = String(title).replace(/\s+/g, ' ').trim()
    if (!title) return
    let cover =
      $(el).find('img.video-main-thumb').attr('src') ||
      $(el).attr('data-main-thumb') ||
      $(el).find('img').attr('src') ||
      $(el).find('img').attr('data-src') ||
      ''
    // 上传日期取详情地址里的 /YYYY/MM/DD/（WordPress 发帖日期）
    let uploadDate = ''
    const dm = href.match(/\/(\d{4})\/(\d{2})\/(\d{2})\//)
    if (dm) uploadDate = dm[1] + '-' + dm[2] + '-' + dm[3]
    const durText = $(el).find('.duration').text().trim()
    const remarks = [uploadDate, durText].filter(Boolean).join(' · ')
    seen[href] = true
    cards.push({
      vod_id: href,
      vod_name: title,
      vod_pic: normalizeUrl(cover, appConfig.site),
      vod_remarks: remarks,
      ext: { url: href },
    })
  })
  return cards
}

// WordPress 翻页：/page/N/；带 ? 的 id 把 /page/N/ 插到查询串前面
function listPageUrl(id, page) {
  if (page <= 1) return appConfig.site + id
  const q = id.indexOf('?')
  if (q !== -1) {
    const path = id.slice(0, q).replace(/\/?$/, '/')
    return appConfig.site + path + 'page/' + page + '/?' + id.slice(q + 1)
  }
  return appConfig.site + id.replace(/\/?$/, '/') + 'page/' + page + '/'
}

async function fetchCards(url) {
  const { data } = await $fetch.get(url, {
    headers: {
      'User-Agent': UA,
      'Referer': appConfig.site + '/',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
  })
  const html = typeof data === 'string' ? data : JSON.stringify(data || '')
  if (/just a moment|cf-browser-verification|checking your browser/i.test(html)) {
    $print('被 Cloudflare 拦截了')
    return []
  }
  // 超出末页 WordPress 返回 404 页，页上还挂着最新视频卡片，
  // 不识别的话搜索聚合会把无关的最新视频无限堆进来（实测）
  if (/error404/.test(html)) {
    $print('404 页（已翻过末页）')
    return []
  }
  return parseCards(cheerio.load(html))
}

// wp-json 标题是 HTML 转义过的（&amp;、&#8217; 等），解回来
function decodeEntities(s) {
  return String(s || '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

// 最新/分类走 wp-json：catId 为空=全部最新。接口无时长，备注只剩日期。
async function fetchWpCards(catId, page) {
  let url = appConfig.site + '/wp-json/wp/v2/posts?per_page=20&page=' + page +
    '&_embed=wp:featuredmedia&_fields=id,date,link,title,_embedded,_links'
  if (catId) url += '&categories=' + catId
  const { data } = await $fetch.get(url, {
    headers: {
      'User-Agent': UA,
      'Referer': appConfig.site + '/',
      'Accept': 'application/json',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
  })
  let posts = data
  if (typeof posts === 'string') {
    try { posts = JSON.parse(posts) } catch (e) { posts = null }
  }
  if (!Array.isArray(posts)) {
    // 超出末页接口返回错误对象（rest_post_invalid_page_number），当空页
    $print('wp-json 非数组返回（可能已翻过末页）: ' + JSON.stringify(posts || '').slice(0, 120))
    return []
  }
  const cards = []
  const seen = {}
  posts.forEach((p) => {
    const href = normalizeUrl(p.link || '', appConfig.site)
    if (!href || seen[href]) return
    const title = decodeEntities((p.title && p.title.rendered) || '').replace(/\s+/g, ' ').trim()
    if (!title) return
    let cover = ''
    const media = p._embedded && p._embedded['wp:featuredmedia'] && p._embedded['wp:featuredmedia'][0]
    if (media) cover = media.source_url || ''
    const uploadDate = String(p.date || '').slice(0, 10)
    seen[href] = true
    cards.push({
      vod_id: href,
      vod_name: title,
      vod_pic: normalizeUrl(cover, appConfig.site),
      vod_remarks: uploadDate,
      ext: { url: href },
    })
  })
  return cards
}

// wp-json 拉不到时的 HTML 回退路径（旧列表地址）
const WP_HTML_FALLBACK = {
  '': '/?filter=latest',
  '1': '/category/korean-bj/',
  '3446': '/category/pandatv/',
  '3449': '/category/afreecatv/',
  '3705': '/category/korean-amateur/',
  '3448': '/category/popkontv/',
  '3447': '/category/flextv/',
  '3452': '/category/mafiatv/',
}

async function getCards(ext) {
  ext = argsify(ext)
  let cards = []
  const { page = 1, id } = ext
  try {
    if (typeof id === 'string' && id.startsWith('wp:')) {
      const catId = id.slice(3)
      try {
        cards = await fetchWpCards(catId, page)
      } catch (e) {
        $print('wp-json 失败，回退 HTML: ' + e)
        cards = []
      }
      if (cards.length === 0 && page <= 1) {
        // 第1页接口为空多半是接口被拦/改版，回退 HTML 不至于空列表；
        // 第2页起为空可能是真翻过末页，不回退（回退会把第1页重复塞进来）
        const htmlId = WP_HTML_FALLBACK[catId]
        if (htmlId) {
          $print('wp-json 第1页为空，回退 HTML: ' + htmlId)
          cards = await fetchCards(listPageUrl(htmlId, page))
        }
      }
      // 部分老帖 featured_media=0，接口给不出封面（韩国素人/FlexTV
      // 实测），但 HTML 卡片有封面：缺封面时拉同页 HTML 按链接补。
      if (cards.some((c) => !c.vod_pic) && WP_HTML_FALLBACK[catId]) {
        try {
          const htmlCards = await fetchCards(listPageUrl(WP_HTML_FALLBACK[catId], page))
          const coverById = {}
          htmlCards.forEach((c) => { if (c.vod_pic) coverById[c.vod_id] = c.vod_pic })
          let filled = 0
          cards.forEach((c) => {
            if (!c.vod_pic && coverById[c.vod_id]) { c.vod_pic = coverById[c.vod_id]; filled++ }
          })
          $print('HTML 补封面: ' + filled + ' 条')
        } catch (e) {
          $print('补封面失败（不影响列表）: ' + e)
        }
      }
    } else {
      cards = await fetchCards(listPageUrl(id, page))
    }
    $print('抓到视频数量: ' + cards.length + '（第 ' + page + ' 页）')
  } catch (e) {
    $print('getCards 错误: ' + e)
  }
  return jsonify({ list: cards })
}

async function getTracks(ext) {
  ext = argsify(ext)
  const url = ext.url
  let iframeSrc = ''
  try {
    const { data } = await $fetch.get(url, {
      headers: { 'User-Agent': UA, 'Referer': appConfig.site + '/' },
    })
    const html = typeof data === 'string' ? data : JSON.stringify(data || '')
    const $ = cheerio.load(html)
    // 主播放器 iframe 在 article 内；广告 magsrv 排除
    $('iframe').each((_, el) => {
      const src = $(el).attr('src') || $(el).attr('data-src') || ''
      if (src && !/magsrv|stripchat|live/i.test(src) && /\/e\//.test(src)) {
        if (!iframeSrc) iframeSrc = normalizeUrl(src, url)
      }
    })
    if (!iframeSrc) {
      const artSrc = $('article iframe').first().attr('src') || ''
      if (artSrc && !/magsrv/i.test(artSrc)) iframeSrc = normalizeUrl(artSrc, url)
    }
  } catch (e) {
    $print('getTracks 错误: ' + e)
  }
  return jsonify({
    list: [{
      title: '在线播放',
      tracks: [{
        name: '播放',
        pan: '',
        ext: { url: iframeSrc || url, referer: url },
      }],
    }],
  })
}

// VidHide 风格打包代码解包（filemoon 老页面兜底）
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

function pickM3u8(text) {
  const clean = String(text || '').replace(/\\\//g, '/').replace(/\\u002F/gi, '/')
  let all = clean.match(/(?:https?:)?\/\/[^"'\\\s<>]+?\.m3u8[^"'\\\s<>]*/gi) || []
  all = [...new Set(all)].map((u) => {
    const c = u.replace(/['")\]}>]+$/, '')
    return c.startsWith('//') ? 'https:' + c : c
  })
  const filtered = all.filter((u) => !/(ad|preroll|midroll|postroll|promo|sponsor|vast)/i.test(u))
  return (
    filtered.find((u) => /master\.m3u8/i.test(u)) ||
    filtered[0] ||
    all[0] ||
    ''
  )
}

// embedorigin.cc（streamorigin 播放器）：so-play JSON + beat 打卡取流
async function playEmbedOrigin(embedUrl, referer) {
  const codeMatch = embedUrl.match(/\/e\/([A-Za-z0-9_-]+)/)
  if (!codeMatch) return ''
  const code = codeMatch[1]
  const origin = (embedUrl.match(/^(https?:\/\/[^/]+)/) || [])[1] || 'https://embedorigin.cc'
  const pageUrl = origin + '/e/' + code
  const headers = { 'User-Agent': UA, 'Referer': referer || (appConfig.site + '/') }

  const parseSoPlay = (html) => {
    const m = String(html || '').match(/id="so-play"[^>]*>(\{[\s\S]*?\})<\/script>/)
    if (!m) return null
    try { return JSON.parse(m[1]) } catch (e) { return null }
  }

  const first = await $fetch.get(pageUrl, { headers })
  const firstHtml = typeof first.data === 'string' ? first.data : JSON.stringify(first.data || '')
  const firstJson = parseSoPlay(firstHtml)
  const d = (firstJson && firstJson.data) || {}
  if (d.hls) return d.hls
  if (d.mp4) return d.mp4
  if (!d.ad && !d.view) return pickM3u8(firstHtml)

  // beat 打卡（view 令牌），session 随机串即可
  try {
    const session = Math.random().toString(36).slice(2) + Date.now().toString(36)
    await $fetch.post(
      origin + '/app/v1/play/' + code + '/beat',
      JSON.stringify({
        session: session,
        watched_sec: 0,
        adblock: false,
        ref: referer || '',
        pos: 0,
        len: 0,
        view: d.view || '',
      }),
      { headers: { 'User-Agent': UA, 'Referer': pageUrl, 'Content-Type': 'application/json' } }
    )
  } catch (e) {
    $print('beat 打卡失败: ' + e)
  }

  const params = []
  if (referer) params.push('ref=' + encodeURIComponent(referer))
  if (d.ad) params.push('ad=' + encodeURIComponent(d.ad))
  const second = await $fetch.get(pageUrl + (params.length ? '?' + params.join('&') : ''), { headers })
  const secondHtml = typeof second.data === 'string' ? second.data : JSON.stringify(second.data || '')
  const secondJson = parseSoPlay(secondHtml)
  const d2 = (secondJson && secondJson.data) || {}
  if (d2.hls) return d2.hls
  if (d2.mp4) return d2.mp4
  $print('embedorigin 未出流: ' + ((secondJson && secondJson.error) || '无 so-play'))
  return pickM3u8(secondHtml)
}

// streamtape：robotlink 里的 get_video 地址即直链
function playStreamtape(html) {
  const m = String(html || '').match(/\/streamtape\.com\/get_video\?[^"'<\s]+/)
  if (m) return 'https:/' + m[0].replace(/&amp;/g, '&')
  const m2 = String(html || '').match(/https?:\/\/[^"'<\s]*get_video\?[^"'<\s]+/)
  return m2 ? m2[0].replace(/&amp;/g, '&') : ''
}

async function getPlayinfo(ext) {
  ext = argsify(ext)
  const targetUrl = ext.url
  const referer = ext.referer || (appConfig.site + '/')
  let finalUrl = ''
  let effectiveReferer = referer
  try {
    if (targetUrl && /\.(m3u8|mp4)(\?|#|$)/i.test(targetUrl)) {
      finalUrl = targetUrl
    } else if (/embedorigin\.cc|streamorigin\.cc/i.test(targetUrl)) {
      finalUrl = await playEmbedOrigin(targetUrl, referer)
      effectiveReferer = targetUrl
    } else if (targetUrl) {
      const { data } = await $fetch.get(targetUrl, {
        headers: { 'User-Agent': UA, 'Referer': referer },
      })
      const html = typeof data === 'string' ? data : JSON.stringify(data || '')
      if (/streamtape/i.test(targetUrl)) {
        finalUrl = playStreamtape(html)
        effectiveReferer = targetUrl
      }
      if (!finalUrl) finalUrl = pickM3u8(html)
      if (!finalUrl) {
        const unpacked = unpackPackedJs(html)
        if (unpacked) finalUrl = pickM3u8(unpacked)
      }
      if (finalUrl) effectiveReferer = targetUrl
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
  // 聚合搜索：不依赖电视翻页、不设页数上限，25 秒截断返回已抓到的。
  // 本站无付费墙，没有免费筛选参数，全部结果即免费结果。
  const seen = {}
  const T0 = Date.now()
  for (let p = 1; ; p++) {
    if (Date.now() - T0 > 25000) break
    const url = p === 1
      ? appConfig.site + '/?s=' + encodeURIComponent(text)
      : appConfig.site + '/page/' + p + '/?s=' + encodeURIComponent(text)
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
