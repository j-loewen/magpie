import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { makeApp } from './helpers';

let app: FastifyInstance;

beforeEach(async () => {
  ({ app } = await makeApp({ LINK_PREVIEWS: 'false' }));
});
afterEach(async () => {
  await app.close();
});

describe('share target', () => {
  it('sends shares the service worker did not receive back to the app, without reading them', async () => {
    const boundary = 'x-boundary';
    const body = `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="a.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF\r\n--${boundary}--\r\n`;
    const res = await app.inject({
      method: 'POST',
      url: '/share',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe('/share?failed=1');
  });
});
