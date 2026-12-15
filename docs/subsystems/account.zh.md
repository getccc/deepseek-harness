# 账户

[English](account.md) | 中文

账户就是「成员是谁」：在一个组织内唯一的登录名、显示名、状态，以及登录策略要读取的计数器。本子系统是一个接缝——[`dsh-account-store`](../../packages/account/account-store)（`ctx.accountStore`）配合 [`dsh-account-store-sqlite`](../../packages/account/account-store-sqlite) 后端——且只存在于服务端：由 Control Plane 组合，任何 Runner 都不挂载它，模型也永远看不到它（没有工具、没有提示词文本、没有会话事件）。设计记录：[账户存储接缝 Agent Note](../../.agents/notes/implemented/architecture/2026-08-29-account-store-seam.zh.md)。

## 存储拥有什么，不拥有什么

该存储是一个仓储。它记录发生了什么、把冲突报告为具名失败，自身不做任何决定。连续五次失败是否意味着锁定、锁多久、编码后的密码哈希里装着什么，全都属于经它读写的认证提供方。

这一拆分是刻意的。认证材料只能经由 `getPasswordHash` 与 `setPasswordHash` 触及，绝不作为账户记录上的字段出现，且存储把该值当作不透明字节——不解析、不比较、不从中派生任何东西。因此把密码登录换成外部身份提供方，改变的是挂载了哪个提供方，而不是已存储的账户、角色和设备。

## 新签发的账户还不能登录

`createUser` 只存储身份：账户不携带任何认证材料，且 `mustChangePassword` 为真。管理员无法替成员创建一个可用账户，因为清除该标志的正是 `setPasswordHash`——成员自己选定密钥，是通往「已登录账户」的唯一路径。

## 登录状态

`recordFailedLogin` 返回连续失败次数；`lockUser` 拒绝登录直到调用方传入的时刻并重置计数，因此下一次锁定需要一轮全新的失败；`recordSuccessfulLogin` 清除两者并打上时间戳。这三者记录的，都是认证提供方已经做出的裁决。

## 浏览器会话

一个 Control Plane 会话，是成员浏览器中的一个随机不透明 Token，加上这里保存的该 Token 的哈希。关于他们是谁的任何信息都不在 Cookie 中传递，因此被窃取的 Cookie 读不出内容，而一个结束了的会话立刻停止工作，不必等某个签名值恰好过期。

`resolveBrowserSession` 对被停用的账户不作任何回答。正是这一点让"停用一个成员"成为完整的一次行动：没有任何调用方需要记着同时结束他们的会话，而一个忘记了的调用方会留下一个仍然登录着的被停用成员。

## 顺序与身份

`listUsers` 按后端自身的行标识给出的插入顺序返回账户，而非依据 `createdAt`：同一毫秒签发的两个账户共享同一个时间戳，而时钟回拨会让它们的顺序出错。

`OrgId` 与 `UserId` 是品牌化字符串，因此组织 id 无法被传到需要账户 id 的位置。

## 认证：`ctx.accountAuth`

第二个接缝把登录名与密钥变成一个账户。[`dsh-account-auth`](../../packages/account/account-auth) 声明它；[`dsh-account-auth-password`](../../packages/account/account-auth-password) 对着已存哈希校验，并拥有由存储的计数器驱动的锁定策略。

它的失败不携带原因。登录名不存在、密钥错误、账户被锁、账户被停用，在这里是同一个结果，因此没有任何调用方能构造出「哪些登录名存在」的探针。该提供方还会在账户不存在时消耗与真实账户相当的算力——能测出这一差异的调用方，得到的正是那个原因字段本会告诉他的东西。

已存哈希是自描述的：它记录了产生自己的算法与全部参数，校验依据哈希自身的记载而非当前配置，而一次针对较弱参数的成功登录会按当前参数重新派生。这正是让一个账户在其持有者什么都不做的情况下，迁移到更强成本——或迁移到另一种算法——的机制。

`secretPolicy` 公布 `setSecret` 所强制的内容——长度下限，以及密钥必须各含一个字符的类别——好让表单在密钥被键入时就用自己的语言拒绝它。公布并不转移任何决定：`setSecret` 会对送达的内容施加该策略，并以 `WeakSecretError` 指明未被满足的那一项。

## 消费方

