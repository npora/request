# 请求库展示站

从[请求库首页](https://request.npora.live/zh-cn/)进入[在线调试台](https://request.npora.live/zh-cn/playground/)。也可以直接打开 [SSE 场景](https://request.npora.live/zh-cn/playground/?scenario=sse)，点击运行后观察事件，随后取消请求。

查参数时可直接打开[配置说明](https://request.npora.live/zh-cn/docs/)和 [API 参考](https://request.npora.live/zh-cn/api/)。升级项目可按来源选择 [1.x 升级到 2.x](migration.md) 或 [Axios 迁移](axios-migration.md)。

展示站页面、演示 API、状态服务、部署配置和回归测试由 [npora/online 的 request 目录](https://github.com/npora/online/tree/main/request) 维护。该目录记录构建所用的请求库提交、预览命令及迁移验收方法。

## 在终端验证

```sh
curl -fsS https://request.npora.live/build.json
curl -fsS https://request.npora.live/api/health
curl -fsS https://request.npora.live/api/user
curl -fsSN https://request.npora.live/api/sse
```

第一条返回展示站固定的库版本和源码提交。第二条通过 Worker 的 `DEMO_STATE` 绑定访问状态服务，成功时返回 `ready: true`。后两条分别返回示例用户和三条按时间推送的事件。不要在演示请求中填写真实凭据或业务数据。

## 链接与兼容性

- [API 参考](https://request.npora.live/api/) 的地址以斜杠结尾。裸路径 `/api` 返回 JSON 404。请求数据时请指定完整端点，如 `/api/user`。
- [旧官网控制台入口](https://www.npora.live/#playground) 仍可用。旧的 `www.npora.live/api/*` 请求由官网 Worker 转发。新示例使用 `request.npora.live`。
- 在其他网站的浏览器中运行时，请使用自己的同源服务或已允许跨域的 API。展示站的演示接口只供同源页面和直接 HTTP 客户端使用。
