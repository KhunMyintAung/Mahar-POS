import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const moduleURL = pathToFileURL(resolve('scripts/prepare-standalone.mjs')).href;

describe('standalone public and static assets', () => {
  it('copies logos, device assets, CSS/JS and fonts beside server.js', async () => {
    const { prepareStandalone } = await import(moduleURL);
    const root = mkdtempSync(join(tmpdir(), 'mahar-assets-'));
    try {
      mkdirSync(join(root, '.next/standalone'), { recursive: true });
      mkdirSync(join(root, '.next/static/chunks'), { recursive: true });
      mkdirSync(join(root, 'public/device'), { recursive: true });
      writeFileSync(join(root, '.next/standalone/server.js'), '// server');
      writeFileSync(join(root, '.next/static/chunks/app.css'), 'body { color: green; }');
      writeFileSync(join(root, 'public/mahar-pos-logo.svg'), '<svg/>');
      writeFileSync(join(root, 'public/device/engine.js'), '// worker');
      prepareStandalone(root);
      expect(readFileSync(join(root, '.next/standalone/public/mahar-pos-logo.svg'), 'utf8')).toBe('<svg/>');
      expect(existsSync(join(root, '.next/standalone/public/device/engine.js'))).toBe(true);
      expect(existsSync(join(root, '.next/standalone/.next/static/chunks/app.css'))).toBe(true);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  it('fails clearly before deleting assets when the server or static build is missing', async () => {
    const { prepareStandalone } = await import(moduleURL);
    const root = mkdtempSync(join(tmpdir(), 'mahar-assets-'));
    try {
      expect(() => prepareStandalone(root)).toThrow('server.js');
      mkdirSync(join(root, '.next/standalone/public'), { recursive: true });
      mkdirSync(join(root, 'public'), { recursive: true });
      writeFileSync(join(root, '.next/standalone/server.js'), '// server');
      writeFileSync(join(root, '.next/standalone/public/existing.svg'), '<svg/>');
      expect(() => prepareStandalone(root)).toThrow('Build assets missing');
      expect(existsSync(join(root, '.next/standalone/public/existing.svg'))).toBe(true);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
