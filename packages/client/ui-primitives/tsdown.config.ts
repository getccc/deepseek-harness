import { clientShell, staticLinked } from '../tsdown.client.ts'

const platform = staticLinked(import.meta.dirname, ['lib/types/index.js'])
const chatbox = clientShell(import.meta.dirname, ['lib/types/chat-controls.js'])

export default ((options) => [
  ...platform(options),
  ...chatbox(options),
]) satisfies typeof platform
