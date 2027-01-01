/**
 * CLI helper to generate clean working-output.json and working-output.csv
 * from untouched mock-input.json without overwriting original inputs.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RecruiterStore } from './store.js';

const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), '..');

const store = new RecruiterStore({ rootDir, hydrateFromWorking: false });
const result = store.exportWorkingOutputs();

console.log('Exported working outputs cleanly (original inputs untouched):');
console.log(JSON.stringify(result, null, 2));
console.log('Reconciliation matched:', store.reconciliation?.matched);
console.log('KPIs:', JSON.stringify(store.getMeta().kpis, null, 2));
