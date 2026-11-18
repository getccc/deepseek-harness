# Agent Note: callers waking to one lapsing token share one refresh

Status: implemented

[English](2026-09-04-callers-waking-to-one-lapsing-token-share-one-refresh.md) | 中文

## 问题

成员关闭 WeWork 桌面应用，稍后再次打开。重新打开的浏览器同时加载模型目录与知识库范围，两个界面一起失败：编辑器旁显示 `Built-in Models 加载失败：transport failed: refused (control plane refused: reused)`，知识库选择器以同样的方式拒绝。重试无济于事，等待也一样；只有重新登录才能恢复 Runner。

`reused` 这个词是 Control Plane 的重放裁决：Refresh Token 在第一次出示时即被用掉，第二次出示则吊销整个凭据 Family，使窃取者与合法持有者同样无法继续（[设备授权](../../../../packages/account/device-authorization/README.zh.md)）。`TeamAccountClient.accessToken()` 读取已存凭据，判断它临近过期，便用它的 Refresh Token 去兑换——而且每次调用各做一遍。模型传输的目录请求与知识库 Provider 的范围请求都在重连后的第一次绘制时调用它，两者读到同一份临近过期的凭据，也出示了同一个 Refresh Token。第一次兑换成功；第二次成了重放，并吊销了第一次刚刚轮换出来的 Family。应用关闭的时间超过 Access Token 的寿命，这场竞态就必然发生，因为此后每次唤醒都从一个已过期的 Token 开始。

## 决策

**`accessToken()` 一次只有一趟在飞。** 客户端保存进行中调用的 Promise；在它运行期间到达的调用者共享这趟并得到同一个 Token。这趟航程既覆盖读取也覆盖兑换，因此在一次兑换完成之后到达的调用者读到的是轮换后的凭据而不是被替换的那份，不存在陈旧读取能发起第二次兑换的窗口。航程无论以何种方式落定都会自行清除，因此一次被拒绝的兑换不会把此后的每次调用都钉在那次拒绝上。

**Runner 负责协调同一进程内的调用。** 原兑换路径在令牌第二次出示时吊销 Family。中断的兑换通过专用路径和已签名的后继令牌恢复。[刷新恢复决策](2026-11-18-team-refresh-recovery.zh.md)。

## 考虑过的替代方案

**在 Control Plane 上设置重用宽限窗口。** 一些授权服务器会在已消费的 Refresh Token 于几秒内再次出示时返回已签发的后继凭据。给重放请求返回后继凭据会削弱每台设备的重放保护。Runner 可以协调同一进程内的调用者。

**用定时器提前刷新。** 到期前的后台刷新能让已存 Token 保持新鲜，任何一次唤醒都不会遇到过期。被否决：桌面应用关闭时会停止 Runner，因此在造成故障的那段时间里没有任何定时器在跑，而且定时器仍会与唤醒后的第一次调用竞争。

**在两个消费方各自串行化。** 模型传输与知识库 Provider 可以各自持有一趟自己的航程。被否决：它们彼此仍会竞争，而第三个消费方又会与两者竞争。凭据只有一条记录，因此拥有它的接缝拥有这趟航程。

## 后果

重新打开后两个界面都能加载。凭据已因竞态吊销的成员需重新登录一次。持有新鲜 Token 的并发调用者共享一次凭据读取。账户客户端测试同时发起三个即将到期的 Access Token 请求，确认三者获得同一个令牌，且后续刷新仍然成功。
