/**
 * The user directory: identities, profiles, sign-in status, and role bindings,
 * narrowed by the department tree beside them.
 */

import {
  useCallback, useEffect, useMemo, useState, type ChangeEvent, type Key, type MouseEvent, type ReactNode,
} from 'react'
import {
  Avatar, Button, DatePicker, Form, Input, Select, Space, Table, Tag, Tree, Typography,
} from 'antd'
import type { Rule } from 'antd/es/form'
import type { ColumnsType } from 'antd/es/table'
import type { Dayjs } from 'dayjs'
import {
  api,
  type SecretCharacterClass,
  type WireDepartment,
  type WireDevice,
  type WireMember,
  type WireOrganization,
  type WireRole,
  type WireSecretPolicy,
} from '../api.ts'
import { useLocale } from '../locale.tsx'
import type { CopyKey } from '../locales.ts'
import {
  ConfirmModal, FormModal, Moment, PageNote, RowActions, StatusSwitch, StatusTag, Toolbar,
  downloadCsv, toTree, useErrorReporter, useLoaded,
} from '../ui.tsx'

/** Which dialog is open, and what it is about. */
type Dialog =
  | { readonly kind: 'add' }
  | { readonly kind: 'edit'; readonly member: WireMember }
  | { readonly kind: 'bind'; readonly member: WireMember }
  | { readonly kind: 'password'; readonly member: WireMember }
  | { readonly kind: 'device'; readonly device: WireDevice }
  | { readonly kind: 'unbind'; readonly member: WireMember; readonly roleId: string; readonly roleName: string }
  | { readonly kind: 'status'; readonly member: WireMember }
  | { readonly kind: 'delete'; readonly member: WireMember }

type OpenDialog = (dialog: Dialog) => void

function MemberRole({ member, role, closable, open }: {
  readonly member: WireMember
  readonly role: WireMember['roles'][number]
  readonly closable: boolean
  readonly open: OpenDialog
}): ReactNode {
  const unbind = useCallback((event: MouseEvent) => {
    event.preventDefault()
    open({ kind: 'unbind', member, roleId: role.id, roleName: role.name })
  }, [member, role, open])
  return <Tag color="blue" closable={closable} onClose={unbind}>{role.name}</Tag>
}

function MemberStatus({ member, open }: {
  readonly member: WireMember
  readonly open: OpenDialog
}): ReactNode {
  const toggle = useCallback(() => { open({ kind: 'status', member }) }, [member, open])
  return <StatusSwitch active={member.status === 'active'} disabled={false} onToggle={toggle} />
}

function RevokeDevice({ device, open }: {
  readonly device: WireDevice
  readonly open: OpenDialog
}): ReactNode {
  const { t } = useLocale()
  const revoke = useCallback(() => { open({ kind: 'device', device }) }, [device, open])
  return <Button danger size="small" onClick={revoke}>{t('devices.revoke')}</Button>
}

/** What the create and edit forms collect. */
interface MemberForm {
  loginName: string
  displayName: string
  secret?: string
  confirmSecret?: string
  email?: string
  phone?: string
  gender?: 'male' | 'female' | 'unspecified'
  departmentId?: string
}

/** What a password reset collects. */
interface PasswordForm {
  secret: string
  confirmSecret: string
}

/** The filters the toolbar holds. */
interface Filters {
  readonly term: string
  readonly phone: string
  readonly status: 'active' | 'suspended' | undefined
  readonly from: Dayjs | undefined
  readonly to: Dayjs | undefined
}

const NO_FILTERS: Filters = { term: '', phone: '', status: undefined, from: undefined, to: undefined }

/**
 * What each required character class looks for.
 *
 * The Control Plane applies the same rule and is the authority on it; this map
 * is what lets the form say so while the password is still being typed.
 */
const CLASS_PATTERNS: Record<SecretCharacterClass, RegExp> = {
  uppercase: /\p{Lu}/u,
  lowercase: /\p{Ll}/u,
  digit: /\p{Nd}/u,
}

/** The console's word for each character class. */
const CLASS_COPY: Record<SecretCharacterClass, CopyKey> = {
  uppercase: 'members.classUppercase',
  lowercase: 'members.classLowercase',
  digit: 'members.classDigit',
}

