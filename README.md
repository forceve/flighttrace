# Flighttrace

[打开 Flighttrace ↗](https://flighttrace.pages.dev/)

Convert Flightradar24 KML and KMZ files to GPX in your browser. Preview the route, inspect altitude and ground speed, and fill gaps without uploading your flights.

把飞过的航线放进足迹地图。Flighttrace 在浏览器里读取 Flightradar24 导出的 KML 或 KMZ，生成 GPX 1.1。地图、曲线和转换都在本机运行，首次加载后可离线使用。

![Flighttrace 中 SQ833 上海浦东至新加坡樟宜的原始点与补点](docs/preview.png)

## 直接使用

- 打开部署好的网页，或按下方步骤构建单文件版 `standalone.html`。默认载入 SQ833 从上海浦东到新加坡樟宜的航迹。示例只包含 844 个原始点的时间、经纬度和高度，补点会随采样设置重新计算。默认点距 1,000 米时补入 3,739 个点。
- 点击「选择 KML 文件」或把文件拖到页面。手机使用右上角的「导入」。一次选多个文件可以切换预览或批量下载 ZIP。
- 选择采样模式。下载前检查航线形状、点数和日期。展开「高级设置」能修改文件名、设置时间间隔、分段和估算点标记。
- 选择「预设」可保存当前处理参数。预设和上次设置都留在当前浏览器。起飞日期与文件名不会写入预设。批量处理使用当前采样参数，分别沿用各文件的原始日期和名称。
- 跨日航班按 UTC+8 起飞日计算整天偏移，所有时间戳平移相同天数。GPX 时间写为 UTC，最多保留 6 位小数。缺少时区时按 UTC 处理并提示。曲线显示原始记录的 UTC+8 时刻。
- 黑点表示原始记录（深色模式为白点），红点表示补点。点击地图左上角的图例可分别开关图层，数字统计整条航线。点击右下角的放大镜，查看飞机附近的补点。点选或悬停在航点上可查看时间和高度。
- 「航点样式」可以调节点径和不透明度，或开启连线。默认点径约 300 米，不透明度 80%，连线关闭。点径随地图等比缩放。全景下，多个点落在同一个像素里会显得连续。要看清密集航点，可以把点径调到比点距小，再放大。例如，点距 20 米时可试试 5 米点径。这些设置保存在当前浏览器，不影响 GPX 导出。
- 沿曲线移动鼠标或手指，查看对应观测点。点击原始点会定位到曲线上的对应时刻。地速由相邻观测间的地表距离和时间差估算。海拔缺失时不补零。全程等距模式下，原始点仅供对照，红点表示重新采样得到的插值点。

![放大 SQ833 的浦东起飞段，黑点为原始记录，红点为补点](docs/dots.png)

## 转换策略

| 选项 | 行为 |
| --- | --- |
| 足迹展示 | 保留有效原始点，默认将稀疏段分成不超过 1,000 m 的子段。可设置按秒补点，时间和距离填 0 分别停用对应约束 |
| 原样转换 | 保留输入的有效位置、高度和时间精度。可独立改期或分段 |
| 全程等距 | 沿每个连续段的累计路径长度重新采样，保留首尾。间距填 0 使用该段平均点距。间距过大可能截短转弯 |

插值使用球面大圆的短弧，高度在两端都存在时线性插值。估算点无法恢复实际绕飞。原始点间隔超过 30 分钟或推算地速超过 1,400 km/h 时显示提示。可将长空白拆成独立的 `trkseg`。目标 App 对扩展字段和多段轨迹的支持可能不同，建议用同一条实际航线比较原样与补点效果后再保存预设。

支持 `Route` 文件夹里的 `Placemark / TimeStamp / when` 和 `Point / coordinates` 结构。KMZ 读取压缩包中第一个 KML。通用的无时间 LineString 和 gx:Track 不在当前范围内。单文件及解压后的 KML 上限 32 MiB，原始与导出点各最多 25 万个，批量最多 40 个文件且 GPX 总量不超过 64 MiB。

地图通过 WebGL 2 分层绘制全部原始点与插值点，设备不支持 WebGL 时使用 Canvas 2D。每个航点按实际坐标绘制，点径按当地南北方向的投影比例换算，不设最小显示直径。小于一个像素时，按位置把颜色分配到相邻像素。曲线使用完整原始记录。

## 本地开发

在仓库根目录运行。建议使用与 Cloudflare Pages 一致的 Node.js 版本，见 `.node-version`。

```sh
npm ci
npm run dev
```

```sh
npm test
npm run build
npm run preview
```

- `npm run build` 会进行类型检查，构建静态文件并生成版本化的离线缓存清单。完整站点位于 `dist/`。不要用文件协议直接打开这个目录内的 index.html。
- `npm run standalone` 另生成可直接双击打开的 `standalone.html`，包括底图、样式、后台处理线程及许可信息。
- `npm run format` 统一源码格式。
- `src/track.ts` 提供几何、采样和时间处理。格式读写在 `src/formats.ts`。浏览器后台任务在 `src/worker.ts`。地图与曲线分别由 MapView 和 Profile 渲染。
- 单元测试位于 `test/conversion.test.ts`。更改导出策略后，另用真实文件检查目标 App 能否正常导入。

## Cloudflare Pages 自动部署

[flighttrace.pages.dev](https://flighttrace.pages.dev/) 通过 Cloudflare Pages 的 GitHub 集成发布。推送到 `forceve/flighttrace` 的 `main` 分支后，Pages 会在仓库根目录安装依赖，执行 `npm test && npm run build`，成功后发布 `dist/`。其他分支不生成预览部署。

在 Cloudflare 控制台的「Workers 和 Pages → flighttrace → 部署」查看构建日志和对应的提交。测试或构建失败时，线上保留上次成功发布的版本。日常更新只需推送代码，无需本机登录 Wrangler 或在 GitHub 保存 Cloudflare 令牌。

如需另外部署独立的 Workers Static Assets 站点，可修改 `wrangler.workers.jsonc` 中的项目名，登录 Wrangler 后运行 `npm run deploy`。该命令只更新独立的 Worker。

无需转换服务、数据库、地图令牌或账号系统。首次通过 HTTPS 加载并显示「离线就绪」后，可以断网重新打开同一网址。缓存限于应用静态文件，不缓存用户的航班文件。浏览器清除站点数据或回收缓存后需要联网重新载入。更新发布后，关闭所有旧标签页再打开即可切换新版。

[Pages 的 GitHub 集成](https://developers.cloudflare.com/pages/configuration/git-integration/github-integration/) · [Workers 静态站点](https://developers.cloudflare.com/workers/static-assets/get-started/) · [浏览器离线缓存](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers)

## 项目来源与底图

Flighttrace 从 [FR24_to_GPX](https://github.com/Elisszta/FR24_to_GPX) 及其 [改进版本](https://github.com/forceve/FR24_to_GPX) 的转换流程出发，用 TypeScript 和 Vue 实现了独立的网页应用。项目与 Flightradar24 没有隶属关系。

内置 [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) 公共领域地理数据，显示海岸线、河流、湖泊、城市及部分机场。机场名称按端点附近的机场推测，仅供参考。底图不含街道或实时航图。项目不调用在线地图服务。依赖许可见 `public/NOTICE.txt`。

`public/atlas.bin` 已生成。可选的重建方式为 `node tools/atlas.mjs <geojson目录>`，该目录指向 [Natural Earth 数据仓库](https://github.com/nvkelso/natural-earth-vector/tree/master/geojson) 的 geojson 子目录，使用 10m land、10m airports、50m lakes、50m rivers_lake_centerlines、50m populated_places 数据。
