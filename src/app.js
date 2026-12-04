'use strict';
const path = require('path');
const express = require('express');
const cookieSession = require('cookie-session');
const config = require('./config');
const { loadUser, csrf, requireLogin, plantHeadGate, employeeGate } = require('./middleware');
const lib = require('./lib');

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(config.root, 'views'));
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; form-action 'self'; frame-ancestors 'none'",
  });
  next();
});
app.get('/static/icons.svg', (req, res) => res.type('image/svg+xml').set('Cache-Control', 'public, max-age=86400').send(require('./icons').build()));
app.get('/static/inter.woff2', (req, res) => res.set('Cache-Control', 'public, max-age=2592000')
  .sendFile(path.join(path.dirname(require.resolve('@fontsource-variable/inter/package.json')), 'files', 'inter-latin-wght-normal.woff2')));
app.use('/static', express.static(path.join(config.root, 'public'), { maxAge: '1h' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieSession({ name: 'aims', keys: [config.sessionSecret], httpOnly: true, sameSite: 'lax', maxAge: 8 * 3600 * 1000 }));
app.use(loadUser);
app.use(csrf);

app.use('/', require('./routes/home'));
app.use(requireLogin);
app.use(plantHeadGate);
app.use(employeeGate);
app.use('/search', require('./routes/search'));
app.use('/export', require('./routes/export'));
app.use('/plans', require('./routes/plans'));
app.use('/notifications', require('./routes/notifications'));
app.use('/emails', require('./routes/emails'));
app.use('/pacs', require('./routes/pacs'));
app.use('/analysis', require('./routes/analysis'));
app.use('/observations', require('./routes/observations'));
app.use('/responses', require('./routes/responses'));
app.use('/attachments', require('./routes/attachments'));
app.use('/external', require('./routes/external'));
app.use('/followup', require('./routes/followup'));
app.use('/master', require('./routes/master'));
app.use('/clearance', require('./routes/clearance'));
app.use('/trail', require('./routes/trail'));
app.use('/data', require('./routes/data'));

app.use((req, res) => res.status(404).render('error', { title: 'Not found', message: 'That page does not exist.' }));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  lib.trail(req.user?.id, 'server_error', null, null, { path: req.path, error: String(err.message || err) });
  res.status(500).render('error', { title: 'Something went wrong', message: 'The server hit an error. The details were logged; please try again.' });
});

module.exports = app;