/** One node of the department picker: the company at the root, departments under it. */
interface DepartmentNode {
  readonly key: string
  readonly title: string
  /** The department this one sits under, absent at the top of the tree. */
  readonly parentId?: string
  children?: DepartmentNode[]
}

/**
 * Every department inside one, that department included.
 *
 * Selecting a department in the picker selects what hangs from it, so a
 * department whose people all sit in its sub-departments still lists them.
 * @param departments - the stored list, parents already before their children.
 * @param rootId - the selected department.
 * @returns the ids the table admits.
 */
function within(departments: readonly WireDepartment[], rootId: string): ReadonlySet<string> {
  const inside = new Set([rootId])
  for (const entry of departments) {
    if (entry.parentId !== undefined && inside.has(entry.parentId)) inside.add(entry.id)
  }
  return inside
}

/**
 * The member directory. Each search applies the filters and refreshes the
 * device inventory for administrators who can read it.
 * @param props.held - the `resourceType|action` pairs this member holds.
 * @param props.signedInId - the account this session belongs to, which it cannot delete.
 * @param props.secretPolicy - what a password set here must satisfy.
 * @returns the users view.
 */
export function Members({
  held, signedInId, secretPolicy,
}: {
  readonly held: ReadonlySet<string>
  readonly signedInId: string
  readonly secretPolicy: WireSecretPolicy
}): ReactNode {
  const { t, locale } = useLocale()
  const report = useErrorReporter()
  const members = useLoaded<WireMember[]>(api.members, report)
  const roles = useLoaded<WireRole[]>(api.roles, report)
  const mayReadDepartments = held.has('department|department.read')
  const departments = useLoaded<WireDepartment[]>(
    useMemo(() => (): Promise<WireDepartment[]> =>
      (mayReadDepartments ? api.departments() : Promise.resolve([])), [mayReadDepartments]),
    report,
  )
  const organization = useLoaded<WireOrganization>(api.organization, report)
  const mayReadDevices = held.has('device|device.inventory.read')
  const devices = useLoaded<WireDevice[]>(
    useMemo(() => (): Promise<WireDevice[]> =>
      (mayReadDevices ? api.devices() : Promise.resolve([])), [mayReadDevices]),
    report,
  )

  const [dialog, setDialog] = useState<Dialog | undefined>(undefined)
  const [filters, setFilters] = useState<Filters>(NO_FILTERS)
  const [draft, setDraft] = useState<Filters>(NO_FILTERS)
  const [department, setDepartment] = useState<string | undefined>(undefined)
  const [expanded, setExpanded] = useState<readonly string[]>([])

  const mayCreate = held.has('member|member.create')
  const mayUpdate = held.has('member|member.update')
  const mayDelete = held.has('member|member.delete')
  const mayBind = held.has('member|member.role.bind')
  const mayResetPassword = held.has('member|member.password.reset')
  const mayRevokeDevice = held.has('device|device.revoke')
  const mayDisable = held.has('member|member.disable')
  const mayEnable = held.has('member|member.enable')

  const changeTerm = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const term = event.target.value
    setDraft(current => ({ ...current, term }))
  }, [])
  const changePhone = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const phone = event.target.value
    setDraft(current => ({ ...current, phone }))
  }, [])
  const changeStatus = useCallback((status: Filters['status']) => {
    setDraft(current => ({ ...current, status }))
  }, [])
  const changeRange = useCallback((range: readonly (Dayjs | null)[] | null) => {
    setDraft(current => ({ ...current, from: range?.[0] ?? undefined, to: range?.[1] ?? undefined }))
  }, [])
  const resetFilters = useCallback(() => {
    setDraft(NO_FILTERS)
    setFilters(NO_FILTERS)
  }, [])
  const { reload: reloadDevices } = devices
  const query = useCallback((term: string) => {
    setFilters({ ...draft, term })
    if (mayReadDevices) reloadDevices()
  }, [draft, mayReadDevices, reloadDevices])
  const queryDraft = useCallback(() => { query(draft.term) }, [draft.term, query])

  // The tree starts fully open, which it cannot do at mount: the organization
  // and its departments are still being read then, and there is nothing to open.
  useEffect(() => {
    if (organization.data === undefined) return
    setExpanded([organization.data.id, ...(departments.data ?? []).map(entry => entry.id)])
  }, [organization.data, departments.data])

  const { replace: replaceMembers } = members
  /** Run one write, put its answer on screen, and close the dialog. */
  const act = useCallback(async (write: () => Promise<WireMember[]>): Promise<void> => {
    try {
      replaceMembers(await write())
      setDialog(undefined)
    } catch (error) {
      report(error)
    }
  }, [replaceMembers, report])

  // The company is the root of the picker and stands for the whole
  // organization, so a table narrowed by it is narrowed by nothing.
  const company = organization.data?.id
  const selected = department ?? company
  const matching = useMemo(() => {
    const narrowed = department === undefined || department === company
      ? undefined
      : within(departments.data ?? [], department)

    return (members.data ?? []).filter((member) => {
      const term = filters.term.trim().toLowerCase()
      const named = term === ''
        || member.loginName.toLowerCase().includes(term)
        || member.displayName.toLowerCase().includes(term)
        || (member.email ?? '').toLowerCase().includes(term)
      const phoned = filters.phone.trim() === '' || (member.phone ?? '').includes(filters.phone.trim())
      const staged = filters.status === undefined || member.status === filters.status
      const after = filters.from === undefined || member.createdAt >= filters.from.startOf('day').valueOf()
      const before = filters.to === undefined || member.createdAt <= filters.to.endOf('day').valueOf()
      const placed = narrowed === undefined
        || (member.departmentId !== undefined && narrowed.has(member.departmentId))
      return named && phoned && staged && after && before && placed
    })
  }, [department, company, departments.data, members.data, filters])

  const exportMembers = useCallback(() => {
    downloadCsv(
      'users',
      [
        t('members.loginName'), t('members.displayName'), t('members.phone'),
        t('members.email'), t('members.gender'), t('members.department'),
        t('members.roles'), t('members.status'),
      ],
      matching.map(member => [
        member.loginName, member.displayName, member.phone ?? '', member.email ?? '',
        member.gender ?? '', member.departmentName ?? '',
        member.roles.map(role => role.name).join(' / '), member.status,
      ]),
    )
  }, [matching, t])

  const toggleBranches = useCallback(() => {
    setExpanded(current => current.length === 0
      ? [...(company === undefined ? [] : [company]), ...(departments.data ?? []).map(entry => entry.id)]
      : [])
  }, [company, departments.data])
  const expandBranches = useCallback((keys: Key[]) => { setExpanded(keys.map(String)) }, [])
  const selectDepartment = useCallback(([key]: Key[]) => {
    setDepartment(key === undefined ? undefined : String(key))
  }, [])

  // The picker is the organization chart itself, nested the way the
  // organizations page draws it, with no row above the company.
  const treeData: DepartmentNode[] = organization.data === undefined ? [] : [{
    key: organization.data.id,
    title: organization.data.name,
    children: toTree<DepartmentNode>(
      (departments.data ?? []).map(entry => ({
        key: entry.id,
        title: entry.name,
        ...(entry.parentId === undefined ? {} : { parentId: entry.parentId }),
      })),
      node => node.key,
      node => node.parentId,
    ),
  }]

  const columns: ColumnsType<WireMember> = [
    {
      title: t('members.user'),
      key: 'identity',
      render: (_value, member) => (
        <Space>
          <Avatar size={28}>{Array.from(member.displayName)[0]}</Avatar>
          <span>
            {member.displayName}
            <Typography.Text type="secondary">{` (${member.loginName})`}</Typography.Text>
          </span>
        </Space>
      ),
    },
    {
      title: t('members.phone'),
      key: 'phone',
      render: (_value, member) => member.phone ?? t('common.none'),
    },
    {
      title: t('members.email'),
      key: 'email',
      render: (_value, member) => member.email ?? t('common.none'),
    },
    {
      title: t('members.gender'),
      key: 'gender',
      render: (_value, member) => (member.gender === undefined
        ? t('common.none')
        : t(`members.${member.gender}`)),
    },
    {
      title: t('members.department'),
      key: 'department',
      render: (_value, member) => member.departmentName ?? t('members.noDepartment'),
    },
    {
      title: t('members.roles'),
      key: 'roles',
      render: (_value, member) => (member.roles.length === 0
        ? <Typography.Text type="secondary">{t('members.noRoles')}</Typography.Text>
        : (
          <Space size={[4, 4]} wrap>
            {member.roles.map(role => (
              <MemberRole key={role.id} member={member} role={role} closable={mayBind} open={setDialog} />
            ))}
          </Space>
        )),
    },
    {
      title: t('members.lastLogin'),
      key: 'lastLoginAt',
      render: (_value, member) => <Moment value={member.lastLoginAt} />,
    },
    ...(mayReadDevices
      ? [{
        title: t('devices.device'),
        key: 'devices',
        render: (_value: unknown, member: WireMember) =>
          t('members.deviceCount', {
            n: (devices.data ?? []).filter(device => device.ownerId === member.id).length,
          }),
      }]
      : []),
    {
      title: t('members.status'),
      key: 'status',
      render: (_value, member) => ((member.status === 'active' ? mayDisable : mayEnable)
        ? <MemberStatus member={member} open={setDialog} />
        : <StatusTag value={member.status} />),
    },
    {
      title: t('action.actions'),
      key: 'actions',
      render: (_value, member) => (
        <RowActions
          actions={[
            {
              key: 'edit',
              label: t('action.edit'),
              disabled: !mayUpdate,
              onClick: () => { setDialog({ kind: 'edit', member }) },
            },
            {
              key: 'bind',
              label: t('members.bindRole'),
              disabled: !mayBind,
              onClick: () => { setDialog({ kind: 'bind', member }) },
            },
            {
              key: 'password',
              label: t('members.resetPassword'),
              disabled: !mayResetPassword,
              onClick: () => { setDialog({ kind: 'password', member }) },
            },
            {
              key: 'delete',
              label: t('action.delete'),
              danger: true,
              // Deleting the account this session belongs to would end the
              // session carrying out the request, so the control says so here
              // rather than letting the Control Plane refuse it.
              disabled: !mayDelete || member.id === signedInId,
              onClick: () => { setDialog({ kind: 'delete', member }) },
            },
          ]}
        />
      ),
    },
  ]

  const editing = dialog?.kind === 'edit' ? dialog.member : undefined
  const closeDialog = useCallback(() => { setDialog(undefined) }, [])
  const addMember = useCallback(() => { setDialog({ kind: 'add' }) }, [])
  const saveMember = useCallback((values: MemberForm) => act(() => (editing === undefined
    ? api.addMember({
      loginName: values.loginName,
      displayName: values.displayName,
      secret: values.secret ?? '',
      ...(values.email === undefined || values.email === '' ? {} : { email: values.email }),
      ...(values.phone === undefined || values.phone === '' ? {} : { phone: values.phone }),
      ...(values.gender === undefined ? {} : { gender: values.gender }),
      ...(values.departmentId === undefined ? {} : { departmentId: values.departmentId }),
    })
    // An edit sends every field the form holds, including the ones left
    // empty: an empty box is how this form says "clear what is stored".
    : api.updateMember(editing.id, {
      displayName: values.displayName,
      email: values.email ?? '',
      phone: values.phone ?? '',
      gender: values.gender ?? '',
      departmentId: values.departmentId ?? '',
    }))), [act, editing])
  const bindRole = useCallback((values: { roleId: string }) => act(() => api.bindRole(
    dialog?.kind === 'bind' ? dialog.member.id : '',
    values.roleId,
  )), [act, dialog])
  const resetPassword = useCallback(async (values: PasswordForm) => {
    try {
      const result = await api.resetMemberPassword(
        dialog?.kind === 'password' ? dialog.member.id : '',
        values.secret,
      )
      setDialog(undefined)
      if (result.self) globalThis.location.reload()
    } catch (error) {
      report(error)
    }
  }, [dialog, report])
  const { replace: replaceDevices } = devices
  const revokeDevice = useCallback(async () => {
    try {
      replaceDevices(await api.revokeDevice(dialog?.kind === 'device' ? dialog.device.id : ''))
      setDialog(undefined)
    } catch (error) {
      report(error)
    }
  }, [dialog, replaceDevices, report])
  const unbindRole = useCallback(() => act(() => api.unbindRole(
    dialog?.kind === 'unbind' ? dialog.member.id : '',
    dialog?.kind === 'unbind' ? dialog.roleId : '',
  )), [act, dialog])
  const deleteMember = useCallback(() => act(() => api.removeMember(
    dialog?.kind === 'delete' ? dialog.member.id : '',
  )), [act, dialog])
  const changeMemberStatus = useCallback(() => act(() => api.setMemberStatus(
    dialog?.kind === 'status' ? dialog.member.id : '',
    dialog?.kind === 'status' && dialog.member.status === 'active' ? 'suspended' : 'active',
  )), [act, dialog])

  const bindable = dialog?.kind === 'bind'
    ? (roles.data ?? []).filter(role => !dialog.member.roles.some(bound => bound.id === role.id))
    : []
  // The Control Plane's policy, applied here as the box is typed and stated in
  // it while it is empty: an administrator reads what is wanted in this
  // console's language instead of sending a password and being refused.
  const classWords = secretPolicy.requiredClasses.map(name => t(CLASS_COPY[name]))
  const tooShort = t('members.passwordLength', { n: secretPolicy.minLength })
  const passwordRule = classWords.length === 0
    ? tooShort
    : t('members.passwordRule', {
      n: secretPolicy.minLength,
      classes: new Intl.ListFormat(locale, { type: 'conjunction' }).format(classWords),
    })
  const passwordRules: Rule[] = [
    { required: true, message: t('login.required') },
    { min: secretPolicy.minLength, message: tooShort },
    ...secretPolicy.requiredClasses.map(name => ({
      pattern: CLASS_PATTERNS[name],
      message: t('members.passwordClass', { class: t(CLASS_COPY[name]) }),
    })),
  ]
  const departmentOptions = (departments.data ?? []).map(entry => ({ value: entry.id, label: entry.name }))
  const genderOptions = (['male', 'female', 'unspecified'] as const)
    .map(value => ({ value, label: t(`members.${value}`) }))

  return (
    <>
      <PageNote text={t('members.description')} />
      <div className="split">
        <aside className="split-aside">
          <div className="split-aside-head">
            <span>{t('members.orgTree')}</span>
            <Button
              type="link"
              size="small"
              onClick={toggleBranches}
            >
              {t(expanded.length === 0 ? 'filter.expandAll' : 'filter.collapseAll')}
            </Button>
          </div>
          <Tree
            blockNode
            expandedKeys={[...expanded]}
            selectedKeys={selected === undefined ? [] : [selected]}
            treeData={treeData}
            onExpand={expandBranches}
            onSelect={selectDepartment}
          />
        </aside>
        <div className="split-main">
          <Toolbar
            filters={(
              <>
                <Input.Search
                  allowClear
                  value={draft.term}
                  placeholder={t('members.searchPlaceholder')}
                  style={{ width: 220 }}
                  onChange={changeTerm}
                  onSearch={query}
                />
                <Input
                  allowClear
                  value={draft.phone}
                  placeholder={t('members.searchPhone')}
                  style={{ width: 180 }}
                  onChange={changePhone}
                />
                <Select<'active' | 'suspended' | undefined>
                  allowClear
                  value={draft.status}
                  placeholder={t('filter.status')}
                  style={{ width: 150 }}
                  onChange={changeStatus}
                  options={[
                    { value: 'active', label: t('status.active') },
                    { value: 'suspended', label: t('status.suspended') },
                  ]}
                />
                <DatePicker.RangePicker
                  value={draft.from === undefined || draft.to === undefined
                    ? null
                    : [draft.from, draft.to]}
                  placeholder={[t('filter.startTime'), t('filter.endTime')]}
                  onChange={changeRange}
                />
                <Button type="primary" onClick={queryDraft}>{t('filter.query')}</Button>
                <Button onClick={resetFilters}>
                  {t('filter.reset')}
                </Button>
              </>
            )}
            actions={(
              <>
                <Button onClick={exportMembers}>{t('filter.export')}</Button>
                {mayCreate && (
                  <Button type="primary" onClick={addMember}>
                    {t('filter.add')}
                  </Button>
                )}
              </>
            )}
          />
          <Table<WireMember>
            rowKey="id"
            size="middle"
            columns={columns}
            dataSource={matching}
            loading={members.loading}
            scroll={{ x: 'max-content' }}
            pagination={{
              defaultPageSize: 10,
              showSizeChanger: true,
              showTotal: (total, range) => t('table.range', {
                from: range[0], to: range[1], total,
              }),
            }}
            expandable={mayReadDevices
              ? {
                rowExpandable: member =>
                  (devices.data ?? []).some(device => device.ownerId === member.id),
                expandedRowRender: member => (
                  <Table<WireDevice>
                    rowKey="id"
                    size="small"
                    pagination={false}
                    dataSource={(devices.data ?? []).filter(device => device.ownerId === member.id)}
                    loading={devices.loading}
                    columns={[
                      {
                        title: t('devices.device'),
                        key: 'device',
                        render: (_value, device) => (
                          <>
                            <div>{device.platform}</div>
                            <Typography.Text type="secondary" code style={{ fontSize: 12 }}>
                              {device.publicKeyDigest.slice(0, 16)}…
                            </Typography.Text>
                          </>
                        ),
                      },
                      {
                        title: t('devices.runner'),
                        dataIndex: 'runnerVersion',
                        render: (value: WireDevice['runnerVersion']) => <Tag>{value}</Tag>,
                      },
                      {
                        title: t('members.status'),
                        dataIndex: 'status',
                        render: (value: WireDevice['status']) => <StatusTag value={value} />,
                      },
                      {
                        title: t('devices.lastSeen'),
                        dataIndex: 'lastSeenAt',
                        render: (value: WireDevice['lastSeenAt']) => <Moment value={value} />,
                      },
                      {
                        title: t('action.actions'),
                        key: 'actions',
                        render: (_value, device) => (mayRevokeDevice && device.status !== 'revoked'
                          ? <RevokeDevice device={device} open={setDialog} />
                          : null),
                      },
                    ]}
                  />
                ),
              }
              : {}}
          />
        </div>
      </div>

      <FormModal<MemberForm>
        title={t(editing === undefined ? 'members.addTitle' : 'members.editTitle')}
        open={dialog?.kind === 'add' || dialog?.kind === 'edit'}
        okText={t(editing === undefined ? 'action.create' : 'action.save')}
        columns={2}
        initialValues={editing === undefined
          ? {}
          : {
            loginName: editing.loginName,
            displayName: editing.displayName,
            ...(editing.email === undefined ? {} : { email: editing.email }),
            ...(editing.phone === undefined ? {} : { phone: editing.phone }),
            ...(editing.gender === undefined ? {} : { gender: editing.gender }),
            ...(editing.departmentId === undefined ? {} : { departmentId: editing.departmentId }),
          }}
        onCancel={closeDialog}
        onSubmit={saveMember}
      >
        {editing === undefined && (
          <Typography.Paragraph className="form-grid-wide" type="secondary">
            {t('members.addHint')}
          </Typography.Paragraph>
        )}
        <Form.Item
          name="loginName"
          label={t('members.loginName')}
          rules={[{ required: true, message: t('login.required') }]}
        >
          {/* The login name is what a sign-in resolves against and what audit
              records name, so an edit shows it and cannot change it. */}
          <Input disabled={editing !== undefined} />
        </Form.Item>
        <Form.Item
          name="displayName"
          label={t('members.displayName')}
          rules={[{ required: true, message: t('login.required') }]}
        >
          <Input />
        </Form.Item>
        {editing === undefined && (
          <>
            <Form.Item name="secret" label={t('login.password')} rules={passwordRules} validateFirst>
              <Input.Password autoComplete="new-password" placeholder={passwordRule} />
            </Form.Item>
            <Form.Item
              name="confirmSecret"
              label={t('members.confirmPassword')}
              dependencies={['secret']}
              validateFirst
              rules={[
                { required: true, message: t('login.required') },
                ({ getFieldValue }) => ({
                  validator: (_rule, value: unknown): Promise<void> => value === getFieldValue('secret')
                    ? Promise.resolve()
                    : Promise.reject(new Error(t('members.passwordMismatch'))),
                }),
              ]}
            >
              <Input.Password autoComplete="new-password" />
            </Form.Item>
          </>
        )}
        <Form.Item name="email" label={`${t('members.email')} (${t('members.optional')})`}>
          <Input type="email" />
        </Form.Item>
        <Form.Item name="phone" label={`${t('members.phone')} (${t('members.optional')})`}>
          <Input />
        </Form.Item>
        <Form.Item name="gender" label={t('members.gender')}>
          <Select allowClear options={genderOptions} />
        </Form.Item>
        <Form.Item name="departmentId" label={t('members.department')}>
          <Select allowClear placeholder={t('members.noDepartment')} options={departmentOptions} />
        </Form.Item>
      </FormModal>

      <FormModal<{ roleId: string }>
        title={t('members.bindTitle', { name: dialog?.kind === 'bind' ? dialog.member.displayName : '' })}
        open={dialog?.kind === 'bind'}
        okText={t('action.save')}
        onCancel={closeDialog}
        onSubmit={bindRole}
      >
        <Form.Item
          name="roleId"
          label={t('members.roles')}
          rules={[{ required: true, message: t('login.required') }]}
        >
          <Select options={bindable.map(role => ({ value: role.id, label: role.name }))} />
        </Form.Item>
      </FormModal>

      <FormModal<PasswordForm>
        title={dialog?.kind === 'password'
          ? t('members.resetPasswordTitle', { name: dialog.member.displayName })
          : ''}
        open={dialog?.kind === 'password'}
        okText={t('members.resetPassword')}
        onCancel={closeDialog}
        onSubmit={resetPassword}
      >
        <Typography.Paragraph type="secondary">
          {t('members.resetPasswordHint')}
        </Typography.Paragraph>
        <Form.Item name="secret" label={t('login.password')} rules={passwordRules} validateFirst>
          <Input.Password autoComplete="new-password" placeholder={passwordRule} />
        </Form.Item>
        <Form.Item
          name="confirmSecret"
          label={t('members.confirmPassword')}
          dependencies={['secret']}
          validateFirst
          rules={[
            { required: true, message: t('login.required') },
            ({ getFieldValue }) => ({
              validator: (_rule, value: unknown): Promise<void> => value === getFieldValue('secret')
                ? Promise.resolve()
                : Promise.reject(new Error(t('members.passwordMismatch'))),
            }),
          ]}
        >
          <Input.Password autoComplete="new-password" />
        </Form.Item>
      </FormModal>

      <ConfirmModal
        title={dialog?.kind === 'device'
          ? t('devices.revokeTitle', { platform: dialog.device.platform })
          : ''}
        body={t('devices.revokeBody')}
        open={dialog?.kind === 'device'}
        onCancel={closeDialog}
        onConfirm={revokeDevice}
      />

      <ConfirmModal
        title={dialog?.kind === 'unbind'
          ? t('members.unbindTitle', { role: dialog.roleName, name: dialog.member.displayName })
          : ''}
        body={t('members.unbindBody')}
        open={dialog?.kind === 'unbind'}
        onCancel={closeDialog}
        onConfirm={unbindRole}
      />

      <ConfirmModal
        title={dialog?.kind === 'delete'
          ? t('members.deleteTitle', { name: dialog.member.displayName })
          : ''}
        body={t('members.deleteBody')}
        open={dialog?.kind === 'delete'}
        onCancel={closeDialog}
        onConfirm={deleteMember}
      />

      <ConfirmModal
        title={dialog?.kind === 'status'
          ? t(
            dialog.member.status === 'active' ? 'members.suspendTitle' : 'members.reactivateTitle',
            { name: dialog.member.displayName },
          )
          : ''}
        body={dialog?.kind === 'status'
          ? t(dialog.member.status === 'active' ? 'members.suspendBody' : 'members.reactivateBody')
          : ''}
        open={dialog?.kind === 'status'}
        danger={dialog?.kind === 'status' && dialog.member.status === 'active'}
        onCancel={closeDialog}
        onConfirm={changeMemberStatus}
      />
    </>
  )
}
