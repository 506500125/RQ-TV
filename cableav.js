// cableav.js — CableAV（cableav.video）的 XPTV JS 扩展源
// 站点：https://cableav.video ，成人视频站，约 97,462 部视频，
// 无需登录、无 VIP、无付费墙，浏览器里可正常播放。
// 实测结构（2026-12-04 本机 curl 真实 HTML 验证；站方已整体改版为
//   WordPress Vidorev 主题，详情 /info-<id>.html → /v/<id>，旧地址 410）：
//   列表：服务端静态 HTML，每页 12 条。直接用 /t/ 地址（见下面 TOPIC 表），
//         翻页 ?page=N，实测第 2 页内容不同、0 重叠。
//         注意：5 个分类并到同一个 /t/国内片商，日本无码=日韩无码、
//         日本有码=日韩有码也是同一页，是站里合并了。
//   分类（页面右侧“分类”侧边栏实测 20 项，href 均为 ASCII slug）：
//         guochanav 国产视频、guochanxinpian 国产新片、
//         tanhadashen 探花大神、wanoujiejie 玩偶姐姐、madou 麻豆、
//         ribenwuma 日本无码、ribenyouma 日本有码、
//         mitaoyingxiang 蜜桃影像、guodongchuanmei 果冻传媒、
//         xingkongwuxian 星空传媒、huangjiahuaren 皇家华人、
//         tianmeichuanmei 天美传媒、xingshijie 性视界、
//         aidouchuanmei 爱豆传媒、tuzishengxian 兔子先生、
//         oumeigaoqing 欧美高清、dongmanjuqing 动漫剧情、
//         rihanwuma 日韩无码、rihanyouma 日韩有码、
//         xingbashipin 杏吧。
//         注意：顶部导航另有 /category/<中文名>.html 的同名分类，
//         href 与侧边栏不同；这里用侧边栏的 ASCII slug，稳定。
//   卡片：<article>，缩略图链接 <a href="/v/<id>"> 包裹
//         <img data-src="/uploads/.../*.jpg" alt="标题">（src 是
//         占位图、真图在 data-src，pickCover 已优先取 data-src），
//         标题链接与缩略图链接相同（href 一致，文本 = img alt）；
//         标题下方只有一行元数据“日期 浏览量 点赞 点踩”，卡片上
//         没有时长，所以 vod_remarks 取日期。
//   详情：/v/<id>，页面里唯一一个 <iframe>，src 原文
//         （2026-12-04 本机 curl 实测）：
//         /player?video=%2Fplay%2Fmrds%2F204605.m3u8&poster=...
//         video 参数是相对 m3u8 地址，拼上域名才是真流地址。
//         本机 curl 实测：该 m3u8 200、真 #EXTM3U；分段是 AES-128
//         加密，密钥在 tp6.jlbwio.cn，播放器能否取到密钥只能电视实测。
//   搜索：/search?q=<关键词>（2026-12-04 实测；旧 ?k= 会 301 到 ?q=），
//         翻页 ?page=N，实测第 2 页 12 条全新、0 重叠。
//   ⚠️ 未验证（需电视实测裁决）：
//     1. 列表解析、翻页、搜索、播放链路已在本机真实 HTML 上验证，
//        但 XPTV 电视端仍需实测（电视网络、播放器取密钥环节）；
//     2. 21 个分类的 /t/ 地址在改版后逐个核对过（见下面 TOPIC 表），
//        2026-12-04 抽查 5 个分类翻页均 0 重叠，其余在验证脚本里全量核对。
//
// 依赖：运行环境提供的 createCheerio()、$fetch、jsonify、argsify、$print。

const cheerio = createCheerio()
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