访问控制把主体解析到组织并读取 `policyRevision`——每一次影响授权的变更都在变更自身所在的事务中递增它。它目前还不存在；这些接缝先落地，是因为它需要一个安放身份的地方。

## DeepSeek 账号

[dsh-deepseek-account](../../packages/account/deepseek-account) 的账号服务通过系统浏览器完成登录，把得到的授权作为[凭据 seam](credentials.zh.md) 的一条凭据记录保存，并向 Host 消费方释放按请求的账号凭据。消费方只说明一次请求的目标地址并取得该请求所携带的请求头；它们既不读取已存 token，也不选择其请求头，也不决定哪个来源可以接收它。客户端通过不携带凭据的 `account` Remote 命名空间观察账号状态。

来源：[`packages/account/deepseek-account/src/index.ts`](../../packages/account/deepseek-account/src/index.ts)

## 请求凭据

`resolveRequestCredential(url)` 仅限 Host。未登录、凭据删除进行中，以及目标地址不在配置的 `inferenceOrigin` 之内时，它回答 `undefined`；否则返回一个 `AccountRequestCredential`：可直接发送的 `headers` 以 `x-dsh-auth-token` 携带 token，并包含客户端元数据（如有）；`reject()` 仅在已存授权仍与该 token 一致时删除它，并隔离存储失败，使调用方报告的是目标地址的拒绝。使用 `credentialHeaders ?? headers` 计算按凭据区分的缓存键，不计入客户端元数据。其 `revoked` 信号在账号退出该 token 所属的登录时中止，无论退登由用户发起还是由拒绝触发，且在 `deepseek-account/signed-out` 的监听器返回之后；账号模型路由和 DeepSeek Web 提供方让携带该 token 的每个模型、Files、Search 与 Fetch 请求受它约束，因此即使发出请求的插件已卸载，退登仍会结束这些请求。消费方不直接调用它：[`ctx.deepseekAuth`](../../packages/account/deepseek-auth/README.zh.md) 代 `deepseek-account` 模型路由和 DeepSeek Web 提供方索取这份凭据，目标地址位于该路由基础地址的 origin 之下；没有该路由时，位于 `DEEPSEEK_BASE_URL` 的 origin 之下。`reject()` 在被调用时挂载的账号服务上执行，因此请求与目的地应答之间发生的重载仍会移除授权；没有挂载的服务时，授权留给下一个挂载的服务处理。已被替换的账号服务释放的凭据，其信号保持未中止，因为替换后的服务只撤回自己释放的凭据。

按账号计费的模型路由在 `ctx.effect()` 内用 `registerRunningTaskReport(report)` 注册运行中任务报告；只要有报告回答 true，`hasRunningAccountTasks()` 就回答 true，使退登确认能够提醒退登将打断的工作。`deepseek-account/signed-out` 之后取消这些工作由路由插件负责；比插件存活更久的请求通过其凭据的 `revoked` 信号结束，插件为该请求提供的失败回调随后取消这些工作。

## 内嵌 Platform 凭证

PlatformSession 是 getPlatformSession 返回的仅限 Host 快照：origin 指定所配置的 Platform 签发来源，token 包含其已存账号凭证。userId 复制最近一次成功 getProfile 得到的稳定账号 ID；尚无一次成功读取或资料不含 ID 时为 null。快照复用该 ID，不自行发起资料请求，因此 ID 未知时只会让 userId 为 null，而不会延迟调用方；资料读取首次取得稳定 ID 或该 ID 变化时仅通知使用 `watch(signal, true)` 的 Host 订阅者，供标识使用方重新读取快照。使用方以 origin 和 userId 作为持久化浏览器存储的键，为 null 时退回临时存储。账号已退登或读取凭证期间凭证变化时不返回快照；签发来源不匹配时失败。原生使用方负责在凭证变化时使文档失效。账号 Remote API、AccountView 和 AccountDetails 均不包含此快照。

AccountDetails.balance 将充值钱包投影为 value、赠送钱包投影为 bonusWallets，分别保留币种和十进制余额字符串。查询失败不包含钱包数组。

