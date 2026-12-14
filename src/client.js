import crypto from 'node:crypto';

export const DEFAULT_ORIGIN = 'https://img.crispmade.com';

export function normalizeOrigin(origin = DEFAULT_ORIGIN) {
  const cleaned = String(origin || DEFAULT_ORIGIN).trim().replace(/\/+$/, '');
  const parsed = new URL(cleaned);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('CrispMade API origin must use http or https.');
  }
  return cleaned;
}

/**
 * Build an HMAC-SHA256 Signed URL for edge-cached rendering via GET /v1/img/:template.
 * Matches the CrispMade Img canonical signing specification byte-for-byte.
 */
export function buildSignedImgUrl({
  template,
  publicId,
  signingSecret,
  params = {},
  width,
  height,
  dpr,
  format,
  origin = DEFAULT_ORIGIN,
}) {
  const tpl = String(template || '').trim();
  if (!tpl || tpl.includes('/')) {
    throw new Error('A valid template id (e.g. "og-dark") is required.');
  }
  const pub = String(publicId || '').trim();
  if (!pub) {
    throw new Error(
      'Missing publicId. Set CRISPMADE_PUBLIC_ID or pass public_id (get a free 50-credit key at https://img.crispmade.com/#signup).',
    );
  }
  const secret = String(signingSecret || '').trim();
  if (!secret) {
    throw new Error(
      'Missing signingSecret. Set CRISPMADE_SIGNING_SECRET or pass signing_secret (get yours at https://img.crispmade.com/#signup).',
    );
  }

  const rawEntries = [['key', pub]];
  if (params && typeof params === 'object') {
    for (const [k, v] of Object.entries(params)) {
      if (k === 'key' || k === 'sig') continue;
      if (v === undefined || v === null || String(v) === '') continue;
      rawEntries.push([String(k), String(v)]);
    }
  }
  if (width !== undefined && width !== null) rawEntries.push(['width', String(width)]);
  if (height !== undefined && height !== null) rawEntries.push(['height', String(height)]);
  if (dpr !== undefined && dpr !== null) rawEntries.push(['dpr', String(dpr)]);
  if (format !== undefined && format !== null && String(format) !== '') {
    rawEntries.push(['format', String(format)]);
  }

  rawEntries.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));

  const query = new URLSearchParams(rawEntries).toString();
  const canonical = `/${tpl}?${query}`;
  const sig = crypto.createHmac('sha256', secret).update(canonical).digest('hex').slice(0, 32);

  return `${normalizeOrigin(origin)}/v1/img/${encodeURIComponent(tpl)}?${query}&sig=${sig}`;
}

export class CrispMadeImgClient {
  constructor({
    origin = process.env.CRISPMADE_API_ORIGIN || DEFAULT_ORIGIN,
    apiKey = process.env.CRISPMADE_API_KEY || '',
    publicId = process.env.CRISPMADE_PUBLIC_ID || '',
    signingSecret = process.env.CRISPMADE_SIGNING_SECRET || '',
    fetchImpl = globalThis.fetch,
    timeoutMs = 20_000,
    userAgent = 'crispmade-img-mcp/1.0.0',
  } = {}) {
    this.origin = normalizeOrigin(origin);
    this.apiKey = String(apiKey || '').trim();
    this.publicId = String(publicId || '').trim();
    this.signingSecret = String(signingSecret || '').trim();
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.userAgent = userAgent;
  }

  async _request(path, { method = 'GET', headers = {}, body, auth = false } = {}) {
    const reqHeaders = {
      'user-agent': this.userAgent,
      ...headers,
    };

    if (auth) {
      if (!this.apiKey) {
        throw new Error(
          'CRISPMADE_API_KEY is required for this operation. Sign up for 50 free credits at https://img.crispmade.com/#signup.',
        );
      }
      reqHeaders.authorization = `Bearer ${this.apiKey}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(`${this.origin}${path}`, {
        method,
        headers: reqHeaders,
        body,
        signal: controller.signal,
      });
      return res;
    } finally {
      clearTimeout(timer);
    }
  }

  async listTemplates() {
    const res = await this._request('/v1/templates', { method: 'GET' });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) {
      throw new Error(data?.message || `Failed to fetch templates (HTTP ${res.status})`);
    }
    return data;
  }

  async checkStatus() {
    const res = await this._request('/v1/status', { method: 'GET' });
    const data = await res.json().catch(() => null);
    if (!data) {
      throw new Error(`Failed to read status endpoint (HTTP ${res.status})`);
    }
    return { http_status: res.status, ...data };
  }

  async getAccount() {
    const res = await this._request('/v1/account', { method: 'GET', auth: true });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) {
      throw new Error(data?.message || `Account lookup failed (HTTP ${res.status})`);
    }
    // Redact signing_secret so raw secrets are never echoed into LLM conversation history.
    const { signing_secret: signingSecret, ...safe } = data;
    return {
      ...safe,
      signing_secret_configured: Boolean(signingSecret),
    };
  }

  async renderImage({
    template,
    params,
    html,
    width,
    height,
    dpr,
    format = 'png',
    returnUrl = true,
  }) {
    if (!template && !html) {
      throw new Error('Provide either a built-in "template" id or an inline "html" snippet.');
    }

    const payload = {
      ...(template ? { template: String(template) } : {}),
      ...(params && typeof params === 'object' ? { params } : {}),
      ...(html ? { html: String(html) } : {}),
      ...(width !== undefined ? { width: Number(width) } : {}),
      ...(height !== undefined ? { height: Number(height) } : {}),
      ...(dpr !== undefined ? { dpr: Number(dpr) } : {}),
      format: format === 'svg' ? 'svg' : 'png',
      ...(returnUrl ? { return: 'url' } : {}),
    };

    const res = await this._request('/v1/render', {
      method: 'POST',
      auth: true,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok) {
      const err = contentType.includes('application/json')
        ? await res.json().catch(() => null)
        : null;
      throw new Error(
        err?.message || `Render failed with HTTP ${res.status} (0 credits charged).`,
      );
    }

    if (returnUrl || contentType.includes('application/json')) {
      const data = await res.json();
      return { kind: 'url', data };
    }

    const bytes = Buffer.from(await res.arrayBuffer());
    return {
      kind: 'binary',
      bytes,
      contentType: contentType.split(';')[0] || (payload.format === 'svg' ? 'image/svg+xml' : 'image/png'),
      renderMs: Number(res.headers.get('x-render-ms') || 0),
      creditsCharged: Number(res.headers.get('x-credits-charged') || 1),
      creditsRemaining: res.headers.get('x-credits-remaining')
        ? Number(res.headers.get('x-credits-remaining'))
        : null,
    };
  }

  buildSignedUrl({ template, params = {}, width, height, dpr, format, publicId, signingSecret }) {
    return buildSignedImgUrl({
      template,
      params,
      width,
      height,
      dpr,
      format,
      publicId: publicId || this.publicId,
      signingSecret: signingSecret || this.signingSecret,
      origin: this.origin,
    });
  }
}
