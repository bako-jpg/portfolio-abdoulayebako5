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

export function createVercelHandler(handleRequest) {
  return async function handler(request) {
    const url = new URL(request.url);
    const headers = Object.fromEntries(request.headers);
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
