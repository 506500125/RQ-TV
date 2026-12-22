// xnxsz.js — 妙灵图集（xnxsz.com）的 XPTV JS 扩展源
// 站点：https://xnxsz.com ，WordPress + B2 主题的足控视频站
// 实测结构（2026-11-27）：
//   列表：首页 /（52 条/页），但 B2 主题首页不分页，/page/N 与第 1 页
//         完全相同（2026-12-04 实测），最新 tab 已改走 WP REST API
//         /wp-json/wp/v2/posts（实测第 2 页 0 重叠）。
//         分类页：/zaixianbofang（在线播放）、/jxzy（精选资源）、
//         /quan（密·圈）、/hj（合集专区），翻页 /<分类>/page/N
//         （/zaixianbofang/page/2 实测 200，第 2 页 0 重叠）。
//         WP 分类共 108 个（2026-12-04 拉 /wp-json/wp/v2/categories
//         核实），但只有视频帖分类能做 tab：/rosishipin（ROSI视频，
//         1619 篇）、/wbb（袜啵啵，1593 篇）列表封面就是 vod.gif、
//         与在线播放同款可播。/jxzy、/quan、/hj 的帖子全是「下载」
//         资源帖（parseCards 按徽标过滤后 0 条），/ligui-zaixianbofang
//         （丽柜）是图集帖、详情页无任何视频元素，都不能做 tab。
//         站内无热门排行（首页无热门/排行入口、REST 无按浏览量排序），
//         所以加不了最热。
//   搜索：/?s=<关键词>（/?s=足 实测 200，20 条），翻页 /page/N/?s=<关键词>
//         （实测第 2 页 20 条全新、0 重叠）；电视实测（2026-12-04）确认
//         XPTV 搜索下拉不传 page，search() 已改为服务端聚合。
//   卡片：li.post-list-item，标题在 .post-info h2 a，封面在
//         a.thumb-link picture img.post-thumb 的 data-src（img 的 src
//         是默认占位图 default-img.jpg，必须用 data-src；source 的
//         data-srcset 也是同一地址）。卡片无时长徽标。
//   流地址（2026-11-27 实测验证）：封面就是视频预览图，地址形如
//         https://<子域>.meijao123.com/video/m3u8/<年>/<月>/<日>/<hash>/vod.gif
//         把尾巴的 vod.gif 换成 index.m3u8 就是真 HLS：
//         https://mj4.meijao123.com/video/m3u8/2026/11/27/d714f780/index.m3u8
//         实测 200、#EXTM3U、无需 Referer；分段 0000.ts 实测 200、1.9MB。
//         详情页 og:image 是同一个 vod.gif 地址，所以详情页也能推导。
//   注意：站里播放器本身要登录/VIP，但 CDN 上的 HLS 文件不校验，
//         XPTV 直接拿 index.m3u8 就能播。精选资源/密·圈/合集专区列表
//         的封面不是 vod.gif（是普通图），这类卡片的流地址走详情页
//         og:image 推导；推导不到的返回空列表，不给黑屏。
//   封面主机名不固定（实测有 mj4、jg 等），只认路径模式，不写死主机。
//
// 依赖：运行环境提供的 createCheerio()、$fetch、jsonify、argsify、$print。

