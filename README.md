# 🚀 S3 Gateway Worker (Cloudflare Edition)

基于 Cloudflare Workers 构建的高性能 S3 协议网关。本项目集成了 **AWS SigV4 派生签名算法**、**自动直链重定向**、以及针对自建 S3 环境（如 MinIO, Cloudflare R2）优化的 **XML 命名空间兼容解析**。

---

## 🌟 核心特性

- **⚡ 极速直链 (302 Redirect)**: 
  非根路径访问（如 `/assets/video.mp4`）自动重定向至带签名的 S3 URL。流量不经 Worker 中转，下载速度取决于 S3 存储桶带宽。
- **🛡️ 安全派生密钥**: 
  采用 AWS Signature Version 4 算法，通过 `Date -> Region -> Service` 多层哈希派生。原始 Secret Key (SK) 永不参与请求传输。
- **📂 智能文件列表**: 
  深度优化正则匹配逻辑，完美兼容各类 S3 服务商返回的带 `Namespace` 标签的 XML 数据，支持文件夹级联展示。
- **🛑 深度隐藏 & 安全**: 
  根路径访问默认返回 **403 Forbidden** (空响应)，隐藏后端拓扑。内置 CORS 处理，支持现代前端框架。

---

## 🛠️ 环境变量配置 (Environment Variables)

在 Cloudflare Worker 控制台中配置以下变量：

| 变量名 | 必填 | 示例值 | 说明 |
| :--- | :--- | :--- | :--- |
| `BUCKET` | 是 | `my-private-bucket` | 存储桶名称 |
| `TK` | 是 | `AKIAxxxxxxxxxxxx` | Access Key ID |
| `SK` | 是 | `abc/xxxxxxxxxxxx` | Secret Access Key |
| `ENDPOINT` | 是 | `s3.us-east-1.amazonaws.com` | S3 API 地址（不带协议头） |
| `REGION` | 否 | `us-east-1` | 存储桶区域（默认为 us-east-1） |

---

## 📖 API 调用规范

### 1. 直链模式 (使用者)
直接访问资源路径，Worker 将返回 302 重定向。
- **请求**: `GET https://<worker-host>/path/to/file.jpg`
- **前端示例**: `<img src="https://your-worker.com/avatars/user_01.png" />`

### 2. 列表模式 (API)
获取当前目录下的文件夹与文件。
- **请求**: `GET ?mode=list&key=folder/&max_keys=1000`
- **核心逻辑**: 自动过滤 S3 目录占位符，返回结构化 JSON。

### 3. 元数据模式
不下载文件，仅检查文件状态。
- **请求**: `GET ?mode=meta&key=file.zip`

---

## 🔐 派生签名逻辑 (Signature Logic)

本项目严格遵循 AWS SigV4 派生流程，确保主密钥安全性：



1. **kDate** = HMAC-SHA256("AWS4" + SK, DateStamp)
2. **kRegion** = HMAC-SHA256(kDate, Region)
3. **kService** = HMAC-SHA256(kRegion, "s3")
4. **kSigning** = HMAC-SHA256(kService, "aws4_request")

最终生成的 `Signature` 仅在指定时间内、对特定 `Region` 和 `Service` 有效。

---

## ⚠️ 注意事项

- **空格处理**: 前端传参时，空格可由 `%20` 或 `+` 表示。
- **特殊字符**: 如果 Key 中包含真正的 `+` 号，前端传参时请编码为 `%2B`。
- **安全**: 根路径访问已设为 403，如需查看帮助页面请访问 `?mode=info`。

---

## 📜 许可证
MIT License.