通知查询返回 AccountNotificationBatch，包含服务端的 nextPollAfterSeconds 和按服务端顺序排列的通知。每条 AccountNotification 携带不透明 id、createdAt、可为 null 的 displayUntil、本地化的 title 与 body、有序 actions 以及可选的 JSON data，绝不包含凭证。getNotificationContent 按 id 读取一条通知，包括已消费的通知；reportNotificationEvent 为其上报 displayed、cta_clicked 或 dismissed。通知操作通过 x-client-locale 传递发起界面的语言，不使用语言查询参数。

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.zh.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxaccountauth--accountauth-abstract-seam"></a>

### `ctx.accountAuth` — `AccountAuth` (abstract seam)

Verifies who a member is. A provider mounts this service; consumers inject `accountAuth`.

```ts cordis-catalog
/**
 * Attempt a sign-in and record its effect on the account's sign-in state.
 *
 * Implementations take the same observable time whether or not the login
 * name exists: a caller that could time the difference could enumerate
 * accounts, which is the same leak the reasonless failure closes.
 * @param orgId - the organization the login name belongs to.
 * @param loginName - the name as typed.
 * @param secret - the secret as typed.
 * @returns the account on success, or a reasonless failure.
 */
abstract authenticate(orgId: OrgId, loginName: string, secret: string): Promise<AuthenticationOutcome>

/**
 * Set an account's secret, satisfying whatever the account still owed.
 * @param userId - the account whose secret is set.
 * @param secret - the new secret, in the clear; the provider stores only a derived form.
 * @throws {WeakSecretError} when the secret does not satisfy the deployment's policy.
 */
abstract setSecret(userId: UserId, secret: string): Promise<void>

/**
 * The policy {@link AccountAuth.setSecret} applies.
 * @returns what a secret must satisfy for this deployment to accept it.
 */
abstract secretPolicy(): SecretPolicy
```

Source: [`packages/account/account-auth/src/index.ts`](../../packages/account/account-auth/src/index.ts)

<a id="ctxaccountstore--accountstore-abstract-seam"></a>

### `ctx.accountStore` — `AccountStore` (abstract seam)

Durable organizations and member accounts. Every method is a repository operation: it stores or returns records and reports conflicts, and it makes no policy decision of its own. A provider mounts this service; consumers inject `accountStore`.

