// 51cg.js — 51吃瓜网（51cg1.com）的 XPTV JS 扩展源
// 站点：https://51cg1.com ，Typecho 图文+视频站，内容以成人视频为主
// 实测结构（2026-12-07）：
//   列表：服务端渲染 HTML。文章卡片是
//         <article itemscope itemtype="http://schema.org/BlogPosting">
//         内含 <a href="/archives/<数字ID>/">、h2.post-card-title（标题）、
//         .blog-background 的背景图地址（属性名在 x-bg-loader-url 和
//         z-bg-loader-url 之间随机轮换，须按后缀 -bg-loader-url 通配取）、
//         span[itemprop="name"]（作者）、time[datetime]（日期）、
//         span[itemprop="commentCount"]（评论数）、.post-card-tag（标签）。
//         列表无时长。封面：站方图片是 AES 加密的，vod_pic 走飞牛解密
//         代理（PROXY 常量，192.168.9.99:3003），电视直接拿显示不出来。
//         广告是 <article class="ad-item">，按 itemtype
//         只取 BlogPosting 卡片即可跳过广告。
//   分类：首页导航共 28 个，slug 是不透明缩写、全部从首页 HTML 实测抠出；
//         每个分类第 1 页都是 25 篇（每日大赛 23 篇），无空分类。
//         往期活动（51hd）除外：抽查的文章是活动宣传、无视频，不做 tab。
//         其余 27 个分类的抽查文章都有视频。
//   翻页：首页 /page/N/；分类 /category/<slug>/N/（注意：
//         /category/<slug>/page/N/ 会返回 410，千万别用）；
//         搜索 /search/<关键词>/N/。实测首页 p1/p2 各 25 条、0 重叠，
//         wpcz p1/p2 各 25 条、0 重叠。
//   搜索：/search/<关键词>/，实测搜“抢亲”返回“找到 2 条”，
//         搜“明星”共 1234 条、每页 25 条；冷门词页面显示“没有找到…”、
//         0 篇文章。电视实测（2026-12-04）确认 XPTV 搜索下拉不传 page，
//         search() 用服务端聚合：第 1 页调用内连续拉后面几页一次返回，
//         page>1 直接返回空。
//   详情：/archives/<数字ID>/。播放器 JSON 配置在详情页 HTML 里：
//         "video":{"url":"https://hls.ksfwni.cn/videos5/<hash>/<hash>.m3u8
//         ?auth_key=<时间戳>-...&v=3&time=0","type":"hls"}，
//         另有一条 "video_h265" 备用线（fMP4 分段）。两篇文章规律相同。
//         一篇文章里可能有 2 段视频（各有一对 video + video_h265，
//         是两个不同的视频，不是同一视频的两条线）；也可能一篇是合集，
//         正文里没有播放器，只有一排“xxx｜点击查看详情 →”的链接，
//         每条链到一篇单独的视频文章。getTracks 负责拆：多视频拆成
//         “视频 1/视频 2……”，合集拆成每条链接一个选项；单视频文章
//         保持一个“播放”不变。
//         auth_key 带时间戳、会过期，getPlayinfo 必须每次现取详情页、
//         现提 m3u8，绝不能写死地址。m3u8 本身是真 #EXTM3U 播放列表，
//         实测 200、时长与视频一致（138.5 秒 = 02:18）；
//         播放列表是 AES-128 加密的，密钥在别的域名上，电视上的播放器
//         能不能拉到密钥、能不能播，要在电视上实测，这里只验证提取
//         和 m3u8 可达。请求 m3u8 不用 Referer（curl 只带 UA 即 200）。
//   注意：首页有 18+ 年龄门（要点“我已年满18岁”），但那只是 JS 遮罩，
//         curl 不带 cookie 也能拉到完整 HTML，$fetch 直接取 HTML 不受影响。
//
// 依赖：运行环境提供的 createCheerio()、$fetch、jsonify、argsify、$print。

const cheerio = createCheerio()
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

// 封面解密代理（飞牛 192.168.9.99:3003）：站方图片是 AES 加密的，
// 电视直接拿显示不出来，代理现取现解密后返回真图。
// ⚠️ 代理还没部署到飞牛就不要推这个版本，封面会打不开。
const PROXY = 'http://192.168.9.99:3003'

