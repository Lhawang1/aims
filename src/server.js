'use strict';
const config = require('./config');
const store = require('./db');
const { db } = store;

async function main() {
  await store.ready(); // MySQL: connect, create tables, carry over JSON data. JSON: nothing to do.

  if (db.users.count() === 0) {
    console.log('No users found: loading demo data...');
    require('./seed').seed();
  }

  require('./lookups').sync(); // dropdown lists edited under Data
  require('./seed').ensureSystemAdmin();
  const app = require('./app');
  const mailer = require('./mailer');
  mailer.start();
  const server = app.listen(config.port, () => {
    console.log(`AIMS running at ${config.appUrl}`);
    console.log(`Database: ${store.describe()}`);
    console.log(`Files (uploads, reports, outbox): ${config.dataDir}`);
    console.log(mailer.smtpConfigured() ? `Email: SMTP ${config.mail.host}:${config.mail.port}` : 'Email: SMTP not configured, emails are written to data/outbox');
  });

  // On Ctrl+C, finish any pending database writes before exiting.
  const stop = async () => {
    server.close();
    await store.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((err) => {
  console.error(`AIMS could not start: ${err.message}`);
  process.exit(1);
});
