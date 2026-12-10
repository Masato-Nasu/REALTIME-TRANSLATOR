const json = (data, init = {}) =>
  new Response(JSON.stringify(data), {
    ...init,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(init.headers || {}),
    },
  });

export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === '/api/health' && request.method === 'GET') {
      return json({
        status: 'ok',
        service: 'realtime-translator-worker',
        mode: 'byok',
        timestamp: new Date().toISOString(),
      });
    }

    if (url.pathname === '/api/config' && request.method === 'GET') {
      return json({
        provider: 'openai',
        model: 'gpt-realtime-translate',
        byok: true,
        message: 'Enter your own OpenAI API key in the app to create a realtime translation session.',
      });
    }

    if (url.pathname === '/api/realtime/session' && request.method === 'POST') {
      const origin = request.headers.get('Origin');
      if ((origin !== null && origin !== url.origin) ||
          request.headers.get('Sec-Fetch-Site') === 'cross-site') {
        return json({ error: 'Invalid request origin.' }, { status: 403 });
      }
      if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
        return json({ error: 'Expected JSON.' }, { status: 415 });
      }
      const maxBytes = 8192;
      if (Number(request.headers.get('Content-Length') || 0) > maxBytes) {
        return json({ error: 'Request too large.' }, { status: 413 });
      }
      const reader = request.body?.getReader();
      if (!reader) return json({ error: 'Invalid JSON body.' }, { status: 400 });
      const bytes = new Uint8Array(maxBytes);
      let size = 0, body;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (size + value.byteLength > maxBytes) {
            await reader.cancel().catch(() => {});
            return json({ error: 'Request too large.' }, { status: 413 });
          }
          bytes.set(value, size);
          size += value.byteLength;
        }
        body = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes.subarray(0,size)));
      } catch {
        return json({ error: 'Invalid JSON body.' }, { status: 400 });
      } finally {
        reader.releaseLock();
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return json({ error: 'Invalid JSON body.' }, { status: 400 });
      }
      const targetLanguage = body.targetLanguage === undefined ? 'en' : body.targetLanguage;
      const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
      if (!['en', 'ja'].includes(targetLanguage)) {
        return json({ error: 'Unsupported target language.' }, { status: 400 });
      }
      if (!/^[\x21-\x7e]{1,1024}$/.test(apiKey)) {
        return json({ error: 'A valid OpenAI API key is required.' }, { status: 400 });
      }

      try {
        const response = await fetch(
          'https://api.openai.com/v1/realtime/translations/client_secrets',
          {
            method: 'POST',
            // Older Workers compatibility dates do not support redirect: 'error'.
            // Manual mode never forwards the Authorization header to a redirect.
            redirect: 'manual',
            signal: AbortSignal.timeout(20000),
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              session: {
                model: 'gpt-realtime-translate',
                audio: {
                  output: {
                    language: targetLanguage,
                  },
                },
              },
            }),
          }
        );

        if (response.status >= 300 && response.status < 400) {
          return json({ error: 'OpenAI returned an unexpected redirect.' }, { status: 502 });
        }
        if (!response.ok) {
          return json(
            {
              error: `OpenAI session creation failed (HTTP ${response.status}).`,
            },
            { status: [400,401,403,429].includes(response.status) ? response.status : 502 }
          );
        }

        const data = await response.json();
        const clientSecret = data?.value;

        if (typeof clientSecret !== 'string' || !clientSecret || clientSecret.length > 8192) {
          return json(
            { error: 'OpenAI did not return a client secret.' },
            { status: 502 }
          );
        }

        return json({ clientSecret });
      } catch (error) {
        return json(
          {
            error: error?.name === 'TimeoutError' || error?.name === 'AbortError'
              ? 'OpenAI session creation timed out.' : 'OpenAI session connection or response failed.',
          },
          { status: 502 }
        );
      }
    }

    return json({ error: 'Not found.' }, { status: 404 });
  },
};