const cheerio = createCheerio()
// UA 必须用桌面版（2026-12-22 修）：站方/服务器对移动 UA（iPhone、Android
// 都中招）有概率 302 跳转到陌生空站 1219mb.00b.click（占位页「恭喜，
// 站点创建成功！」），实测移动 UA 约四成请求被跳、桌面 UA 24/24 正常；
// 被跳的请求跟随跳转后解析不到卡片，列表/搜索就随机返回 0 条（今早
// 自检最新、在线播放 0 条而搜索正常，就是搜索那几页没被跳的运气）。
// 桌面 UA 返回的列表结构与移动版一致（卡片数、封面、REST 字段都一样）。
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const appConfig = {
  ver: 1,
  title: 'XNXSZ',
  site: 'https://xnxsz.com',
  tabs: [
    {
      name: '最新',
      ext: {
        id: '/',
      },
    },
    {
      name: '在线播放',
      ext: {
        id: '/zaixianbofang',
      },
    },
    {
      name: 'ROSI视频',
      ext: {
        id: '/rosishipin',
      },
    },
    {
      name: '袜啵啵',
      ext: {
        id: '/wbb',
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

// 封面 vod.gif -> HLS index.m3u8。
// 只认 /video/m3u8/ 路径下的 vod.gif，别的图不碰。
function vodGifToM3u8(gifUrl) {
  if (!gifUrl) return ''
  var u = String(gifUrl).trim()
  if (u.indexOf('/video/m3u8/') === -1) return ''
  var base = u.split('?')[0].split('#')[0]
  if (!/vod\.gif$/i.test(base)) return ''
  return base.replace(/vod\.gif$/i, 'index.m3u8')
}

// 从详情页 HTML 里找 vod.gif（og:image 优先，其次任意 meijao123 地址）
function extractVodGif(html) {
  if (!html || typeof html !== 'string') return ''
  var m = html.match(/og:image[^>]*content="([^"]*\/video\/m3u8\/[^"]*vod\.gif[^"]*)"/i)
  if (m && m[1]) return m[1]
  var m2 = html.match(/(https?:\/\/[^"'\s<>]+\/video\/m3u8\/[^"'\s<>]*vod\.gif)/i)
  if (m2 && m2[1]) return m2[1]
  return ''
}

// 卡片封面：img 的 data-src 优先（真图），source 的 data-srcset 次之，
// img 的 src 兜底（但默认占位图 default-img.jpg 和 data: 不算）。
function pickCardCover(item) {
  var img = item.find('img.post-thumb').first()
  if (!img || !img.length) img = item.find('img').first()
  var ds = img ? String(img.attr('data-src') || '').trim() : ''
  if (ds && ds.indexOf('http') === 0) return ds
  var ss = item.find('source[data-srcset]').first().attr('data-srcset') || ''
  if (ss && String(ss).indexOf('http') === 0) return String(ss).trim()
  var src = img ? String(img.attr('src') || '').trim() : ''
  if (src && src.indexOf('http') === 0 && src.indexOf('default-img') === -1 && src.indexOf('data:') !== 0) return src
  return ''
}

function parseCards($) {
  const cards = []
  const seen = {}
  $('li.post-list-item').each((_, el) => {
    const item = $(el)
    const link = item.find('a.thumb-link[href*="/archives/"]').first()
    const href = link.attr('href') || ''
    if (!href || seen[href]) return
    seen[href] = true
    const detailUrl = normalizeUrl(href)
    // 标题：h2 a 优先，img alt 兜底
    let title = item.find('.post-info h2 a').first().text().trim()
    if (!title) {
      const img = item.find('img.post-thumb').first()
      title = img ? String(img.attr('alt') || '').trim() : ''
    }
    if (!title) return
    const cover = pickCardCover(item)
    // 只留视频帖：卡片上的类型徽标是「视频」才要，「下载」的是资源帖
    // （网盘/图集），不是视频、播不了。无徽标的保留（详情页再推导）。
    const badge = item.find('.post-pay-type b').first().text().trim()
    if (badge === '下载') return
    // 备注：上传日期 + 分类标签；卡片没有时长徽标
    // 上传日期：列表项里 <time datetime="2026-12-11 05:41:39"> 的发帖时间
    const date = String(item.find('time[datetime]').first().attr('datetime') || '').slice(0, 10)
    const cat = item.find('.post-list-cat a').first().text().trim()
    const remarks = [date, cat].filter(Boolean).join(' · ')
    cards.push({
      vod_id: detailUrl,
      vod_name: title,
      vod_pic: cover,
      vod_remarks: remarks,
      ext: {
        url: detailUrl,
        pic: cover,
      },
    })
  })
  return cards
}

async function getCards(ext) {
  ext = argsify(ext)
  let cards = []
  let { page = 1, id } = ext

  // 最新 tab（id '/'）走 REST API，B2 首页 HTML 翻页已失效，见 fetchRestLatest
  if (String(id || '') === '/') {
    try {
      cards = await fetchRestLatest(page)
      $print('抓到视频数量: ' + cards.length)
    } catch (e) {
      $print('getCards 错误: ' + e)
    }
    return jsonify({ list: cards })
  }

  // id 是 '/zaixianbofang' 这类；翻页是 /<分类>/page/N，均不带尾斜杠。
  let base = String(id || '/').replace(/\/$/, '')
  let url = appConfig.site + base
  if (page > 1) url = url + '/page/' + page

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

// 最新 tab（id '/'）走 WP REST API（2026-12-04 修）：B2 主题首页不分页，
// /page/N 与第 1 页完全相同；REST 接口 /wp-json/wp/v2/posts?per_page=30&page=N
// 实测第 2 页 0 重叠。帖子正文第一张图就是 vod.gif 封面（与列表封面同一地址），
// 直接拿来当封面、推导流地址；正文里没有 vod.gif 的是下载/图集帖，跳过
// （与原来按「下载」徽标过滤的效果一致，实测最新 100 篇全是带 vod.gif 的视频帖）。
function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&#038;/g, '&')
    .replace(/&#(\d+);/g, function (_, n) {
      try { return String.fromCharCode(parseInt(n, 10)) } catch (e) { return _ }
    })
}

async function fetchRestLatest(page) {
  const url = appConfig.site + '/wp-json/wp/v2/posts?per_page=30&page=' + page + '&_fields=id,date,link,title,content'
  const { data } = await $fetch.get(url, {
    headers: {
      'User-Agent': UA,
      'Referer': appConfig.site + '/',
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
    const href = String(p.link)
    if (seen[href]) return
    seen[href] = true
    const title = decodeEntities((p.title && p.title.rendered) || '').replace(/<[^>]+>/g, '').trim()
    if (!title) return
    const content = (p.content && p.content.rendered) || ''
    const gif = extractVodGif(content)
    if (!gif) return
    const date = String(p.date || '').slice(0, 10)
    cards.push({
      vod_id: href,
      vod_name: title,
      vod_pic: gif,
      vod_remarks: date,
      ext: {
        url: href,
        pic: gif,
      },
    })
  })
  return cards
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
              pic: ext.pic || '',
              referer: appConfig.site + '/',
            },
          },
        ],
      },
    ],
  })
}

