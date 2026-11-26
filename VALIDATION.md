# 验证记录

验证日期：2026-11-26。目标版本：本机 DeepSeek Harness Desktop / Host `0.2.0-rc.2`。

## 已验证

- 独立构建 Host ESM、DSH lazy-CJS Client bundle、工作台及本地 PDF Worker、字体、CMap、WASM 资源。
- Node 测试涵盖页码去重与越界拒绝、分组切章与尾组、页面边界约束、0／90／180／270 度旋转、CropBox 偏移和 UserUnit 换算。
- 使用真实 PDF.js 渲染导出 PDF，与同尺寸预览合成进行印章像素比对；红色印章掩码重合率大于 90%，外接边界偏差不超过 1 px。允许 Canvas 与 PDF.js 图像重采样造成的边缘差异。
- 导出保留原 PDF 页数、旋转、裁切框和可提取文字，不修改输入文件字节。
- 多张图片合成 PDF，指定页普通章，左下骑缝章及单页尾组。
- Host 静态路由仅接受 GET / HEAD，拒绝任意文件路径与上传；effect 清理注销路由。Client bundle 注册独立 main key 与 sidebar list id。
- 通过本机 DSH CLI，在项目内隔离的 `stamp-test` profile 执行 `--dump-config`，确认 `contract-stamp` 与官方 layout、sidebar 配置共存。

## 尚未验证

- 实际 DSH Web 启动、Client boot graph、页面交互与卸载后的界面清理。
- 本机 Desktop 安装、真实侧边栏点击及下载行为。
- Chrome 完整交互、浏览器单张图片 PNG 导出、移动端布局、断网行为及 Windows 平台。

启动隔离 DSH Web 服务被执行沙箱拦截（本地端口 `EPERM`），随后启动授权被拒绝；没有修改正在使用的 Desktop profile。Chrome 启动同样被沙箱阻止。已提供 `npm run test:browser` 供具备本地服务与 Chrome 运行权限的环境复跑；不将未执行的浏览器脚本计入通过项。

当前交付为可构建、可打包且核心处理逻辑已测试的初始版本，不能据此宣称 Desktop 界面已验收。