```ts cordis-catalog
/**
 * Create the organization every other record hangs from.
 * @param name - human-readable organization name.
 * @returns the stored organization, at policy revision zero.
 */
abstract createOrganization(name: string): Promise<Organization>

/**
 * Read one organization.
 * @param id - the organization to read.
 * @returns the organization, or undefined when the store holds none.
 */
abstract getOrganization(id: OrgId): Promise<Organization | undefined>

/**
 * Change the organization's own fields, leaving every field the caller did
 * not name as stored.
 * @param id - the organization to change.
 * @param changes - the fields to write; `null` clears one, absence leaves it.
 * @throws {UnknownOrganizationError} when the store holds no such organization.
 */
abstract updateOrganization(id: OrgId, changes: UpdateOrganization): Promise<void>

/**
 * Advance an organization's policy revision, the value authorization caches
 * are keyed by. Callers increment it in the same transaction as the change
 * that invalidated them.
 * @param id - the organization whose revision advances.
 * @returns the revision after the increment.
 * @throws {UnknownOrganizationError} when the store holds no such organization.
 */
abstract bumpPolicyRevision(id: OrgId): Promise<bigint>

/**
 * Issue an account. The account starts active, with no password material and
 * `mustChangePassword` set. A caller that provisions a usable account must
 * set its secret as a separate operation.
 * @param input - the identity fields an administrator supplies.
 * @returns the stored account.
 * @throws {DuplicateLoginNameError} when the login name is taken in that organization.
 */
abstract createUser(input: CreateAccountUser): Promise<AccountUser>

/**
 * Read one account by id.
 * @param id - the account to read.
 * @returns the account, or undefined when the store holds none.
 */
abstract getUser(id: UserId): Promise<AccountUser | undefined>

/**
 * Resolve a sign-in attempt's login name to an account.
 * @param orgId - the organization the login name belongs to.
 * @param loginName - the name as typed, compared exactly.
 * @returns the account, or undefined when no account carries that name.
 */
abstract findUserByLogin(orgId: OrgId, loginName: string): Promise<AccountUser | undefined>

/**
 * List an organization's accounts in creation order, oldest first.
 * @param orgId - the organization to list.
 * @returns every account the organization holds.
 */
abstract listUsers(orgId: OrgId): Promise<AccountUser[]>

/**
 * Set whether an account may authenticate.
 * @param id - the account to change.
 * @param status - the status to store.
 * @throws {UnknownAccountUserError} when the store holds no such account.
 */
abstract setUserStatus(id: UserId, status: AccountUserStatus): Promise<void>

/**
 * Change an account's profile fields, leaving every field the caller did not
 * name as stored.
 * @param id - the account to change.
 * @param changes - the fields to write; `null` clears one, absence leaves it.
 * @throws {UnknownAccountUserError} when the store holds no such account.
 */
abstract updateUser(id: UserId, changes: UpdateAccountUser): Promise<void>

/**
 * Delete one account, with the browser sessions it holds. The organization or
 * department this account led is left without a lead rather than deleted with
 * it.
 *
 * Records another service owns — role bindings, device credentials, audit
 * rows — are not this store's to remove; a caller that must withdraw them
 * does so before calling this. Audit rows deliberately stay: they are the
 * history of what the account did, and history does not leave with it.
 * @param id - the account to delete.
 * @throws {UnknownAccountUserError} when the store holds no such account.
 */
abstract deleteUser(id: UserId): Promise<void>

/**
 * List an organization's departments, parents before the children that name
 * them, and siblings in `sortOrder` then creation order.
 * @param orgId - the organization to list.
 * @returns every department the organization holds.
 */
abstract listDepartments(orgId: OrgId): Promise<Department[]>

/**
 * Read one department by id.
 * @param id - the department to read.
 * @returns the department, or undefined when the store holds none.
 */
abstract getDepartment(id: DeptId): Promise<Department | undefined>

/**
 * Create one department.
 * @param input - the department's organization, name, code, and optional placement fields.
 * @returns the stored department.
 * @throws {DuplicateDepartmentCodeError} when the code is taken in that organization.
 */
abstract createDepartment(input: CreateDepartment): Promise<Department>

/**
 * Change a department's fields, leaving every field the caller did not name
 * as stored.
 * @param id - the department to change.
 * @param changes - the fields to write; `null` clears one, absence leaves it.
 * @throws {UnknownDepartmentError} when the store holds no such department.
 * @throws {DuplicateDepartmentCodeError} when the new code is taken in that organization.
 */
abstract updateDepartment(id: DeptId, changes: UpdateDepartment): Promise<void>

/**
 * Delete one department.
 * @param id - the department to delete.
 * @throws {UnknownDepartmentError} when the store holds no such department.
 * @throws {DepartmentNotEmptyError} when a department or an account still names it.
 */
abstract deleteDepartment(id: DeptId): Promise<void>

/**
 * Read the authentication material an account carries, if any.
 *
 * Only the authentication provider calls this. The store treats the value as
 * opaque bytes: it never parses, compares, or derives anything from it, which
 * is what lets a different authentication provider replace the format without
 * touching stored identity.
 * @param id - the account whose material is read.
 * @returns the stored encoded hash, or undefined when the account has none.
 */
abstract getPasswordHash(id: UserId): Promise<string | undefined>

/**
 * Store the authentication material for an account and clear
 * `mustChangePassword`, because choosing a secret is what satisfies it.
 * @param id - the account to change.
 * @param encodedHash - the provider's own encoded hash, stored verbatim.
 * @throws {UnknownAccountUserError} when the store holds no such account.
 */
abstract setPasswordHash(id: UserId, encodedHash: string): Promise<void>

/**
 * Record one failed sign-in and return the resulting consecutive count. The
 * store counts; the authentication provider decides what a count means.
 * @param id - the account that failed to sign in.
 * @returns consecutive failures including this one.
 * @throws {UnknownAccountUserError} when the store holds no such account.
 */
abstract recordFailedLogin(id: UserId): Promise<number>

/**
 * Refuse sign-in until a moment in time, and reset the failure count so the
 * next lockout needs a fresh run of failures.
 * @param id - the account to lock.
 * @param until - epoch milliseconds after which sign-in may be attempted again.
 * @throws {UnknownAccountUserError} when the store holds no such account.
 */
abstract lockUser(id: UserId, until: number): Promise<void>

/**
 * Record a successful sign-in: clear the failure count and any lock, and
 * stamp the moment.
 * @param id - the account that signed in.
 * @param at - epoch milliseconds of the sign-in.
 * @throws {UnknownAccountUserError} when the store holds no such account.
 */
abstract recordSuccessfulLogin(id: UserId, at: number): Promise<void>

/**
 * Open a Control Plane browser session for one account.
 *
 * The caller hashes the token and keeps the plaintext; the store holds only
 * the hash, so reading the database yields nothing a browser could present.
 * @param userId - the account signing in.
 * @param tokenHash - the hash of the token the browser will carry.
 * @param expiresAt - when the session stops being honoured, in epoch milliseconds.
 */
abstract createBrowserSession(userId: UserId, tokenHash: string, expiresAt: number): Promise<void>

/**
 * Resolve a session token hash to the account it stands for.
 *
 * A suspended account holds no session. That is what makes suspending a
 * member the whole act: nothing has to remember to end their sessions too.
 * @param tokenHash - the hash of the token a browser presented.
 * @returns the session, or undefined when it is unknown, lapsed, or its account is suspended.
 */
abstract resolveBrowserSession(tokenHash: string): Promise<BrowserSessionRecord | undefined>

/**
 * End one session. Ending an absent session is not an error.
 * @param tokenHash - the hash of the token to forget.
 */
abstract revokeBrowserSession(tokenHash: string): Promise<void>

/**
 * End every Control Plane browser session held by one account.
 * Ending sessions for an account that has none is not an error.
 * @param userId - the account whose sessions must end.
 */
abstract revokeBrowserSessions(userId: UserId): Promise<void>
```

