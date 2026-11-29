const DEFAULT_APP_URL = 'https://app.maharpos.shop';

function getAppURL(argv = process.argv, env = process.env) {
  const flag = argv.find((arg) => arg.startsWith('--app-url='));
  const url = new URL(flag ? flag.slice('--app-url='.length) : env.MAHAR_APP_URL || DEFAULT_APP_URL);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))) {
    throw new Error('MAHAR_APP_URL must use HTTPS, or HTTP on localhost for development.');
  }
  return url.href;
}

function isTrustedURL(value, appURL) {
  try { return new URL(value).origin === new URL(appURL).origin; }
  catch { return false; }
}

function isExternalURL(value) {
  try { return ['https:', 'http:', 'mailto:'].includes(new URL(value).protocol); }
  catch { return false; }
}

module.exports = { DEFAULT_APP_URL, getAppURL, isTrustedURL, isExternalURL };
