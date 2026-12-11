// 91porna.js — 91porna（91porna.com）的 XPTV JS 扩展源
// 站点：https://91porna.com ，成人视频站，免费看片、无需下载、每日更新。
// 实测结构（2026-12-07 站方改版后，本机 curl 直接取到真实 HTML）：
//   列表：/comic/index/video?category=<分类>，每页 23 条，翻页
//         &page=N。列表页自带 application/ld+json 的 ItemList：每条有
//         url、name（标题）、primaryImageOfPage.url（封面，无签名）、
//         datePublished。注意新旧两种地址并存：新视频是
//         /comic/index/avdetail?video_key=<字母数字 token>（如
//         X5D13z6gyL，长度 6-10 位），老视频仍是
//         /comic/index/detail?video_key=<纯数字>（如 461410）；
//         两者不能互换（token 走 detail 返回 404，数字走 avdetail
//         返回 410）。JSON-LD 只含新视频（23 条），老视频只在
//         卡片 DOM 里（约 5 条/页），解析必须用卡片实际 href，
//         不能统一拼地址。
//         卡片 DOM：.video-item > a[href*="video_key="]，
//         内含 <img data-src="https://pic.adjykj.com/...jpg?auth_key=...">
//         （封面带签名，实测有效期约 3 小时，列表每次现取现用）、
//         右下角时长（如 1:43:28）、标题文字、标签。
//   分类（站内导航实测）：new_update 最近更新、play 正在播放、
//         now_hot 当前最热、now_month_hot 本月最热、original
//         国产原创、ten_minutes 10分钟以上、twenty_minutes
//         20分钟以上、hd 高清、now_month_collect 本月收藏、
//         month_hot 上月最热、now_month_comment 本月讨论、
//         max_collect 收藏最多。
//   搜索：/comic/index/search?keyword=<关键词>（站内链接实测格式，
//         搜索结果页结构与列表页相同，用同一解析；无 JSON-LD，
//         只有卡片 DOM）。翻页 &page=N，每页约 25 条。
//         冷门词页面显示“对不起，没有找到…”+ 推荐视频，解析前
//         必须先拦下这句，否则会把推荐当成搜索结果。
//         电视实测 XPTV 搜索下拉不传 page，所以 search() 内一次
//         聚合拉到没新条目为止（不设页数/条数上限，25 秒截断），
//         page>1 直接返回空。
//   详情：新视频 /comic/index/avdetail?video_key=<token>，老视频
//         /comic/index/detail?video_key=<数字>，静态 HTML 里没有直链。
//         播放走接口（详情页内嵌 dxPlayback 脚本实测，2026-12-07，
//         解包后的代码）：POST /api/videos/<videoId>/playback，
//         body 为空 JSON {}，Content-Type: application/json；
//         videoId 是详情页里的数字内部 id（let videoId = '460896'），
//         与 video_key token 不同（token 不能当 id 用）。
//         成功返回 {status:1, data:{manifest_method:'GET',
//         streams:{main, hevc}, cdn:{m3u8Enabled, otherEnabled,
//         authKey, authValue, app}}}，streams.main 即 m3u8。
//         m3u8 请求要带两个头：cdn.authKey（实测固定值
//         "x-cdn-auth"）和 x-cdn-app（实测 "065"）；authValue
//         每次接口返回（详情页 #cdn-config 里也嵌了一份同值，
//         data-video_cdn_auth_value="4aae16c3b20ec822f87518504478bb35"，
//         2026-12-07 实测）。getPlayinfo 把这两个头随 urls 一起
//         返回（与 xchina.js 的做法一致）。
//   ⚠️ 未验证（需电视实测裁决）：
//     1. playback 接口返回的真实 m3u8 还没拿到过（POST 实测
//        需用户另行批准，这轮没发 POST）；接口路径、id 来源、
//        返回字段都是从站内播放器代码推断的；
//     2. XPTV 播放器是否真的会用 getPlayinfo 返回的 headers
//        去取 m3u8——若不带头，CDN 很可能 403，这与之前 gofile
//        跳转丢 Referer 的黑屏是同一类问题。若电视上黑屏，
//        先看是不是这个原因，不要再改列表解析。
//   封面（2026-11-30 23:25 纠正：11-29“去签名即永久有效”是错的，
//   当时只对了 200 和字节数，没验字节是不是图片）：
//   卡片 img data-src 是带签名的 pic.adjykj.com 地址；JSON-LD 的封面是
//   expose.eisees.com 同路径地址（200、0 字节，死的）。但两个地址
//   直接打开都不是图片——站里封面是 AES 加密的，浏览器靠站内
//   lazyload 插件现取现解密才显示（站内 JS 注释明写“加密封面，
//   必须重跑 lazyload 解密”）。实测链条：显示地址是把
//   pic.adjykj.com 换成 new2.adjykj.com、路径后加 .webp、去掉签名
//   （站内 image_webp_config：base https://new2.adjykj.com）；
//   该地址返回 AES-128-CBC 加密数据，密钥/IV 就写在站内公开 JS 里
//   （key 'f5d965df75336270'，iv '97b60394abc2fbe1'，CBC/PKCS7），
//   本地 Node 解密验证：解出来是真图片。
//   所以任何裸地址/签名地址直接给 XPTV 都永远不出图。
//   本文件改走飞牛解密代理路线：getCards/search 取到列表后，vod_pic
//   换成代理地址 http://192.168.9.99:3003/img?u=<加密图地址>，代理
//   现取现解密后返回真图。data: 路线已废弃：电视不认 data: 封面。
//   ⚠️ 代理还没部署到飞牛就不要推这个版本，封面会打不开；
//   代理挂了也只影响封面（空白），列表和播放不受影响。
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
  title: '91Porna',
  site: 'https://91porna.com',
  tabs: [
    { name: '最新', ext: { id: 'new_update' } },
    { name: '正在播放', ext: { id: 'play' } },
    { name: '当前最热', ext: { id: 'now_hot' } },
    { name: '本月最热', ext: { id: 'now_month_hot' } },
    { name: '国产原创', ext: { id: 'original' } },
    { name: '10分钟以上', ext: { id: 'ten_minutes' } },
    { name: '20分钟以上', ext: { id: 'twenty_minutes' } },
    { name: '高清', ext: { id: 'hd' } },
    { name: '本月收藏', ext: { id: 'now_month_collect' } },
    { name: '上月最热', ext: { id: 'month_hot' } },
    { name: '本月讨论', ext: { id: 'now_month_comment' } },
    { name: '收藏最多', ext: { id: 'max_collect' } },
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

// 封面归一化：只做地址整理（去签名、expose.eisees.com 换成 pic.adjykj.com）。
// 注意：归一化后的裸地址本身仍是 AES 加密数据，直接给 XPTV 出不了图，
// 只是后面解密步骤的输入（webpCoverUrl 由它推导真正的加密图地址）。
// 2026-11-29 曾以为裸地址就是永久有效的图片，是错的，见文件头注释。
// 2026-12-07：图床从 pic.qnlycc.cn 换成 pic.adjykj.com。
function normalizeCover(rawUrl) {
  let u = String(rawUrl || '').trim()
  if (!u) return ''
  u = u.split('?')[0].split('#')[0]
  u = u.replace(/^https?:\/\/expose\.eisees\.com/i, 'https://pic.adjykj.com')
  return u
}

// ---- 封面解密（data: 路线，2026-11-30 实验）----
// 站内 lazyload 插件的 webp_url 规则（站内 image_webp_config，
// 2026-12-07 实测）：base https://new2.adjykj.com +
// 原路径 + '.webp'，签名只留在原地址上。裸地址
// https://pic.adjykj.com/hc194/dcc-file/.../xxx.jpg 对应加密图地址
// https://new2.adjykj.com/hc194/dcc-file/.../xxx.jpg.webp。
// 老图床 qnlycc 的规则保留（new2.qnlycc.cn）。
function webpCoverUrl(barePicUrl) {
  const u = String(barePicUrl || '').trim()
  if (!u) return ''
  let m = u.match(/^https?:\/\/(?:pic|new|image)\.adjykj\.com(\/[^?#]*\.(?:jpe?g|png|bmp))$/i)
  if (m) return 'https://new2.adjykj.com' + m[1] + '.webp'
  m = u.match(/^https?:\/\/(?:pic|new|image)\.qnlycc\.cn(\/[^?#]*\.(?:jpe?g|png|bmp))$/i)
  if (!m) return ''
  return 'https://new2.qnlycc.cn' + m[1] + '.webp'
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
function bytesToB64(bytes) {
  let s = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0
    s += B64_ALPHABET[b0 >> 2]
    s += B64_ALPHABET[((b0 & 3) << 4) | (b1 >> 4)]
    s += i + 1 < bytes.length ? B64_ALPHABET[((b1 & 15) << 2) | (b2 >> 6)] : '='
    s += i + 2 < bytes.length ? B64_ALPHABET[b2 & 63] : '='
  }
  return s
}
function strToBytes(str) {
  const b = new Uint8Array(str.length)
  for (let i = 0; i < str.length; i++) b[i] = str.charCodeAt(i) & 0xff
  return b
}

// AES-128 解密（纯 JS，S 盒运行时生成，不依赖外部库）。
// 与站内 CryptoJS.AES.decrypt(base64, key, {iv, mode CBC, padding Pkcs7})
// 等价；key/iv 是站内公开 JS 里的常量。
const AES_KEY = strToBytes('f5d965df75336270')
const AES_IV = strToBytes('97b60394abc2fbe1')
function gfMul(a, b) {
  let p = 0
  for (let i = 0; i < 8; i++) {
    if (b & 1) p ^= a
    const hi = a & 0x80
    a = (a << 1) & 0xff
    if (hi) a ^= 0x1b
    b >>= 1
  }
  return p
}
function gfInv(a) {
  if (!a) return 0
  let r = 1
  for (let i = 0; i < 254; i++) r = gfMul(r, a)
  return r
}
function rotl8(x, n) { return ((x << n) | (x >> (8 - n))) & 0xff }
const AES_SBOX = new Uint8Array(256)
const AES_INV_SBOX = new Uint8Array(256)
for (let x = 0; x < 256; x++) {
  let s = gfInv(x)
  s = s ^ rotl8(s, 1) ^ rotl8(s, 2) ^ rotl8(s, 3) ^ rotl8(s, 4) ^ 0x63
  AES_SBOX[x] = s
  AES_INV_SBOX[s] = x
}
function aesExpandKey(key) {
  const w = []
  for (let i = 0; i < 4; i++) w[i] = [key[4 * i], key[4 * i + 1], key[4 * i + 2], key[4 * i + 3]]
  const rcon = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36]
  for (let i = 4; i < 44; i++) {
    let t = w[i - 1].slice()
    if (i % 4 === 0) {
      t = [AES_SBOX[t[1]] ^ rcon[i / 4 - 1], AES_SBOX[t[2]], AES_SBOX[t[3]], AES_SBOX[t[0]]]
    }
    w[i] = [w[i - 4][0] ^ t[0], w[i - 4][1] ^ t[1], w[i - 4][2] ^ t[2], w[i - 4][3] ^ t[3]]
  }
  return w
}
function aesAddRoundKey(s, w, round) {
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) s[r + 4 * c] ^= w[round * 4 + c][r]
}
function aesInvShiftRows(s) {
  const t = s.slice()
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) s[r + 4 * c] = t[r + 4 * ((c - r + 4) % 4)]
}
function aesInvSubBytes(s) {
  for (let i = 0; i < 16; i++) s[i] = AES_INV_SBOX[s[i]]
}
function aesInvMixColumns(s) {
  for (let c = 0; c < 4; c++) {
    const a0 = s[4 * c], a1 = s[4 * c + 1], a2 = s[4 * c + 2], a3 = s[4 * c + 3]
    s[4 * c] = gfMul(a0, 14) ^ gfMul(a1, 11) ^ gfMul(a2, 13) ^ gfMul(a3, 9)
    s[4 * c + 1] = gfMul(a0, 9) ^ gfMul(a1, 14) ^ gfMul(a2, 11) ^ gfMul(a3, 13)
    s[4 * c + 2] = gfMul(a0, 13) ^ gfMul(a1, 9) ^ gfMul(a2, 14) ^ gfMul(a3, 11)
    s[4 * c + 3] = gfMul(a0, 11) ^ gfMul(a1, 13) ^ gfMul(a2, 9) ^ gfMul(a3, 14)
  }
}
function aesDecryptBlock(block, w) {
  const s = block.slice()
  aesAddRoundKey(s, w, 10)
  for (let round = 9; round >= 1; round--) {
    aesInvShiftRows(s)
    aesInvSubBytes(s)
    aesAddRoundKey(s, w, round)
    aesInvMixColumns(s)
  }
  aesInvShiftRows(s)
  aesInvSubBytes(s)
  aesAddRoundKey(s, w, 0)
  return s
}
// AES-128-CBC 解密 + PKCS7 去填充；失败返回 null。
function aesCbcDecrypt(data, key, iv) {
  if (!data || data.length === 0 || data.length % 16 !== 0) return null
  const w = aesExpandKey(key)
  const out = new Uint8Array(data.length)
  let prev = iv
  for (let off = 0; off < data.length; off += 16) {
    const block = []
    for (let i = 0; i < 16; i++) block.push(data[off + i])
    const dec = aesDecryptBlock(block, w)
    for (let i = 0; i < 16; i++) out[off + i] = dec[i] ^ prev[i]
    prev = data.subarray(off, off + 16)
  }
  const pad = out[data.length - 1]
  if (pad < 1 || pad > 16) return null
  for (let i = 0; i < pad; i++) if (out[data.length - 1 - i] !== pad) return null
  return out.subarray(0, data.length - pad)
}
function sniffImage(b) {
  if (!b || b.length < 12) return ''
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp'
  if (b.length > 2 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg'
  return ''
}

// 取加密图字节。优先用全局 fetch + arrayBuffer（字节精确）；
// 其次 fetch 取文本按 Latin-1 还原字节；最后 $fetch.get 同样处理。
// 沙箱里哪条通、哪条会损坏二进制，要电视实测裁决；全失败返回 null。
async function fetchBytes(url) {
  try {
    if (typeof fetch === 'function') {
      const r = await fetch(url, { headers: { 'Referer': appConfig.site + '/' } })
      if (r && (r.status === 200 || r.ok)) {
        if (typeof r.arrayBuffer === 'function') {
          const ab = await r.arrayBuffer()
          if (ab && ab.byteLength) return new Uint8Array(ab)
        }
        if (typeof r.text === 'function') {
          const t = await r.text()
          if (t) return strToBytes(t)
        }
      }
    }
  } catch (e) { /* 走下一条路 */ }
  try {
    const res = await $fetch.get(url, {
      headers: { 'User-Agent': UA, 'Referer': appConfig.site + '/' },
    })
    const d = res && res.data
    if (typeof d === 'string' && d.length) return strToBytes(d)
  } catch (e) { /* 返回 null */ }
  return null
}

// 单张封面解密：.webp 加密地址优先，失败再试裸地址（同样加密，解出 JPEG）。
// 成功返回 data: URL，失败返回 null（调用方保留原地址）。
async function decryptCover(barePicUrl) {
  const candidates = []
  const webpUrl = webpCoverUrl(barePicUrl)
  if (webpUrl) candidates.push(webpUrl)
  if (barePicUrl) candidates.push(barePicUrl)
  for (const url of candidates) {
    try {
      const bytes = await fetchBytes(url)
      if (!bytes) continue
      const plain = aesCbcDecrypt(bytes, AES_KEY, AES_IV)
      if (!plain) continue
      const kind = sniffImage(plain)
      if (!kind) continue
      return 'data:image/' + kind + ';base64,' + bytesToB64(plain)
    } catch (e) { /* 试下一个地址 */ }
  }
  return null
}

function delay(ms) {
  return new Promise((resolve) => {
    // 沙箱里可能没有 setTimeout（本机 vm 实测就没有）：这时永不 resolve，
    // 超时机制失效、等待真实任务完成——绝不能立即 resolve，否则
    // withTimeout 会立刻判超时，解密还没跑就被判失败。
    if (typeof setTimeout === 'function') {
      try { setTimeout(resolve, ms); return } catch (e) {}
    }
  })
}
async function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    delay(ms).then(() => { throw new Error('timeout') }),
  ])
}

// 批量处理列表封面：vod_pic 换成飞牛解密代理地址，不再在 JS 里
// AES 解密成 data:（电视不认 data: 封面，2026-12-04 用户实测）。
// decryptCover 及纯 JS AES 代码留着备用，不再用于封面。
// 代理挂了也只影响封面（空白），列表和播放不受影响。
async function decorateCovers(cards) {
  if (!cards || !cards.length) return
  for (const c of cards) {
    if (!c.vod_pic) continue
    // 优先用 .webp 加密地址（与之前 data: 路线一致），没有再用裸地址
    const encUrl = webpCoverUrl(c.vod_pic) || c.vod_pic
    c.vod_pic = PROXY + '/img?u=' + encodeURIComponent(encUrl)
  }
}

async function getConfig() {
  return jsonify(appConfig)
}

// 列表页解析：优先用 JSON-LD ItemList（结构稳定，23 条/页），
// 再用卡片 DOM 补时长和 JSON-LD 没有的老视频；JSON-LD 拿不到时
// 整段走 DOM（如搜索页没有 JSON-LD）。
// 卡片 DOM：.video-item a[href*="video_key="]，封面取
// img 的 data-src（带签名）> src，时长是卡片内第一个 时:分。
// 2026-12-07 改版：video_key 是字母数字 token（新视频，
// /comic/index/avdetail）或纯数字（老视频，/comic/index/detail），
// 两种地址不能互换，vod_id/ext.url 必须用卡片实际 href，不能重拼。
function parseCards($, html) {
  const cards = []
  const seen = {}
  const byKey = {}
  // key 有纯数字也有字母数字 token，Object.keys() 会把像数字的 key
  // 排到前面重排顺序，必须另外记插入顺序（JSON-LD 顺序 = 站内顺序）。
  const order = []
  function remember(key) {
    if (!byKey[key]) { byKey[key] = {}; order.push(key) }
  }

  function pushCard(key, title, pic, duration, detailUrl, date) {
    if (!key || seen[key]) return
    if (!title) return
    seen[key] = true
    if (!detailUrl) return
    const remarks = [date || '', duration || ''].filter(Boolean).join(' · ')
    cards.push({
      vod_id: detailUrl,
      vod_name: title,
      vod_pic: pic || '',
      vod_remarks: remarks,
      ext: { url: detailUrl },
    })
  }

  // 1) JSON-LD ItemList
  try {
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/i)?.[1] || 'null')
    const graph = Array.isArray(ld) ? ld : (ld && ld['@graph'] ? ld['@graph'] : [])
    for (const node of graph) {
      if (!node || node['@type'] !== 'ItemList' || !Array.isArray(node.itemListElement)) continue
      for (const item of node.itemListElement) {
        const it = item && item.item ? item.item : item
        if (!it) continue
        const url = String(it.url || '')
        const km = url.match(/video_key=([A-Za-z0-9]+)/)
        if (!km) continue
        const pic = it.primaryImageOfPage && it.primaryImageOfPage.url
          ? normalizeCover(it.primaryImageOfPage.url)
          : ''
        remember(km[1])
        byKey[km[1]].title = String(it.name || '').trim()
        byKey[km[1]].pic = pic
        byKey[km[1]].detailUrl = normalizeUrl(url)
        // 上传日期：JSON-LD 的 datePublished（传到站上的时间）
        if (it.datePublished) byKey[km[1]].date = String(it.datePublished).slice(0, 10)
      }
    }
  } catch (e) { /* JSON-LD 解析失败就走 DOM */ }

  // 2) 卡片 DOM：封面（带签名的 data-src）+ 时长 + 实际详情地址
  $('.video-item a[href*="video_key="]').each((_, el) => {
    const a = $(el)
    const href = a.attr('href') || ''
    const km = href.match(/video_key=([A-Za-z0-9]+)/)
    if (!km) return
    const key = km[1]
    remember(key)
    const img = a.find('img').first()
    const pic = img && img.length
      ? normalizeCover(img.attr('data-src') || img.attr('src') || '')
      : ''
    const text = a.text().replace(/\s+/g, ' ').trim()
    const dm = text.match(/(\d{1,3}:\d{2}(?::\d{2})?)/)
    const duration = dm ? dm[1] : ''
    // 每张卡片有两个指向详情页的 <a>（封面一个、标题一个），后一个
    // 的文本里没有时长/封面，空值不能覆盖前面已取到的值。
    if (pic) byKey[key].pic = pic
    if (duration) byKey[key].duration = duration
    if (!byKey[key].detailUrl) byKey[key].detailUrl = normalizeUrl(href)
    // 标题：卡片文字去掉时长和标签后取最长一段；JSON-LD 有标题时优先用它。
    // 注意封面 <a> 的文字只有时长（如 "1:59:32"），先去掉时长再取，
    // 否则时长会抢占标题位（搜索页没有 JSON-LD 时必现）。
    if (!byKey[key].title) {
      const clean = text.replace(/\d{1,3}:\d{2}(?::\d{2})?/g, '').trim()
      const parts = clean.split('|').map(s => s.trim()).filter(Boolean)
      const t = parts.sort((x, y) => y.length - x.length)[0] || ''
      if (t) byKey[key].title = t
    }
  })

  // JSON-LD 有但 DOM 没扫到的卡片也保留（封面用 JSON-LD 的无签名地址）
  for (const key of order) {
    const c = byKey[key]
    pushCard(key, c.title, c.pic, c.duration || '', c.detailUrl || '', c.date || '')
  }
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

async function fetchCards(url) {
  const html = await fetchHtml(url)
  const $ = cheerio.load(html)
  return parseCards($, html)
}

async function getCards(ext) {
  ext = argsify(ext)
  let cards = []
  let { page = 1, id } = ext
  const category = String(id || 'new_update')
  let url = appConfig.site + '/comic/index/video?category=' + encodeURIComponent(category)
  if (page > 1) url += '&page=' + page

  try {
    cards = await fetchCards(url)
    $print('抓到视频数量: ' + cards.length)
    // 封面走飞牛解密代理：vod_pic 换成代理地址（见 decorateCovers）
    await decorateCovers(cards)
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

// 取播放接口要用的数字 videoId（详情页 let videoId = '460896'，
// 与 video_key token 不同；新接口 /api/videos/<videoId>/playback
// 只认这个数字 id，token 当 id 会失败）。
// 兜底：老详情页地址本身就是纯数字 key（videoId 与 key 相同）。
// _detail_ 已不在新页面里，不再用它。
function extractPostId(detailUrl, html) {
  let m = String(html || '').match(/videoId\s*=\s*['"](\d+)['"]/)
  if (m) return m[1]
  m = String(detailUrl || '').match(/video_key=(\d+)/)
  if (m) return m[1]
  return ''
}

// 详情页 #cdn-config 里嵌的鉴权值（接口返回里也有，取不到时用它兜底）。
function extractCdnConfig(html) {
  const cfg = { authKey: '', authValue: '', app: '' }
  if (!html) return cfg
  let m = html.match(/data-video_cdn_auth_key="([^"]*)"/i)
  if (m) cfg.authKey = m[1]
  m = html.match(/data-video_cdn_auth_value="([^"]*)"/i)
  if (m) cfg.authValue = m[1]
  m = html.match(/data-cdn_app="([^"]*)"/i)
  if (m) cfg.app = m[1]
  return cfg
}

async function getPlayinfo(ext) {
  ext = argsify(ext)
  let targetUrl = ext.url
  let referer = ext.referer || targetUrl || (appConfig.site + '/')
  let finalMediaUrl = ''
  let headers = [{ 'User-Agent': UA, 'Referer': referer }]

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
      const postId = extractPostId(targetUrl, html)
      const pageCfg = extractCdnConfig(html)

      if (postId) {
        // 播放接口（站内 dxPlayback 解包代码，2026-12-07）：
        // POST /api/videos/<videoId>/playback，body {}。
        // 返回 {status:1, data:{manifest_method:'GET',
        // streams:{main, hevc}, cdn:{...}}}，main 即 m3u8。
        // 注意：老接口 /api/posts/<id>/playback 现在只用于列表
        // 悬停预览，详情页播放不用它；id 必须是数字 videoId，
        // 不能用 video_key token。
        const apiUrl = appConfig.site + '/api/videos/' + postId + '/playback'
        // POST 偶尔 socket 失败（实测 2026-12-07），失败重发一次
        let res = null
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            res = await $fetch.post(apiUrl, '{}', {
              headers: {
                'User-Agent': UA,
                'Referer': targetUrl,
                'Content-Type': 'application/json',
                'Accept': 'application/json, text/plain, */*',
              },
            })
            break
          } catch (e) {
            if (attempt === 1) throw e
          }
        }
        const body = typeof res.data === 'string' ? JSON.parse(res.data) : res.data
        if (body && body.status === 1 && body.data && body.data.manifest_method === 'GET') {
          const streams = body.data.streams || {}
          if (streams.main) finalMediaUrl = streams.main
          else if (streams.hevc) finalMediaUrl = streams.hevc
          const cdn = body.data.cdn || {}
          const authKey = cdn.authKey || pageCfg.authKey
          const authValue = cdn.authValue || pageCfg.authValue
          const app = cdn.app || pageCfg.app
          if (authKey && authValue) {
            // m3u8/分段请求要带这两个头（站内 hls.js 的 xhrSetup 做法），
            // 随 urls 一起返回；播放器是否真用它，待电视实测。
            headers = [{
              'User-Agent': UA,
              'Referer': targetUrl,
              [authKey]: authValue,
              'x-cdn-app': app,
            }]
          }
        } else {
          $print('playback 接口未返回可用地址: ' + JSON.stringify(body || '').slice(0, 200))
        }
      } else {
        $print('详情页取不到 post id，无法调播放接口')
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
    headers: headers,
  })
}

