/** Host runtime entry points selected independently by the cloud profile. */
import { defineConfig } from 'tsdown'

export default defineConfig({ entry: ['lib/types/{index,ingress,model}.js'] })
