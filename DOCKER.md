# 飞牛 OS 部署：宿主 USB 摄像头 + WebRTC

这个方案让**插在飞牛 NAS 上的 USB 摄像头**工作，而不是打开网页那台电脑的摄像头：

```text
飞牛 USB 摄像头 /dev/videoN
        │ V4L2
        ▼
go2rtc 容器 ── WebRTC（H264，8555/udp+tcp）──┐
        │                                    │
        │ 127.0.0.1:1984（仅本机）            │
        ▼                                    │
nginx 容器 :8556 ──/go2rtc/api/webrtc 代理───┘
        │
        ▼
笔记本 / 手机浏览器打开 http://<飞牛IP>:8556
```

- 浏览器不再调用 `getUserMedia` 获取 NAS 摄像头，而是播放 go2rtc 的 WebRTC 流，因此**局域网 HTTP 也能用**（`getUserMedia` 才强制 HTTPS 或 localhost）。
- 摄像头只被 go2rtc 打开一次，多个浏览器可以同时观看。
- go2rtc 的 API 只监听 `127.0.0.1`，nginx 也只转发 `/go2rtc/api/webrtc` 这一个信令端点，避免把可执行命令的 API 暴露到局域网。
- 网页端口固定为 **8556/tcp**；WebRTC 媒体使用 **8555/tcp + 8555/udp**。

有两种安装方式：

| 方式 | 适合场景 |
| --- | --- |
| **A. 安装 `.fpk`**（推荐） | 日常使用。GitHub Actions 构建 Docker 镜像和飞牛应用包，在应用中心安装。 |
| **B. 源码 + Compose** | 开发、修改前端或自定义摄像头参数。 |

> 两种方式使用相同的容器名和端口，**不要同时部署**。从方式 B 切换到方式 A 前，先执行 `docker compose down`。

## 1. 前置检查

SSH 登录飞牛 OS，确认摄像头节点和格式：

```bash
ls -l /dev/video*
cat /sys/class/video4linux/video0/name
```

如果系统里有 `v4l2-ctl`（`v4l-utils` 包）：

```bash
v4l2-ctl --list-devices
v4l2-ctl --list-formats-ext -d /dev/video0
```

注意：

- 一个 USB 摄像头通常会生成多个节点，例如 `video0` 是采集、`video1` 是 metadata。请用 `v4l2-ctl --list-devices` 确认哪个是采集节点。
- 同一个 V4L2 节点同一时间只能被一个程序打开。先停掉 Frigate、motion、mjpg-streamer 等可能占用摄像头的服务。
- 默认配置使用 `640x480 MJPEG @ 15fps`，绝大多数 USB 摄像头都支持。你的摄像头若只支持 YUYV，见第 6 节。

## 2. 方式 A：安装 .fpk（推荐）

### 2.1 用 GitHub Actions 构建镜像和 FPK

仓库自带 `.github/workflows/release.yml`。推送 `v*` 标签即可完成：

1. 构建 `linux/amd64` + `linux/arm64` 的 Docker 镜像并推送到 GHCR；
2. 下载官方 `fnpack 1.2.3`，把镜像地址写入 FPK 内的 Compose；
3. 生成 `upright-<版本>.fpk`，上传为 Actions artifact，并附加到 GitHub Release。

```bash
git tag v0.1.0
git push origin v0.1.0
```

也可以在 GitHub 的 **Actions → Release Docker image and fnOS FPK → Run workflow** 中手动填写版本号构建。

镜像地址为：

```text
ghcr.io/<github用户名或组织>/upright:<版本>
```

> **首次构建后必须把 GHCR 包设为公开**，否则飞牛 NAS 拉取会 401：
> GitHub 仓库 → **Packages** → `upright` → **Package settings** → **Change visibility** → **Public**。
> 如果不想公开，需要在飞牛的 Docker 中先 `docker login ghcr.io`，或改用私有镜像仓库并修改 compose 中的 image。