async function getPlayinfo(ext) {
  ext = argsify(ext)
  let targetUrl = ext.url
  let referer = ext.referer || (appConfig.site + '/')
  let finalMediaUrl = ''

  try {
    // 1) 列表封面本身就是 vod.gif 时直接推导，不用再请求详情页
    if (ext.pic) finalMediaUrl = vodGifToM3u8(ext.pic)
    // 2) 封面不是 vod.gif 的（精选资源等分类），读详情页 og:image 推导
    if (!finalMediaUrl && targetUrl) {
      const { data } = await $fetch.get(targetUrl, {
        headers: {
          'User-Agent': UA,
          'Referer': referer,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      })
      const html = typeof data === 'string' ? data : JSON.stringify(data || '')
      const gif = extractVodGif(html)
      if (gif) finalMediaUrl = vodGifToM3u8(gif)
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

  // 服务端聚合搜索（2026-12-04）：电视实测确认 XPTV 在搜索结果往下翻时
  // 不给 search() 传 page，搜索只显示第 1 页。所以第 1 页调用内连续拉
  // 后面几页，把条目堆在一起一次返回；page>1 直接返回空（第 1 页
  // 已把聚合结果全给了，避免重复）。不设页数上限（2026-12-07 用户
  // 要求：有多少给多少），拉到没有新条目为止，但按时间截断：25 秒
  // 内拉到多少就返回多少（2026-12-04 探测：搜“足”每页 20 条、0 重叠，
  // 5 页共 100 条，三次总耗时 21.3/10.9/13.5 秒；站本身慢，
  // 用户主要搜主播名、结果少，放宽没事）。
  // 免费判断复用 parseCards：按「下载」徽标过滤下载帖，只留视频帖。
  if (page > 1) return jsonify({ list: cards })
  const seen = {}
  const T0 = Date.now()
  const TIME_BUDGET_MS = 25000

  for (let p = 1; ; p++) {
    if (Date.now() - T0 > TIME_BUDGET_MS) break
    // 搜索翻页：/page/N/?s=<词>，实测第 2 页 20 条全新、0 重叠。
    let url = appConfig.site + '/?s=' + encodeURIComponent(text)
    if (p > 1) url = appConfig.site + '/page/' + p + '/?s=' + encodeURIComponent(text)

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
      // parseCards 内已做页内去重和「下载」徽标过滤；这里再做跨页去重。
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