Source: [`packages/account/account-store/src/index.ts`](../../packages/account/account-store/src/index.ts)

<a id="ctxdeepseekaccount--deepseekaccount"></a>

### `ctx.deepseekAccount` — `DeepSeekAccount`

Account login, credentials, and client-safe Remote operations.

```ts cordis-catalog
/**
 * Read stored-account presence and the latest login attempt.
 * @returns a snapshot without credentials or PKCE secrets.
 */
@Remote async getState(): Promise<AccountView>

/**
 * Query Platform profile independently of wallet balances.
 * A ready result whose stable profile ID first becomes available or changes notifies identity-enabled watch
 * consumers, so they re-read getPlatformSession; repeated IDs stay silent.
 * @param client - identity of the requesting UI for this call.
 * @returns profile outcome, or null if signed out or the grant changed during the query.
 */
@Remote async getProfile(client: AccountClientMetadata): Promise<AccountDetails['profile'] | null>

/**
 * Query Platform recharge and bonus wallet balances independently of profile data.
 * @param client - identity of the requesting UI for this call.
 * @returns balance outcome, or null if signed out or the grant changed during the query.
 */
@Remote getBalance(client: AccountClientMetadata): Promise<AccountDetails['balance'] | null>

/**
 * Query unconsumed account notifications in server order without reading profile data.
 * @param client - identity of the requesting UI for this call; its language selects the server-authored message.
 * @returns notifications with their next query delay, or null if signed out or the grant changed during the query.
 */
@Remote async getNotifications(client: AccountClientMetadata): Promise<AccountNotificationBatch | null>

/**
 * Query localized content of a notification, including one already consumed.
 * @param id - notification whose content is requested.
 * @param client - identity of the requesting UI; its language selects the localized content.
 * @returns content without changing consumption, or null if signed out or the grant changed.
 */
@Remote async getNotificationContent(id: AccountNotificationId, client: AccountClientMetadata): Promise<AccountNotification | null>

/**
 * Report a notification interaction; the backend decides consumption.
 * @param id - notification the user interacted with.
 * @param event - displayed frame, non-dismiss action click, or explicit dismissal.
 * @param client - identity of the requesting UI for this call.
 * @returns true once the server accepts the event; false if signed out or credentials changed during the call.
 */
@Remote async reportNotificationEvent(id: AccountNotificationId, event: AccountNotificationEvent, client: AccountClientMetadata): Promise<boolean>

/**
 * Open the chat-history export requests of the account signed in now. Host-only: a consumer that imports the
 * export requests it, then follows the task. Every request of one access is sent with the grant stored when the
 * access was opened, so a sequence of requests never continues with another account.
 * @param client - identity of the requesting UI, sent with each request.
 * @returns the requests; each answers null once that grant is replaced or removed.
 */
openChatHistoryExport(client: AccountClientMetadata): ChatHistoryExportAccess

/**
 * Read existing login identity without creating a device or returning credentials.
 * @returns optional device/account identifiers and the provider's OS version string.
 */
async getDeviceIdentity(): Promise<{ deviceId?: string; userId?: AccountUserId; osVersion: string }>

/**
 * Read credentials for the configured embedded-page origin, bound to their account environment, and
 * pair them with the account ID from the last successful profile read; no profile request is made.
 * @returns a Host-only snapshot, or null while signed out or when the credential changed during the read.
 */
async getPlatformSession(): Promise<PlatformSession | null>

/**
 * Release the account credential for one request to `url` as the request
 * carries it, together with its invalidation, which runs on the account
 * service mounted when it is called, and the signal this service aborts
 * when it signs out of that credential. Host-only.
 * @param url - actual request destination or API base URL.
 * @returns the request credential, or undefined for other origins or a signed-out account.
 */
async resolveRequestCredential(url: string): Promise<AccountRequestCredential | undefined>

/**
 * Join an active attempt or start browser authorization.
 * @param client - identity of the requesting UI; a new attempt captures it, and joining retains the original attempt's identity.
 * @param callbackOrigin - browser-accessible loopback HTTP origin, including any SSH local port.
 * @param loginSource - initiating UI, used to return from a failed exchange.
 * @returns the initial snapshot without waiting for browser approval.
 */
@Remote async startSignIn(client: AccountClientMetadata, callbackOrigin: string, loginSource: 'web' | 'desktop'): Promise<AccountView>

/**
 * Cancel only the named attempt; committing attempts settle before returning.
 * @param attemptId - attempt identity from this Host.
 * @returns state after cancellation or an already-started commit.
 */
@Remote async cancelSignIn(attemptId: SignInAttemptId): Promise<AccountView>

/**
 * Remove the local grant while retaining API keys; the provider revokes it in the background.
 * @param client - identity of the requesting UI, captured for the background revocation retries.
 * @returns the signed-out state after local removal; remote failures never restore the grant.
 */
@Remote signOut(client: AccountClientMetadata): Promise<AccountView>

/**
 * Register a report of running work that signing out would interrupt. The
 * plugin billing the account to a model route registers one from within
 * `ctx.effect()`; without any report nothing is known to be running.
 * @param report - answers whether such work is running now.
 * @returns the disposer removing the report.
 */
registerRunningTaskReport(report: () => boolean): () => void

/**
 * Inspect running work before sign-out.
 * @returns whether a registered report says a running task uses the account; false without reports.
 */
@Remote hasRunningAccountTasks(): boolean

/**
 * Subscribe to live credential expiry without replay.
 * @param signal - subscription lifetime; provider disposal also ends it.
 * @returns expiry notifications emitted during the subscription.
 */
@Remote({ mode: 'stream' }) async *watchExpiry(signal: AbortSignal): AsyncIterable<'session-expired'>

/**
 * Subscribe to ordered updates including a complete initial snapshot.
 * @param signal - subscription lifetime; ending it never cancels login.
 * @param includeIdentityChanges - also notify when cached Platform identity changes; defaults to false.
 * @returns complete state with snapshot or credentials-changed event type; credential changes take priority when updates coalesce.
 */
watch(signal: AbortSignal, includeIdentityChanges: boolean = false): AsyncIterable<AccountUpdate>

/**
 * Stream account state without the Host-only identity subscription option.
 * @param signal - subscription lifetime.
 * @returns initial state, login progress, and credential-change updates.
 */
@Remote({ name: 'watch', mode: 'stream' }) watchState(signal: AbortSignal): AsyncIterable<AccountUpdate>
```

