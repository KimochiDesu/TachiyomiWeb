// The errors LNReader's plugins throw ('@libs/pluginError'), after LNReader's src/plugins/helpers/pluginError.ts
// (MIT, Copyright (c) 2021 Rajarshee Chatterjee: see docs/licenses/LNReader.txt).
export const PluginError = {
  Captcha: 'The site asks for a captcha',
  Cloudflare: 'Cloudflare is blocking the server. Try again later.',
  RateLimited: 'Too many requests (429). Try again later.',
  NotFound: 'Not found (404): the site may have removed it.',
  NovelNotFound: 'Novel not found (404): the site may have removed it.',
  ChapterNotFound: 'Chapter not found (404): the site may have removed it.',
  AuthRequired: 'The site asks to sign in.',
  EmptyContent: 'No readable text was found.',
  InvalidResponse: 'The site sent something unexpected.',
  NetworkError: "Couldn't reach the site.",
};
const BY_STATUS = { 401: 'AuthRequired', 403: 'Cloudflare', 404: 'NotFound', 429: 'RateLimited', 503: 'Cloudflare' };
const CHECK_TITLES = ['bot verification', 'you are being redirected...', 'un instant...', 'one moment...', 'just a moment...', 'redirecting...'];

export function createPluginError(code, { message, status, url } = {}) {
  return Object.assign(new Error(message || code), { name: 'PluginError', code, status, url });
}
export function httpError(status, message, url) {
  const code = PluginError[BY_STATUS[status] ?? 'NetworkError'];
  return createPluginError(code, { status, url, message: message || (code === PluginError.NetworkError && status ? `The site answered with an error (${status}).` : code) });
}
export function checkResponse(res, options = {}) {
  if (res.ok || (options.search && res.status === 404)) return res;
  if (res.status === 404 && options.notFoundCode) throw createPluginError(options.notFoundCode, { status: 404, message: options.message, url: res.url });
  throw httpError(res.status, options.message, res.url);
}
const siteOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '').split('.').slice(0, -1).join('.');
  } catch {
    return '';
  }
};
export function isChallengeHtml(html, asked, answered) {
  const [a, b] = [siteOf(asked), siteOf(answered)];
  if (a && b && a !== b) return true;
  const title = html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1].trim().toLowerCase() ?? '';
  return CHECK_TITLES.includes(title) || /\bcloudflare\b/.test(title);
}
export function assertNoChallenge(html, asked, answered, message) {
  if (isChallengeHtml(html, asked, answered)) throw createPluginError(PluginError.Captcha, { status: 403, message, url: answered || asked });
}
export const isPluginError = (e) => e instanceof Error && Object.values(PluginError).includes(e.code);
