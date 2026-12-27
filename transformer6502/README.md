# transformer6502

transformer6502 用神经网络逐步执行 6502 程序，支持 40 × 25 字符显存和串口交互。Beam 显示器将字符画面渲染为 320 × 200 像素的图像。程序镜像（`.bin`）单独加载，同一份权重可以运行不同的程序。

## 在浏览器中试用

打开模型页，在「程序」中选择一项，点击「运行」。首次运行会下载约 6.82 MiB 的权重。本地文件和串口输入只在浏览器中处理。

| 程序 | 操作 | 预期结果 |
| --- | --- | --- |
| 字符显存 | 保留默认值 `6502`，或输入 1 至 40 个可打印 ASCII 字符 | 屏幕中央显示输入的文字 |
| card0 | 直接运行 | 屏幕逐行列出斐波那契数 |
| Collapse OS | 输入 `1 2 + .`，勾选「附加回车」后运行 | 串口输出 `3 ok`，随后等待下一条命令 |
| 本地 BIN | 选择自己的 6502 二进制文件 | 根据程序显示显存或串口输出 |

Collapse OS 启动可能需要几分钟，微步计数会随执行进度增加。出现「等待输入」后，输入下一条命令并点击「发送」即可继续。点击「重新启动」会清空当前状态。运行中可点击「停止」。

## 用 Python 在本地运行

需要 Python 3.10 或更高版本。短程序只需标准库。运行 card0 或 Collapse OS 时建议安装 PyTorch 2.2 或更高版本，脚本会自动使用它加速。

### 从模型页单独下载

将 [run_beam.py](inference/run_beam.py)、[transformer6502_core.pt](weights/transformer6502_core.pt) 和 [screen.bin](examples/screen.bin) 保存在同一个文件夹。在该文件夹中打开终端，运行以下命令。

```sh
python run_beam.py screen.bin --base 0x8000 --stop-pc 0x8014 --display-out screen.png
```

打开生成的 `screen.png`，应能看到居中的 `6502`。这个示例执行 8 条指令，共 28 个微步。

### 使用完整目录

如果保留了 `inference/`、`weights/` 和 `examples/` 目录，请在本 README 所在目录执行命令，并通过 `--weights` 指定权重位置。

**生成斐波那契数表**

```sh
python inference/run_beam.py examples/card0.bin --weights weights/transformer6502_core.pt --display-out card0.png
```

**打开 Collapse OS 交互终端**

```sh
python inference/run_beam.py examples/collapseos.bin --weights weights/transformer6502_core.pt --interactive --display-out collapse.png
```

看到 `Collapse OS ok` 后，输入 `1 2 + .` 并按回车。等待输入时按 Ctrl+D 退出。终端显示串口内容，`collapse.png` 保存最近一次等待输入时的画面。

## 运行自己的 BIN

镜像大小为 1 至 65,536 字节。已知镜像按文件内容自动识别。自定义程序需要提供内存布局，浏览器中勾选「指定地址（十六进制）」即可填写。下面以随附的 `screen.bin` 为例。

| 设置 | 浏览器 | 命令行 | 含义 |
| --- | --- | --- | --- |
| 加载地址 | `8000` | `--base 0x8000` | 镜像首字节放入的地址 |
| 入口地址 | `8000` | `--entry 0x8000` | 开始执行的地址，命令行默认与加载地址相同 |
| 停止地址 | `8014` | `--stop-pc 0x8014` | 一条指令结束后，程序计数器到达此地址即停止 |
| 串口 | 无 | `--uart none` | 从显存读取画面 |

请按自己的程序调整地址。镜像映射区只读，末地址不能超过 `FFFF`。字符显存从 `0400` 到 `07E7`，每行 40 字节。串口程序可选 `serial` 或 `apple1`，输入使用 ASCII。当前版本不支持依赖 IRQ 桥的 GeckOS。

- **找不到权重**　脚本默认在自身所在目录查找 `transformer6502_core.pt`。权重放在其他位置时使用 `--weights`。
- **程序一直等待输入**　检查命令是否需要回车。浏览器可勾选「附加回车」，命令行交互模式下按 Enter。
- **达到指令上限**　先核对入口、停止地址和串口设置。需要更多执行时间时，可用 `--max-instructions` 指定指令数。
- **保存显存**　添加 `--screen-out screen.raw` 可导出 1,000 字节的原始显存。默认示例的参考结果见 [reference.json](examples/reference.json)。

## 来源与许可

- **6502 核心与 [card0.bin](examples/card0.bin)**　微步网络 `mlp_clear3` 和斐波那契程序 `screen.asm` 来自 [neural-6502](https://github.com/MarsM2026/neural-6502)。Copyright (c) 2026 Marcel Meijer and Kynto Software。适用 [MIT 许可证](neural6502-LICENSE.txt)。
- **Beam 与字形**　自回归 Beam 显示模型、固定字形、终端布局和 [OSI 串口监控程序](examples/osi_monitor.bin) 来自作者的 delta6502 项目。组合模型未单独指定整体许可证。
- **[Collapse OS](https://collapseos.org/)**　由 Virgil Dupras 及贡献者开发。[随附镜像](examples/collapseos.bin) 基于[上游源码](https://git.sr.ht/~vdupras/collapseos-again) 的 `b1942f47` 版本，适配 NMOS 6502 和串口，无块设备。该版本按 GNU GPL v3 提供，无担保。[对应源码包](examples/collapseos-source.zip) 包含许可证、作者名单、修改说明及构建脚本。再分发镜像时请一并提供对应源码和许可声明。
- **其他兼容镜像**　[Woz Monitor](https://www.sbprojects.net/projects/apple1/wozmon.php) 由 Steve Wozniak 编写，镜像来源为 [SB-Projects Apple 1 ROMs](https://www.sbprojects.net/projects/apple1/download.php)。OSI Microsoft 6502 BASIC 1.0 Rev 3.2 对应 [mist64/msbasic](https://github.com/mist64/msbasic/tree/2a0bc2fe0db13f8cf1b5c40b1d5617263cdb9cb4) 的 `orig/osi.bin`。这两份 ROM 未随包提供。用 Python 运行 OSI BASIC 时，请将 `osi_monitor.bin` 放在 BASIC 镜像旁。
