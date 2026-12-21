# Windows 离线工作台的制作与验收

## 两个启动入口

解压整个 ZIP 后，进入 `DoctorTrial` 文件夹。程序只监听本机回环地址。启动窗口会显示本场网址和记录目录。

- **启动工作台.cmd** 打开数组切片演示，可核对参数声明、实际输出和连续修复过程。
- **启动学生试用.cmd** 打开类型不匹配练习，沿用原学生试用范围，未启用 API 声明提示。

两个入口都禁用模型调用与正式实验复核。每次启动使用一个新目录，不借用他人的编辑、运行或检索记录。关闭前请主动导出需要保留的 HTML 和过程 JSON。单次报告和过程文件都可能含有源码与输入，分享前请自行检查。

本机运行使用当前 Windows 用户权限。请只运行自己信任的程序。它与正式实验的 Linux 隔离执行分开。

## 开发者打包

在可信的 Windows x64 开发环境中准备仓颉 SDK 1.0.5、已编译的 `target/debug/doctor.exe`、Python 3.10+ 和 Node.js 22.20.0。提供与本机 Node.js 对应的 v22.20.0 官方 LICENSE 原文件。脚本检查版本及许可文件摘要。

```powershell
python scripts/package-offline-windows.py --sdk D:\Cangjie --node-license D:\node-v22.20.0\LICENSE --output dist\Doctor-offline.zip
```

示例中的 SDK 和许可路径应对应本机安装位置。脚本默认使用 PATH 中的 Node.js，可用 `--node` 指定可执行文件。输出使用新文件名。网页资源来自 Git 跟踪的 web 文件和服务端用到的模块。只复制列出的公开样例、文档、运行依赖和许可，单独生成合并后的 SDK 声明快照。两份研究语料的读取与合并沿用原锁定程序，打包结果需要与既有快照摘要一致。根目录的 `SHA256SUMS.txt` 可校验包内文件的一致性，不提供来源认证。

## 检查发布物

将本次新生成的可信 ZIP 解压到一个空目录，下面假设该目录为 `dist\test run`。配置 Playwright 和 Chrome 的方法见[开发者复测](README.md)。

```powershell
node scripts/test-check-replay.mjs --package "dist\test run\DoctorTrial" --offline-demo
node scripts/test-check-replay.mjs --package "dist\test run\DoctorTrial"
```

验收先核对每个文件的摘要和清单，再从空的临时数据目录启动实际 CMD。子进程不继承开发者的 SDK 路径，PATH 只提供系统目录，由 CMD 选择随包工具。脚本会检查两种模式的初始记录为空，复测[数组演示](array-demo.md)或[接着修改](README.md)，并关闭它自行启动的测试服务。所用的练习源码固定，不读取或执行用户自己的程序。
