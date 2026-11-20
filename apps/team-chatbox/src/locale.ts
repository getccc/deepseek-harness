/** Public application Chatbox copy in the visitor's browser language. */
const en = {
  brand: 'WeWork', title: 'Application assistant', welcome: 'Welcome', prompt: 'Ask a question', send: 'Send', stop: 'Stop', end: 'End chat',
  begin: 'Start chat', again: 'Start another chat', loading: 'Opening chat…', earlier: 'Earlier messages',
  connecting: 'Reconnecting…', unavailable: 'This application is unavailable.', expired: 'This chat has ended',
  busy: 'This application is busy. Try again in a moment.', failed: 'The request failed. Try again.',
  interrupted: 'The assistant could not finish this reply.', empty: 'How can I help?',
} as const
const zh: { [Key in keyof typeof en]: string } = {
  brand: 'WeWork', title: '应用助手', welcome: '欢迎咨询', prompt: '输入您的问题', send: '发送', stop: '停止', end: '结束对话',
  begin: '开始对话', again: '开始新对话', loading: '正在打开对话…', earlier: '查看更早消息',
  connecting: '正在重新连接…', unavailable: '此应用暂不可用。', expired: '对话已结束',
  busy: '应用繁忙，请稍后重试。', failed: '请求失败，请重试。', interrupted: '助手未能完成这条回复。', empty: '您好，有什么可以帮您的吗？',
}
/** Language used by the visitor page and its controls. */
export const language = navigator.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'
/** Labels displayed by the Chatbox in the selected language. */
export const copy = language === 'zh-CN' ? zh : en