const appConfig = {
  ver: 1,
  title: 'CableAV',
  site: 'https://cableav.video',
  tabs: [
    { name: '最新', ext: { id: 'latest' } },
    { name: '最热', ext: { id: 'hottest' } },
    { name: '国产视频', ext: { id: 'guochanav' } },
    { name: '国产新片', ext: { id: 'guochanxinpian' } },
    { name: '探花大神', ext: { id: 'tanhadashen' } },
    { name: '玩偶姐姐', ext: { id: 'wanoujiejie' } },
    { name: '麻豆', ext: { id: 'madou' } },
    { name: '日本无码', ext: { id: 'ribenwuma' } },
    { name: '日本有码', ext: { id: 'ribenyouma' } },
    { name: '蜜桃影像', ext: { id: 'mitaoyingxiang' } },
    { name: '果冻传媒', ext: { id: 'guodongchuanmei' } },
    { name: '星空传媒', ext: { id: 'xingkongwuxian' } },
    { name: '皇家华人', ext: { id: 'huangjiahuaren' } },
    { name: '天美传媒', ext: { id: 'tianmeichuanmei' } },
    { name: '性视界', ext: { id: 'xingshijie' } },
    { name: '爱豆传媒', ext: { id: 'aidouchuanmei' } },
    { name: '兔子先生', ext: { id: 'tuzishengxian' } },
    { name: '欧美高清', ext: { id: 'oumeigaoqing' } },
    { name: '动漫剧情', ext: { id: 'dongmanjuqing' } },
    { name: '日韩无码', ext: { id: 'rihanwuma' } },
    { name: '日韩有码', ext: { id: 'rihanyouma' } },
    { name: '杏吧', ext: { id: 'xingbashipin' } },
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

function pickCover(img) {
  if (!img || !img.length) return ''
  const raw = String(
    img.attr('data-src') || img.attr('data-original') || img.attr('src') || ''
  ).trim()
  if (raw && !/^data:image\//i.test(raw)) return normalizeUrl(raw)
  const srcset = String(img.attr('srcset') || img.attr('data-srcset') || '').trim()
  if (srcset) {
    const first = srcset.split(',')[0].trim().split(/\s+/)[0]
    if (first && !/^data:image\//i.test(first)) return normalizeUrl(first)
  }
  return ''
}

async function getConfig() {
  return jsonify(appConfig)
}

// 列表页解析：卡片为 <article>，内含指向 /v/<id> 的链接
// （缩略图链接与标题链接 href 相同），img alt 即标题，
// 标题下方元数据行里取日期（卡片无时长）。
// 2026-12-04 站方改版为 WordPress Vidorev 主题：详情地址由
// /info-<id>.html 改为 /v/<id>（旧地址实测 410 Gone），封面
// img 的 src 是占位图、真图在 data-src（pickCover 已优先取 data-src）。
function parseCards($, html) {
  const cards = []
  const seen = {}
  $('article a[href^="/v/"]').each((_, el) => {
    const a = $(el)
    const href = String(a.attr('href') || '').trim()
    const m = href.match(/^\/v\/(\d+)/)
    if (!m) return
    const detailUrl = appConfig.site + '/v/' + m[1]
    if (seen[detailUrl]) return
    const article = a.closest('article')
    const img = article.find('img').first()
    const pic = pickCover(img)
    let title = String(img.attr('alt') || '').trim()
    if (!title) title = article.find('a[href="/v/' + m[1] + '"]').last().text().replace(/\s+/g, ' ').trim()
    if (!title) return
    const meta = article.text().replace(/\s+/g, ' ').trim()
    const dm = meta.match(/(\d{4}-\d{2}-\d{2})/)
    seen[detailUrl] = true
    cards.push({
      vod_id: detailUrl,
      vod_name: title,
      vod_pic: pic,
      vod_remarks: dm ? dm[1] : '',
      ext: { url: detailUrl },
    })
  })
  return cards
}

async function fetchCardsPage(url) {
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
  // 分页末页：分页链接里最大的 page=N（末页链接也在里面）。
  // 2026-12-20 实测「最新/最热」只有 3 页，请求第 4 页起站方
  // 直接跳回第 3 页内容，电视一直往下翻就一直刷出重复的；
  // 超过末页必须返回空，电视才知道到底了。普通分类几百页，
  // 末页链接同样在分页区，不受影响。
  let maxPage = 1
  const pageRe = /[?&]page=(\d+)/g
  let pm
  while ((pm = pageRe.exec(html)) !== null) {
    const n = parseInt(pm[1], 10)
    if (n > maxPage) maxPage = n
  }
  return { cards: parseCards($, html), maxPage: maxPage }
}

async function fetchCards(url) {
  const r = await fetchCardsPage(url)
  return r.cards
}

function listUrl(slug, page) {
  // 第 1 页直接 /t/...，第 2 页起 /t/...?page=N
  const topic = TOPIC[slug] || ('/' + slug + '.html')
  if (page > 1) return appConfig.site + topic + (topic.indexOf('?') !== -1 ? '&page=' : '?page=') + page
  return appConfig.site + topic
}

// 分类真实地址（2026-11-30 浏览器实测）：站里 /<slug>.html 都会
// 重定向到 /t/<中文名>，且重定向会丢掉 ?page= 参数，所以
// /<slug>-N.html 和 /<slug>.html?page=N 两种写法翻页都失效、
// 永远回第 1 页。必须直接请求 /t/ 地址，翻页 ?page=N（实测
// /t/国内片商?page=2 和 /t/国内片商/麻豆传媒?page=2 都是
// 第 2 页、内容不同）。
// 注意站里结构变了：5 个分类（国产视频/国产新片/皇家华人/
// 性视界/兔子先生）都并到同一个 /t/国内片商，日本无码=日韩无码、
// 日本有码=日韩有码也是同一页；这些分类点开内容会一样，是站里
// 合并了，不是翻页 bug。最新 /t/latest 现在只有 9 页。
// 表里是浏览器逐个打开 /<slug>.html 记下的最终地址（已编码）。
const TOPIC = {
  latest: '/t/latest', // 最新
  hottest: '/t/latest?or=viewed', // 最热（最多观看，2026-12-04 实测：?or=viewed 与最新 0 重叠，第 2 页另 12 条；?or=likes 是最多喜欢，未采用）
  guochanav: '/t/%E5%9B%BD%E5%86%85%E7%89%87%E5%95%86', // 国内片商
  guochanxinpian: '/t/%E5%9B%BD%E5%86%85%E7%89%87%E5%95%86', // 国内片商
  tanhadashen: '/t/%E6%8E%A2%E8%8A%B1', // 探花
  wanoujiejie: '/t/OnlyFans/%E7%8E%A9%E5%81%B6%E5%A7%90%E5%A7%90', // OnlyFans/玩偶姐姐
  madou: '/t/%E5%9B%BD%E5%86%85%E7%89%87%E5%95%86/%E9%BA%BB%E8%B1%86%E4%BC%A0%E5%AA%92', // 国内片商/麻豆传媒
  ribenwuma: '/t/AV%E5%A4%A7%E5%85%A8/%E6%97%A5%E6%9C%AC%E6%97%A0%E7%A0%81', // AV大全/日本无码
  ribenyouma: '/t/AV%E5%A4%A7%E5%85%A8/%E6%97%A5%E6%9C%AC%E6%9C%89%E7%A0%81', // AV大全/日本有码
  mitaoyingxiang: '/t/%E5%9B%BD%E5%86%85%E7%89%87%E5%95%86/%E8%9C%9C%E6%A1%83%E5%BD%B1%E5%83%8F', // 国内片商/蜜桃影像
  guodongchuanmei: '/t/%E5%9B%BD%E5%86%85%E7%89%87%E5%95%86/%E6%9E%9C%E5%86%BB%E4%BC%A0%E5%AA%92', // 国内片商/果冻传媒
  xingkongwuxian: '/t/%E5%9B%BD%E5%86%85%E7%89%87%E5%95%86/%E6%98%9F%E7%A9%BA%E6%97%A0%E9%99%90%E4%BC%A0%E5%AA%92', // 国内片商/星空无限传媒
  huangjiahuaren: '/t/%E5%9B%BD%E5%86%85%E7%89%87%E5%95%86', // 国内片商
  tianmeichuanmei: '/t/%E5%9B%BD%E5%86%85%E7%89%87%E5%95%86/%E5%A4%A9%E7%BE%8E%E4%BC%A0%E5%AA%92', // 国内片商/天美传媒
  xingshijie: '/t/%E5%9B%BD%E5%86%85%E7%89%87%E5%95%86', // 国内片商
  aidouchuanmei: '/t/%E5%9B%BD%E5%86%85%E7%89%87%E5%95%86/%E7%88%B1%E8%B1%86%E4%BC%A0%E5%AA%92', // 国内片商/爱豆传媒
  tuzishengxian: '/t/%E5%9B%BD%E5%86%85%E7%89%87%E5%95%86', // 国内片商
  oumeigaoqing: '/t/OnlyFans', // OnlyFans
  dongmanjuqing: '/t/AV%E5%A4%A7%E5%85%A8', // AV大全
  rihanwuma: '/t/AV%E5%A4%A7%E5%85%A8/%E6%97%A5%E6%9C%AC%E6%97%A0%E7%A0%81', // AV大全/日本无码
  rihanyouma: '/t/AV%E5%A4%A7%E5%85%A8/%E6%97%A5%E6%9C%AC%E6%9C%89%E7%A0%81', // AV大全/日本有码
  xingbashipin: '/t/%E6%8E%A2%E8%8A%B1/%E6%9D%8F%E5%90%A7%E5%A4%A7%E7%A5%9E', // 探花/杏吧大神
}

async function getCards(ext) {
  ext = argsify(ext)
  let cards = []
  let { page = 1, id } = ext
  const slug = String(id || 'latest')

  try {
    const r = await fetchCardsPage(listUrl(slug, page))
    // 超过末页站方会跳回末页内容（最新只有 3 页），返回空防重复
    cards = page > r.maxPage ? [] : r.cards
    $print('抓到视频数量: ' + cards.length + '（第 ' + page + '/' + r.maxPage + ' 页）')
  } catch (e) {
    $print('getCards 错误: ' + e)
  }

  return jsonify({ list: cards })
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
              referer: url || (appConfig.site + '/'),
            },
          },
        ],
      },
    ],
  })
}

