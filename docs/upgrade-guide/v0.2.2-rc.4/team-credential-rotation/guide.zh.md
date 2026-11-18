---
kind: upgrade-guide
description: "Team Runner 需要支持凭据轮换的 Control Plane，其设备库升级至 SQLite Schema 3。"
---

# Team 凭据轮换

[English](guide.md) | 中文

## 变更

Team Runner 使用 `POST /team/device/refresh/rotate` 恢复中断的刷新。旧版 Runner 使用 `/team/device/refresh`。新版 Control Plane 提供两个路径，并在启动时将 `control-plane/devices.sqlite` 从 Schema 2 迁移到 3。旧版 Control Plane 拒绝打开 Schema 3。

刷新接口确认凭据失效时，Runner 会结束对应的本地登录，并让浏览器回到登录表单。

## 迁移

1. 用 SQLite 的备份操作备份 `control-plane/devices.sqlite`。保留该备份和匹配的 Control Plane 版本，以备回滚。
2. 先升级并启动 Control Plane，再发布新版 Runner。如果反向代理按路径过滤请求，放行 `POST /team/device/refresh/rotate`。
3. 升级一台已经登录的 Runner。等它完成下一次凭据刷新后，确认能加载公司模型列表，并在 Control Plane 的访问记录中找到成功的 `/team/device/refresh/rotate` 请求。
