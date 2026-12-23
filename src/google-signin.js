'use strict';

const { createHash, randomBytes } = require('node:crypto');
const http = require('node:http');

const HOST = '127.0.0.1';
const CALLBACK = '/google/callback';
const TIMEOUT = 5 * 60 * 1000;

// The callback page is local. It never echoes URLs, OAuth codes or account
// details and has no external content that could receive the query string.
function reply(res, status) {
  const title = status === 200 ? 'You’re signed in.' : 'Sign-in didn’t finish.';
  const detail = status === 200
    ? 'Return to Tristr Flow on your Mac. You can close this tab.'
    : 'Return to Tristr Flow on your Mac to try again.';
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    'X-Content-Type-Options': 'nosniff',
    Connection: 'close',
  });
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Tristr Flow</title>
    <style>
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; text-align: center;
        font: 16px/1.5 system-ui; background: #fcfaf6; color: #24221e }
      main { padding: 32px } strong { color: #af421b }
      h1 { font: 44px/1.1 Georgia,serif; margin: 18px 0 }
      @media (prefers-color-scheme: dark) {
        body { background: #211d1a; color: #fcf6ed } strong { color: #ffa47a }
      }
    </style>
    <main><strong>Tristr Flow</strong><h1>${title}</h1><p>${detail}</p></main></html>`);
}

async function signInWithGoogle({ baseUrl, action, openExternal, exchange, signal, timeoutMs = TIMEOUT }) {
  if (action !== 'login' && action !== 'signup') throw new Error('Choose Sign in or Create account.');
  const url = new URL('/' + action, baseUrl);
  const local = url.protocol === 'http:' && ['localhost', HOST, '[::1]'].includes(url.hostname);
  if ((!local && url.protocol !== 'https:') || url.username || url.password) {
    throw new Error('Check your Tristr Flow service address.');
  }
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const lifetime = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);

  return new Promise((resolve, reject) => {
    let host;
    let callback;
    let settled = false;
    const server = http.createServer({ headersTimeout: 5000, requestTimeout: 5000 }, async (req, res) => {
      const params = new URLSearchParams(req.url.slice(CALLBACK.length));
      const code = params.get('code');
      if (settled || callback || req.method !== 'GET' || req.headers.host !== host ||
          req.headersDistinct.host?.length !== 1 ||
          req.socket.remoteAddress !== HOST || !req.url.startsWith(CALLBACK + '?') || params.size !== 2 ||
          params.get('state') !== state || !/^[a-zA-Z0-9_-]{43}$/.test(code)) {
        reply(res, 400);
        return;
      }

      // Claim a single callback before any asynchronous work. Leave no open
      // listener while waiting for the server to issue the device session.
      callback = res;
      server.close();
      try {
        const account = await exchange({ code, verifier, signal: lifetime });
        finish(null, account);
      } catch (error) {
        // Never forward service errors containing codes or account data.
        if (error.code === 'SESSION_PERSISTENCE') finish(error);
        else if (error.status === 429) finish(new Error('Please wait a minute before trying Google again.'));
        else finish(new Error('Couldn’t complete Google sign-in. Please try again.'));
      }
    });

    function finish(error, account) {
      if (settled) return;
      settled = true;
      lifetime.removeEventListener('abort', cancel);
      if (callback) reply(callback, error ? 400 : 200);
      else {
        server.close();
        server.closeAllConnections();
      }
      if (error) reject(error);
      else resolve(account);
    }

    function cancel() {
      finish(lifetime.reason?.name === 'TimeoutError'
        ? new Error('Google sign-in timed out. Please try again.')
        : Object.assign(new Error('Google sign-in cancelled.'), { name: 'AbortError' }));
    }

    if (lifetime.aborted) return cancel();
    lifetime.addEventListener('abort', cancel, { once: true });
    server.on('error', () => finish(new Error('Couldn’t start Google sign-in. Please try again.')));
    server.listen(0, HOST, async () => {
      if (settled) return server.close();
      const port = String(server.address().port);
      host = HOST + ':' + port;
      url.search = new URLSearchParams({ desktop: '1', port, state, challenge }).toString();
      try {
        await openExternal(url.href);
      } catch {
        if (!callback) finish(new Error('Couldn’t open your browser. Try again or sign in with email.'));
      }
    });
  });
}

module.exports = { signInWithGoogle };
