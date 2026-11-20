/** Copy for the hosted organization Web entry. */
const english = {
  brand: 'WeWork',
  signingIn: 'Signing in…', signOut: 'Sign out', openSidebar: 'Open sidebar', closeSidebar: 'Close sidebar',
  assistant: 'Work assistant', assistantName: 'Xiaowei', history: 'Conversations', newChat: 'New chat',
  prompt: 'Message your assistant', send: 'Send', stop: 'Stop', retry: 'Retry', loading: 'Loading…',
  knowledge: 'Knowledge', off: 'No knowledge base', all: 'All authorized knowledge',
  unavailable: 'This conversation is unavailable.', signedOut: 'Sign in to continue.',
  denied: 'Your account does not have access.', offline: 'Connection interrupted. Reconnecting…',
  failed: 'The operation could not be completed. Try again.', passwordChange: 'Change your organization password before signing in.',
  refusedLogin: 'Check your account name and password.', copy: 'Copy', copied: 'Copied', footnotes: 'Footnotes',
  interrupted: 'The turn ended before a complete reply was available.', earlier: 'Load earlier messages',
} as const
type Dictionary = { [K in keyof typeof english]: string }
const chinese: Dictionary = {
  brand: 'WeWork',
  signingIn: '登录中…', signOut: '退出登录', openSidebar: '展开侧栏', closeSidebar: '收起侧栏',
  assistant: '个人工作助手', assistantName: '小微', history: '历史会话', newChat: '新对话',
  prompt: '给工作助手发消息', send: '发送', stop: '停止', retry: '重试', loading: '加载中…',
  knowledge: '知识库', off: '关闭知识检索', all: '全部已授权知识库',
  unavailable: '此会话不可用。', signedOut: '请登录后继续。', denied: '当前账号没有访问权限。',
  offline: '连接中断，正在重新连接…', failed: '操作未完成，请重试。', passwordChange: '请先更改组织账号密码，再登录。',
  refusedLogin: '请检查账号和密码。', copy: '复制', copied: '已复制', footnotes: '脚注',
  interrupted: '本轮已结束，未收到完整回复。', earlier: '加载更早的消息',
}
/** Display language selected from the browser's preferred locale. */
export const language = navigator.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'
/** Locale-owned labels for the current browser. */
export const copy: Dictionary = language === 'zh-CN' ? chinese : english
