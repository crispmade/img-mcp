import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { CrispMadeImgClient, buildSignedImgUrl } from '../src/client.js';
import { createMcpServer, runStdioServer, TOOL_DEFINITIONS } from '../src/server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_PATH = path.resolve(__dirname, '../bin/crispmade-img-mcp.js');

const SAMPLE_TEMPLATES = {
  templates: [
    {
      id: 'og-dark',
      name: 'Dark Engineering OG',
      category: 'Open Graph',
      defaultWidth: 1200,
      defaultHeight: 630,
      fields: ['badge', 'title', 'subtitle', 'brand'],
      sample: { title: 'Hello World' },
    },
    {
      id: 'saas-kpi',
      name: 'SaaS KPI Digest',
      category: 'Analytics & Email',
      defaultWidth: 1200,
      defaultHeight: 630,
      fields: ['title', 'm1Value', 'series'],
      sample: { title: 'Weekly Digest' },
    },
  ],
};

function createMockFetch() {
  const calls = [];
  const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);

  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const parsed = new URL(String(url));

    if (parsed.pathname === '/v1/templates' && init.method === 'GET') {
      return new Response(JSON.stringify(SAMPLE_TEMPLATES), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (parsed.pathname === '/v1/status' && init.method === 'GET') {
      return new Response(
        JSON.stringify({
          status: 'operational',
          checked_at: '2026-12-15T00:00:00.000Z',
          components: [{ id: 'edge_gateway', status: 'operational' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (parsed.pathname === '/v1/account' && init.method === 'GET') {
      if (init.headers?.authorization !== 'Bearer cm_live_test_key') {
        return new Response(JSON.stringify({ error: 'unauthorized', message: 'Invalid API key' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          id: 'acc_123',
          public_id: 'pub_demo',
          email: 'dev@example.com',
          api_key_prefix: 'cm_live_test_k',
          signing_secret: 'cms_super_secret_should_not_leak',
          credits: 48,
          total_renders: 2,
          recent_ledger: [],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (parsed.pathname === '/v1/render' && init.method === 'POST') {
      if (init.headers?.authorization !== 'Bearer cm_live_test_key') {
        return new Response(JSON.stringify({ error: 'unauthorized', message: 'Invalid API key' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      }
      const body = JSON.parse(init.body);
      if (body.template === 'bad-template') {
        return new Response(
          JSON.stringify({ error: 'unknown_template', message: 'Unknown template', credits_charged: 0 }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        );
      }
      if (body.return === 'url') {
        return new Response(
          JSON.stringify({
            url: 'https://img.crispmade.com/v1/cached/rendered/pub_demo/abc.png',
            format: body.format || 'png',
            render_ms: 62,
            credits_charged: 1,
            credits_remaining: 47,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (body.format === 'svg') {
        return new Response('<svg xmlns="http://www.w3.org/2000/svg"></svg>', {
          status: 200,
          headers: {
            'content-type': 'image/svg+xml',
            'x-render-ms': '44',
            'x-credits-charged': '1',
            'x-credits-remaining': '46',
          },
        });
      }
      return new Response(fakePng, {
        status: 200,
        headers: {
          'content-type': 'image/png',
          'x-render-ms': '58',
          'x-credits-charged': '1',
          'x-credits-remaining': '47',
        },
      });
    }

    return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 });
  };

  return { fetchImpl, calls, fakePng };
}

test('buildSignedImgUrl matches official HMAC-SHA256 canonical signing format', () => {
  const url = buildSignedImgUrl({
    template: 'og-dark',
    publicId: 'pub_demo',
    signingSecret: 'cms_demo_secret',
    params: {
      title: 'Edge-Cached Dynamic Open Graph Cards',
      badge: 'RELEASE NOTES',
      brand: 'Acme Engineering',
      domain: 'acme.dev',
      sig: 'should_be_ignored',
      key: 'should_be_ignored',
    },
  });

  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://img.crispmade.com');
  assert.equal(parsed.pathname, '/v1/img/og-dark');
  // Keys must be lexicographically sorted before &sig=
  assert.deepEqual([...parsed.searchParams.keys()], ['badge', 'brand', 'domain', 'key', 'title', 'sig']);
  assert.equal(parsed.searchParams.get('key'), 'pub_demo');
  assert.match(parsed.searchParams.get('sig'), /^[a-f0-9]{32}$/);

  // Re-running with different insertion order yields byte-identical URL
  const url2 = buildSignedImgUrl({
    template: 'og-dark',
    publicId: 'pub_demo',
    signingSecret: 'cms_demo_secret',
    params: {
      domain: 'acme.dev',
      brand: 'Acme Engineering',
      badge: 'RELEASE NOTES',
      title: 'Edge-Cached Dynamic Open Graph Cards',
    },
  });
  assert.equal(url, url2);
});

test('MCP protocol lifecycle: initialize, tools/list, resources/list, resources/read, ping', async () => {
  const { fetchImpl } = createMockFetch();
  const client = new CrispMadeImgClient({ fetchImpl });
  const server = createMcpServer({ client });

  const init = await server.handleMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-03-26', clientInfo: { name: 'test', version: '0.1' } },
  });
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.equal(init.result.serverInfo.name, 'crispmade-img-mcp');

  const notif = await server.handleMessage({
    jsonrpc: '2.0',
    method: 'notifications/initialized',
  });
  assert.equal(notif, null);

  const ping = await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'ping' });
  assert.deepEqual(ping.result, {});

  const list = await server.handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
  assert.equal(list.result.tools.length, TOOL_DEFINITIONS.length);
  assert.deepEqual(
    list.result.tools.map((t) => t.name),
    ['list_templates', 'check_status', 'build_signed_url', 'render_image', 'get_account'],
  );

  const resList = await server.handleMessage({ jsonrpc: '2.0', id: 4, method: 'resources/list' });
  assert.equal(resList.result.resources[0].uri, 'crispmade://templates');

  const resRead = await server.handleMessage({
    jsonrpc: '2.0',
    id: 5,
    method: 'resources/read',
    params: { uri: 'crispmade://templates' },
  });
  assert.equal(resRead.result.contents[0].mimeType, 'application/json');
  assert.equal(JSON.parse(resRead.result.contents[0].text).templates.length, 2);
});

test('tools/call covers list_templates, check_status, build_signed_url, render_image modes, and redacted get_account', async () => {
  const { fetchImpl, fakePng } = createMockFetch();
  const client = new CrispMadeImgClient({
    fetchImpl,
    apiKey: 'cm_live_test_key',
    publicId: 'pub_demo',
    signingSecret: 'cms_demo_secret',
  });
  const server = createMcpServer({ client });

  // 1. list_templates filter
  const tplRes = await server.callTool('list_templates', { category: 'analytics' });
  assert.equal(tplRes.isError, undefined);
  const tplData = JSON.parse(tplRes.content[0].text);
  assert.equal(tplData.count, 1);
  assert.equal(tplData.templates[0].id, 'saas-kpi');

  // 2. check_status
  const statusRes = await server.callTool('check_status', {});
  const statusData = JSON.parse(statusRes.content[0].text);
  assert.equal(statusData.status, 'operational');

  // 3. build_signed_url with HTML tags
  const signedRes = await server.callTool('build_signed_url', {
    template: 'og-dark',
    params: { title: 'Test & "Quotes"' },
    include_html_tags: true,
  });
  const signedData = JSON.parse(signedRes.content[0].text);
  assert.equal(signedData.credits_consumed_locally, 0);
  assert.match(signedData.url, /^https:\/\/img\.crispmade\.com\/v1\/img\/og-dark\?/);
  assert.ok(signedData.html_tags.open_graph.includes('property="og:image"'));
  assert.ok(!signedData.html_tags.open_graph.includes('&sig=')); // ampersands escaped in HTML attr

  // 4. render_image URL mode
  const urlRes = await server.callTool('render_image', {
    template: 'og-dark',
    params: { title: 'Hi' },
    return_mode: 'url',
  });
  const urlData = JSON.parse(urlRes.content[0].text);
  assert.equal(urlData.url, 'https://img.crispmade.com/v1/cached/rendered/pub_demo/abc.png');
  assert.equal(urlData.credits_charged, 1);

  // 5. render_image inline PNG mode
  const inlineRes = await server.callTool('render_image', {
    template: 'og-dark',
    return_mode: 'inline',
  });
  assert.equal(inlineRes.content[0].type, 'image');
  assert.equal(inlineRes.content[0].mimeType, 'image/png');
  assert.deepEqual(Buffer.from(inlineRes.content[0].data, 'base64'), fakePng);

  // 6. render_image file mode (cleaned up immediately)
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'crispmade-mcp-test-'));
  try {
    const outFile = path.join(tmpDir, 'nested', 'card.png');
    const fileRes = await server.callTool('render_image', {
      template: 'og-dark',
      return_mode: 'file',
      output_path: outFile,
    });
    const fileData = JSON.parse(fileRes.content[0].text);
    assert.equal(fileData.bytes, fakePng.length);
    const written = await fs.readFile(outFile);
    assert.deepEqual(written, fakePng);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  // 7. render_image upstream error returns isError without throwing
  const badRes = await server.callTool('render_image', { template: 'bad-template' });
  assert.equal(badRes.isError, true);
  assert.match(badRes.content[0].text, /Unknown template/);

  // 8. get_account redacts signing_secret
  const accRes = await server.callTool('get_account', {});
  const accText = accRes.content[0].text;
  assert.ok(!accText.includes('cms_super_secret_should_not_leak'));
  const accData = JSON.parse(accText);
  assert.equal(accData.credits, 48);
  assert.equal(accData.signing_secret_configured, true);
});

test('stdio transport handles both NDJSON and Content-Length framing', async () => {
  const { fetchImpl } = createMockFetch();
  const server = createMcpServer({ client: new CrispMadeImgClient({ fetchImpl }) });

  // NDJSON framing
  const in1 = new PassThrough();
  const out1 = new PassThrough();
  const chunks1 = [];
  out1.on('data', (c) => chunks1.push(c));
  const runner1 = runStdioServer({ server, input: in1, output: out1 });
  in1.write(JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'ping' }) + '\n');
  in1.end();
  await runner1.flush();
  const reply1 = JSON.parse(Buffer.concat(chunks1).toString('utf8').trim());
  assert.equal(reply1.id, 10);

  // Content-Length framing
  const in2 = new PassThrough();
  const out2 = new PassThrough();
  const chunks2 = [];
  out2.on('data', (c) => chunks2.push(c));
  const runner2 = runStdioServer({ server, input: in2, output: out2 });
  const body = JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'ping' });
  in2.write(`Content-Length: ${Buffer.byteLength(body, 'utf8')}\r\n\r\n${body}`);
  in2.end();
  await runner2.flush();
  const raw2 = Buffer.concat(chunks2).toString('utf8');
  assert.match(raw2, /^Content-Length: \d+\r\n\r\n/);
  const jsonPart = raw2.split('\r\n\r\n')[1];
  assert.equal(JSON.parse(jsonPart).id, 11);
});

test('CLI binary starts over stdio and responds to initialize + tools/list', async () => {
  const child = spawn(process.execPath, [BIN_PATH], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const lines = [];
  let buf = '';
  child.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let idx;
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line) lines.push(JSON.parse(line));
    }
  });

  child.stdin.write(
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }) + '\n',
  );
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
  child.stdin.end();

  const exitCode = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(exitCode, 0);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].result.serverInfo.name, 'crispmade-img-mcp');
  assert.equal(lines[1].result.tools.length, 5);
});