从 GitHub Release 或 Actions artifact 下载 `.fpk`。

### 2.2 在飞牛应用中心安装

1. 打开 **应用中心 → 手动安装**，选择 `upright-<版本>.fpk`。如果提示来源不受信任，先在应用中心设置中允许安装第三方应用（不同 fnOS 版本名称可能不同）。
2. 安装向导中确认：
   - **摄像头设备节点**：默认 `/dev/video0`。多摄像头或节点顺序变化时改成实际采集节点，例如 `/dev/video2`。
   - **video 用户组 GID**：默认 `44`。用 `stat -c '%g' /dev/video0` 确认。
3. 安装完成后，从桌面图标打开，或直接访问：

```text
http://<飞牛IP>:8556
```

点「启动摄像头」→ 端正坐好 → 点「校准」保持 3 秒。画面来自 NAS 的 USB 摄像头。

FPK 内的 Compose 已配置：

- `upright` 和 `upright-go2rtc` 两个容器都使用 `network_mode: host`；
- 安装向导选择的宿主机设备会映射为容器内的 `/dev/video0`，所以 `go2rtc.yaml` 不需要跟着改；
- 应用设置里可以再次打开摄像头配置向导，保存后会重建容器。

> 安装和启动前请先插好 USB 摄像头：Docker 在创建容器时会检查 `/dev/video0` 是否存在。热插拔后请在应用中心停止再启动一次。

### 2.3 镜像拉取失败

国内网络访问 GHCR / Docker Hub 可能超时。可以在飞牛的 Docker 设置里配置镜像加速，或先在 NAS 上手动拉取：

```bash
docker pull ghcr.io/<用户名>/upright:<版本>
docker pull alexxit/go2rtc:1.9.15
```

如果只改了镜像仓库地址，记得同步修改 FPK 内 Compose 的 `image`，或在构建时设置 `UPRIGHT_IMAGE`。

## 3. 方式 B：源码 + Docker Compose

把整个项目目录上传到飞牛 OS（`node_modules/`、`dist/`、`build/`、`dist-fpk/` 不需要上传），例如 `/vol1/1000/docker/upright`，然后执行：

```bash
cd /vol1/1000/docker/upright
docker compose up -d --build
```

首次启动会：

1. 用 Node 构建静态站点；
2. 构建 nginx 镜像 `upright:local`；
3. 启动 `upright`（网页，8556）和 `upright-go2rtc`（摄像头，8555/1984）。

查看状态和日志：

```bash
docker compose ps
docker logs -f upright
docker logs -f upright-go2rtc
```

打开：

```text
http://<飞牛IP>:8556
```

> 在飞牛 NAS 本机上也可以用 `http://localhost:8556`。go2rtc 的调试界面在 NAS 本机打开 `http://localhost:1984`（API 只绑定 127.0.0.1）。

如果不用 SSH，也可以在飞牛 Docker 应用里新建 **Compose 项目**，项目目录选择本仓库。若界面不支持 `network_mode: host`，请改用 SSH 执行 `docker compose`；host 网络对 WebRTC 的局域网直连很重要。

## 4. 端口

| 端口 | 用途 | 是否对外 |
| --- | --- | --- |
| `8556/tcp` | 网页 | 是 |
| `8555/tcp` | WebRTC 媒体（TCP fallback） | 是 |
| `8555/udp` | WebRTC 媒体 | 是 |
| `1984/tcp` | go2rtc API / 调试页 | 仅 127.0.0.1 |
| `8554/tcp` | go2rtc RTSP | 仅 127.0.0.1 |

飞牛防火墙需要放行 `8556/tcp`、`8555/tcp`、`8555/udp`。仅局域网访问时只需主机防火墙放行，不需要在路由器上做端口映射。

## 5. 工作原理与文件