const appConfig = {
  ver: 1,
  title: '51吃瓜',
  site: 'https://51cg1.com',
  tabs: [
    { name: '最新', ext: { id: '/' } },
    { name: '今日吃瓜', ext: { id: '/category/wpcz/' } },
    { name: '成人视频', ext: { id: '/category/ysyl/' } },
    { name: 'AI成人短剧', ext: { id: '/category/cbdj/' } },
    { name: '国产视频', ext: { id: '/category/gcjq/' } },
    { name: '探花精选', ext: { id: '/category/thjx/' } },
    { name: '网黄合集', ext: { id: '/category/whhj/' } },
    { name: '热门大瓜', ext: { id: '/category/rdsj/' } },
    { name: '必看大瓜', ext: { id: '/category/bkdg/' } },
    { name: '吃瓜榜单', ext: { id: '/category/mrdg/' } },
    { name: '每日大赛', ext: { id: '/category/mrds/' } },
    { name: '瓜友点播', ext: { id: '/category/qghj/' } },
    { name: '网红黑料', ext: { id: '/category/whhl/' } },
    { name: '学生校园', ext: { id: '/category/xsxy/' } },
    { name: '骚男骚女', ext: { id: '/category/snsn/' } },
    { name: '明星爆料', ext: { id: '/category/whmx/' } },
    { name: '海外吃瓜', ext: { id: '/category/hwcg/' } },
    { name: '人人吃瓜', ext: { id: '/category/rrcg/' } },
    { name: '领导干部', ext: { id: '/category/ldcg/' } },
    { name: '软萌甜妹', ext: { id: '/category/jpll/' } },
    { name: '伦理道德', ext: { id: '/category/lldd/' } },
    { name: '擦边撩骚', ext: { id: '/category/dcbq/' } },
    { name: '竞技吃瓜', ext: { id: '/category/sjb/' } },
    { name: '吃瓜看戏', ext: { id: '/category/qubk/' } },
    { name: '吃瓜新闻', ext: { id: '/category/cgxw/' } },
    { name: '性爱技巧', ext: { id: '/category/zzs/' } },
    { name: '51原创短剧', ext: { id: '/category/51djc/' } },
    { name: '原创博主', ext: { id: '/category/yczq/' } },
    // 热搜词做成分类：搜索一次给不完（电视搜热门词会超时空白），
    // 做成分类后按列表翻页，往下翻能一直拉到站方最后一页。
    { name: '足交', ext: { id: '/search/%E8%B6%B3%E4%BA%A4/' } },
  ],
}

