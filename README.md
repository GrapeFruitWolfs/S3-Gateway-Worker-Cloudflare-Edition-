# 🚀 S3 Gateway Worker (Cloudflare Edition)

基于 Cloudflare Workers 构建的高性能 S3 协议网关。集成了 **AWS SigV4 派生签名算法**、**自动直链重定向**、**XML 命名空间兼容解析**。

---

## 🌟 核心特性

- **⚡ 极速直链 (302 Redirect)**: 
  非根路径访问（如 `/assets/logo.png`）自动重定向至带签名的 S3 URL。流量不经 Worker 中转，速度上限即 S3 物理上限。
- **🛡️ 安全派生密钥**: 
  采用 AWS Signature Version 4 算法，通过 `Date -> Region -> Service` 多层哈希派生。原始 Secret Key (SK) 永不参与请求传输。
- **📂 智能文件列表**: 
  深度优化正则匹配逻辑，完美兼容各类 S3 服务商返回的带 `Namespace` 标签的 XML 数据。
- **🛑 深度隐藏**: 
  根路径访问默认返回 **403 Forbidden**。API 逻辑仅通过隐蔽的 `mode` 参数激活。
- **🌐 完整跨域支持**: 
  内置 CORS 处理，支持现代前端框架（Vue/React）直接 Fetch 调用。

---

## 🛠️ 环境变量配置 (Environment Variables)

在 Cloudflare Worker 控制台中配置以下变量：

| 变量名 | 示例值 | 说明 |
| :--- | :--- | :--- |
| `BUCKET` | `my-private-bucket` | 存储桶名称 |
| `TK` | `AKIAxxxxxxxxxxxx` | Access Key ID |
| `SK` | `abc/xxxxxxxxxxxx` | Secret Access Key |
| `ENDPOINT` | `s3.us-east-1.amazonaws.com` | S3 API 地址（不带 https://） |
| `REGION` | `us-east-1` | 存储桶区域（默认 us-east-1） |

---

## 📖 API 调用规范

### 1. 直链模式 (使用者)
直接访问资源路径，Worker 将返回 302 重定向。
- **URL**: `https://<worker-host>/path/to/file.jpg`
- **前端用法**: `<img src="https://worker.me/avatars/01.png" />`

### 2. 列表模式 (开发者/管理器)
获取当前目录下的文件夹与文件。
- **URL**: `?mode=list&key=folder/&max_keys=100`
- **Response**:
```json
{
  "status": "ok",
  "data": {
    "folders": ["images/", "docs/"],
    "files": [
      {
        "key": "folder/readme.txt",
        "size_bytes": 1024,
        "last_modified": "2026-02-25T..."
      }
    ]
  }
}
```
3. 元数据模式
不下载文件，仅检查文件状态。

URL: ?mode=meta&key=file.zip

🔐 派生签名逻辑 (Signature Logic)
本项目严格遵循 AWS SigV4 派生流程，确保主密钥安全性：

kDate = HMAC-SHA256("AWS4" + SK, DateStamp)

kRegion = HMAC-SHA256(kDate, Region)

kService = HMAC-SHA256(kRegion, "s3")

kSigning = HMAC-SHA256(kService, "aws4_request")

最终生成的 Signature 仅在 24 小时内对当前指定的 Region 和 Service 有效。

⚠️ 注意事项
空格处理: 前端传参时，空格可由 %20 或 + 表示。

特殊字符: 如果 Key 中包含真正的 + 号，请务必进行 URL 编码为 %2B。

目录占位符: 本网关会自动过滤掉 S3 中大小为 0 的同名文件夹占位对象。

📜 许可证
MIT License.
