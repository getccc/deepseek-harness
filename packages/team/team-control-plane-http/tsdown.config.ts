/** Server plugin and its cloud identity protocol share the same imported services. */
import { defineConfig } from 'tsdown'

export default defineConfig({ entry: ['lib/types/{index,cloud}.js'] })
