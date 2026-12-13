import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';
import { openLibrary, legacyValues, downloadJson } from './lib/libraryStorage.js';
import { decodeBackup, MAX_BACKUP_BYTES } from './lib/libraryBackup.js';

const root = ReactDOM.createRoot(document.getElementById('root'));

async function boot(recovery) {
  try {
    const library = await openLibrary(indexedDB, localStorage, recovery);
    root.render(<React.StrictMode><App library={library} /></React.StrictMode>);
  } catch (error) {
    root.render(
      <main className="p-6 text-rift-100 space-y-4" role="alert">
        <h1>Could not open your collection</h1>
        <p>{String(error.message || error)}</p>
        <button className="btn-primary p-3" onClick={() => boot()}>Retry</button>
        <button className="btn-ghost p-3" onClick={() => downloadJson(JSON.stringify(legacyValues(localStorage)), 'riftbound-legacy-raw')}>
          Save original migration data
        </button>
        <label className="block">Restore a JSON backup if the collection is missing
          <input type="file" accept=".json" onChange={async event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            try {
              if (file.size > MAX_BACKUP_BYTES) throw new Error('Backup file is too large.');
              const { data } = decodeBackup(await file.text());
              if (window.confirm('Restore ' + data.scannedCards.length + ' collection and ' + data.pendingCards.length + ' pending rows into empty storage?')) await boot(data);
            } catch (problem) { window.alert(problem.message); }
          }} />
        </label>
      </main>
    );
  }
}

boot();
