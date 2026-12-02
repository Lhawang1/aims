'use strict';
/**
 * Builds the React dashboard:
 *   public/dashboard.bundle.js  browser bundle (hydrates the page)
 *   src/ssr/Dashboard.js        server copy used to render the HTML (React stays an external require)
 * Run: npm run build:client   (both outputs are committed, so `npm start` needs no build)
 */
const path = require('path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
const common = { bundle: true, jsx: 'automatic', logLevel: 'info', legalComments: 'none' };

Promise.all([
  esbuild.build({
    ...common,
    entryPoints: [path.join(__dirname, 'dashboard.client.jsx')],
    outfile: path.join(root, 'public', 'dashboard.bundle.js'),
    platform: 'browser', format: 'iife', target: ['es2019'], minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
  }),
  esbuild.build({
    ...common,
    entryPoints: [path.join(__dirname, 'Dashboard.jsx')],
    outfile: path.join(root, 'src', 'ssr', 'Dashboard.js'),
    platform: 'node', format: 'cjs', target: ['node22'],
    packages: 'external',
    banner: { js: '// GENERATED from client/Dashboard.jsx by `npm run build:client`. Do not edit by hand.' },
  }),
]).catch(() => process.exit(1));