async function search(ext) {
  ext = argsify(ext)
  let cards = []
  const text = ext.text || ''
  if (!text) return jsonify({ list: cards })
  const page = ext.page || 1

  // 电视实测（2026-12-04）：XPTV 搜索下拉时不传 page，搜索只显示
  // 第 1 页，所以第 1 次调用内连续拉后面页、堆在一起返回；page>1
  // 直接返回空（第 1 页已含全部聚合结果，避免重复）。
  // 搜索翻页 &page=N，每页约 25 条；冷门词页面显示“对不起，
  // 没有找到…”+ 推荐视频，用“为您推荐”这句拦下（不能用
  // “没有找到”：热门词页里也有隐藏的空状态模板含这句话），
  // 否则会把推荐当成搜索结果。
  // 封面现在只换地址、不在 JS 里解密，换地址本身不耗时。
  // 只改搜索、不碰封面。
  // 不设页数/条数上限（2026-12-07 用户要求：有多少给多少），但按
  // 时间截断：25 秒内拉到多少就返回多少，小词本来就几页不受影响，
  // 照样全量；本页没加新条目就停，避免重复页死循环。
  if (page > 1) return jsonify({ list: cards })
  const seen = {}
  const T0 = Date.now()
  const TIME_BUDGET_MS = 25000

  try {
    for (let p = 1; ; p++) {
      if (Date.now() - T0 > TIME_BUDGET_MS) break
      const url = appConfig.site + '/comic/index/search?keyword=' + encodeURIComponent(text) + (p > 1 ? '&page=' + p : '')
      // 第 1 页先看是不是“没有找到”：冷门词页面会显示
      // “下面是为您推荐的相关热门A片”+ 推荐视频，直接返回空，
      // 不把推荐当成搜索结果。注意不能用“没有找到”判断：
      // 热门词页面里也有一个隐藏的空状态模板含这句话。
      if (p === 1) {
        const html1 = await fetchHtml(url)
        if (html1.indexOf('为您推荐') !== -1) {
          $print('搜索无结果')
          return jsonify({ list: [] })
        }
        const $ = cheerio.load(html1)
        const pageCards = parseCards($, html1)
        if (!pageCards.length) break
        for (const c of pageCards) {
          if (!c.vod_id || seen[c.vod_id]) continue
          seen[c.vod_id] = true
          cards.push(c)
        }
        continue
      }
      const pageCards = await fetchCards(url)
      if (!pageCards.length) break
      let added = 0
      for (const c of pageCards) {
        if (!c.vod_id || seen[c.vod_id]) continue
        seen[c.vod_id] = true
        added++
        cards.push(c)
      }
      // 本页一个新条目都没加（已到底或全是重复），不用再往后拉
      if (added === 0) break
    }
    $print('搜索聚合到视频数量: ' + cards.length)
    // 封面走飞牛解密代理（同 getCards）
    await decorateCovers(cards)
  } catch (e) {
    $print('search 错误: ' + e)
  }

  return jsonify({ list: cards })
}
