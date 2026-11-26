# 合同盖章

DeepSeek Harness 独立插件 `dsh-contract-stamp`，在侧边栏提供「合同盖章」工作台。导入 PDF 或合同图片，添加普通章或骑缝章，再下载盖章后的副本。

## 安装

获取 `dsh-contract-stamp-0.1.0.tgz` 后，在 DeepSeek Harness Desktop 的 **Open DSH Terminal** 中执行，使用当前激活的 profile：

```sh
dsh plugin add '/absolute/path/dsh-contract-stamp-0.1.0.tgz'
```

重启 Desktop，在侧边栏打开「合同盖章」。升级时安装新版 `.tgz`；卸载命令为 `dsh plugin remove dsh-contract-stamp`。

普通 Web profile 使用 `dsh plugin --profile web add '/absolute/path/dsh-contract-stamp-0.1.0.tgz'`，然后重启 `dsh web`。

本插件按照本机 DSH Desktop / Host `0.2.0-rc.2` 的公开接口开发，已检查隔离 profile 的配置组合。当前版本**尚未完成真实浏览器与 Desktop 界面验收**；验证范围见 [VALIDATION.md](VALIDATION.md)。

## 使用

1. 导入一份 PDF，或选择一张／多张 PNG、JPG、WebP 图片。多张图片可用上移、下移按钮调整页面顺序。
2. 上传印章图片，或切换到「文字印章」。上传白底图片时，可启用「去除白色背景」；透明 PNG 可关闭此选项以保留原像素。
3. 启用普通盖章，选择首／末／全部页或指定页码，例如 `1,3-5`。选择预设位置后，可在纸面上拖动印章；聚焦印章后，用方向键微调，按住 Shift 加速。
4. 需要骑缝章时，启用「骑缝章」，选择左右页边、垂直位置和完整章宽度。每组页数为 `0` 时整份合同共用一枚章；填写 `2` 或以上时按组切分，尾组按实际页数重新分片，单页尾组使用完整章。
5. 翻页核对后，点击「导出盖章文件」。PDF 导出为 PDF，单张图片按原像素尺寸导出 PNG，多张图片合成 PDF。

普通章与骑缝章可以同时启用，分别调整宽度，共用不透明度。多页普通章共用相对位置，不支持每页单独摆放多枚章。

## 文件处理方式

- 合同、印章及导出内容均在当前工作台的浏览器内存中处理，不上传到 Host 或第三方，不写入 localStorage / IndexedDB。所有运行资源随包提供，无 CDN 请求。
- Host 只提供插件静态文件。选择文件使用浏览器文件选择器，导出使用浏览器下载；最终保存位置由浏览器或 Desktop 下载设置决定。
- PDF 在原页面上叠加印章，保留页面文字、旋转和裁切框；普通章与骑缝章使用同一套预览／导出坐标。超出页面的章会自动缩小或移回页内。
- 多张图片按选择顺序组成页面，初始顺序以文件选择器返回的顺序为准。合成 PDF 每页宽度为 A4 宽度（约 595 pt），按图片比例确定高度；图片内容保持纵横比。
- 上传印章会等比缩放到透明正方形画布中，保留图片自带的留白。需要精确外径时，应先裁去印章图片的多余留白。
- 清空、刷新、切换到导致面板卸载的页面或关闭工作台后，需重新导入文件。原文件不会被覆盖。

这是图像叠章工具，不提供证书数字签名。修改已经数字签名的 PDF 会影响原签名校验。

## 限制

- 单个文件最多 50 MB，一次导入最多 100 MB；PDF 最多 500 页；图片最多 100 张，每张不超过 4000 万像素，一组不超过 1 亿像素。接近上限时仍可能受设备内存限制，建议分批处理。
- 不接受密码保护 PDF。请先在原软件中解除保护，再导入未加密副本。不支持将 PDF 与图片混合导入。
- 自定义页码只控制普通章；骑缝章覆盖整份合同，并按「每组页数」切分。
- 白底去除会降低浅色像素的不透明度，不是复杂背景抠图。透明 PNG 一般能得到更稳定的结果。
- 不支持撤销历史、印章库、证书签名、文字定位和批量处理多份独立 PDF。

## 开发与验证

需要 Node.js 22 或更新版本。浏览器验收脚本默认使用本机 Google Chrome。

```sh
npm ci
npm run build
npm test
npm run preview
```

预览地址为 `http://127.0.0.1:4174/contract-stamp/`。预览与测试仅使用当前项目内的测试数据。

```sh
npm run test:browser
npm pack
```

浏览器脚本会启动临时本地 HTTP 服务和独立无头 Chrome，验证导出、页码、图片组、清空与错误恢复，截图写入 `test-results/browser/`。`npm test` 包含真实 PDF 渲染和像素比对，结果写入 `test-results/raster/`。

## 接入方式与来源

插件沿用 `sites/stamp` 的普通章、分组骑缝章、印章上传和文字章功能，重新组织为独立包。构建和运行不依赖原网站目录或采购助手插件。

Host 声明 `inject: ['webServer']`，通过 `ctx.effect()` 管理 `/contract-stamp` 静态路由。Client 声明 layout、sidebar 依赖，通过 `ctx.slots.inject()` 注册独立的 `main` key 和 `sidebar.panellist` id：`contract-stamp`。主面板内的 iframe 承载本插件界面，隔离页面样式；它不是权限沙箱。没有使用 Electron 私有对象，也不替换其他插件插槽。

接口依据：[打包与安装](https://deepseek-harness.github.io/deepseek-harness/develop/basic/publish)、[Client Modules](https://deepseek-harness.github.io/deepseek-harness/en/reference/subsystems/client-modules)、[Web Client Slots](https://deepseek-harness.github.io/deepseek-harness/en/reference/subsystems/slots)、[Desktop 插件开发](https://github.com/anywhere-labs/dsh-desktop/blob/master/docs/plugin-development.md)。

代码采用 MIT 许可。PDF.js `5.4.624` 使用 Apache-2.0，pdf-lib `1.17.1` 使用 MIT；第三方许可随安装包的 `lib/licenses`、字体和 WASM 目录提供。