| 文件 | 作用 |
| --- | --- |
| `Dockerfile` | 多阶段构建：Node 构建 `dist/`，nginx 托管 |
| `docker-compose.yml` | 源码部署：网页 + go2rtc，两个容器都用 host 网络 |
| `docker/nginx.conf` | 监听 8556，静态缓存，仅代理 `/go2rtc/api/webrtc` |
| `docker/40-runtime-config.sh` | 启动时根据 `CAMERA_STREAM_URL` 生成 `/config.js` |
| `go2rtc.yaml` | USB 摄像头 → H264 WebRTC，API 仅本机 |
| `public/config.js` | 开发/默认运行配置（Docker 启动时会被覆盖） |
| `fnos/` | 飞牛 `.fpk` 包源码：manifest、Compose、向导、生命周期脚本 |
| `scripts/build-fpk.mjs` | 渲染镜像地址、调用 `fnpack` 生成 `.fpk` |
| `scripts/make-fnos-icons.ps1` | 从 `public/og.png` 生成飞牛图标 |
| `.github/workflows/release.yml` | 构建多架构镜像 + FPK + GitHub Release |

前端在 `src/camera.ts` 中判断 `CAMERA_STREAM_URL`：

- 有值：向该地址 POST SDP offer，播放返回的 WebRTC 视频轨；
- 为空：回退到原来的 `getUserMedia`。

## 6. 调整摄像头参数

编辑 `go2rtc.yaml` 的 `streams.usb`。源码部署改仓库根目录的文件；FPK 安装后改安装目录下的 `docker/go2rtc.yaml`（通常是 `/var/apps/upright/target/docker/go2rtc.yaml`），然后重启 go2rtc 容器：

```bash
docker restart upright-go2rtc
```

常见改法：

```yaml
streams:
  # 摄像头原生支持 H264：不转码，CPU 最低
  usb: v4l2:device?video=/dev/video0&input_format=h264&video_size=640x480&framerate=30

  # 只支持 YUYV 的摄像头：用 ffmpeg 采集并转 H264（CPU 较高）
  # usb: ffmpeg:device?video=/dev/video0&input_format=yuyv422&video_size=640x480&framerate=15#video=h264

  # 720p / 更高帧率（确认摄像头支持）
  # usb: ffmpeg:device?video=/dev/video0&input_format=mjpeg&video_size=1280x720&framerate=30#video=h264
```

如果摄像头不是 `/dev/video0`：

- **FPK**：在应用设置里修改摄像头设备节点，保存后会自动重建容器。
- **源码 Compose**：执行 `CAMERA_DEVICE=/dev/video2 docker compose up -d`，或编辑 `docker-compose.yml`：

```yaml
devices:
  - /dev/video2:/dev/video0
```

如果 go2rtc 以非 root 运行并报权限错误，确认设备所属组：

```bash
stat -c '%g' /dev/video0   # 通常是 44
```

FPK 在应用设置里修改 GID；源码部署把 `CAMERA_GID` 设成这个值（默认 44）。

## 7. 不用 NAS 摄像头

如果只想按项目原本方式使用“打开网页那台电脑的摄像头”：

```bash
CAMERA_STREAM_URL= docker compose up -d --no-deps upright
```

或编辑 `docker-compose.yml`：

```yaml
environment:
  CAMERA_STREAM_URL: ""
```

此时可以删除/不启动 `upright-go2rtc` 服务。浏览器摄像头仍然要求 `localhost` 或 HTTPS。

临时在页面上强制使用本机摄像头（已配置 NAS 流时）：

```text
http://<飞牛IP>:8556/?camera=local
```

如果**只在飞牛 NAS 本机的浏览器**里使用，也可以直接用 `http://localhost:8556/?camera=local`：此时摄像头由宿主机浏览器通过 `getUserMedia` 调用，不需要把 `/dev/video0` 映射进容器，甚至可以停掉 go2rtc。`localhost` 属于安全上下文，摄像头权限不会被浏览器拦截。

## 8. 常见问题

### FPK 安装后应用显示未运行

