/**
 * Local submission-hygiene scanner verifying zero hardcoded secrets, API keys,
 * tokens, private keys, or real personal email addresses exist in deliverable files.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), '..');

const IGNORE_DIRS = new Set(['node_modules', '.git']);
const TEXT_EXTS = new Set(['.js', '.mjs', '.json', '.csv', '.html', '.css', '.md', '.log', '.txt']);

const PATTERNS = [
  { name: 'AWS Access Key', regex: /AKIA[0-9A-Z]{16}/g },
  { name: 'Generic API Key Assignment', regex: /(api[_-]?key|secret[_-]?key|access[_-]?token|password)\s*[:=]\s*['"][^'"]{8,}['"]/gi },
  { name: 'OpenAI/Anthropic/Stripe-style Key', regex: /\b(sk|pk)_(live|test)_[A-Za-z0-9]{16,}\b/g },
  { name: 'GitHub PAT', regex: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g },
  { name: 'Private Key Block', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: 'Email Address', regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
];

// Only allow the fictional support email mentioned directly in the PDF docs if referenced in README
const ALLOWED_LITERALS = new Set(['support@swynex.com']);

const findings = [];
let filesScanned = 0;

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath);
    } else if (TEXT_EXTS.has(path.extname(entry.name).toLowerCase())) {
      filesScanned += 1;
      const content = fs.readFileSync(fullPath, 'utf8');
      const rel = path.relative(rootDir, fullPath).replace(/\\/g, '/');
      if (rel === 'src/check-secrets.js') continue;

      for (const { name, regex } of PATTERNS) {
        regex.lastIndex = 0;
        let m;
        while ((m = regex.exec(content)) !== null) {
          if (ALLOWED_LITERALS.has(m[0].toLowerCase())) continue;
          findings.push({ file: rel, rule: name, match: m[0].slice(0, 24) });
        }
      }
    }
  }
}

walk(rootDir);

console.log(`Scanned ${filesScanned} text file(s) in ${rootDir}.`);
if (findings.length > 0) {
  console.error('Hygiene findings detected:', JSON.stringify(findings, null, 2));
  process.exit(1);
}
console.log('PASS: Zero secrets, API keys, credentials, or unexpected PII detected.');
