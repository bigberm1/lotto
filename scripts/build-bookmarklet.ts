import fs from 'fs';
import path from 'path';
import * as esbuild from 'esbuild';
import { buildBookmarkletFeederSource } from '../src/utils/lobbyFeederBuilder';

async function main() {
  const root = process.cwd();
  const publicDir = path.resolve(root, 'public');
  if (!fs.existsSync(publicDir)) {
    fs.mkdirSync(publicDir, { recursive: true });
  }

  const rawSource = buildBookmarkletFeederSource('');

  const minifiedResult = await esbuild.transform(rawSource, {
    minify: true,
    target: 'es2020',
    legalComments: 'none',
  });

  const minified = minifiedResult.code.trim();

  // Validate syntax
  new Function(minified);

  const jsPath = path.resolve(publicDir, 'sa-auto-bookmarklet.js');
  fs.writeFileSync(jsPath, minified, 'utf8');

  const uri = `javascript:${encodeURI(minified).replace(/#/g, '%23')}`;
  const uriPath = path.resolve(publicDir, 'sa-auto-bookmarklet-uri.txt');
  fs.writeFileSync(uriPath, uri, 'utf8');

  console.log(`Successfully generated:\n- ${jsPath} (${minified.length} bytes)\n- ${uriPath} (${uri.length} bytes)`);
}

main().catch((err) => {
  console.error('Failed to build bookmarklet:', err);
  process.exit(1);
});
