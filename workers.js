export default {
  async fetch(request, env) {
    // 可选：CORS（方便前端直接调用）
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    try {
      const url = new URL(request.url);
      const mode = url.searchParams.get("mode"); // 可能为 null
      const keyParam = url.searchParams.get("key") || "";

      // ✅ 直链模式：没有 mode 且 path 不是 "/"，则把 pathname 当作 key
      // 例：https://your-worker.example.com/a%20b/测试%201.png  -> key="a b/测试 1.png"
      if (!mode) {
        const pathKey = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
        if (pathKey) {
          // 302 跳转到预签名 URL（直链体验最好、最省 Worker 流量）
          const presigned = await handlePresign(pathKey, env);
          if (presigned?.status === "ok" && presigned?.data?.url) {
            return new Response(null, {
              status: 302,
              headers: {
                Location: presigned.data.url,
                // 如果你希望浏览器也能跨域读 Location，可加 expose
                ...corsHeaders()
              }
            });
          }
          // 理论上不会走到这里
          return json({ status: "error", message: "failed to presign for direct link" }, 500);
        }

        // ✅ 变更：没有 mode 且是根路径：不再显示 info，直接 403
        return forbidden();
      }

      // 显式 info：只有 ?mode=info 才显示 info 页面
      if (mode === "info") {
        return handleInfoPage(request);
      }

      // presign
      if (mode === "presign") {
        if (!keyParam) return json({ status: "error", message: "missing key" }, 400);
        return json(await handlePresign(keyParam, env));
      }

      // list：key 参数作为 prefix
      if (mode === "list") {
        const prefix = keyParam || "";
        const token = url.searchParams.get("token") || "";
        const maxKeys = clampInt(url.searchParams.get("max_keys"), 1, 1000, 1000);
        return json(await handleList(prefix, token, maxKeys, env));
      }

      // meta
      if (mode === "meta") {
        if (!keyParam) return json({ status: "error", message: "missing key" }, 400);
        return json(await handleMeta(keyParam, env));
      }

      return json({
        status: "ok",
        message: "modes: info | presign | list | meta",
        examples: {
          info: "?mode=info",
          presign: "?mode=presign&key=" + encodeURIComponent("a b/测试 1.png"),
          list: "?mode=list&key=" + encodeURIComponent("some prefix/") + "&max_keys=1000",
          meta: "?mode=meta&key=" + encodeURIComponent("a b/测试 1.png")
        },
        notes: [
          "直链：不带 mode 且 path 非 / 时，会把 path 当 key，然后 302 跳转到 presign URL",
          "key 里空格：前端传 %20 或 + 都会解析成空格（+ 会被当空格）",
          "如果 key 里需要字面量 +，请前端传 %2B"
        ]
      });
    } catch (e) {
      return json({ status: "error", message: String(e?.message || e) }, 500);
    }
  }
};

/* ================= INFO PAGE ================= */

