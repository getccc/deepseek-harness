/** Share file error identities with callers of the worker protocol. */
import { defineConfig } from 'tsdown'

export default defineConfig({ entry: ['lib/types/{index,protocol}.js'] })
