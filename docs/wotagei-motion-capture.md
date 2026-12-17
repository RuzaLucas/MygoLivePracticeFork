# 地下艺动作制作指南（视频动捕）

本文档说明如何用「视频动作捕捉」为项目添加新的「地下艺」应援动作，覆盖完整流程与所需材料。

---

## 一、核心认知

项目里的地下艺动作，本质是 **MediaPipe Pose 风格的 12 个关键点**的时间序列（骨架帧序列），由 Three.js 角色按 BPM 逐帧回放。因此视频动捕的最佳工具是 **MediaPipe**（Google 免费开源），其输出格式与项目数据天然同源。

### 12 个关键点与 MediaPipe 标准索引的映射

这是整个转换流程的关键，务必先理解：

| 项目索引 | 部位 | MediaPipe 索引 |
|---|---|---|
| 0 / 1 | 左 / 右肩 | 11 / 12 |
| 2 / 3 | 左 / 右肘 | 13 / 14 |
| 4 / 5 | 左 / 右腕 | 15 / 16 |
| 6 / 7 | 左 / 右髋 | 23 / 24 |
| 8 / 9 | 左 / 右膝 | 25 / 26 |
| 10 / 11 | 左 / 右踝 | 27 / 28 |

### 项目坐标约定

- `x`：左右，身体中线为 0，肩约 ±0.32，手臂伸展可达 ±1.5
- `y`：上下，以髋中点为 0，肩通常为负，踝通常为正。播放器按每帧的脚踝高度对齐地面。
- `z`：前后，可省略，走 `DEPTH` 默认深度；也可提供 `[x, y, z]` 三元素帧

---

## 二、所需材料

### 硬件（要求不高）

| 材料 | 要求 | 说明 |
|---|---|---|
| 拍摄设备 | 手机即可，1080p / 30fps | 无需专业相机 |
| 三脚架 | 固定机位 | **最关键**——机位不能动，否则坐标整体漂移 |
| 全身入镜空间 | 手臂完全伸展 + 腿部动作都能拍到 | 横向、纵向都留余量 |
| 服装 | 紧身 / 剪裁清晰、与背景高对比 | 宽松衣物会让关节检测抖动 |
| 纯色背景（可选） | 白墙 / 纯色幕布 | 显著提升检测精度，强烈建议 |

### 软件 / 工具

| 工具 | 用途 | 是否必需 |
|---|---|---|
| Python 3（安装示例使用 3.14） | 运行脚本和创建虚拟环境 | 必需 |
| `mediapipe` 与 Pose Landmarker `.task` 模型 | 关键点检测 | 必需 |
| `opencv-contrib-python` | 读取视频和逐帧解码 | 必需 |
| `numpy` | 插值、平滑和重采样 | 必需 |
| [`scripts/capture-wotagei.py`](../scripts/capture-wotagei.py) | 生成可追加到动作库的 JS | 必需 |
| Node.js | 运行项目的动作回归测试 | 校验时需要 |
| 节拍器 App（可选） | 拍视频时打节拍 | 推荐 |

### 安装缺失的环境

