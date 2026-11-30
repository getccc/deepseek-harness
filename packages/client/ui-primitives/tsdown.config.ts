import { clientBundle, clientShell } from '../tsdown.client.ts'

const platform = clientBundle(import.meta.dirname, ['src/index.js'])
const chatbox = clientShell(import.meta.dirname, ['lib/types/chat-controls.js'])

export default ((options) => [
  ...platform(options),
  ...chatbox(options),
]) satisfies typeof platform
