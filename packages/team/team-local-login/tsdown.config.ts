import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(
  import.meta.dirname,
  ['lib/types/index.js'],
  {
    hostPhase: true,
    companions: [{ entry: ['lib/types/appearance.js'], outDir: 'lib', platform: 'browser', format: 'esm', clean: false, dts: false, sourcemap: true }],
  },
)
