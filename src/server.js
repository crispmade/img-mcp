import fs from 'node:fs/promises';
import path from 'node:path';
import { CrispMadeImgClient } from './client.js';

export const SERVER_INFO = {
  name: 'crispmade-img-mcp',
  version: '1.0.0',
};

const SUPPORTED_PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
];

export const TOOL_DEFINITIONS = [
  {
    name: 'list_templates',
    description:
      'List built-in CrispMade Img templates with their IDs, categories, default dimensions, accepted fields, and sample values. No API key required.',
    inputSchema: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          description: 'Optional case-insensitive category filter (e.g. "Open Graph", "Developer", "Analytics").',
        },
        template_id: {
          type: 'string',
          description: 'Optional exact template ID (e.g. "og-dark", "saas-kpi", "certificate") to inspect a single template.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'check_status',
    description:
      'Run a live operational health check against CrispMade Img (edge gateway, rendering engine, ledger, and edge CDN cache latency). No API key required.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'build_signed_url',
    description:
      'Locally compute an HMAC-SHA256 Signed URL for edge-cached rendering via GET /v1/img/:template. Consumes 0 credits locally; first fetch caches at the global edge so repeat views cost 0 credits. Uses CRISPMADE_PUBLIC_ID and CRISPMADE_SIGNING_SECRET env vars by default.',
    inputSchema: {
      type: 'object',
      properties: {
        template: {
          type: 'string',
          description: 'Built-in template ID (call list_templates first to see all 10 IDs and field names).',
        },
        params: {
          type: 'object',
          description: 'Key-value template field overrides (e.g. title, subtitle, brand, badge, accent).',
          additionalProperties: {
            type: ['string', 'number', 'boolean'],
          },
        },
        width: {
          type: 'integer',
          minimum: 160,
          maximum: 2400,
          description: 'Optional custom width in pixels (160-2400).',
        },
        height: {
          type: 'integer',
          minimum: 160,
          maximum: 2400,
          description: 'Optional custom height in pixels (160-2400).',
        },
        dpr: {
          type: 'number',
          minimum: 1,
          maximum: 2,
          description: 'Optional device pixel ratio (1 or 2).',
        },
        format: {
          type: 'string',
          enum: ['png', 'svg'],
          description: 'Optional output format (png or svg).',
        },
        public_id: {
          type: 'string',
          description: 'Optional override for CRISPMADE_PUBLIC_ID (pub_...).',
        },
        signing_secret: {
          type: 'string',
          description: 'Optional override for CRISPMADE_SIGNING_SECRET (cms_...). Prefer setting the env var instead of passing secrets in prompts.',
        },
        include_html_tags: {
          type: 'boolean',
          description: 'If true, also return ready-to-paste Open Graph <meta> and email <img> tags.',
        },
      },
      required: ['template'],
      additionalProperties: false,
    },
  },
  {
    name: 'render_image',
    description:
      'Render a PNG or SVG image via POST /v1/render using a built-in template or safe inline HTML/CSS. Requires CRISPMADE_API_KEY. Successful renders deduct 1 credit; failed renders always cost 0 credits.',
    inputSchema: {
      type: 'object',
      properties: {
        template: {
          type: 'string',
          description: 'Built-in template ID (e.g. "og-dark", "saas-kpi", "changelog"). Provide either template or html.',
        },
        params: {
          type: 'object',
          description: 'Field values for the selected built-in template.',
          additionalProperties: {
            type: ['string', 'number', 'boolean'],
          },
        },
        html: {
          type: 'string',
          description: 'Safe inline HTML/CSS snippet (flexbox layout, no external network requests or scripts).',
        },
        width: {
          type: 'integer',
          minimum: 160,
          maximum: 2400,
          description: 'Optional image width in pixels (160-2400).',
        },
        height: {
          type: 'integer',
          minimum: 160,
          maximum: 2400,
          description: 'Optional image height in pixels (160-2400).',
        },
        dpr: {
          type: 'number',
          minimum: 1,
          maximum: 2,
          description: 'Optional device pixel ratio (1 or 2).',
        },
        format: {
          type: 'string',
          enum: ['png', 'svg'],
          description: 'Output format: "png" (default) or "svg".',
        },
        return_mode: {
          type: 'string',
          enum: ['url', 'inline', 'file'],
          description:
            '"url" (default): store on immutable global CDN and return the URL; "inline": return image directly to the MCP client; "file": save to output_path on local disk.',
        },
        output_path: {
          type: 'string',
          description: 'Required when return_mode is "file". Local file path where the rendered image will be saved.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_account',
    description:
      'Fetch current CrispMade Img credit balance, public_id, total renders, and recent credit ledger entries. Requires CRISPMADE_API_KEY. Signing secret values are redacted.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
];

export const RESOURCE_DEFINITIONS = [
  {
    uri: 'crispmade://templates',
    name: 'CrispMade Img Templates Catalog',
    description: 'Live JSON catalog of all built-in CrispMade Img templates, fields, and sample payloads.',
    mimeType: 'application/json',
  },
];

function okText(payload) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
  return {
    content: [{ type: 'text', text }],
  };
}

function errText(message) {
  return {
    isError: true,
    content: [{ type: 'text', text: String(message || 'Unknown error') }],
  };
}

function escapeAttr(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function createMcpServer({ client = new CrispMadeImgClient() } = {}) {
  async function callTool(name, args = {}) {
    try {
      if (name === 'list_templates') {
        const data = await client.listTemplates();
        let templates = Array.isArray(data.templates) ? data.templates : [];
        if (args.template_id) {
          const wanted = String(args.template_id).trim().toLowerCase();
          templates = templates.filter((t) => String(t.id).toLowerCase() === wanted);
          if (templates.length === 0) {
            return errText(`Template "${args.template_id}" not found. Call list_templates without filters to see all available IDs.`);
          }
        } else if (args.category) {
          const needle = String(args.category).trim().toLowerCase();
          templates = templates.filter((t) => String(t.category || '').toLowerCase().includes(needle));
        }
        return okText({ count: templates.length, templates });
      }

      if (name === 'check_status') {
        const status = await client.checkStatus();
        return okText(status);
      }

      if (name === 'build_signed_url') {
        const url = client.buildSignedUrl({
          template: args.template,
          params: args.params || {},
          width: args.width,
          height: args.height,
          dpr: args.dpr,
          format: args.format,
          publicId: args.public_id,
          signingSecret: args.signing_secret,
        });

        const result = {
          url,
          template: args.template,
          edge_cached: true,
          credits_consumed_locally: 0,
        };

        if (args.include_html_tags) {
          const escaped = escapeAttr(url);
          const w = args.width || 1200;
          const h = args.height || (args.template === 'certificate' ? 800 : 630);
          result.html_tags = {
            open_graph: [
              `<meta property="og:image" content="${escaped}" />`,
              `<meta property="og:image:width" content="${w}" />`,
              `<meta property="og:image:height" content="${h}" />`,
              `<meta name="twitter:card" content="summary_large_image" />`,
              `<meta name="twitter:image" content="${escaped}" />`,
            ].join('\n'),
            img: `<img src="${escaped}" width="${w}" height="${h}" alt="" />`,
          };
        }
        return okText(result);
      }

      if (name === 'render_image') {
        const returnMode = args.return_mode || 'url';
        if (returnMode === 'file' && !args.output_path) {
          return errText('output_path is required when return_mode is "file".');
        }

        const res = await client.renderImage({
          template: args.template,
          params: args.params,
          html: args.html,
          width: args.width,
          height: args.height,
          dpr: args.dpr,
          format: args.format || 'png',
          returnUrl: returnMode === 'url',
        });

        if (res.kind === 'url') {
          return okText(res.data);
        }

        if (returnMode === 'file') {
          const resolved = path.resolve(String(args.output_path));
          await fs.mkdir(path.dirname(resolved), { recursive: true });
          await fs.writeFile(resolved, res.bytes);
          return okText({
            saved_path: resolved,
            bytes: res.bytes.length,
            content_type: res.contentType,
            render_ms: res.renderMs,
            credits_charged: res.creditsCharged,
            credits_remaining: res.creditsRemaining,
          });
        }

        // inline mode
        if (res.contentType === 'image/svg+xml') {
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    content_type: res.contentType,
                    bytes: res.bytes.length,
                    render_ms: res.renderMs,
                    credits_charged: res.creditsCharged,
                    credits_remaining: res.creditsRemaining,
                  },
                  null,
                  2,
                ),
              },
              {
                type: 'text',
                text: res.bytes.toString('utf8'),
              },
            ],
          };
        }

        return {
          content: [
            {
              type: 'image',
              data: res.bytes.toString('base64'),
              mimeType: res.contentType,
            },
            {
              type: 'text',
              text: JSON.stringify(
                {
                  content_type: res.contentType,
                  bytes: res.bytes.length,
                  render_ms: res.renderMs,
                  credits_charged: res.creditsCharged,
                  credits_remaining: res.creditsRemaining,
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      if (name === 'get_account') {
        const account = await client.getAccount();
        return okText(account);
      }

      return errText(`Unknown tool: ${name}`);
    } catch (err) {
      return errText(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') {
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid Request' },
      };
    }

    const { id, method, params } = msg;
    const isNotification = id === undefined || id === null;

    if (typeof method !== 'string') {
      if (isNotification) return null;
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32600, message: 'Invalid Request: missing method' },
      };
    }

    // Notifications require no response
    if (method === 'notifications/initialized' || method === 'notifications/cancelled' || method.startsWith('notifications/')) {
      return null;
    }

    if (method === 'initialize') {
      const requested = typeof params?.protocolVersion === 'string' ? params.protocolVersion : '';
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
        ? requested
        : SUPPORTED_PROTOCOL_VERSIONS[0];

      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
          serverInfo: SERVER_INFO,
          instructions:
            'Use list_templates to inspect CrispMade Img templates and fields, build_signed_url for zero-repeat-billing edge-cached URLs, render_image for direct PNG/SVG generation, and check_status for live gateway health.',
        },
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: TOOL_DEFINITIONS },
      };
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
      if (typeof toolName !== 'string' || !toolName) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Invalid params: tool name is required' },
        };
      }
      const result = await callTool(toolName, toolArgs);
      return { jsonrpc: '2.0', id, result };
    }

    if (method === 'resources/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { resources: RESOURCE_DEFINITIONS },
      };
    }

    if (method === 'resources/read') {
      const uri = params?.uri;
      if (uri !== 'crispmade://templates') {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32002, message: `Resource not found: ${uri}` },
        };
      }
      try {
        const data = await client.listTemplates();
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(data, null, 2),
              },
            ],
          },
        };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
        };
      }
    }

    if (method === 'prompts/list') {
      return { jsonrpc: '2.0', id, result: { prompts: [] } };
    }

    if (isNotification) return null;
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }

  return { handleMessage, callTool };
}

