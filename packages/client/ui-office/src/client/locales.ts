/** `office` namespace dictionaries (the office format buttons). */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'group.label': '办公交付物',
  'choice.failed': '未能保存选择，请重试',
  'kind.word': '创作文档',
  'kind.ppt': '制作PPT',
  'kind.excel': '输出Excel',
  'kind.chart': '可视化数据',
} satisfies Record<string, string>

/** The office namespace key union. */
export type OfficeKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'group.label': 'Office deliverable',
  'choice.failed': 'Could not save your selection. Try again.',
  'kind.word': 'Write a document',
  'kind.ppt': 'Create slides',
  'kind.excel': 'Export to Excel',
  'kind.chart': 'Visualize data',
} satisfies Record<OfficeKey, string>