Source: [`packages/account/deepseek-account/src/index.ts`](../../packages/account/deepseek-account/src/index.ts)

<a id="ctxdeepseekauth--deepseekauth"></a>

### `ctx.deepseekAuth` — `DeepSeekAuth`

`ctx.deepseekAuth`: the two DeepSeek credential kinds behind one request-authorization operation.

```ts cordis-catalog
/**
 * Connect the deployment a model route plugin's settings name for one kind. Call it from within `ctx.effect()`.
 * @param kind - the kind the plugin's route bills.
 * @param route - provider route the plugin registers; {@link routeKind} answers `kind` for it while connected.
 * @param connection - reads the plugin's current settings; a throw marks the kind unresolved for that operation.
 * @returns the disposer removing the connection.
 * @throws {DeepSeekAuthError} code `DUPLICATE_CONNECTION` when the kind is already connected.
 */
connect(kind: DeepSeekAuthKind, route: string, connection: () => DeepSeekAuthConnection): () => void

/**
 * The kind that bills a conversation on one model route.
 * @param route - provider route of a model request; undefined names none.
 * @returns the kind connected under that route, or undefined for a route no plugin connected.
 */
routeKind(route: string | undefined): DeepSeekAuthKind | undefined

/**
 * The kinds one request can authenticate with, in the order its billing tries them, each bound to its destination.
 * Nothing is read from a credential store.
 * @param request - the request.
 * @returns candidates and unresolved kinds, first preferred; empty when the destination accepts no kind the
 *   billing allows or no allowed kind serves an absolute destination.
 */
candidates(request: DeepSeekAuthRequest): (DeepSeekAuthCandidate | DeepSeekAuthUnresolved)[]

/**
 * Release the credential of the first candidate that has one. A later candidate is not read once an earlier one
 * has a credential, fails to read, or does not resolve.
 * @param request - the request.
 * @param signal - cancellation for the lookups.
 * @returns the authorization, or undefined when no candidate has a credential.
 * @throws {DeepSeekAuthError} code `UNRESOLVED_CONNECTION` at an unresolved kind, `INVALID_CREDENTIAL` for an
 *   unusable API key; store failures propagate.
 */
async authorize(request: DeepSeekAuthRequest, signal?: AbortSignal): Promise<DeepSeekAuthorization | undefined>
```