// 从详情页 HTML 里提 m3u8：唯一 iframe 的 src 是
// /player?video=<相对 m3u8 地址>（2026-12-04 改版后实测，
// 如 /player?video=%2Fplay%2Fmrds%2F204605.m3u8&poster=...），
// video 参数解码后是相对地址，要拼成绝对地址再交给播放器；
// 兜底：HTML 里直接出现的 .m3u8 地址（绝对或 /play/ 相对）。
// 注意：m3u8 分段是 AES-128 加密，密钥在 tp6.jlbwio.cn，
// 播放器能不能取到密钥只能电视实测，代码里不假设。
function absolutizeStream(u) {
  if (!u) return ''
  u = String(u).trim()
  if (/^https?:\/\//i.test(u)) return u
  if (u.startsWith('//')) return 'https:' + u
  if (u.startsWith('/')) return appConfig.site + u
  return appConfig.site + '/' + u
}

function extractStreamUrl(html) {
  if (!html) return ''
  const iframeM = String(html).match(/<iframe[^>]*\ssrc=["']([^"']+)["']/i)
  if (iframeM) {
    const src = iframeM[1]
    const vm = src.match(/[?&]video=([^&"']+)/i)
    if (vm) {
      let decoded = vm[1]
      try {
        decoded = decodeURIComponent(vm[1])
      } catch (e) {
        decoded = vm[1]
      }
      if (/\.m3u8(\?|#|$)/i.test(decoded)) return absolutizeStream(decoded)
    }
  }
  const direct = String(html).match(/https?:\/\/[^\s"'<>]+\.m3u8(?:\?[^\s"'<>]*)?/i)
  if (direct) return direct[0]
  const rel = String(html).match(/["'](\/play\/[^"'\s<>]+\.m3u8(?:\?[^"'\s<>]*)?)["']/i)
  if (rel) return absolutizeStream(rel[1])
  return ''
}

async function getPlayinfo(ext) {
  ext = argsify(ext)
  let targetUrl = ext.url
  let referer = ext.referer || targetUrl || (appConfig.site + '/')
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
      finalMediaUrl = extractStreamUrl(html)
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
    headers: [{ 'User-Agent': UA, 'Referer': referer }],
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
  // 本源无付费内容：搜索卡片全部可播，直接全收。
  if (page > 1) return jsonify({ list: cards })
  const seen = {}
  const T0 = Date.now()
  const TIME_BUDGET_MS = 25000

  // 2026-12-04 改版后搜索参数是 ?q=（旧 ?k= 会 301 到 ?q=，能用但应改）；
  // 搜索翻页 ?page=N，实测第 2 页 12 条全新、0 重叠。
  for (let p = 1; ; p++) {
    if (Date.now() - T0 > TIME_BUDGET_MS) break
    let url = appConfig.site + '/search?q=' + encodeURIComponent(text)
    if (p > 1) url += '&page=' + p
    try {
      const got = await fetchCards(url)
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
  return jsonify({ list: cards })
}
