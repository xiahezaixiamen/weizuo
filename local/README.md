# 围坐本机版

打开 Docker Desktop，等待 weizuo-postgres 项目中的 db 和 api 都显示 healthy，再访问 http://127.0.0.1:18765/ 。两个服务都配置了 unless-stopped。手动停止过容器时请在 Docker Desktop 中启动项目，或双击 D:\PostgreSQL\启动围坐.cmd。服务仅适合可信的单用户电脑，本机其他程序也可能访问数据。请勿转发端口或公开配对码。

## 首次切换

1. 先从已有记录最多的客户端打开「备份与恢复 → 数据存储」。浏览器存储是默认模式。
2. 本机网页无需配对。桌面版和更新后的 GitHub Pages 版需要输入 D:\PostgreSQL\pairing-code.txt 里的配对码，并允许访问本地网络。GitHub Pages 版只在当前标签页会话中记住连接。浏览器若阻止访问，可使用本机版。
3. 测试连接。空库选择「迁移或打开 PostgreSQL」并确认，会复制角色、房间、档案、记忆、用量、公开聊天、私聊和悄悄话。保留浏览器原件。已有工作数据时直接打开库，不合并其他客户端记录。
4. 同一时间只在一端编辑。等待保存完成后，再刷新另一端。遇到版本冲突时不会覆盖另一端，可以下载未保存的改动用于手动找回（明文，不能直接当普通备份导入）。切回浏览器后显示此前的本机记录。
5. API 密钥、请求日志、语音和主动聊天开关等保留在设备上。微信导入保存已经应用的分析档案，不保存原始微信文件。

数据库模式从 wz 下的结构化表读取，编辑时按变更项提交。单次请求上限 32 MiB。文件导出和 public.weizuo_backup 额外备份沿用原范围，不含私聊、悄悄话、临时小组、密钥、请求日志或临时附件。需要完整备份时请使用 PostgreSQL 的 pg_dump 备份 weizuo 库。

## Docker 部署

D:\PostgreSQL 下的 compose.yaml 定义数据库，compose.override.yaml 添加网页与 API。日常使用无需在 Windows 上运行 Python 服务。前端只读挂载项目 web 目录，移动项目后需更新挂载路径。已有库的配对码、应用密码分别只读挂载，管理员密码不挂载到 API。

升级 API 时将 local 下的 Dockerfile、health.py、server.py、workspace.py、memory.py、requirements.txt、embedding.txt 复制到 D:\PostgreSQL\api。api\wheels 内需要匹配 Python 3.13 Linux x86_64 的 psycopg 及二进制依赖。在 D:\PostgreSQL 执行 docker compose up -d --build --no-deps --wait api。不要把数据库目录作为镜像构建上下文。

## 本机向量模型

API 容器在 CPU 上运行 [BGE-small-zh-v1.5 的 ONNX 量化版](https://huggingface.co/Xenova/bge-small-zh-v1.5/tree/75c43b069aac4d136ba6bc1122f995fedcfd2781)。将该版本的 tokenizer.json 和 onnx/model_quantized.onnx 放入 D:\PostgreSQL\models\bge-zh 同一层目录。用 pip download --only-binary=:all: --no-deps --platform manylinux_2_28_x86_64 --platform manylinux_2_27_x86_64 --platform manylinux2014_x86_64 --python-version 313 --implementation cp --abi cp313 -r local/embedding.txt -d D:\PostgreSQL\api\wheels 准备离线推理依赖。升级前先备份数据库，运行 local/server.py --install 创建表，再重建 API。

模型只读取本地文件。按每段 140 字符、相邻重叠 20 字符切分，归一化 CLS 向量为 512 维，用 pgvector 精确余弦距离检索。切换模型须先重建已有向量，不能直接混用。local/test_memory.py 在独立临时库和 18767 端口执行模拟导入、检索和私聊测试。

## 维护

使用 D:\PostgreSQL\api-env 的 Python 和 local/requirements.txt。对已有 weizuo 库运行 local/server.py --install 初始化或升级表结构。安装时使用 D:\PostgreSQL\password.txt。日常服务使用 weizuo-password.txt 和 pairing-code.txt。请勿分享这些文件。

集成测试需要先停止本机网页服务，保留 Docker 数据库运行。使用上述虚拟环境执行 local/test_database.py，测试会创建并清理独立数据库。浏览器部分使用系统 Python、Playwright 和 Chrome。
