/** Browser copy for Session attachments and Worker deliverables. */
const en = {
  files: 'Conversation files', upload: 'Upload a file', attach: 'Attach', preview: 'Preview', download: 'Download',
  close: 'Close preview', generated: 'Generated', uploaded: 'Uploaded', working: 'Working…',
  denied: 'File access is unavailable for this conversation.', full: 'This file exceeds the conversation limit.',
  unsupported: 'Preview is unavailable for this format. Use Download to open it.',
  busy: 'Another file task is running. Try again when it finishes.', failed: 'The file request failed. Try again.',
}
const zh: typeof en = {
  files: '会话文件', upload: '上传文件', attach: '随消息发送', preview: '预览', download: '下载',
  close: '关闭预览', generated: '已生成', uploaded: '已上传', working: '处理中…',
  denied: '当前会话无法访问此文件。', full: '文件超出本会话的存储限额。',
  unsupported: '此格式暂不支持预览，可下载后打开。',
  busy: '有文件任务正在运行，请在任务完成后重试。', failed: '文件操作未完成，请重试。',
}
/** Labels selected by the embedding UI's current language.
 * @param language - active browser UI locale.
 * @returns localized copy.
 */
export function fileLabels(language: string): typeof en { return language.toLowerCase().startsWith('zh') ? zh : en }