Source: [`packages/account/deepseek-auth/src/index.ts`](../../packages/account/deepseek-auth/src/index.ts)

<a id="deepseek-account-events"></a>

### `deepseek-account/*` events

<a id="deepseek-accountmodel-sign-in-required--emit"></a>

#### `deepseek-account/model-sign-in-required` — emit

An account model request requires the user to sign in.

```ts cordis-catalog
/** An account model request requires the user to sign in.
 * @mode emit
 */
'deepseek-account/model-sign-in-required'(): void
```

Source: [`packages/account/deepseek-account/src/types.ts`](../../packages/account/deepseek-account/src/types.ts)

<a id="deepseek-accountsession-expired--emit"></a>

#### `deepseek-account/session-expired` — emit

Server rejection removed the current account credential; this notification is not replayed.

```ts cordis-catalog
/** Server rejection removed the current account credential; this notification is not replayed.
 * @mode emit
 */
'deepseek-account/session-expired'(): void
```

Source: [`packages/account/deepseek-account/src/types.ts`](../../packages/account/deepseek-account/src/types.ts)

<a id="deepseek-accountsigned-out--emit"></a>

#### `deepseek-account/signed-out` — emit

Local grant removal has completed. After the listeners return, the `revoked` signal of that grant's request credentials aborts.

```ts cordis-catalog
/** Local grant removal has completed. After the listeners return, the `revoked` signal of that grant's request credentials aborts.
 * @mode emit
 */
'deepseek-account/signed-out'(): void
```

Source: [`packages/account/deepseek-account/src/index.ts`](../../packages/account/deepseek-account/src/index.ts)
<!-- END GENERATED cordis-surface -->

账号服务定义提供 getState、getProfile、getBalance、getNotifications、getNotificationContent、reportNotificationEvent、startSignIn、cancelSignIn、signOut、watch 及仅限 Host 的 resolveRequestCredential、registerRunningTaskReport 和 getPlatformSession。平台提供者使用 AuthorizationFlow 和私有 GrantRecord 实现这些操作。AccountView 区分本地存在与服务器验证；尝试 ID 将取消绑定到单次本地流程。AccountUpdate 的 state 携带完整 AccountView，type 为 snapshot 时表示首次或进度更新，为 credentials-changed 时表示凭据写入或删除。待发送的凭据变化优先于进度更新。参见[账号包](../../packages/account/deepseek-account/README.zh.md)。

`AccountClientMetadata` 携带调用方 `DSH_CLIENT_VERSION` 提供的 `version`、当前界面 `locale`，以及操作发起时采样的 `timezoneOffsetSeconds`。偏移为本地时间减 UTC 的秒数：UTC+8 对应 `28800`。其中不含凭证。登录申请在兑换及取消期间保留发起时的元数据；退出操作为撤销重试保留其元数据。
