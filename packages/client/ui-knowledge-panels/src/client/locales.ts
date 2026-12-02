/** Sidebar, knowledge-base list and document preview labels. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'bases.title': '知识库检索',
  'bases.subtitle': '你有权限的知识库，点击卡片查看其中的文档',
  'bases.loading': '正在读取知识库',
  'bases.empty': '当前没有你可以访问的知识库',
  'bases.failed': '知识库读取失败',
  'bases.retry': '重试',
  'bases.description.empty': '无描述',
  'bases.documents': '{count} 篇文档',
  'bases.created': '创建于 {day}',
  'crumbs.label': '当前位置',
  'docs.subtitle': '点击一份文档，在右侧查看它的内容',
  'docs.loading': '正在读取文档',
  'docs.empty': '这个知识库里还没有文档',
  'docs.failed': '文档列表读取失败',
  'docs.count': '共 {total} 篇',
  'docs.page': '第 {page} 页',
  'docs.prev': '上一页',
  'docs.next': '下一页',
  'docs.pager': '文档分页',
  'docs.state.processing': '解析中',
  'docs.state.unavailable': '不可检索',
  'drawer.close': '关闭',
  'drawer.copy': '复制内容',
  'drawer.copied': '已复制',
  'drawer.download': '下载原文件',
  'preview.loading': '正在读取文档内容',
  'preview.failed': '文档内容读取失败',
  'preview.truncated': '文档较长，这里只显示解析出的前一部分文本',
  'preview.unsupported': '这里还不能显示这种文件，可以下载后查看',
} satisfies Record<string, string>

/** The knowledgePanels namespace key union. */
export type KnowledgePanelsKey = keyof typeof zh

/**
 * The bound translate this package's plain components take.
 *
 * Components the framework composes receive `t` through `PropsLocale`; the
 * preview column is composed by this package instead, so it names the same
 * seat explicitly.
 */
export type Translate = (key: KnowledgePanelsKey, params?: Record<string, unknown>) => string

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'bases.title': 'Knowledge base search',
  'bases.subtitle': 'The knowledge bases you may use; open one to see its documents',
  'bases.loading': 'Reading knowledge bases',
  'bases.empty': 'You have access to no knowledge base right now',
  'bases.failed': 'Knowledge bases could not be read',
  'bases.retry': 'Retry',
  'bases.description.empty': 'No description',
  'bases.documents': '{count} documents',
  'bases.created': 'Created {day}',
  'crumbs.label': 'You are here',
  'docs.subtitle': 'Open a document to read it beside the list',
  'docs.loading': 'Reading documents',
  'docs.empty': 'This knowledge base holds no document yet',
  'docs.failed': 'The documents could not be read',
  'docs.count': '{total} documents',
  'docs.page': 'Page {page}',
  'docs.prev': 'Previous',
  'docs.next': 'Next',
  'docs.pager': 'Document pages',
  'docs.state.processing': 'Processing',
  'docs.state.unavailable': 'Not searchable',
  'drawer.close': 'Close',
  'drawer.copy': 'Copy content',
  'drawer.copied': 'Copied',
  'drawer.download': 'Download the file',
  'preview.loading': 'Reading the document',
  'preview.failed': 'The document could not be read',
  'preview.truncated': 'The document is long; only the beginning of its parsed text is shown',
  'preview.unsupported': 'This kind of file cannot be shown here yet; download it to read it',
} satisfies Record<KnowledgePanelsKey, string>
