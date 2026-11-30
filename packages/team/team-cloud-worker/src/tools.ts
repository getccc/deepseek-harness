/** Model-facing document tools operating on the calling Agent's Session files. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { defineTool, type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { AgentToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import type { CloudFiles } from './index.ts'
import { CloudFileError, TEXT_COMMANDS, fileName } from './protocol.ts'

const fileSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    fileId: { type: 'string', required: true }, name: { type: 'string', required: true },
    bytes: { type: 'number', required: true }, origin: { type: 'string', required: true },
  },
} as const

function sessionOf(exec: ToolRunContext): SessionId {
  if (!exec.agent) throw new CloudFileError(403, 'session-unavailable', 'This task requires a conversation.')
  return exec.agent.id
}

const fileHandle = { type: 'string', required: true, description: 'Attached /session-files/ path or listed file ID.' } as const
const outputName = { type: 'string', required: true, description: 'New output filename, including its extension.' } as const
const fileOutput = {
  schema: fileSchema,
  render: (_args: unknown, file: { name: string; fileId: string; bytes: number }) =>
    [{ type: 'text' as const, text: JSON.stringify({ fileId: file.fileId, name: file.name, bytes: file.bytes }) }],
}

/** Register scoped file discovery, extraction, creation and processing tools.
 * @param ctx - Cordis scope controlling all tool registrations.
 * @param files - this Host's Session file service.
 */
export function installFileTools(ctx: Context, files: CloudFiles): void {
  const registry = new AgentToolRegistry()
  const governed = new Set<string>()
  function register(tool: ToolDefinition): () => void {
    governed.add(tool.name)
    return registry.register(tool)
  }
  ctx.tools.include(registry)
  ctx.on('agent/prepare-tools', async ({ agent, signal }) => {
    const grants = await ctx.cloudFilePolicy.allowed(agent.id, signal)
    signal.throwIfAborted()
    registry.set(agent, grants.filter(name => governed.has(name)))
  }, { global: true })
  ctx.on('tools/execute', async (exec, next) => {
    if (governed.has(exec.name) && (!exec.agent || !(await ctx.cloudFilePolicy.allowed(exec.agent.id, exec.signal)).includes(exec.name))) {
      throw new CloudFileError(403, 'files-not-allowed', 'This document tool is unavailable to this conversation.')
    }
    return next()
  }, { global: true })
  ctx.effect(() => register(defineTool({
    name: 'list_session_files', description: 'List uploaded and generated files in this conversation. Use their file IDs to read or process them.',
    parameters: {}, isConcurrencySafe: () => true,
    output: {
      schema: { type: 'array', items: fileSchema },
      render: (_args, rows) => [{ type: 'text', text: JSON.stringify(rows) }],
    },
    execute(_args, exec) { return Promise.resolve(files.list(sessionOf(exec))) },
  })), 'list Session files')
  ctx.effect(() => register(defineTool({
    name: 'read_session_file', description: 'Read text from an uploaded or generated Word, spreadsheet, slide deck, PDF or text file. Continue with the next offset when returned.',
    parameters: { file_id: fileHandle, offset: { type: 'number', description: 'Starting character offset. Defaults to zero.' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true }, nextOffset: { type: 'number' } } },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const session = sessionOf(exec)
      const { text, nextOffset } = await files.extract(session, files.input(session, args.file_id), args.offset ?? 0, exec.signal)
      return nextOffset === null ? { text } : { text, nextOffset }
    },
  })), 'read a Session file')
  ctx.effect(() => register(defineTool({
    name: 'create_office_file', description: 'Create a downloadable Word document (.docx), workbook (.xlsx), or presentation (.pptx) for this conversation.',
    parameters: {
      name: outputName, title: { type: 'string', required: true, description: 'Document or presentation title.' },
      content: { type: 'string', required: true, description: 'Word: paragraphs and # headings. Spreadsheet: CSV rows. Slides: separate slides with a blank line, title on the first line.' },
    },
    output: fileOutput,
    async execute(args, exec) {
      const name = fileName(args.name)
      if (!/\.(docx|xlsx|pptx)$/iu.test(name)) throw new CloudFileError(400, 'unsupported-office-format', 'Choose .docx, .xlsx or .pptx.')
      return files.generate(sessionOf(exec), exec.callId, { operation: 'office', name, title: args.title, content: args.content }, [], exec.signal)
    },
  })), 'create a Session Office file')
  ctx.effect(() => register(defineTool({
    name: 'process_file_python', description: 'Transform selected conversation files with Python in a disposable offline workspace. Read their display filenames and write one named output file in the current directory.',
    parameters: {
      files: { type: 'array', required: true, items: { type: 'string' }, description: 'Attached paths or listed file IDs, in order.' },
      name: outputName, code: { type: 'string', required: true, description: 'Python source that writes the requested file.' },
    },
    output: fileOutput,
    async execute(args, exec) {
      const session = sessionOf(exec)
      return files.generate(session, exec.callId, { operation: 'python', name: fileName(args.name), content: args.code },
        args.files.map(value => files.input(session, value)), exec.signal)
    },
  })), 'process Session files with Python')
  ctx.effect(() => register(defineTool({
    name: 'process_text_command', description: 'Process one conversation text file using a fixed text command. Its standard output becomes a downloadable file.',
    parameters: { file_id: fileHandle, name: outputName, command: { type: 'string', required: true, enum: TEXT_COMMANDS } },
    output: fileOutput,
    async execute(args, exec) {
      const command = TEXT_COMMANDS.find(command => command === args.command)
      if (!command) throw new CloudFileError(400, 'unsupported-command', 'Choose a supported text command.')
      const session = sessionOf(exec)
      return files.generate(session, exec.callId, { operation: 'command', name: fileName(args.name), command }, [files.input(session, args.file_id)], exec.signal)
    },
  })), 'process a Session text file')
}
