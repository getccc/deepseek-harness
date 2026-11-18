# Agent Note: 恢复中断的 Team 凭据轮换

Status: implemented

[English](2026-11-18-team-refresh-recovery.md) | 中文

## 问题

Control Plane 消费旧 Refresh Token 后，Runner 可能丢失刷新响应，或无法保存它。下一次调用提交已消费的令牌，[重放策略](../architecture/2026-08-29-device-binding-proves-possession.zh.md)随即吊销该 Family。[共享进行中的刷新](2026-09-04-callers-waking-to-one-lapsing-token-share-one-refresh.zh.md)能协调同一个 Runner 内的调用者。丢失响应或另一个 Runner 共用凭据记录都超出这个进程的生命周期。

## 决策

Runner 在发送已签名的摘要前，将随机生成的后继令牌保存到凭据记录。Control Plane 在一个 SQLite 事务中提交摘要、Access Token 和前一令牌的消费状态。收到同一次已签名的轮换时，Control Plane 返回后继令牌的到期时间，确认提交成功。Runner 持有后继令牌明文，可以用它请求新的 Access Token。用已消费令牌发起另一笔轮换时仍会吊销该 Family。

保存待处理轮换和写回结果都使用 Credential Provider 的串行更新。这让共用文件的 Runner 使用同一个后继令牌，也避免迟到的响应恢复退出登录前的凭据或覆盖更新的绑定。

## 考虑过的替代方案

**在宽限期内返回原响应。** 被捕获的请求可以在宽限期内取回可用凭据。提交确认让后继令牌明文留在 Runner，Control Plane 只需保存令牌哈希。

**在整个兑换期间持有本地锁。** 锁能协调其他 Runner，但在服务端提交与本地写入之间，结果仍有可能丢失。

## 后果

丢失首次提交响应后，恢复流程通过一次额外轮换取得 Access Token。已吊销的 Family 需要重新登录。故障注入测试覆盖提交响应丢失、本地写入失败后重启、多个 Runner 共用存储，以及在响应迟到前退出登录。设备授权测试验证重复确认不含凭据，且另一笔轮换仍会吊销该 Family。
