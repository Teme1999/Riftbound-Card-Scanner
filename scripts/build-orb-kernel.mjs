import { readFile, writeFile } from 'node:fs/promises';
import wabt from 'wabt';

const source = new URL('../src/lib/orbHamming.wat', import.meta.url);
const target = new URL('../src/lib/orbKernel.generated.js', import.meta.url);
const toolkit = await wabt();
const program = toolkit.parseWat('orbHamming.wat', await readFile(source, 'utf8'));
try {
  program.resolveNames();
  program.validate();
  const { buffer } = program.toBinary({});
  const rows = [];
  for (let i = 0; i < buffer.length; i += 20) rows.push('  ' + buffer.slice(i, i + 20).join(', ') + ',');
  const code = [
    '// Generated from orbHamming.wat by node scripts/build-orb-kernel.mjs.',
    'export const orbKernel = new Uint8Array([', ...rows, ']);', '',
  ].join('\n');
  if (process.argv.includes('--check')) {
    if ((await readFile(target, 'utf8')).replaceAll('\r\n', '\n') !== code) {
      throw new Error('ORB kernel out of date. Run node scripts/build-orb-kernel.mjs.');
    }
  } else {
    await writeFile(target, code);
  }
} finally {
  program.destroy();
}
