# 腾讯云 CDN 接入清单（marketineok.com）

> 目的：静态资源就近分发，绕开跨网丢包链路（实测公网丢包 10%+ 把吞吐压到 40KB/s）。
> 全程控制台操作约 30 分钟，可随时回退（删 CNAME 即恢复直连源站）。
> 前提：域名已备案；服务器 119.28.157.150 在腾讯云。
> **域名解析在华为云**：CDN/证书仍在腾讯云开（边缘节点与源站同厂商，回源更优），
> 只有两步 DNS 操作在华为云控制台做（第 1 步 TXT、第 6 步 CNAME），域名注册商不影响接入。

## 1. 申请免费 HTTPS 证书（切换前必须完成）

控制台 → **SSL 证书** → 申请免费 DV 证书，域名 `marketineok.com`，
**验证方式选 DNS**（切 CNAME 后 HTTP 验证不可用，DNS 验证不受影响）。
腾讯云会给出一条 TXT 解析记录（主机记录 + 值）——
**到华为云控制台 → 云解析 DNS → 解析记录 → 添加 TXT 记录**，填入后回腾讯云点验证。

## 2. 添加 CDN 加速域名

控制台 → **内容分发网络 CDN** → 域名管理 → 添加域名：

| 配置项 | 值 |
|---|---|
| 加速域名 | `marketineok.com` |
| 业务类型 | 小文件分发（静态资源为主，API 动态回源） |
| 加速区域 | 中国境内 |
| 源站类型 | 自有源站：`119.28.157.150:443`，回源协议 HTTPS |
| 回源 Host | `marketineok.com` |

## 3. HTTPS 配置

域名管理 → 选中域名 → HTTPS 配置 → 绑定第 1 步的证书，开启 HTTPS。

## 4. 缓存规则（关键）

| 路径 | 缓存 | 说明 |
|---|---|---|
| `/assets/`、`/fonts/` | 遵循源站（30 天） | JS/CSS 带 hash，immutable |
| `/uploads/` | 30 天，文件类型 `jpg png webp gif mp4` | 素材图/缩略图/视频 |
| `/api/` | 不缓存 | 动态接口直回源 |

## 5. 回源超时（关键，AI 接口 2 分钟+）

高级配置 → 回源超时：把**读超时调到 300 秒**。
不调的话 AI 生图/文章接口（40~120s）会被 CDN 默认 60s 超时掐断 504。

## 6. 切换 DNS

**华为云控制台 → 云解析 DNS → 解析记录**：`marketineok.com` 的 A 记录**改为 CNAME**，
指向 CDN 域名详情页分配的 `xxxx.cdn.dnsv1.com`。生效几分钟。

## 7. 验证与回退

- 验证：`nslookup marketineok.com` 出 CNAME；`curl -I https://marketineok.com/assets/任意js` 响应头有 `X-Cache-Lookup`（命中时 `Hit`）
- 回退：DNS 删 CNAME 恢复 A 记录 `119.28.157.150`，分钟级生效

## 注意事项

1. **真实客户 IP**：切 CDN 后 nginx 日志里是 CDN 回源 IP。需要真实 IP 时在
   `marketineok.com.conf` 的 server 块加：
   ```nginx
   set_real_ip_from 0.0.0.0/0;  # 收紧为腾讯云回源网段更安全
   real_ip_header X-Forwarded-For;
   ```
2. **certbot 源站续期**：现有每日 3:15 的 webroot 续期走 CDN 回源一般可过；
   若失败，可改用 DNS-01 或直接用腾讯云证书下发源站。
3. **费用**：约 0.2 元/GB，按当前流量预估 20~50 元/月。
4. 上传（POST）不缓存直接回源，无影响。
