import { build, preview } from 'vite';

// Share this instrumented production build between synthetic and local
// recording tests. No test hooks are included in the shipped app.
export async function playbackServer() {
  const outDir = 'src-tauri/target/scan-playback';
  await build({
    build: { outDir },
    plugins: [{
      name: 'scanner-playback',
      enforce: 'pre',
      transform(code, id) {
        if (!id.endsWith('/src/main.jsx')) return;
        return code + "\nimport { subscribeScanDiagnostics } from './lib/scanDiagnostics.js';\nsubscribeScanDiagnostics(window.reportScan);";
      },
    }],
  });

  return preview({ build: { outDir }, preview: { host: '127.0.0.1', port: 0 } });
}