function handleInfoPage(request) {
  const url = new URL(request.url);
  const origin = `${url.protocol}//${url.host}`;

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>S3 Gateway Worker</title>
  <style>
    body { font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; margin: 24px; line-height: 1.55; }
    code, pre { background:#f6f8fa; border:1px solid #e5e7eb; border-radius:8px; }
    code { padding:2px 6px; }
    pre { padding:12px; overflow:auto; }
    .muted { color:#6b7280; }
    .card { border:1px solid #e5e7eb; border-radius:12px; padding:16px; margin:12px 0; }
    a { color:#2563eb; text-decoration:none; }
    a:hover { text-decoration:underline; }
  </style>
</head>
<body>
  <h1>S3 Gateway Worker</h1>
  <p class="muted">支持 <code>info</code> / <code>presign</code> / <code>list</code> / <code>meta</code>。并支持“直链”：不带 mode 且 path 非 <code>/</code> 时自动跳转到预签名 URL。</p>

  <div class="card">
    <h2>直链（推荐）</h2>
    <p>把对象 key 直接放到路径里：</p>
    <pre>${origin}/a%20b/%E6%B5%8B%E8%AF%95%201.png</pre>
    <p class="muted">Worker 将 302 跳转到预签名 URL（有效期 7 天）。</p>
  </div>

  <div class="card">
    <h2>API</h2>
    <pre>
${origin}/?mode=presign&key=a%20b/%E6%B5%8B%E8%AF%95%201.png
${origin}/?mode=list&key=&max_keys=1000
${origin}/?mode=meta&key=a%20b/%E6%B5%8B%E8%AF%95%201.png
    </pre>
  </div>

  <div class="card">
    <h2>注意</h2>
    <ul>
      <li>key 里空格：传 <code>%20</code> 或 <code>+</code> 都会变空格；需要字面量 <code>+</code> 请传 <code>%2B</code></li>
      <li><code>max_keys</code> 被强制限制在 1..1000</li>
    </ul>
  </div>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      ...corsHeaders()
    }
  });
}

/* ================= 403 (Root without mode) ================= */

function forbidden() {
  // 你也可以返回纯文本或空 body，这里返回 JSON 更直观
  //return json(
  //  { status: "error", message: "forbidden" },
  //  403
  //);
  return new Response(null, { 
    status: 403, 
    statusText: "Forbidden" 
  });
}

/* ================= CONFIG ================= */

// 你的环境变量：SK / TK / ENDPOINT / BUCKET
function getConfig(env) {
  const bucket = env.BUCKET || env.S3_BUCKET || env.BUCKET_NAME || "";
  const accessKey = env.TK || env.S3_ACCESS_KEY || env.AK || "";
  const secretKey = env.SK || env.S3_SECRET_KEY || "";
  let endpointStr = env.ENDPOINT || env.S3_ENDPOINT || "";

  if (!bucket) throw new Error("Missing env: BUCKET");
  if (!accessKey) throw new Error("Missing env: TK (Access Key)");
  if (!secretKey) throw new Error("Missing env: SK (Secret Key)");
  if (!endpointStr) throw new Error("Missing env: ENDPOINT");

  if (!/^https?:\/\//i.test(endpointStr)) endpointStr = "https://" + endpointStr;

  const endpointUrl = new URL(endpointStr);

  // endpoint 可能带 path 前缀（一般没有，但这里兼容）
  let basePath = endpointUrl.pathname || "/";
  basePath = basePath.replace(/\/+$/, "");
  if (basePath === "/") basePath = "";

  // 你已确认：us-east-1
  const region = env.REGION || env.S3_REGION || "us-east-1";

  // 你已确认：path-style
  const host = endpointUrl.host;
  const origin = `${endpointUrl.protocol}//${host}`;

  return { bucket, accessKey, secretKey, region, host, origin, basePath };
}

/* ================= PRESIGN (GET Object) ================= */

async function handlePresign(rawKey, env) {
  const cfg = getConfig(env);

  // 容错：有人会传 "/a/b.txt"
  const key = normalizeKey(rawKey);

  const now = new Date();
  const amzDate = toAmzDate(now);
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;

  // ✅ Canonical URI（关键：对 key 做 AWS 规则编码，保留 /）
  const canonicalUri = buildObjectCanonicalUri(cfg, key);

  const query = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${cfg.accessKey}/${credentialScope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": "604800", // 7天
    "X-Amz-SignedHeaders": "host"
  };

  // ✅ Canonical query（关键：RFC3986/AWS 编码）
  const canonicalQueryStr = canonicalQuery(query);

  const canonicalRequest =
    `GET\n${canonicalUri}\n${canonicalQueryStr}\n` +
    `host:${cfg.host}\n\n` +
    `host\nUNSIGNED-PAYLOAD`;

  const stringToSign =
    `AWS4-HMAC-SHA256\n${amzDate}\n${credentialScope}\n${await sha256(canonicalRequest)}`;

  const signingKey = await getSignatureKey(cfg.secretKey, dateStamp, cfg.region, "s3");
  const signature = await hmacHex(signingKey, stringToSign);

  // ✅ 最终 URL 的 path 必须与 canonicalUri 完全一致（否则必炸）
  const finalUrl =
    `${cfg.origin}${canonicalUri}?${canonicalQueryStr}&X-Amz-Signature=${signature}`;

  return {
    status: "ok",
    mode: "presign",
    data: {
      key,
      url: finalUrl
    }
  };
}

/* ================= LIST (ListObjectsV2) ================= */

async function handleList(rawPrefix, continuationToken, maxKeys, env) {
  const cfg = getConfig(env);

  const prefix = normalizePrefix(rawPrefix);
  maxKeys = clampInt(maxKeys, 1, 1000, 1000);

  // ✅ 关键修复：prefix 为空时，某些实现对 "prefix=" 行为不一致，会导致 CommonPrefixes 不返回
  // 所以这里：prefix 非空才带 prefix 参数
  const query = {
    "list-type": "2",
    "delimiter": "/",
    "max-keys": String(maxKeys)
  };
  if (prefix) query["prefix"] = prefix;
  if (continuationToken) query["continuation-token"] = continuationToken;

  const canonicalQueryStr = canonicalQuery(query);

  // path-style list: GET /<bucket>
  const canonicalUri = buildBucketCanonicalUri(cfg);

  const headers = await signHeaderV4("GET", canonicalUri, canonicalQueryStr, cfg);

  const res = await fetch(`${cfg.origin}${canonicalUri}?${canonicalQueryStr}`, {
    method: "GET",
    headers
  });

  const xml = await res.text();
  if (!res.ok) {
    return {
      status: "error",
      mode: "list",
      http_status: res.status,
      error: safeTrim(xml, 2000)
    };
  }

  const parsed = parseListObjectsV2(xml);

  const folders = (parsed.commonPrefixes || [])
    .map(p => decodeXml(p))
    .filter(p => p) // 根目录 prefix=="" 时，不需要排除；有值就要
    .sort();

  const files = [];
  for (const item of parsed.contents || []) {
    const k = decodeXml(item.key || "");
    const size = parseInt(item.size || "0", 10);

    if (!k) continue;
    if (k.endsWith("/") && size === 0) continue; // folder placeholder object

    const etagRaw = item.etag ? decodeXml(item.etag) : null;

    files.push({
      key: k,
      size_bytes: size,
      size_mb: (size / 1024 / 1024).toFixed(2),
      last_modified: item.lastModified ? decodeXml(item.lastModified) : null,
      etag: etagRaw ? normalizeEtag(etagRaw) : null,
      etag_raw: etagRaw
    });
  }

  files.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  return {
    status: "ok",
    mode: "list",
    data: {
      current_prefix: prefix,
      folders,
      files,
      is_truncated: parsed.isTruncated === "true",
      next_continuation_token: parsed.nextContinuationToken
        ? decodeXml(parsed.nextContinuationToken)
        : null,
      key_count: parsed.keyCount ? parseInt(parsed.keyCount, 10) : null,
      max_keys: maxKeys
    }
  };
}

/* ================= META (HEAD Object) ================= */

async function handleMeta(rawKey, env) {
  const cfg = getConfig(env);

  const key = normalizeKey(rawKey);
  const canonicalUri = buildObjectCanonicalUri(cfg, key);

  const headers = await signHeaderV4("HEAD", canonicalUri, "", cfg);

  const start = Date.now();
  const res = await fetch(`${cfg.origin}${canonicalUri}`, {
    method: "HEAD",
    headers
  });
  const latency = Date.now() - start;

  if (!res.ok) {
    return {
      status: "error",
      mode: "meta",
      http_status: res.status,
      error: "not found"
    };
  }

  const etagRaw = res.headers.get("etag");

  return {
    status: "ok",
    mode: "meta",
    data: {
      key,
      size: res.headers.get("content-length"),
      content_type: res.headers.get("content-type"),
      last_modified: res.headers.get("last-modified"),
      etag: etagRaw ? normalizeEtag(etagRaw) : null,
      etag_raw: etagRaw,
      latency_ms: latency
    }
  };
}

/* ================= SIGV4 (Header Auth) ================= */

async function signHeaderV4(method, canonicalUri, canonicalQueryStr, cfg) {
  const now = new Date();
  const amzDate = toAmzDate(now);
  const dateStamp = amzDate.slice(0, 8);

  // GET/HEAD 没有 body：payload hash = sha256("")
  const payloadHash = await sha256("");

  // ✅ 更标准：SignedHeaders 至少带 host;x-amz-date
  const canonicalHeaders =
    `host:${cfg.host}\n` +
    `x-amz-date:${amzDate}\n`;

  const signedHeaders = "host;x-amz-date";

  const canonicalRequest =
    `${method}\n${canonicalUri}\n${canonicalQueryStr}\n` +
    `${canonicalHeaders}\n` +
    `${signedHeaders}\n${payloadHash}`;

  const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;

  const stringToSign =
    `AWS4-HMAC-SHA256\n${amzDate}\n${credentialScope}\n${await sha256(canonicalRequest)}`;

  const signingKey = await getSignatureKey(cfg.secretKey, dateStamp, cfg.region, "s3");
  const signature = await hmacHex(signingKey, stringToSign);

  return {
    host: cfg.host,
    "x-amz-date": amzDate,
    Authorization:
      `AWS4-HMAC-SHA256 Credential=${cfg.accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  };
}

/* ================= PATH / ENCODING（核心修复） ================= */

// AWS SigV4 要求 RFC3986 编码：encodeURIComponent 不会编码 !'()*，要补上
function awsEncode(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, c =>
    "%" + c.charCodeAt(0).toString(16).toUpperCase()
  );
}

// key 按 "/" 分段编码，保留 "/"
function encodeKeyPreserveSlashes(key) {
  return String(key)
    .split("/")
    .map(seg => awsEncode(seg))
    .join("/");
}

function buildObjectCanonicalUri(cfg, key) {
  // path-style: /<basePath>/<bucket>/<key>
  const bucketEnc = awsEncode(cfg.bucket);
  const keyEnc = encodeKeyPreserveSlashes(key);
  return joinEncodedPath(cfg.basePath, bucketEnc, keyEnc);
}

function buildBucketCanonicalUri(cfg) {
  // path-style: /<basePath>/<bucket>
  const bucketEnc = awsEncode(cfg.bucket);
  return joinEncodedPath(cfg.basePath, bucketEnc);
}

// basePath 来自 endpointUrl.pathname（通常已是编码态），这里不再二次编码
function joinEncodedPath(basePath, ...parts) {
  let p = basePath || "";
  if (p === "/") p = "";
  for (const part of parts) {
    if (part === undefined || part === null || part === "") continue;
    p += "/" + part;
  }
  if (!p.startsWith("/")) p = "/" + p;
  return p === "" ? "/" : p;
}

/* ================= CANONICAL QUERY（核心修复） ================= */

function canonicalQuery(params) {
  const pairs = [];
  for (const k of Object.keys(params)) {
    const key = awsEncode(k);
    const val = awsEncode(String(params[k]));
    pairs.push([key, val]);
  }
  // AWS 规则：按 key 排序；key 相同按 value 排序
  pairs.sort((a, b) =>
    a[0] === b[0]
      ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)
      : (a[0] < b[0] ? -1 : 1)
  );
  return pairs.map(([k, v]) => `${k}=${v}`).join("&");
}

/* ================= XML PARSE (ListObjectsV2) ================= */

function parseListObjectsV2(xml) {
  const isTruncated = matchTag(xml, "IsTruncated");
  const nextContinuationToken = matchTag(xml, "NextContinuationToken");
  const keyCount = matchTag(xml, "KeyCount");

  const commonPrefixes = [];
  // ✅ 更宽松：允许 CommonPrefixes 内部有任意空白/换行
  const cpRe = /<((?:\w+:)?CommonPrefixes)>[\s\S]*?<((?:\w+:)?Prefix)>([\s\S]*?)<\/\2>[\s\S]*?<\/\1>/g;
  let m;
  while ((m = cpRe.exec(xml)) !== null) {
    commonPrefixes.push(m[3]); // 提取第 3 个捕获组，即 Prefix 内容
  }

  const contents = [];
  const contentsBlockRe = /<Contents>([\s\S]*?)<\/Contents>/g;
  let b;
  while ((b = contentsBlockRe.exec(xml)) !== null) {
    const block = b[1];
    const key = matchTag(block, "Key");
    const size = matchTag(block, "Size");
    const lastModified = matchTag(block, "LastModified");
    const etag = matchTag(block, "ETag");
    contents.push({ key, size, lastModified, etag });
  }

  return {
    isTruncated,
    nextContinuationToken,
    keyCount,
    commonPrefixes,
    contents
  };
}

function matchTag(xml, tag) {
  const re = new RegExp(`<((?:\\w+:)?${tag})>([\\s\\S]*?)<\\/\\1>`);
  const m = re.exec(xml);
  return m ? m[2] : null;
}

// XML entity decode：加上数字实体支持（更稳一点）
function decodeXml(str) {
  return String(str)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9A-Fa-f]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(parseInt(num, 10)));
}

function safeTrim(str, maxLen) {
  const s = String(str || "");
  return s.length > maxLen ? s.slice(0, maxLen) + "…" : s;
}

function normalizeKey(key) {
  // 仅做容错：去掉前导 /
  return String(key).replace(/^\/+/, "");
}

function normalizePrefix(prefix) {
  // prefix 一般不应该以 / 开头，这里也做容错
  return String(prefix || "").replace(/^\/+/, "");
}

/* ================= clampInt（你的第3点） ================= */

function clampInt(value, min, max, fallback) {
  const n = typeof value === "number" ? value : parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(n)) return fallback;
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

/* ================= ETag normalize（你的第4点） ================= */

function normalizeEtag(etag) {
  let s = String(etag || "").trim();
  // 去掉 W/ 弱校验前缀
  if (s.startsWith("W/")) s = s.slice(2).trim();
  // 去掉首尾引号
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1);
  }
  return s;
}

/* ================= CRYPTO HELPERS ================= */

function toAmzDate(date) {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, "");
}

async function sha256(message) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(message)
  );
  return [...new Uint8Array(hash)]
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hmac(key, msg) {
  const rawKey = key instanceof ArrayBuffer ? key : new TextEncoder().encode(key);
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    rawKey,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return await crypto.subtle.sign(
    "HMAC",
    cryptoKey,
    new TextEncoder().encode(msg)
  );
}

async function hmacHex(key, msg) {
  const sig = await hmac(key, msg);
  return [...new Uint8Array(sig)]
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

async function getSignatureKey(key, date, region, service) {
  const kDate = await hmac("AWS4" + key, date);
  const kRegion = await hmac(kDate, region);
  const kService = await hmac(kRegion, service);
  return await hmac(kService, "aws4_request");
}

/* ================= RESPONSE HELPERS ================= */

function corsHeaders() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,HEAD,OPTIONS",
    "access-control-allow-headers": "Content-Type, Authorization",
    "access-control-max-age": "86400"
  };
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...corsHeaders()
    }
  });
}
