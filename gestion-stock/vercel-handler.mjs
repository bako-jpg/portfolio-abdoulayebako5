import { Readable } from 'node:stream';

function setHeader(headers, name, value) {
  if (name.toLowerCase() === 'set-cookie') {
    headers.delete(name);
    for (const cookie of Array.isArray(value) ? value : [value]) {
      headers.append(name, String(cookie));
    }
    return;
  }
  headers.set(name, Array.isArray(value) ? value.join(', ') : String(value));
}

function normalizeRequestHeaders(headers) {
  if (headers instanceof Headers) return Object.fromEntries(headers);

  return Object.fromEntries(
    Object.entries(headers || {})
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => [
        name.toLowerCase(),
        Array.isArray(value) ? value.join(', ') : String(value)
      ])
  );
}

export function createVercelHandler(handleRequest) {
  return async function handler(request) {
    const headers = normalizeRequestHeaders(request.headers);
    const host = headers.host || headers['x-forwarded-host']?.split(',')[0].trim() || 'localhost';
    const forwardedProtocol = headers['x-forwarded-proto']?.split(',')[0].trim();
    const protocol = forwardedProtocol === 'http' ? 'http' : 'https';
    const url = new URL(request.url, `${protocol}://${host}`);
    if (!headers.host) headers.host = url.host;

    const forwardedFor = headers['x-forwarded-for'];
    const nodeRequest = request.body
      ? Readable.fromWeb(request.body)
      : Readable.from([]);
    Object.assign(nodeRequest, {
      method: request.method,
      url: `${url.pathname}${url.search}`,
      headers,
      socket: {
        encrypted: url.protocol === 'https:',
        remoteAddress: forwardedFor?.split(',')[0]?.trim() || 'unknown'
      }
    });

    return new Promise((resolve, reject) => {
      const responseHeaders = new Headers();
      let statusCode = 200;
      let headersSent = false;
      const nodeResponse = {
        setHeader(name, value) {
          setHeader(responseHeaders, name, value);
        },
        writeHead(status, headers = {}) {
          statusCode = status;
          for (const [name, value] of Object.entries(headers)) {
            setHeader(responseHeaders, name, value);
          }
          headersSent = true;
        },
        get headersSent() {
          return headersSent;
        },
        end(body) {
          resolve(new Response(body ?? null, {
            status: statusCode,
            headers: responseHeaders
          }));
        }
      };

      try {
        handleRequest(nodeRequest, nodeResponse);
      } catch (error) {
        reject(error);
      }
    });
  };
}
