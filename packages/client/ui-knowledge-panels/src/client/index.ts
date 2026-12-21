/** Sidebar navigation and document browsing for authorized Team knowledge bases. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type {
  KnowledgeChoice, KnowledgeDocumentContentView, KnowledgeDocumentsView, KnowledgeDocumentTextView, KnowledgeSearchView,
} from '@deepseek-ai/dsh-api-knowledge-controller/types'
// Type-only: the assembled Client Remote face the document browser calls.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-knowledge-controller/remote'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the layout SlotMap merge (the keyed `main` panel seat).
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: pulls the sidebar SlotMap merge (the panel-row list seat).
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
// Type-only: pulls the document preview SlotMap merge (the `document.view` chain).
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { CitationBody, type CitationActions, type SourceList } from './CitationBody.tsx'
import { SourcePanel, SourceTitle } from './SourcePanel.tsx'
import { DocumentPreview, type DocumentPreviewProps } from './DocumentPreview.tsx'
import { KnowledgeBasesGlyph } from './Glyphs.tsx'
import { KnowledgeBasesPanel, type KnowledgeBasesInjected } from './KnowledgeBasesPanel.tsx'
import { en, zh, type KnowledgePanelsKey } from './locales.ts'

export { dayText, titleOf } from './documents.ts'
export type { DocumentDrawerProps, PreparedDocument } from './DocumentDrawer.tsx'
export { DocumentDrawer, prepareDocument } from './DocumentDrawer.tsx'
export type { KnowledgeBasesInjected, KnowledgeBasesPanelProps } from './KnowledgeBasesPanel.tsx'
export type { KnowledgePanelsKey, Translate } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotFactoryMap {
    /** One authorized document preview, shared by search results and answer sources. */
    'knowledge.document': {
      scope: 'root'
      props: Omit<DocumentPreviewProps, 'renderSlotChain' | 't'>
      locale: 'knowledgePanels'
      children: { 'document.view': { kind: 'chain'; scope: 'root' } }
    }
  }
  interface LocaleNamespaceMap {
    /** Knowledge base and document browser labels. */
    knowledgePanels: KnowledgePanelsKey
  }
}

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap {
    /** Ephemeral passages for one answer. */
    'knowledge-sources': SourceList
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'knowledgePanels'

/** The knowledge-base list: its sidebar row id, and the main panel it addresses. */
export const BASES_PANEL = 'knowledge' as MainPanelId

/** Services used to list and preview documents from the Team knowledge directory. */
export const inject = ['locale', 'remote', 'remote.knowledge', 'slots']

/**
 * Read one Remote answer, failing loud enough for a panel to show.
 *
 * Every call below passes every parameter the Remote declares: the generated
 * client counts declared arguments rather than required ones, so a call that
 * omits a trailing optional fails before it reaches the wire.
 */
function unwrap<T>(result: RemoteResult<T>): T {
  if (!result.ok) throw new Error(`${result.error.message} (${result.error.code})`)
  return result.value
}

/**
 * Register the Team knowledge directory in the sidebar and the main panel.
 * @param ctx - Client context with the knowledge Remote and UI slots.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-knowledge-panels: dictionaries')
  const t = ctx.locale.bind(NS)

  const directory = async (): Promise<readonly KnowledgeChoice[]> =>
    unwrap(await ctx.remote.knowledge.directory())

  const folders: KnowledgeBasesInjected['folders'] = async knowledgeRef =>
    unwrap(await ctx.remote.knowledge.folders(knowledgeRef))

  const folderDocuments: KnowledgeBasesInjected['folderDocuments'] = async (knowledgeRef, path, page, keyword) =>
    unwrap(await ctx.remote.knowledge.folderDocuments(knowledgeRef, path, page, keyword))

  const documents = async (knowledgeRef: string, page: number): Promise<KnowledgeDocumentsView> =>
    unwrap(await ctx.remote.knowledge.documents(knowledgeRef, page))

  const search = async (knowledgeRef: string, query: string): Promise<KnowledgeSearchView> =>
    unwrap(await ctx.remote.knowledge.search(query, 'selected', [knowledgeRef]))

  const content = async (docRef: string, signal: AbortSignal): Promise<KnowledgeDocumentContentView> =>
    unwrap(await ctx.remote.knowledge.documentContent(docRef, signal))

  const parsedText = async (docRef: string): Promise<KnowledgeDocumentTextView | null> =>
    unwrap(await ctx.remote.knowledge.documentText(docRef))

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: BASES_PANEL,
    order: 20,
    label: () => t('bases.title'),
  }, KnowledgeBasesGlyph))

  ctx.effect(() => ctx.slots.registerFactory({
    name: 'knowledge.document', scope: 'root', locale: NS,
    children: { 'document.view': { kind: 'chain', scope: 'root' } },
  }, DocumentPreview))

  ctx.inject(['sidebarRight', 'sidebarRightTabs'], (scope) => {
    const id = '@deepseek-ai/dsh-client-ui-knowledge-panels/sources'
    scope.effect(() => scope.sidebarRightTabs.register({
      id, kind: 'knowledge-sources', priority: 'builtin', title: () => t('source.title'),
    }))
    scope.slots.inject('conversation.chat.markdown.body', () => scope.slots.register({
      name: 'conversation.chat.markdown.body', id, locale: NS,
      inject: sessionId => ({
        openSources(list) {
          scope.sidebarRight.openContent('knowledge-sources', list, { key: sessionId })
        },
      } satisfies CitationActions),
    }, CitationBody))
    scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
      name: 'sidebar.right.pane.tab', key: id, locale: NS,
      inject: () => ({ parsedText, content }),
    }, SourcePanel))
    scope.slots.inject('sidebar.right.pane.tab.title', () => scope.slots.register({
      name: 'sidebar.right.pane.tab.title', key: id, locale: NS,
    }, SourceTitle))
  })

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: BASES_PANEL,
    locale: NS,
    inject: (): KnowledgeBasesInjected => ({ directory, folders, folderDocuments, documents, search, content, parsedText }),
  }, KnowledgeBasesPanel))
}
