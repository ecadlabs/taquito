import { isAbsolute } from 'node:path';
import typescript from 'rollup-plugin-typescript2';

export default {
  input: 'src/taquito-wallet-requests.ts',
  output: { file: 'dist/taquito-wallet-requests.mjs', format: 'es', sourcemap: true },
  external: (id) => !id.startsWith('.') && !isAbsolute(id),
  plugins: [typescript({ tsconfig: './tsconfig.prod.json', useTsconfigDeclarationDir: true })],
};