先用 `python3 --version` 和 `node --version` 检查环境。缺少对应命令时，安装 [Python 3](https://www.python.org/downloads/) 或 [Node.js](https://nodejs.org/en/download)。以下命令适用于 macOS 和 Linux，从项目根目录执行。

```bash
python3 -m venv .venv
.venv/bin/python -m pip install mediapipe opencv-contrib-python numpy
.venv/bin/python -c 'import cv2, mediapipe, numpy; print("动捕依赖已就绪")'
```

如果 pip 试图从源码编译 opencv（提示没有对应 Python 版本的预编译包），在安装命令中加 `--only-binary=:all:` 强制使用二进制轮子。如果 macOS 14 上最新版 mediapipe 报错 `built for macOS 15.0 which is newer than running OS`，固定安装支持 macOS 14 的版本：

```bash
.venv/bin/python -m pip install --only-binary=:all: "mediapipe==1.2.3"
```

下载模型并把路径传给脚本的 `--model`。如果命令下载超时，可在浏览器下载 Full 版并填写实际保存路径。[MediaPipe Pose Landmarker 模型](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker#models)

```bash
mkdir -p models
curl -fL -o models/pose_landmarker_full.task \
  https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task
```

### 从视频导出动作

替换下面的视频路径，并用扩展动作库中尚未使用的名称填写 `--label`。示例使用固定帧率的单人全身视频，第 `0.3` 秒为正面 T-pose，第 `1.0` 秒开始做 8 拍、120 BPM 的动作。脚本会取到约第 `5.0` 秒，按默认的每拍 4 帧导出 32 帧。

```bash
.venv/bin/python scripts/capture-wotagei.py /path/to/video.mp4 \
  --model models/pose_landmarker_full.task \
  --label "我的动作" --beats 8 --bpm 120 \
  --start 1.0 --calibration-time 0.3 \
  --output /tmp/my-wotagei.js
```

- `--start` 和 `--end` 使用视频里的秒数。知道起止时间时，可把 `--bpm 120` 换成 `--end 5.0`。省略 `--bpm` 和 `--end` 时，截取到视频末尾。
- 没拍 T-pose 时，可省略 `--calibration-time`，脚本会使用动作区间的有效肩宽中位数。
- 可用 `--frames-per-beat` 调整每拍帧数，或用 `--visibility` 调整关节可见度阈值（默认 `0.5`）。
- `--output` 需要指向一个新文件。可用 `--help` 查看完整参数。

导出成功后，将生成的 JS 追加到动作库并运行回归测试。刷新页面后，在「地下艺 → ＋」菜单预览动作。

```bash
cat /tmp/my-wotagei.js >> assets/wotagei-extra-poses.js
node scripts/check-wotagei-pose.mjs
```

---

## 三、完整流程（8 步）

### 第 1 步：设计动作

先确定：

- 动作名称、总共几拍（`beats`）
- 目标 BPM（决定播放速度，项目支持 80–220）
- 关键姿态（起手、转折、收势）

> 建议先做一个短循环动作（8–16 拍）验证全流程，再上复杂动作。

### 第 2 步：标定与拍摄

1. 固定机位，全身入镜。
2. 先拍一个 **T-pose（双手平举站立）** 作为标定帧，用于确定身体中线和缩放比例。
3. 打开节拍器，以稳定速度完整做一遍动作（可录 3–5 遍取最好的一条）。
4. 起止要清晰：起手前静止 0.5 秒、收势后静止 0.5 秒，方便后期对齐。

### 第 3 步：逐帧提取关键点

脚本用 MediaPipe Pose Landmarker 逐帧检测。每次成功检测会得到 33 个关键点的归一化坐标 `(x, y, z, visibility)`。

> MediaPipe 输出坐标是**归一化的**：`x ∈ [0,1]`（图像左→右）、`y ∈ [0,1]`（图像顶→底）、`z` 是相对深度。

### 第 4 步：提取项目的 12 个关键点

按第一节映射表，从 33 个点里挑出 12 个。

### 第 5 步：数据清洗（关键）

MediaPipe 单目检测有抖动，必须处理：

1. 按关节过滤低置信度点（`visibility` 低的点用邻近有效帧插值补上）。
2. 平滑滤波（一维中值 / 高斯滤波，去除高频抖动）。
3. 对齐起始帧（截掉动作前静止段，让第 1 帧就是起手式）。

> `reviewed: false` 的动作会自动走 `cleanTracking()` 做二次清洗（去跳变、左右手交换检测），这一步可粗做，交给项目兜底。

### 第 6 步：坐标转换（最关键）

把 MediaPipe 归一化坐标转成项目坐标系统：

1. **像素坐标**：先用画面宽、高分别转换 MediaPipe 的归一化 `x`、`y`，使两轴使用相同的长度单位。
2. **髋部对齐**：每帧减去左右髋中点。保留图像中 y 向下增大的方向，`y_project = (y_px - hip_y_px) * scale`。
3. **缩放标定**：用 `scale = 0.64 / shoulder_width_px` 将标定肩宽换算到项目尺度。
4. **z 深度**：脚本输出 `[x, y]`，播放器使用 `DEPTH` 默认值。

### 第 7 步：重采样 + 生成项目格式

1. 确定 `beats` 和 `frames` 数量——播放时 `frame = elapsed / beats * (frames.length - 1)` 线性插值。
2. 把帧序列重采样到目标帧数（例如 1 拍 4 帧，16 拍 = 64 帧）。
3. 生成项目格式的 JS，再将导出文件追加到 `assets/wotagei-extra-poses.js`：

```js
(window.__WOTAGEI_POSES__ = window.__WOTAGEI_POSES__ || {})['extra'].techniques['extra-我的动作'] =
  { label: '我的动作', beats: 16, reviewed: false, frames: [[[x,y], ...12个点], ...] }
```

### 第 8 步：校验 + 浏览器验证

1. 跑 `node scripts/check-wotagei-pose.mjs` 检查动作库是否能读取，以及已有动作的播放回归。
2. 刷新页面，在「地下艺 → ＋」菜单找到新动作。
3. 播放看效果，微调 `beats`、帧数、坐标缩放。

---

## 四、常见坑（提前避雷）

| 问题 | 原因 | 对策 |
|---|---|---|
| 动作整体漂移 | 机位动了 / 帧间 anchor 没对齐 | 固定机位 + 每帧用髋中点对齐 |
| 手脚乱跳 | MediaPipe 抖动未滤波 | 中值滤波 + `reviewed:false` 自动清洗 |
| 动作「抢拍 / 拖拍」 | `beats` 与实际节奏不符 | 用节拍器录制，精确对齐 |
| 左右手互换 | 单目检测偶发混淆 | 项目 `cleanTracking` 自动修正 |
| 角色姿态畸形 | 缩放标定错误 | 用 T-pose 肩宽做标定基准 |

---

## 五、相关文件索引

| 文件 | 作用 |
|---|---|
| [`scripts/capture-wotagei.py`](../scripts/capture-wotagei.py) | 视频关键点检测、清洗和动作导出 |
| `assets/wotagei-public-poses.js` | 公开四技骨架（雷蛇、龙茅、村正、罗曼斯） |
| `assets/wotagei-extra-poses.js` | 扩展技骨架（「＋」菜单） |
| `assets/wotagei.js` | 地下艺动作加载、BPM 联动与播放逻辑 |
| `scripts/check-wotagei-pose.mjs` | 骨架与 `root=feet` 回归测试 |

---

## 六、总结

| 维度 | 评估 |
|---|---|
| 技术可行性 | ✅ 高，MediaPipe 与项目数据同源 |
| 硬件门槛 | 低，手机 + 三脚架即可 |
| 主要工作量 | 转换脚本 + 逐动作调试 |
| 最大难点 | 坐标转换标定 + 抖动清洗 |