/**
 * Attach stdio transport supporting both NDJSON (MCP standard) and Content-Length framed JSON-RPC.
 */
export function runStdioServer({
  server = createMcpServer(),
  input = process.stdin,
  output = process.stdout,
} = {}) {
  let buffer = Buffer.alloc(0);
  let framingMode = 'ndjson'; // auto-switches to 'content-length' if client uses LSP framing
  let processing = Promise.resolve();

  function writeMessage(payload) {
    const json = JSON.stringify(payload);
    if (framingMode === 'content-length') {
      const bytes = Buffer.byteLength(json, 'utf8');
      output.write(`Content-Length: ${bytes}\r\n\r\n${json}`);
    } else {
      output.write(`${json}\n`);
    }
  }

  function enqueueRawMessage(rawText) {
    processing = processing.then(async () => {
      const trimmed = rawText.trim();
      if (!trimmed) return;
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        writeMessage({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' },
        });
        return;
      }

      if (Array.isArray(parsed)) {
        const replies = [];
        for (const item of parsed) {
          const reply = await server.handleMessage(item);
          if (reply !== null) replies.push(reply);
        }
        if (replies.length > 0) writeMessage(replies);
        return;
      }

      const reply = await server.handleMessage(parsed);
      if (reply !== null) writeMessage(reply);
    });
  }

  function drainBuffer() {
    while (buffer.length > 0) {
      // Skip leading CR/LF between messages
      let start = 0;
      while (start < buffer.length && (buffer[start] === 0x0d || buffer[start] === 0x0a)) {
        start++;
      }
      if (start > 0) {
        buffer = buffer.subarray(start);
        if (buffer.length === 0) return;
      }

      // Detect Content-Length header framing
      const headPreview = buffer.subarray(0, Math.min(32, buffer.length)).toString('ascii');
      if (/^Content-Length:/i.test(headPreview)) {
        const sepIdx = buffer.indexOf('\r\n\r\n');
        const altSepIdx = sepIdx === -1 ? buffer.indexOf('\n\n') : -1;
        const headerEnd = sepIdx !== -1 ? sepIdx : altSepIdx;
        const sepLen = sepIdx !== -1 ? 4 : 2;
        if (headerEnd === -1) return;

        const headerStr = buffer.subarray(0, headerEnd).toString('ascii');
        const match = headerStr.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          buffer = buffer.subarray(headerEnd + sepLen);
          continue;
        }
        const contentLen = Number(match[1]);
        const totalLen = headerEnd + sepLen + contentLen;
        if (buffer.length < totalLen) return;

        framingMode = 'content-length';
        const bodyText = buffer.subarray(headerEnd + sepLen, totalLen).toString('utf8');
        buffer = buffer.subarray(totalLen);
        enqueueRawMessage(bodyText);
        continue;
      }

      // NDJSON framing (one JSON-RPC message per newline)
      const nlIdx = buffer.indexOf(0x0a);
      if (nlIdx === -1) return;
      const line = buffer.subarray(0, nlIdx).toString('utf8');
      buffer = buffer.subarray(nlIdx + 1);
      enqueueRawMessage(line);
    }
  }

  input.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    drainBuffer();
  });

  input.on('end', () => {
    if (buffer.length > 0) {
      const leftover = buffer.toString('utf8').trim();
      buffer = Buffer.alloc(0);
      if (leftover && !/^Content-Length:/i.test(leftover)) {
        enqueueRawMessage(leftover);
      }
    }
  });

  return {
    flush: () => processing,
  };
}
