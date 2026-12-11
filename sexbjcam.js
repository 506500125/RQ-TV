const cheerio = createCheerio()
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

// 实测核对（2026-11-27，浏览器打开真站）：
//   站点是 WordPress 视频站，首页分 Recently added / Most Viewed 两个区，
//   卡片是 <article> > <a href=详情> > <img>，标题和时长都在 <a> 的文字里，
//   如 kbj26112680_JINRICP_20261120 ⏱ 47:16，封面是 wp-content/uploads 下的 jpg。
//   分类只有 2 个：KOREAN BJ /category/korean-bj/，CHINESE GIRL 的站内拼写
//   是 /category/chinese-gril/（注意是 gril 不是 girl）。
//   翻页 /page/N/（KOREAN BJ 末页 2859），搜索 /?s=关键词，均已实测。
//   详情页主播放器是主 <article> 内的第 1 个 iframe，广告 iframe（直播、
//   Stripchat）在 article 外；页面文字里看不到 mp4/m3u8，iframe 的域名没
//   能直接确认——getTracks 按 playerrecord 优先、再取 article 内 iframe
//   的顺序拿，getPlayinfo 负责从里面解 m3u8（支持 VidHide 风格打包代码）。
//   注意：本站有 Cloudflare 验证，从服务器直接抓会被拦（403 Just a moment），
//   电视上的家宽 IP 通常能直接过。

