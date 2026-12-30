// xptv-shim.js —— XPTV JS 源在 JavaScriptCore 里的运行垫片
// =====================================================================
// 加载顺序（每个源一个独立 JSContext，避免源之间 const/function 同名冲突）：
//   1. Swift 先注入下面的 native 桥函数（__nativeFetch 等）
//   2. 加载 cheerio.bundle.js   -> 设置 globalThis.createCheerio
//   3. 加载本文件 xptv-shim.js  -> 设置 jsonify/argsify/$print/$fetch/fetch/setTimeout 等
//   4. 加载源文件（如 cableav.js），再调用 getConfig/getCards/getTracks/
//      getPlayinfo/search，ext 参数传 JSON 字符串，返回值是 JSON 字符串
//      （jsonify 的结果），Swift 侧 JSON 解析即可。
//
// ---------------- Swift 侧要实现的 native 桥约定 ----------------
// 全部回调必须回到该 JSContext 所在的串行队列上执行（JSContext 非线程安全）。
// Promise 的微任务由 JSC 在每次 JS 执行结束后自动排空，Swift 只管调用回调。
//
// 1) 网络：__nativeFetch(id, method, url, body, headersJSON, optionsJSON)
//      id          : number，本垫片生成的请求编号，回调用它对号
//      method      : "GET" | "POST"（大写）
//      url         : string，完整地址
//      body        : string | null（null = 无请求体；POST 的 body 已是字符串，
//                    Content-Type 已在 headersJSON 里，Swift 不要再改）
//      headersJSON : string，JSON 对象，如 {"User-Agent":"...","Referer":"..."}
//      optionsJSON : string，JSON 对象 {"redirect":"follow"|"manual","timeoutMs":30000}
//                    redirect="manual" 时 Swift 必须不跟随跳转、把 3xx 响应
//                    原样返回（status=302、headers 里带 location），源靠它一跳
//                    一跳解 gofile 直链；URLSession 用 delegate 的
//                    willPerformHTTPRedirection 返回 nil 实现。
//                    timeoutMs 建议设为 URLRequest.timeoutInterval，JS 侧另有
//                    超时拒绝兜底，迟到的回调会被忽略。
//    请求完成后 Swift 调用 JS 全局函数：__fetchResolve(id, resultJSON)
//      resultJSON  : string，JSON 对象，二选一：
//        成功（含 4xx/5xx/3xx，HTTP 状态码不算失败）：
//          {"ok":true,"status":200,"url":"跳转后的最终地址",
//           "headers":{"content-type":"text/html; charset=utf-8","location":"..."},
//           "data":"响应体按 UTF-8 解码的文本（解不出用替换字符，不要抛错）",
//           "dataBase64":"可选，响应体原始字节的 base64"}
//          headers 的 key 建议全小写；同名多值用 ", " 拼接。
//          dataBase64 强烈建议带上：fetch().arrayBuffer() 靠它拿精确字节
//          （91porna 解密封面图用）；不带时 arrayBuffer 只能把 data 按
//          UTF-8 重新编码，二进制内容会损坏。
//        网络层失败（断网/DNS/超时/TLS 等）：
//          {"ok":false,"error":"错误描述"}
//          若失败时手里已有响应，可附带 status/url/headers/data，垫片会把
//          它们挂到抛出的 Error.response 上（个别源的兜底代码会读它）。
//
// 2) 定时器：__nativeSetTimeout(id, ms)
//      Swift 在 ms 毫秒后调用 JS 全局函数 __timerFire(id)。
//      可选再实现 __nativeClearTimeout(id) 真正取消；不实现也没关系，
//      垫片会标记取消、__timerFire 时直接忽略。
//      若 Swift 完全不提供 __nativeSetTimeout：降级为回调永不触发
//      （只打一条 $print 警告）。这是故意选的：91porna 的 withTimeout 靠
//      setTimeout 做超时竞速，立即触发会把正常请求误判超时；永不触发时
//      竞速退化为等真实任务完成。代价是真用 setTimeout 做延迟的源会挂住，
//      所以正式版请务必实现这个桥（DispatchWorkItem 即可）。
//
// 3) 日志（可选）：__nativeLog(text)
//      $print / console.log 的输出去向；不实现则输出被丢弃。
//
// ---------------- 本垫片提供给源的全局 ----------------
//   jsonify(obj)            = JSON.stringify
//   argsify(ext)            解析 JSON 字符串；空/解析失败返回 {}，对象原样返回
//   $print(...args)         日志
//   console.log/info/warn/error/debug -> 转 $print（JSC 裸环境没有 console）
//   $fetch.get(url, {headers, redirect, timeout})
//   $fetch.post(url, body, {headers, redirect, timeout})
//                           -> Promise<{data, status, url, headers}>
//                           data：JSON 文本自动解析成对象，其余为文本
//                           headers：普通对象（key 原样透传 Swift 给的）
//                           网络失败才 reject，HTTP 错误状态码正常 resolve
//                           默认超时 30000ms（与本机自检 harness 一致）
//   fetch(url, {method, headers, body, redirect})
//                           -> Promise<{status, ok, url, headers:{get,has,forEach},
//                                       text(), json(), arrayBuffer()}>
//                           最小子集，只覆盖现有源的用法（redirect manual 读
//                           Location、arrayBuffer 取字节）；无流式 body、
//                           无 AbortSignal、无 FormData/Blob
//   setTimeout/clearTimeout/setInterval/clearInterval（经 native 桥）
//   atob/btoa、TextEncoder/TextDecoder（UTF-8）：JSC 缺失时才补，已有不覆盖
// =====================================================================
(function () {
  'use strict';
  var g = globalThis;
  if (g.__xptvShimInstalled) return;
  g.__xptvShimInstalled = true;

  // ---------- 基础 ----------
  g.jsonify = function (o) { return JSON.stringify(o); };
  g.argsify = function (e) {
    if (!e) return {};
    if (typeof e === 'string') {
      try { return JSON.parse(e); } catch (_) { return {}; }
    }
    return e;
  };
  function stringifyArg(a) {
    if (typeof a === 'string') return a;
    try {
      var s = JSON.stringify(a);
      return s === undefined ? String(a) : s;
    } catch (_) { return String(a); }
  }
  g.$print = function () {
    var text = Array.prototype.map.call(arguments, stringifyArg).join(' ');
    if (typeof g.__nativeLog === 'function') {
      try { g.__nativeLog(text); } catch (_) {}
    }
  };
  if (typeof g.console === 'undefined' || !g.console || typeof g.console.log !== 'function') {
    g.console = {
      log: function () { g.$print.apply(null, arguments); },
      info: function () { g.$print.apply(null, arguments); },
      warn: function () { g.$print.apply(null, ['[warn]'].concat([].slice.call(arguments))); },
      error: function () { g.$print.apply(null, ['[error]'].concat([].slice.call(arguments))); },
      debug: function () { g.$print.apply(null, arguments); },
    };
  }

  // ---------- UTF-8 / base64 工具（arrayBuffer、atob/btoa 用） ----------
  function utf8Encode(str) {
    var bytes = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) {
        bytes.push(c);
      } else if (c < 0x800) {
        bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
        var c2 = str.charCodeAt(i + 1);
        if (c2 >= 0xdc00 && c2 <= 0xdfff) {
          var cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
          i++;
          bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f),
                     0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        } else {
          bytes.push(0xef, 0xbf, 0xbd); // 孤立代理 -> U+FFFD
        }
      } else if (c >= 0xdc00 && c <= 0xdfff) {
        bytes.push(0xef, 0xbf, 0xbd);
      } else {
        bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return new Uint8Array(bytes);
  }
  function utf8Decode(bytes) {
    var out = '';
    var i = 0;
    while (i < bytes.length) {
      var b = bytes[i];
      var cp, len;
      if (b < 0x80) { cp = b; len = 1; }
      else if ((b & 0xe0) === 0xc0) { cp = b & 0x1f; len = 2; }
      else if ((b & 0xf0) === 0xe0) { cp = b & 0x0f; len = 3; }
      else if ((b & 0xf8) === 0xf0) { cp = b & 0x07; len = 4; }
      else { out += '\ufffd'; i++; continue; }
      if (i + len > bytes.length) { out += '\ufffd'; break; }
      var ok = true;
      for (var j = 1; j < len; j++) {
        var cb = bytes[i + j];
        if ((cb & 0xc0) !== 0x80) { ok = false; break; }
        cp = (cp << 6) | (cb & 0x3f);
      }
      if (!ok || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
        out += '\ufffd'; i++; continue;
      }
      i += len;
      if (cp < 0x10000) out += String.fromCharCode(cp);
      else {
        cp -= 0x10000;
        out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
      }
    }
    return out;
  }
  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function b64Decode(s) {
    var clean = String(s).replace(/[^A-Za-z0-9+/=]/g, '');
    var bytes = [];
    for (var i = 0; i + 3 < clean.length + 3 && i < clean.length; i += 4) {
      var a = B64.indexOf(clean[i]);
      var b = B64.indexOf(clean[i + 1] || '=');
      var c = clean[i + 2] === '=' || clean[i + 2] === undefined ? -1 : B64.indexOf(clean[i + 2]);
      var d = clean[i + 3] === '=' || clean[i + 3] === undefined ? -1 : B64.indexOf(clean[i + 3]);
      if (a < 0 || b < 0) break;
      bytes.push((a << 2) | (b >> 4));
      if (c >= 0) bytes.push(((b & 0x0f) << 4) | (c >> 2));
      if (d >= 0) bytes.push(((c & 0x03) << 6) | d);
    }
    return new Uint8Array(bytes);
  }
  function b64Encode(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i += 3) {
      var a = bytes[i];
      var b = i + 1 < bytes.length ? bytes[i + 1] : 0;
      var c = i + 2 < bytes.length ? bytes[i + 2] : 0;
      out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)] +
             (i + 1 < bytes.length ? B64[((b & 0x0f) << 2) | (c >> 6)] : '=') +
             (i + 2 < bytes.length ? B64[c & 0x3f] : '=');
    }
    return out;
  }
  if (typeof g.atob !== 'function') {
    g.atob = function (s) {
      var bytes = b64Decode(s);
      var out = '';
      for (var i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
      return out;
    };
  }
  if (typeof g.btoa !== 'function') {
    g.btoa = function (s) {
      var bytes = new Uint8Array(s.length);
      for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        if (c > 0xff) throw new Error('btoa: 字符串含非 Latin-1 字符');
        bytes[i] = c;
      }
      return b64Encode(bytes);
    };
  }
  if (typeof g.TextEncoder !== 'function') {
    g.TextEncoder = function TextEncoder() {};
    g.TextEncoder.prototype.encode = function (s) { return utf8Encode(String(s)); };
  }
  if (typeof g.TextDecoder !== 'function') {
    g.TextDecoder = function TextDecoder() {};
    g.TextDecoder.prototype.decode = function (buf) {
      if (!buf) return '';
      var bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
      return utf8Decode(bytes);
    };
  }

  // ---------- 定时器（经 __nativeSetTimeout 桥） ----------
  var timerSeq = 0;
  var timers = {}; // id -> {fn, args, intervalMs|null}
  var warnedNoTimer = false;
  function armTimer(id, ms) {
    if (typeof g.__nativeSetTimeout === 'function') {
      g.__nativeSetTimeout(id, ms);
    } else if (!warnedNoTimer) {
      warnedNoTimer = true;
      g.$print('[xptv-shim] 警告：native 未提供 __nativeSetTimeout，setTimeout 回调永不触发（降级模式）');
    }
  }
  g.__timerFire = function (id) {
    var t = timers[id];
    if (!t) return; // 已取消
    if (t.intervalMs === null) delete timers[id];
    try { t.fn.apply(null, t.args); } catch (e) { g.$print('[xptv-shim] 定时器回调出错: ' + e); }
    if (t.intervalMs !== null && timers[id] === t) armTimer(id, t.intervalMs);
  };
  function addTimer(fn, ms, args, isInterval) {
    var id = ++timerSeq;
    if (typeof fn !== 'function') return id; // 不支持字符串代码
    var delay = Math.max(0, Number(ms) || 0);
    timers[id] = { fn: fn, args: args, intervalMs: isInterval ? Math.max(1, delay) : null };
    armTimer(id, delay);
    return id;
  }
  function clearTimer(id) {
    if (timers[id]) {
      delete timers[id];
      if (typeof g.__nativeClearTimeout === 'function') {
        try { g.__nativeClearTimeout(id); } catch (_) {}
      }
    }
  }
  g.setTimeout = function (fn, ms) {
    return addTimer(fn, ms, Array.prototype.slice.call(arguments, 2), false);
  };
  g.clearTimeout = clearTimer;
  g.setInterval = function (fn, ms) {
    return addTimer(fn, ms, Array.prototype.slice.call(arguments, 2), true);
  };
  g.clearInterval = clearTimer;

  // ---------- 网络（经 __nativeFetch 桥） ----------
  var fetchSeq = 0;
  var pending = {}; // id -> {resolve, reject, timerId}
  g.__fetchResolve = function (id, resultJSON) {
    var p = pending[id];
    if (!p) return; // 已超时或重复回调，忽略
    delete pending[id];
    if (p.timerId !== null) clearTimer(p.timerId);
    var r;
    try {
      r = typeof resultJSON === 'string' ? JSON.parse(resultJSON) : resultJSON;
    } catch (e) {
      p.reject(new Error('native 返回的 resultJSON 解析失败: ' + e.message));
      return;
    }
    if (!r || r.ok !== true) {
      var err = new Error((r && r.error) || '网络请求失败');
      if (r && (r.status !== undefined || r.headers !== undefined)) {
        err.response = {
          status: r.status || 0,
          url: r.url || '',
          headers: r.headers || {},
          data: r.data === undefined ? '' : r.data,
        };
      }
      p.reject(err);
      return;
    }
    p.resolve({
      status: r.status || 0,
      url: r.url || '',
      headers: r.headers || {},
      data: r.data === undefined || r.data === null ? '' : String(r.data),
      dataBase64: typeof r.dataBase64 === 'string' ? r.dataBase64 : null,
    });
  };

  function normalizeHeaders(headers) {
    var out = {};
    if (!headers) return out;
    if (Array.isArray(headers)) {
      headers.forEach(function (pair) {
        if (pair && pair.length >= 2) out[String(pair[0])] = String(pair[1]);
      });
    } else if (typeof headers.forEach === 'function' && typeof headers.get === 'function') {
      headers.forEach(function (v, k) { out[String(k)] = String(v); });
    } else if (typeof headers === 'object') {
      Object.keys(headers).forEach(function (k) {
        if (headers[k] !== undefined && headers[k] !== null) out[k] = String(headers[k]);
      });
    }
    return out;
  }
  function hasHeader(headers, name) {
    var lower = name.toLowerCase();
    return Object.keys(headers).some(function (k) { return k.toLowerCase() === lower; });
  }
  function headerValue(headers, name) {
    var lower = name.toLowerCase();
    var keys = Object.keys(headers);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === lower) return headers[keys[i]];
    }
    return null;
  }

  // 统一请求入口：resolve 原始结果 {status,url,headers,data(文本),dataBase64}
  function nativeRequest(method, url, body, opts) {
    opts = opts || {};
    var headers = normalizeHeaders(opts.headers);
    var bodyText = null;
    if (method !== 'GET' && method !== 'HEAD' && body !== undefined && body !== null) {
      bodyText = typeof body === 'string' ? body : JSON.stringify(body);
      // 与本机自检 harness（Node fetch）行为一致：字符串 body 没给
      // Content-Type 时补 text/plain。现有源 POST 都自己带了，不受影响。
      if (bodyText && !hasHeader(headers, 'content-type')) {
        headers['Content-Type'] = 'text/plain;charset=UTF-8';
      }
    }
    var timeoutMs = opts.timeout > 0 ? Number(opts.timeout) : 30000;
    var redirect = opts.redirect === 'manual' ? 'manual' : 'follow';
    return new Promise(function (resolve, reject) {
      if (typeof g.__nativeFetch !== 'function') {
        reject(new Error('native 未提供 __nativeFetch，无法发请求: ' + url));
        return;
      }
      var id = ++fetchSeq;
      var timerId = g.setTimeout(function () {
        if (pending[id]) {
          delete pending[id];
          reject(new Error('请求超时 ' + timeoutMs + 'ms: ' + url));
        }
      }, timeoutMs);
      pending[id] = { resolve: resolve, reject: reject, timerId: timerId };
      try {
        g.__nativeFetch(
          id, method, String(url), bodyText,
          JSON.stringify(headers),
          JSON.stringify({ redirect: redirect, timeoutMs: timeoutMs })
        );
      } catch (e) {
        delete pending[id];
        clearTimer(timerId);
        reject(e);
      }
    });
  }

  function parseMaybeJson(text, headers) {
    var ct = (headerValue(headers || {}, 'content-type') || '').toLowerCase();
    if (ct.indexOf('application/json') !== -1) {
      try { return JSON.parse(text); } catch (_) { return text; }
    }
    var t = (text || '').trim();
    if ((t.charAt(0) === '{' && t.charAt(t.length - 1) === '}') ||
        (t.charAt(0) === '[' && t.charAt(t.length - 1) === ']')) {
      try { return JSON.parse(t); } catch (_) { return text; }
    }
    return text;
  }

  g.$fetch = {
    get: function (url, opts) {
      return nativeRequest('GET', url, null, opts).then(function (r) {
        return { data: parseMaybeJson(r.data, r.headers), status: r.status, url: r.url, headers: r.headers };
      });
    },
    post: function (url, body, opts) {
      return nativeRequest('POST', url, body, opts).then(function (r) {
        return { data: parseMaybeJson(r.data, r.headers), status: r.status, url: r.url, headers: r.headers };
      });
    },
  };

  // 全局 fetch 最小子集（现有源：redirect manual 读 Location、arrayBuffer 取字节）
  g.fetch = function (input, opts) {
    opts = opts || {};
    var url = typeof input === 'string' ? input : (input && input.url) || String(input);
    var method = String(opts.method || (input && input.method) || 'GET').toUpperCase();
    return nativeRequest(method, url, opts.body, opts).then(function (r) {
      var headers = r.headers;
      return {
        status: r.status,
        ok: r.status >= 200 && r.status < 300,
        url: r.url,
        headers: {
          get: function (name) { return headerValue(headers, name); },
          has: function (name) { return headerValue(headers, name) !== null; },
          forEach: function (cb) {
            Object.keys(headers).forEach(function (k) { cb(headers[k], k.toLowerCase()); });
          },
        },
        text: function () { return Promise.resolve(r.data); },
        json: function () {
          return Promise.resolve().then(function () { return JSON.parse(r.data); });
        },
        arrayBuffer: function () {
          var bytes = r.dataBase64 !== null ? b64Decode(r.dataBase64) : utf8Encode(r.data);
          // 切一份独立 ArrayBuffer，避免与 Uint8Array 视图共享偏移问题
          return Promise.resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
        },
      };
    });
  };
})();
