/** Application credentials and aggregate usage for the WeWork model API. */
import { useCallback, useState, type ReactNode } from 'react'
import { Alert, App, Button, Card, Col, DatePicker, Form, Input, InputNumber, Modal, Row, Segmented,
  Select, Space, Statistic, Table, Tag, Typography } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'
import { api, ApiError, type KeyChange, type KeyPolicy, type ModelCall, type ModelKey } from '../api.ts'
import { useLocale } from '../locale.tsx'
import { ConfirmModal, FormModal, PageNote, RowActions, Toolbar, useErrorReporter, useLoaded } from '../ui.tsx'

type Fields = Omit<KeyPolicy, 'expires' | 'ips'> & { expires?: Dayjs; ips?: string }
type Action = Exclude<KeyChange['action'], 'create' | 'edit'>
const actions = { rotate: 'apiKeys.rotate', enable: 'apiKeys.enable', disable: 'apiKeys.disable', revoke: 'apiKeys.revoke' } as const
const limitLabels = { daily: 'apiKeys.daily', rpm: 'apiKeys.rpm', concurrency: 'apiKeys.concurrency' } as const
const actionNotes = {
  rotate: 'apiKeys.rotateNote', enable: 'apiKeys.enableNote', disable: 'apiKeys.disableNote', revoke: 'apiKeys.revokeNote',
} as const
const isPastDay = (date: Dayjs): boolean => date.isBefore(dayjs(), 'day')
const stamp = (ms: number): string => dayjs(ms).format('YYYY-MM-DD HH:mm:ss')

/**
 * Show a secret once, outside the cached key list.
 * @returns Application access policies and the one-time credential dialog.
 */