const appConfig = {
  ver: 1,
  title: 'SexBJCam',
  site: 'https://sexbjcam.com',
  tabs: [
    { name: '最新', ext: { id: '/?filter=latest' } },
    { name: 'KOREAN BJ', ext: { id: '/category/korean-bj/' } },
    { name: 'CHINESE GIRL', ext: { id: '/category/chinese-gril/' } },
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
  // 2026-12-04 浏览器核查：最新页 152 个 article 全是 <main> 的直接子元素，
  // 结构统一为 article > a > img，中间无包装容器；页面上没有 .videos-list
  // 容器，也没有作容器的 .thumb-block / loop-video 元素，旧的选择器在当前
  // 结构上基本失效（电视上最新只显示 8 条，就是只命中了别处少量元素）。
  // 先取 main article，取不到再退回旧选择器、最后退回全部 article。
  let items = $('main article')
  if (!items.length) items = $('article.loop-video, article.thumb-block, .videos-list article, .thumb-block')
  if (!items.length) items = $('article')

  items.each((_, el) => {
    const a = $(el).find('a').first()
    let href = a.attr('href') || ''
    // 标题和时长都在 <a> 的文字里（如 kbj26112680_JINRICP_20261120 ⏱ 47:16），
    // data-title / img alt / .duration 不一定有，拿不到时从链接文字里兜底。
    let linkText = (a.text() || '').replace(/\s+/g, ' ').trim()
    let duration = $(el).find('.duration').text().trim() || $(el).find('span.duration').text().trim() || ''
    if (!duration) {
      const dm = linkText.match(/\d{1,2}:\d{2}(:\d{2})?/)
      if (dm) duration = dm[0]
    }
    let title = a.attr('data-title') || $(el).find('img').attr('alt') || a.attr('title') || ''
    if (!title && linkText) {
      title = linkText
      if (duration) title = title.replace(duration, '')
      title = title.replace(/⏱/g, '').replace(/\s+/g, ' ').trim()
    }
    let cover =
      $(el).find('img.video-main-thumb').attr('src') ||
      $(el).find('img').attr('src') ||
      $(el).find('img').attr('data-src') ||
      $(el).find('img').attr('data-main-thumb') ||
      ''

    if (href && title) {
      href = normalizeUrl(href, appConfig.site)
      // 上传日期：取详情页地址里的 /YYYY/MM/DD/（WordPress 发帖日期，
      // 就是传到站上的时间；标题末尾的 YYYYMMDD 是原视频自己的日期，
      // 两者不一样，不能拿标题日期当上传日期）
      let uploadDate = ''
      const dm = href.match(/\/(\d{4})\/(\d{2})\/(\d{2})\//)
      if (dm) uploadDate = dm[1] + '-' + dm[2] + '-' + dm[3]
      const remarks = [uploadDate, duration].filter(Boolean).join(' · ')
      // 站内每页有 6 条重复卡片（同一视频出现两次），seen 去重
      if (seen[href]) return
      seen[href] = true
      cover = normalizeUrl(cover, appConfig.site)
      cards.push({
        vod_id: href,
        vod_name: title.trim(),
        vod_pic: cover,
        vod_remarks: remarks,
        ext: { url: href },
      })
    }
  })
  return cards
}

// 列表翻页地址（2026-11-30 修）：WordPress 归档翻页用 /page/N/ 路径
// （或 ?paged=N），?page=N 会被忽略、永远返回第 1 页——之前最新
// 分类就是这么被卡在第 1 页的。带 ? 的 id（如 /?filter=latest）
// 要把 /page/N/ 插到查询串前面：/page/2/?filter=latest。
function listPageUrl(id, page) {
  if (page <= 1) return appConfig.site + id
  const q = id.indexOf('?')
  if (q !== -1) {
    const path = id.slice(0, q).replace(/\/?$/, '/')
    return appConfig.site + path + 'page/' + page + '/?' + id.slice(q + 1)
  }
  return appConfig.site + id.replace(/\/?$/, '/') + 'page/' + page + '/'
}

async function getCards(ext) {
  ext = argsify(ext)
  let cards = []
  let { page = 1, id } = ext
  let url = listPageUrl(id, page)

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

  return jsonify({ list: cards })
}

async function getTracks(ext) {
  ext = argsify(ext)
  let tracks = []
  const url = ext.url

  try {
    const { data } = await $fetch.get(url, {
      headers: {
        'User-Agent': UA,
        'Referer': appConfig.site + '/',
      },
    })

    const html = typeof data === 'string' ? data : JSON.stringify(data || '')
    const $ = cheerio.load(html)
    let iframeSrc = ''

    $('iframe').each((_, el) => {
      let src = $(el).attr('src') || $(el).attr('data-src') || ''
      if (src && (src.includes('playerrecord') || src.includes('recordplay') || src.includes('/e/'))) {
        iframeSrc = normalizeUrl(src, url)
      }
    })

    // 主播放器是主 <article> 内的第 1 个 iframe；广告 iframe（直播、
    // Stripchat）在 article 外，所以按 playerrecord > article 内 iframe
    // > 第 1 个 iframe 的顺序拿，避免误拿广告 iframe。
    if (!iframeSrc) {
      let artSrc = $('article iframe').first().attr('src') || $('article iframe').first().attr('data-src') || ''
      if (artSrc) {
        iframeSrc = normalizeUrl(artSrc, url)
      }
    }

    if (!iframeSrc) {
      let firstSrc = $('iframe').first().attr('src') || $('iframe').first().attr('data-src') || ''
      if (firstSrc) {
        iframeSrc = normalizeUrl(firstSrc, url)
      }
    }

    if (iframeSrc) {
      tracks.push({
        name: '播放 (Iframe已提取)',
        pan: '',
        ext: {
          url: iframeSrc,
          referer: url,
        },
      })
    } else {
      // 兜底：若无 iframe，尝试直接用详情页本身去抓 m3u8
      tracks.push({
        name: '直连尝试 (未见Iframe)',
        pan: '',
        ext: {
          url: url,
          referer: appConfig.site + '/',
        },
      })
    }
  } catch (e) {
    tracks.push({
      name: 'getTracks异常: ' + String(e).slice(0, 30),
      pan: '',
      ext: { url: url, referer: appConfig.site + '/' },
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

// VidHide 风格的打包播放代码（sexkbj.com 同款问题）：m3u8 藏在
// eval(function(p,a,c,k,e,d){...}('...',36,603,'词|典'.split('|'),0,{}))
// 里，原文里没有完整地址，正则搜不到。按字典一次还原再取 m3u8。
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

function extractM3u8FromPacked(html) {
  if (!html || typeof html !== 'string') return ''
  const unpacked = unpackPackedJs(html)
  if (!unpacked) return ''
  const m = unpacked.match(/https?:\/\/[^\s"'<>]+?\.m3u8(?:[?#][^\s"'<>]*)?/)
  return m ? m[0] : ''
}

async function getPlayinfo(ext) {
  ext = argsify(ext)
  let targetUrl = ext.url
  let referer = ext.referer || (appConfig.site + '/')
  let finalUrl = ''
  let effectiveReferer = referer

  try {
    if (targetUrl && /\.(m3u8|mp4)(\?|#|$)/i.test(targetUrl)) {
      // 目标本身就是直链
      finalUrl = targetUrl
      effectiveReferer = referer
    } else {
    const res = await $fetch.get(targetUrl, {
      headers: {
        'User-Agent': UA,
        'Referer': referer,
      },
    })

    let rawText = typeof res.data === 'string' ? res.data : JSON.stringify(res.data || '')
    // 兼容转义斜杠、Unicode 斜杠以及协议相对路径
    let cleanText = rawText.replace(/\\\//g, '/').replace(/\\u002F/gi, '/')

    let allM3u8 = cleanText.match(/(?:https?:)?\/\/[^"'\\\s<>]+?\.m3u8[^"'\\\s<>]*/gi) || []
    allM3u8 = [...new Set(allM3u8)].map((u) => {
      let cleaned = u.replace(/['")\]}>]+$/, '')
      return cleaned.startsWith('//') ? 'https:' + cleaned : cleaned
    })

    let filtered = allM3u8.filter((u) => !/(ad|preroll|midroll|postroll|promo|sponsor|vast)/i.test(u))

    let picked =
      filtered.find((u) => /so279tk\.cc/i.test(u) && /master\.m3u8/i.test(u)) ||
      filtered.find((u) => /master\.m3u8/i.test(u)) ||
      filtered.find((u) => /\/video\/video\.m3u8/i.test(u)) ||
      filtered[0] ||
      allM3u8[0] ||
      ''

    if (picked) {
      finalUrl = picked
      // 切片与播放清单通常校验播放器页面（即 targetUrl）作为 Referer
      effectiveReferer = targetUrl
    } else {
      // 先试解包（VidHide 风格的打包代码，m3u8 藏在字典里）
      const unpackedM3u8 = extractM3u8FromPacked(cleanText)
      if (unpackedM3u8) {
        finalUrl = unpackedM3u8
        effectiveReferer = targetUrl
      } else {
      // 如果没直接拿到 m3u8，看看 iframe 内部是否还嵌套了第二层 iframe
      const nestedMatch = cleanText.match(/<iframe[^>]+(?:src|data-src)=["']([^"']+)["']/i)
      if (nestedMatch && nestedMatch[1]) {
        const nestedUrl = normalizeUrl(nestedMatch[1], targetUrl)
        const subRes = await $fetch.get(nestedUrl, {
          headers: {
            'User-Agent': UA,
            'Referer': targetUrl,
          },
        })
        const subRaw = typeof subRes.data === 'string' ? subRes.data : JSON.stringify(subRes.data || '')
        const subClean = subRaw.replace(/\\\//g, '/').replace(/\\u002F/gi, '/')
        let subM3u8 = subClean.match(/(?:https?:)?\/\/[^"'\\\s<>]+?\.m3u8[^"'\\\s<>]*/gi) || []
        subM3u8 = [...new Set(subM3u8)].map((u) => {
          let cleaned = u.replace(/['")\]}>]+$/, '')
          return cleaned.startsWith('//') ? 'https:' + cleaned : cleaned
        })
        const subFiltered = subM3u8.filter((u) => !/(ad|preroll|midroll|postroll|promo|sponsor|vast)/i.test(u))
        const subPicked = subFiltered[0] || subM3u8[0] || ''
        if (subPicked) {
          finalUrl = subPicked
          effectiveReferer = nestedUrl
        } else {
          const subUnpacked = extractM3u8FromPacked(subClean)
          if (subUnpacked) {
            finalUrl = subUnpacked
            effectiveReferer = nestedUrl
          }
        }
      }
      }
    }
    } // else: 目标不是直链，上面已处理
  } catch (e) {
    $print('getPlayinfo 错误: ' + e)
  }

  let origin = ''
  try {
    const m = effectiveReferer.match(/^(https?:\/\/[^/]+)/i)
    if (m) origin = m[1]
  } catch (_) {}

  const headerObj = {
    'User-Agent': UA,
    'Referer': effectiveReferer,
  }
  if (origin) {
    headerObj['Origin'] = origin
  }

  return jsonify({
    // 找不到直链就返回空列表，不要把播放页地址当成视频地址返回（会黑屏）
    urls: finalUrl ? [finalUrl] : [],
    headers: [headerObj],
  })
}

async function search(ext) {
  ext = argsify(ext)
  let cards = []
  const text = ext.text || ''
  if (!text) return jsonify({ list: cards })
  const page = ext.page || 1

  // 搜索聚合（2026-12-04）：电视实测确认 XPTV 在搜索结果往下翻时不给
  // search() 传 page，搜索只显示第 1 页，所以一次调用内连续拉后面
  // 几页、把结果堆在一起返回，不再依赖 XPTV 翻页。循环第 1 页起最多
  // 10 页，seen 按视频地址跨页去重，不设条数上限、拉到没有新条目
  // 为止；ext.page 大于 1
  // 时直接返回空列表（聚合已包含后面页，翻页再调会重复）。
  // 本站无付费墙（全部免费播放），没有免费筛选参数可走，只能聚合。
  // 注意：本站有 Cloudflare 验证，本机抓取会被拦（403），以下仅 mock
  // 验证、未实测，电视上验证。
  if (page > 1) return jsonify({ list: cards })
  const seenAll = {}
  for (let p = 1; p <= 10; p++) {
    let url = appConfig.site + '/?s=' + encodeURIComponent(text)
    if (p > 1) url = appConfig.site + '/page/' + p + '/?s=' + encodeURIComponent(text)
    try {
      const { data } = await $fetch.get(url, {
        headers: {
          'User-Agent': UA,
          'Referer': appConfig.site + '/',
        },
      })

      const html = typeof data === 'string' ? data : JSON.stringify(data || '')
      if (html.includes('Just a moment') || html.includes('cf-browser-verification') || html.includes('Checking your browser')) {
        $print('被 Cloudflare 拦截了')
        break
      }
      const $ = cheerio.load(html)
      const pageCards = parseCards($)
      let added = 0
      for (const c of pageCards) {
        if (seenAll[c.vod_id]) continue
        seenAll[c.vod_id] = true
        cards.push(c)
        added++
      }
      // 这页一个新条目都没有，说明后面也没了，不用再拉
      if (added === 0) break
    } catch (e) {
      $print('search 错误: ' + e)
      break
    }
  }

  return jsonify({ list: cards })
}

