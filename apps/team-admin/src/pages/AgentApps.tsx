/** Drafts, preview tickets, release selection and live service access for organization application Agents. */
import { useEffect, useState, type ReactNode } from 'react'
import { Button, Card, Form, Input, Modal, Radio, Select, Space, Switch, Typography } from 'antd'
import { api, type AgentApplication, type ApplicationDefinition } from '../api.ts'
import { useLocale } from '../locale.tsx'
import { useErrorReporter, useLoaded } from '../ui.tsx'

type Dialog = { kind: 'create' } | { kind: 'edit' | 'access' | 'release' | 'permission'; app: AgentApplication }
interface Fields { roleId: string; enabled: boolean; version?: number; draft: ApplicationDefinition; action: string; allowed: boolean }
interface Choice { label: string; value: string }

/** Manage the drafts and releases allowed by the administrator's current role.
 * @param props - current role permissions.
 * @returns the application catalog and its active editor. */
export function AgentApps({ held }: { held: ReadonlySet<string> }): ReactNode {
  const { t } = useLocale()
  const report = useErrorReporter()
  const catalog = useLoaded(api.applications, report)
  const [form] = Form.useForm<Fields>()
  const [dialog, setDialog] = useState<Dialog>()
  const [preview, setPreview] = useState<{ url: string; expires: number }>()
  const [busy, setBusy] = useState(false)
  const [roles, setRoles] = useState<Choice[]>([])
  const [models, setModels] = useState<Choice[]>([])
  const [bases, setBases] = useState<Choice[]>([])
  const mayManage = held.has('agent_app|agent.app.manage')
  const mayAssign = held.has('member|member.role.bind')
  const mayGrant = held.has('role|role.grant.manage')
  useEffect(() => {
    let live = true
    function load<T>(allowed: boolean, read: () => Promise<T>, assign: (result: T) => void) {
      if (allowed) void read().then((result) => { if (live) assign(result) }).catch((error: unknown) => { if (live) report(error) })
    }
    load(held.has('role|role.read'), api.roles, (rows) => { setRoles(rows.map(r => ({ value: r.id, label: r.name }))) })
    load(held.has('model|model.catalog.read'), api.models, (rows) => { setModels(rows.map(r => ({ value: r.modelRef, label: r.displayName }))) })
    load(held.has('knowledge_scope|knowledge.catalog.read'), api.knowledgeBases, (row) => { setBases(row.knowledgeBases.map(r => ({ value: r.knowledgeRef, label: r.displayName }))) })
    return () => { live = false }
  }, [held, report])
  function open(editor: Dialog) {
    setDialog(editor)
    form.resetFields()
    if (editor.kind === 'create') form.setFieldsValue({ enabled: true, draft: { title: '', modelRef: '', instructions: '', tools: [], skills: [], knowledgeRefs: [] } })
    else if (editor.kind === 'permission') form.setFieldsValue({ action: 'agent.app.read' })
    else form.setFieldsValue({ draft: editor.app.draft, roleId: editor.app.roleId, enabled: editor.app.enabled })
  }
  function url(app: AgentApplication): URL {
    return new URL('/chatbox/' + app.appId, catalog.data?.cloudOrigin || location.origin)
  }
  async function submit(values: Fields) {
    if (!dialog || busy) return
    setBusy(true)
    try {
      if (dialog.kind === 'create') await api.createApplication(values.roleId, values.draft)
      else {
        const { app } = dialog
        if (dialog.kind === 'edit') await api.saveApplication(app.appId, app.generation, values.draft)
        else if (dialog.kind === 'access') await api.updateApplicationAccess(app.appId, app.generation, values.roleId, values.enabled)
        else if (dialog.kind === 'permission') await api.setApplicationPermission(app.appId, values.roleId, values.action, values.allowed)
        else await api.publishApplication(app.appId, app.generation, values.version)
      }
      setDialog(undefined)
      catalog.reload()
    } catch (error) { report(error); catalog.reload() } finally { setBusy(false) }
  }
  const required = [{ required: true }]
  const editor = dialog?.kind === 'create' || dialog?.kind === 'edit'
  return <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
    <Space wrap><Typography.Title level={3} style={{ margin: 0 }}>{t('nav.agentApps')}</Typography.Title>
      {mayManage && mayAssign && <Button type="primary" onClick={() => { open({ kind: 'create' }) }}>{t('action.create')}</Button>}</Space>
    {catalog.data?.apps.length === 0 && <Typography.Text type="secondary">{t('agentApps.empty')}</Typography.Text>}
    {catalog.data?.apps.map(app => <Card key={app.appId} title={app.draft.title} size="small">
      <Space orientation="vertical" style={{ width: '100%' }}>
        <Typography.Text>{t('agentApps.revisions', { draft: app.draftVersion, release: app.publishedVersion ?? t('common.none') })}</Typography.Text>
        <Typography.Text type="secondary">{app.appId} · {t(app.enabled ? 'status.active' : 'status.suspended')}</Typography.Text>
        <Space wrap>
          {catalog.data?.permissions[app.appId]?.manage && <Button onClick={() => { open({ kind: 'edit', app }) }}>{t('action.edit')}</Button>}
          {catalog.data?.permissions[app.appId]?.manage && <Button disabled={busy || !app.enabled} onClick={() => {
            setBusy(true)
            void api.previewApplication(app.appId, app.generation).then((result) => {
              const address = url(app); address.hash = new URLSearchParams({ preview: result.ticket }).toString()
              setPreview({ url: address.href, expires: result.expiresAt })
            }).catch(report).finally(() => { setBusy(false) })
          }}>{t('agentApps.test')}</Button>}
          {catalog.data?.permissions[app.appId]?.publish && <Button onClick={() => { open({ kind: 'release', app }) }}>{t('agentApps.release')}</Button>}
          {catalog.data?.permissions[app.appId]?.manage && mayAssign && <Button onClick={() => { open({ kind: 'access', app }) }}>{t('agentApps.access')}</Button>}
          {catalog.data?.permissions[app.appId]?.manage && mayGrant && <Button onClick={() => { open({ kind: 'permission', app }) }}>{t('agentApps.collaborators')}</Button>}
          {app.enabled && app.publishedVersion !== null && <Typography.Link href={url(app).href} target="_blank" rel="noreferrer">{t('agentApps.open')}</Typography.Link>}
        </Space>
        {app.enabled && app.publishedVersion !== null && <Typography.Paragraph copyable style={{ margin: 0 }}>
          {'<iframe src="' + url(app).href + '" title="' + app.draft.title.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;') + '"></iframe>'}
        </Typography.Paragraph>}
      </Space>
    </Card>)}
    <Modal open={!!preview} title={t('agentApps.test')} footer={null} onCancel={() => { setPreview(undefined) }}>
      {preview && <Space orientation="vertical"><Typography.Text>{t('agentApps.expires', { time: new Date(preview.expires).toLocaleTimeString() })}</Typography.Text>
        <Typography.Link href={preview.url} target="_blank" rel="noreferrer">{t('agentApps.openTest')}</Typography.Link></Space>}
    </Modal>
    <Modal open={!!dialog} title={t(dialog?.kind === 'release' ? 'agentApps.release' : dialog?.kind === 'access' ? 'agentApps.access'
      : dialog?.kind === 'permission' ? 'agentApps.collaborators' : 'agentApps.draft')}
    okText={t(dialog?.kind === 'release' ? 'action.confirm' : 'action.save')} cancelText={t('action.cancel')} confirmLoading={busy}
    onCancel={() => { if (!busy) setDialog(undefined) }} onOk={() => { form.submit() }} forceRender>
      <Form form={form} layout="vertical" onFinish={(values) => { void submit(values) }}>
        {editor && <>
          <Form.Item name={['draft', 'title']} label={t('agentApps.title')} rules={required}><Input maxLength={120} /></Form.Item>
          <Form.Item name={['draft', 'instructions']} label={t('agentApps.instructions')} rules={required}><Input.TextArea rows={4} maxLength={16384} /></Form.Item>
          <Form.Item name={['draft', 'modelRef']} label={t('agentApps.model')} rules={required}>
            {models.length ? <Select showSearch={{ optionFilterProp: 'label' }} options={models} /> : <Input />}</Form.Item>
          <Form.Item name={['draft', 'tools']} label={t('agentApps.tools')}><Select mode="multiple" options={(catalog.data?.tools ?? []).map(value => ({ value }))} /></Form.Item>
          <Form.Item name={['draft', 'knowledgeRefs']} label={t('agentApps.knowledge')}><Select mode="tags" options={bases} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>
          <Form.List name={['draft', 'skills']}>{(rows, { add, remove }) => <>{rows.map(({ key, name }) => <div key={key}>
            <Form.Item name={[name, 'name']} label={t('agentApps.skillName')} rules={required}><Input maxLength={80} /></Form.Item>
            <Form.Item name={[name, 'instructions']} label={t('agentApps.skillText')} rules={required}><Input.TextArea maxLength={4096} /></Form.Item>
            <Button onClick={() => { remove(name) }}>{t('action.remove')}</Button>
          </div>)}<Button onClick={() => { add({ name: '', instructions: '' }) }}>{t('agentApps.addSkill')}</Button></>}</Form.List>
        </>}
        {dialog?.kind === 'permission' && <>
          <Form.Item name="action" label={t('agentApps.permission')} rules={required}><Select options={[
            { value: 'agent.app.read', label: t('agentApps.viewDraft') }, { value: 'agent.app.manage', label: t('agentApps.editDraft') },
            { value: 'agent.app.publish', label: t('agentApps.release') },
          ]} /></Form.Item>
          <Form.Item name="allowed" label={t('agentApps.appGrant')} rules={required}><Radio.Group options={[
            { value: true, label: t('agentApps.grant') }, { value: false, label: t('agentApps.revoke') },
          ]} /></Form.Item>
        </>}
        {(dialog?.kind === 'access' || dialog?.kind === 'create' || dialog?.kind === 'permission') && <Form.Item name="roleId"
          label={t(dialog.kind === 'permission' ? 'agentApps.editorRole' : 'agentApps.role')} rules={required}>
          {roles.length ? <Select options={roles} showSearch={{ optionFilterProp: 'label' }} /> : <Input />}</Form.Item>}
        {dialog?.kind === 'access' && <Form.Item name="enabled" valuePropName="checked" label={t('agentApps.enabled')}><Switch /></Form.Item>}
        {dialog?.kind === 'release' && <Form.Item name="version" label={t('agentApps.target')}>
          <Select allowClear placeholder={t('agentApps.currentDraft')} options={dialog.app.releases.map(value => ({ value, label: String(value) }))} /></Form.Item>}
      </Form>
    </Modal>
  </Space>
}