export function ApiKeys(): ReactNode {
  const { t } = useLocale()
  const { message } = App.useApp()
  const report = useErrorReporter()
  const { data, reload, loading } = useLoaded(api.modelKeys, report)
  const [editing, setEditing] = useState<ModelKey | 'new'>()
  const [pending, setPending] = useState<{ action: Action; row: ModelKey }>()
  const [secret, setSecret] = useState<string>()
  const edited = editing === 'new' ? undefined : editing
  const base = window.location.origin + '/v1'
  const required = [{ required: true, message: t('apiKeys.required') }]

  const startCreate = useCallback(() => { setEditing('new') }, [])
  const cancelEdit = useCallback(() => { setEditing(undefined) }, [])
  const cancelAction = useCallback(() => { setPending(undefined) }, [])
  const dismissSecret = useCallback(() => { setSecret(undefined) }, [])
  const save = useCallback(async (change: KeyChange): Promise<void> => {
    try {
      const result = await api.changeKey(change)
      setEditing(undefined)
      setPending(undefined)
      setSecret(result.secret)
      reload()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'stale_key') {
        void message.error(t('apiKeys.stale'))
        reload()
      } else if (error instanceof ApiError && error.error === 'malformed') {
        void message.error(t('apiKeys.failed'))
      } else report(error)
    }
  }, [message, reload, report, t])
  const submit = useCallback(async (values: Fields) => {
    const policy = { ...values, name: values.name.trim(), expires: values.expires?.valueOf() ?? null,
      ips: (values.ips ?? '').split(/[\s,，]+/).filter(Boolean) }
    await save(edited ? { action: 'edit', id: edited.id, version: edited.version, policy } : { action: 'create', policy })
  }, [edited, save])
  const confirmAction = useCallback(async () => {
    if (pending) await save({ action: pending.action, id: pending.row.id, version: pending.row.version })
  }, [pending, save])

  const toggle = (row: ModelKey, action: Action) => ({
    key: action, label: t(actions[action]),
    danger: action === 'revoke', onClick: () => setPending({ row, action }),
  })
  const offset = (data?.offsetMinutes ?? 0) / 60
  return <>
    <PageNote text={t('apiKeys.note')} />
    <Toolbar filters={<Space wrap>
      <Typography.Text type="secondary">{t('apiKeys.address')}</Typography.Text>
      <Typography.Text code copyable={{ text: base }}>{base}</Typography.Text>
    </Space>} actions={<>
      <Button onClick={reload} loading={loading}>{t('apiKeys.refresh')}</Button>
      <Button type="primary" disabled={!data?.models.length} onClick={startCreate}>{t('apiKeys.new')}</Button>
    </>} />
    {data && !data.models.length && <Alert type="warning" title={t('apiKeys.noModels')} />}
    {!data && !loading && <Alert type="error" title={t('apiKeys.loadingFailed')} />}
    <Table<ModelKey> rowKey="id" loading={loading} dataSource={data?.keys ?? []} scroll={{ x: 'max-content' }}
      locale={{ emptyText: t('apiKeys.empty') }} pagination={{ pageSize: 15, hideOnSinglePage: true }}
      columns={[
        { title: t('apiKeys.name'), key: 'name', render: (_, row) => <>
          <div style={{ maxWidth: 220, overflowWrap: 'anywhere' }}>{row.name}</div>
          <Typography.Text type="secondary" code>{row.prefix}…</Typography.Text>
        </> },
        { title: t('apiKeys.scope'), key: 'models', render: (_, row) =>
          <Space wrap size={4} style={{ maxWidth: 260 }}>{row.models.map(ref =>
            <Tag key={ref} color={data?.models.includes(ref) ? 'blue' : 'default'}>{ref}</Tag>)}</Space> },
        { title: t('apiKeys.quota'), key: 'daily', render: (_, row) => <>
          <div>{row.used.toLocaleString()} / {row.daily.toLocaleString()}</div>
          <Typography.Text type="secondary">{t('apiKeys.limits', { rpm: row.rpm, count: row.concurrency })}</Typography.Text>
        </> },
        { title: t('apiKeys.expires'), key: 'expires', render: (_, row) =>
          row.expires ? stamp(row.expires) : t('apiKeys.forever') },
        { title: t('apiKeys.status'), key: 'status', render: (_, row) => {
          if (row.revoked) return <Tag>{t('apiKeys.revoked')}</Tag>
          if (row.expires && row.expires <= Date.now()) return <Tag color="orange">{t('apiKeys.expired')}</Tag>
          if (!row.enabled) return <Tag>{t('apiKeys.disabled')}</Tag>
          return <Tag color="green">{t('apiKeys.active')}</Tag>
        } },
        { title: t('apiKeys.actions'), key: 'actions', render: (_, row) => row.revoked ? '—' :
          <RowActions actions={[
            { key: 'edit', label: t('action.edit'), onClick: () => setEditing(row) },
            toggle(row, 'rotate'), toggle(row, row.enabled ? 'disable' : 'enable'), toggle(row, 'revoke'),
          ]} /> },
      ]} />
    {data && <Typography.Text type="secondary" style={{ display: 'block', marginTop: 12 }}>
      {t('apiKeys.limitHint', { offset: offset >= 0 ? '+' + offset : offset })}
    </Typography.Text>}
    {editing && <FormModal<Fields> title={t(edited ? 'apiKeys.edit' : 'apiKeys.new')} open
      okText={t(edited ? 'action.save' : 'action.create')} onCancel={cancelEdit}
      initialValues={edited ? {
        name: edited.name, models: edited.models, daily: edited.daily, rpm: edited.rpm, concurrency: edited.concurrency,
        ips: edited.ips.join(', '), ...(edited.expires ? { expires: dayjs(edited.expires) } : {}),
      } : { daily: 1000000, rpm: 60, concurrency: 5, expires: dayjs().add(90, 'day').endOf('day') }}
      onSubmit={submit}>
      <Form.Item name="name" label={t('apiKeys.name')} rules={[{ ...required[0], required: true, whitespace: true }]}>
        <Input maxLength={80} autoComplete="off" />
      </Form.Item>
      <Form.Item name="models" label={t('apiKeys.scope')} rules={required}>
        <Select mode="multiple" options={data?.models.map(value => ({ value, label: value })) ?? []} />
      </Form.Item>
      <Row gutter={12}>
        {(['daily', 'rpm', 'concurrency'] as const).map(field => <Col key={field} xs={24} sm={field === 'daily' ? 10 : 7}>
          <Form.Item name={field} label={t(limitLabels[field])} rules={required}>
            <InputNumber min={1} max={{ daily: 1e12, rpm: 100000, concurrency: 1000 }[field]} precision={0} style={{ width: '100%' }} />
          </Form.Item>
        </Col>)}
      </Row>
      <Form.Item name="expires" label={t('apiKeys.expires')}>
        <DatePicker showTime placeholder={t('apiKeys.forever')} style={{ width: '100%' }} disabledDate={isPastDay} />
      </Form.Item>
      <Form.Item name="ips" label={t('apiKeys.ip')} extra={t('apiKeys.hint')}>
        <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} />
      </Form.Item>
    </FormModal>}
    {pending && <ConfirmModal open danger={pending.action !== 'enable'}
      title={t('apiKeys.question', { action: t(actions[pending.action]), name: pending.row.name })}
      body={t(actionNotes[pending.action])}
      onCancel={cancelAction}
      onConfirm={confirmAction} />}
    {secret && <Modal open title={t('apiKeys.once')} closable={false} keyboard={false} mask={{ closable: false }}
      footer={<Button type="primary" onClick={dismissSecret}>{t('apiKeys.done')}</Button>}>
      <Alert type="warning" title={t('apiKeys.secret')} />
      <Typography.Paragraph style={{ marginTop: 16, overflowWrap: 'anywhere' }} code copyable={{ text: secret }}>{secret}</Typography.Paragraph>
    </Modal>}
  </>
}