function normalizeUrl(rawUrl, baseUrl) {
  let u = String(rawUrl || '').trim()
  if (!u) return ''
  u = u.replace(/\\\//g, '/')
  if (u.startsWith('http://') || u.startsWith('https://')) return u
  if (u.startsWith('//')) return 'https:' + u
  if (u.startsWith('/')) return appConfig.site + u
  return appConfig.site + '/' + u.replace(/^\.?\//, '')
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&#038;/g, '&')
    .replace(/&#(\d+);/g, function (_, n) {
      try { return String.fromCharCode(parseInt(n, 10)) } catch (e) { return _ }
    })
}

async function getConfig() {
  return jsonify(appConfig)
}

// 列表翻页地址：首页 /page/N/；分类 /category/<slug>/N/
// （/category/<slug>/page/N/ 返回 410，不能用）。
function listPageUrl(id, page) {
  if (page <= 1) return appConfig.site + id
  if (String(id || '') === '/') return appConfig.site + '/page/' + page + '/'
  return appConfig.site + String(id).replace(/\/?$/, '/') + page + '/'
}

// 封面走解密代理：只包加密图床（ksfwni.cn / qnlycc.cn）的地址，
// 其它地址保持原样；没封面的返回空。
function proxyCover(url) {
  if (!url) return ''
  if (/^https?:\/\/([^/]*\.)?(ksfwni\.cn|qnlycc\.cn)\//i.test(url)) {
    return PROXY + '/img?u=' + encodeURIComponent(url)
  }
  return url
}

// 卡片封面：.blog-background 的背景图地址，属性名在 x- 和 z- 前缀之间
// 随机轮换（疑似反爬），所以按后缀 -bg-loader-url 通配取，不写死前缀；
// 其次 style 里 background-image 的地址，再次 img 的 src/data-src
//（要跳过主题自带的评论图标等 /usr/themes/ 图片）。
function pickCardCover(item) {
  const bg = item.find('.blog-background').first()
  if (bg && bg.length) {
    const node = bg.get(0)
    if (node && node.attribs) {
      for (const k of Object.keys(node.attribs)) {
        if (k.endsWith('-bg-loader-url')) {
          const u = String(node.attribs[k] || '').trim()
          if (u) return normalizeUrl(u)
        }
      }
    }
    const style = String(bg.attr('style') || '')
    const m = style.match(/url\(['"]?([^'")]+)['"]?\)/i)
    if (m && m[1]) return normalizeUrl(m[1])
  }
  const img = item.find('img').first()
  const src = String((img.attr('data-src') || img.attr('src') || '')).trim()
  if (src && src.indexOf('data:') !== 0 && src.indexOf('/usr/themes/') === -1) return normalizeUrl(src)
  return ''
}

function parseCards($) {
  const cards = []
  const seen = {}
  // 只取 BlogPosting 文章卡片，广告（article.ad-item）没有 itemtype，
  // 天然被跳过。
  $('article[itemtype="http://schema.org/BlogPosting"]').each((_, el) => {
    const item = $(el)
    const a = item.find('a[href*="/archives/"]').first()
    let href = String(a.attr('href') || '').trim()
    if (!href) return
    const detailUrl = normalizeUrl(href)
    if (seen[detailUrl]) return
    seen[detailUrl] = true
    let title = item.find('h2.post-card-title').first().text().trim()
    if (!title) title = String(a.attr('title') || '').trim()
    if (!title) return
    const cover = pickCardCover(item)
    const date = String(item.find('time[datetime]').first().attr('datetime') || '').slice(0, 10)
    cards.push({
      vod_id: detailUrl,
      vod_name: decodeEntities(title),
      vod_pic: proxyCover(cover),
      vod_remarks: date,
      ext: {
        url: detailUrl,
      },
    })
  })
  return cards
}

async function fetchHtml(url) {
  const { data } = await $fetch.get(url, {
    headers: {
      'User-Agent': UA,
      'Referer': appConfig.site + '/',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
  })
  return typeof data === 'string' ? data : JSON.stringify(data || '')
}

async function getCards(ext) {
  ext = argsify(ext)
  let cards = []
  let { page = 1, id } = ext
  const url = listPageUrl(id, page)

  try {
    const html = await fetchHtml(url)
    if (html.includes('Just a moment') || html.includes('cf-browser-verification') || html.includes('Checking your browser')) {
      $print('被 Cloudflare 拦截了')
      return jsonify({ list: [] })
    }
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

  try {
    // 要知道一篇里有几个视频，必须先拉详情页：多视频文章、合集文章
    // 都在这里拆成多个选项，单视频文章保持原样（一个“播放”）。
    const html = await fetchHtml(url)
    const videos = extractAllVideosFromDetail(html)
    if (videos.length >= 2) {
      return jsonify({
        list: [
          {
            title: '视频',
            tracks: videos.map((v, i) => ({
              name: '视频 ' + (i + 1),
              pan: '',
              ext: {
                url: url,
                videoIndex: i,
              },
            })),
          },
        ],
      })
    }
    if (videos.length === 0) {
      const $ = cheerio.load(html)
      const links = extractCollectionLinks($, url)
      if (links.length > 0) {
        return jsonify({
          list: [
            {
              title: '合集',
              tracks: links.map((l) => ({
                name: l.title,
                pan: '',
                ext: {
                  url: l.url,
                  referer: appConfig.site + '/',
                },
              })),
            },
          ],
        })
      }
    }
  } catch (e) {
    $print('getTracks 错误: ' + e)
  }

  // 单视频、无视频无合集、拉取失败：保持原样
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

// 从详情页 HTML 里提播放器 JSON 配置中的 m3u8：
// "video":{"url":"https://hls.ksfwni.cn/...m3u8?auth_key=...","type":"hls"}
// 页面里斜杠是转义的 \/，先还原再匹配。主线拿不到时用 video_h265 备用线。
function extractM3u8FromDetail(html) {
  if (!html || typeof html !== 'string') return ''
  const cleaned = html.replace(/\\\//g, '/')
  let m = cleaned.match(/"video"\s*:\s*\{\s*"url"\s*:\s*"([^"]+?\.m3u8[^"]*)"/)
  if (m && m[1]) return m[1]
  m = cleaned.match(/"video_h265"\s*:\s*\{\s*"url"\s*:\s*"([^"]+?\.m3u8[^"]*)"/)
  if (m && m[1]) return m[1]
  m = cleaned.match(/(https?:\/\/[^"'\s<>]+?\.m3u8(?:[?#][^"'\s<>]*)?)/)
  return m ? m[1] : ''
}

// 一篇文章里有几个视频，就提几个主线 m3u8（按出现顺序）：
// 每段视频各有一对 video（主线）+ video_h265（备用线），这里只取
// 主线；备用线只在整页一个 video 都没有时才用（见上面那个函数）。
function extractAllVideosFromDetail(html) {
  if (!html || typeof html !== 'string') return []
  const cleaned = html.replace(/\\\//g, '/')
  const videos = []
  const re = /"video"\s*:\s*\{\s*"url"\s*:\s*"([^"]+?\.m3u8[^"]*)"/g
  let m
  while ((m = re.exec(cleaned)) !== null) {
    if (m[1]) videos.push(m[1])
  }
  return videos
}

// 合集文章：正文里没有播放器，只有一排“xxx｜点击查看详情 →”的链接，
// 每条链到一篇单独的视频文章。只认这种链接：正文里的、带
// “点击查看详情”字样的、指向 /archives/ 的，广告、相关文章、
// 上一篇/下一篇都不带这几个字，不会被误收。
function extractCollectionLinks($, selfUrl) {
  const links = []
  const seen = {}
  $('.post-content a[href*="/archives/"]').each((_, el) => {
    const a = $(el)
    const text = String(a.text() || '').trim()
    if (text.indexOf('点击查看详情') === -1) return
    const href = String(a.attr('href') || '').trim()
    if (!href) return
    const url = normalizeUrl(href)
    if (!url || url === selfUrl || seen[url]) return
    seen[url] = true
    let title = text.replace(/｜点击查看详情.*$/, '').trim()
    if (!title) title = url
    links.push({ url: url, title: title })
  })
  return links
}

async function getPlayinfo(ext) {
  ext = argsify(ext)
  let targetUrl = ext.url
  let finalMediaUrl = ''

  try {
    if (targetUrl && /\.m3u8(\?|#|$)/i.test(targetUrl)) {
      finalMediaUrl = targetUrl
    } else if (targetUrl) {
      // 现取详情页、现提 m3u8：auth_key 带时间戳、会过期，不能写死
      const html = await fetchHtml(targetUrl)
      const videos = extractAllVideosFromDetail(html)
      const idx = ext.videoIndex || 0
      if (videos.length > idx) {
        // 多视频文章：按点开的那个选项（视频 1/视频 2……）取对应那条
        finalMediaUrl = videos[idx]
      } else {
        finalMediaUrl = extractM3u8FromDetail(html)
      }
    }

    if (finalMediaUrl) {
      $print('提取到直链: ' + finalMediaUrl)
    } else {
      $print('未找到可播放的流地址，返回空列表')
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
  const page = ext.page || 1

  // 服务端聚合搜索（2026-12-04 电视实测）：XPTV 在搜索结果往下翻时
  // 不给 search() 传 page，搜索只显示第 1 页，往下翻也不会再调
  // search() 要第 2 页——所以搜索没法像列表那样分批给，只能一次
  // 返回。不设页数上限（2026-12-07 用户要求：有多少给多少），但按
  // 时间截断：电视等不了太久，实测“足交”3453 条约 140 页、95 秒，
  // 电视转很久后直接显示空白；25 秒内拉到多少就返回多少，小词本
  // 来就几页不受影响，照样全量。
  // 无结果页显示“没有找到…相关的内容”、0 篇文章，parseCards 本来就
  // 返回空，再加文字判断提前停，避免把推荐内容误当结果。
  if (page > 1) return jsonify({ list: cards })
  const seen = {}
  const q = encodeURIComponent(text)
  const T0 = Date.now()
  const TIME_BUDGET_MS = 25000

  for (let p = 1; ; p++) {
    if (Date.now() - T0 > TIME_BUDGET_MS) break
    let url = appConfig.site + '/search/' + q + '/'
    if (p > 1) url = appConfig.site + '/search/' + q + '/' + p + '/'

    try {
      const html = await fetchHtml(url)
      if (html.indexOf('没有找到') !== -1) break
      const $ = cheerio.load(html)
      const pageCards = parseCards($)
      let added = 0
      pageCards.forEach((c) => {
        if (seen[c.vod_id]) return
        seen[c.vod_id] = true
        added++
        cards.push(c)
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
