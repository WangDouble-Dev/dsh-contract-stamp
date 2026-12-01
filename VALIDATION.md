# 验证记录

验证日期：2026-12-01（插件 0.2.0，新增 Excel）；此前 PDF 验证日期为 2026-11-26。目标版本：本机 DeepSeek Harness Desktop / Host `0.2.0-rc.2`。

## 已验证

- 新增 Excel 测试：读取可见工作表、数值格式及公式缓存、合并范围与隐藏行列；定位单元格、像素偏移与 EMU 锚点往返一致。
- `.xlsx` 新增印章后，除目标工作表 XML、其关系及内容类型外，原有文件部件逐项二进制相等。目标表内原始单元格、公式、合并、数据验证、超链接和打印设置经 XML 对比保持一致。
- 覆盖无原绘图、已有图片、选择第二工作表及重复导出；保留原图片和绘图引用，不累积本次新加的印章。拒绝无效单元格、隐藏定位单元格、受保护工作表及异常 ZIP 路径。
- 12 项 Node 测试通过，包含原有 8 项 PDF / 插件测试及新增 4 项 Excel 测试。
- 另用本机已有的 ExcelJS 4.4.0 独立读取两份导出样本，确认 3 个工作表（含隐藏表）、公式与缓存结果、原有图片数量、新印章行列锚点和 120 px 尺寸可正确识别。这是文件结构交叉检查，不等同于 Excel 应用内验收。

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
- Excel 本机应用打开和打印效果、浏览器 Excel 操作流程。已尝试使用随 DSH 安装的 LibreOfficeKit 读取测试 `.xlsx`，引擎执行检查失败；后续提升权限请求被拒绝，未将此项计为通过。

启动隔离 DSH Web 服务被执行沙箱拦截（本地端口 `EPERM`），随后启动授权被拒绝；没有修改正在使用的 Desktop profile。Chrome 启动同样被沙箱阻止。已提供 `npm run test:browser` 供具备本地服务与 Chrome 运行权限的环境复跑；不将未执行的浏览器脚本计入通过项。

当前交付为可构建、可打包且核心处理逻辑已测试的初始版本，不能据此宣称 Desktop 界面已验收。