```bash
docker ps -a --filter name=upright
docker logs upright
docker logs upright-go2rtc
```

- 镜像是否拉取成功（GHCR 是否公开、Docker Hub 是否可访问）。
- `8556` / `8555` 是否被飞牛自带服务占用。
- 是否同时保留了方式 B 的 Compose 项目，导致容器名冲突。先 `docker compose down` 再安装 FPK。

### 页面提示 `Timed out waiting for the network camera video`

说明 WebRTC 信令通了，但没有收到视频。依次检查：

1. `docker logs upright-go2rtc` 是否有 ffmpeg 报错，例如格式不支持、设备忙。
2. `/dev/video0` 是否真的存在，且没有被别的程序占用。
3. `go2rtc.yaml` 里的 `input_format` / `video_size` / `framerate` 是否被摄像头支持。
4. 在 NAS 本机浏览器打开 `http://localhost:1984`，看 go2rtc 里 `usb` 流是否能播放。
5. 防火墙是否放行 `8555/udp` 和 `8555/tcp`。WebRTC 媒体不走 8556。

### 页面提示 `Camera stream returned HTTP 404/502` 或 `did not return an SDP answer`

nginx 没代理到 go2rtc。确认两个容器都在运行，并且 `upright` 使用 host 网络：

```bash
docker compose ps
docker logs upright
```

`docker/nginx.conf` 中 `/go2rtc/api/webrtc` 的 `proxy_pass` 是 `http://127.0.0.1:1984/api/webrtc`，依赖 host 网络。

### 只能打开页面，但其他设备看不了

- 确认 `upright` 和 `upright-go2rtc` 都是 `network_mode: host`。
- 飞牛防火墙放行 `8556/tcp`、`8555/tcp`、`8555/udp`。
- 手机/电脑和 NAS 在同一局域网。
- 用 `chrome://webrtc-internals` 查看 ICE 是否 connected。

### 系统通知 / 屏幕常亮不工作

网页通过局域网 HTTP 访问时，`Notification`、`Wake Lock` 等 API 要求安全上下文，浏览器会禁用它们。语音提示和页面变红不受影响。需要通知功能时，在飞牛上配置带 HTTPS 的反向代理指向 `http://<飞牛IP>:8556`（反向代理不在 host 网络时不要用 `127.0.0.1`）。

### CPU 占用高

默认会把 MJPEG 转成 H264。降低分辨率/帧率，或改用摄像头原生 H264（`v4l2:` 源）即可显著降低 CPU。

### 摄像头设备权限错误

```bash
ls -l /dev/video0          # 看 group
stat -c '%g' /dev/video0   # 取 GID
```

FPK 在应用设置里修改 GID；源码部署改 compose 中 `CAMERA_GID`，或确认 go2rtc 以 root 运行。

### 修改 `go2rtc.yaml` 不生效

容器只挂载了配置文件；改完执行：

```bash
docker restart upright-go2rtc
```

## 9. 本地构建

只构建镜像：

```bash
docker build -t upright:local .
```

只运行网页、不使用 NAS 摄像头：

```bash
docker run -d --name upright --network host -e CAMERA_STREAM_URL= upright:local
```

本地构建 FPK：

1. 从 <https://developer.fnnas.com/docs/cli/fnpack/> 下载 `fnpack 1.2.3`，放到 `PATH` 或设置 `FNPACK`。
2. 运行：

```bash
# Windows PowerShell
$env:UPRIGHT_IMAGE="upright:local"
$env:FPK_VERSION="0.1.0"
node scripts/build-fpk.mjs
```

```bash
# Linux / macOS
UPRIGHT_IMAGE=upright:local FPK_VERSION=0.1.0 node scripts/build-fpk.mjs
```

生成的文件在 `dist-fpk/upright-<版本>.fpk`。正式发布时把 `UPRIGHT_IMAGE` 换成 GHCR 镜像地址即可。

重新生成飞牛图标（可选）：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/make-fnos-icons.ps1
```
