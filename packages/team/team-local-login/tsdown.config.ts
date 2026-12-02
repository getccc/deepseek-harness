import { clientBundle, clientOnly } from '../../client/tsdown.client.ts'

const login = clientBundle(import.meta.dirname, ['lib/types/index.js'], { hostPhase: true })
const appearance = clientOnly([{
  entry: ['lib/types/appearance.js'],
  outDir: 'lib',
  platform: 'browser',
  format: 'esm',
  clean: false,
  dts: false,
  sourcemap: true,
}])

export default ((options) => [
  ...login(options),
  ...appearance(options),
]) satisfies typeof login
