/** Keep application protocol values identical across Host entry points. */
import { defineConfig } from 'tsdown'

export default defineConfig({ entry: ['lib/types/{index,protocol}.js'] })