/**
 * Show a consistent summary and a page of application calls for the same filter.
 * @returns Application and period controls, totals, and request metadata.
 */
export function ApiCalls(): ReactNode {
  const { t } = useLocale()
  const [app, setApp] = useState('')
  const [days, setDays] = useState(1)
  const [page, setPage] = useState(1)
  const { data, loading, reload } = useLoaded(() => api.modelCalls(app, days, page), useErrorReporter())
  const reset = useCallback(() => { setPage(1); reload() }, [reload])
  const changeApp = useCallback((value: string) => { setApp(value); reset() }, [reset])
  const changeDays = useCallback((value: number) => { setDays(value); reset() }, [reset])

  return <>
    <PageNote text={t('apiKeys.monitor')} />
    <Toolbar filters={<>
      <Select value={app} showSearch={{ optionFilterProp: 'label' }} style={{ width: 220 }} aria-label={t('apiKeys.name')}
        options={[{ value: '', label: t('apiKeys.all') }, ...(data?.apps ?? []).map(item =>
          ({ value: item.id, label: item.name + ' · ' + item.id.slice(0, 6) }))]}
        onChange={changeApp} />
      <Segmented value={days} options={[
        { value: 1, label: t('apiKeys.today') }, { value: 7, label: t('apiKeys.week') }, { value: 30, label: t('apiKeys.month') },
      ]} onChange={changeDays} />
    </>} actions={<Button onClick={reload} loading={loading}>{t('apiKeys.refresh')}</Button>} />
    {data && <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
      {([['total', 'apiKeys.total'], ['failed', 'apiKeys.errors'], ['tokens', 'apiKeys.tokens'], ['latency', 'apiKeys.average']] as const)
        .map(([field, label]) => <Col xs={12} lg={6} key={field}>
          <Card size="small"><Statistic title={t(label)} value={data.summary[field]} /></Card>
        </Col>)}
    </Row>}
    {!data && !loading && <Alert type="error" title={t('apiKeys.loadingFailed')} />}
    <Table<ModelCall> loading={loading} rowKey="id" dataSource={data?.rows ?? []} scroll={{ x: 'max-content' }}
      locale={{ emptyText: t('apiKeys.noCalls') }}
      pagination={{ total: data?.summary.total ?? 0, current: page, pageSize: 25, showSizeChanger: false,
        hideOnSinglePage: true, onChange: (value) => { setPage(value); reload() } }}
      columns={[
        { title: t('apiKeys.time'), key: 'time', render: (_, row) => stamp(row.at) },
        { title: t('apiKeys.name'), dataIndex: 'name' },
        { title: t('apiKeys.model'), key: 'model', render: (_, row) => row.model || '—' },
        { title: t('apiKeys.status'), key: 'status', render: (_, row) => row.status === 0 ? <Tag>{t('apiKeys.pending')}</Tag> :
          <Space><Tag color={row.status >= 400 ? 'red' : 'green'}>{row.status}</Tag>
            {row.kind === 'estimated' && <Tag color="orange">{t('apiKeys.estimate')}</Tag>}</Space> },
        { title: t('apiKeys.input'), dataIndex: 'input', align: 'right' },
        { title: t('apiKeys.output'), dataIndex: 'output', align: 'right' },
        { title: t('apiKeys.duration'), dataIndex: 'ms', align: 'right' },
        { title: t('apiKeys.reason'), key: 'reason', render: (_, row) => row.reason || '—' },
        { title: t('apiKeys.id'), key: 'id', render: (_, row) =>
          <Typography.Text code copyable={{ text: row.id }}>{row.id.slice(0, 8)}</Typography.Text> },
      ]} />
  </>
}
