---
kind: upgrade-guide
description: "Team Runners require a Control Plane that supports credential rotation, and its device database advances to SQLite schema 3."
---

# Team credential rotation

English | [中文](guide.zh.md)

## Change

Team Runners use `POST /team/device/refresh/rotate` so they can recover an interrupted refresh. Older Runners use `/team/device/refresh`. The new Control Plane serves both paths and migrates `control-plane/devices.sqlite` from schema 2 to 3 on startup. Older Control Plane builds refuse schema 3.

When the refresh endpoint confirms that a credential is invalid, the Runner ends that local sign-in and returns the browser to the login form.

## Migration

1. Back up `control-plane/devices.sqlite` using SQLite's backup operation. Retain that backup with the matching Control Plane build for a rollback.
2. Upgrade and start the Control Plane before rolling out the new Runner. If the reverse proxy filters paths, allow `POST /team/device/refresh/rotate`.
3. Upgrade a signed-in Runner. After its next credential refresh, verify that it can load the company model list and that the Control Plane recorded a successful `/team/device/refresh/rotate` request.
