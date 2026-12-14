#!/usr/bin/env node
import { createMcpServer, runStdioServer, SERVER_INFO } from '../src/server.js';

const args = process.argv.slice(2);

if (args.includes('--version') || args.includes('-v')) {
  process.stdout.write(`${SERVER_INFO.name} v${SERVER_INFO.version}\n`);
  process.exit(0);
}

if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write(
    [
      `${SERVER_INFO.name} v${SERVER_INFO.version} — Official MCP server for CrispMade Img`,
      '',
      'Usage:',
      '  crispmade-img-mcp             Start MCP stdio server',
      '  crispmade-img-mcp --version   Print version',
      '  crispmade-img-mcp --help      Show help',
      '',
      'Environment variables:',
      '  CRISPMADE_API_KEY         Bearer key for render_image and get_account',
      '  CRISPMADE_PUBLIC_ID       Public key id (pub_...) for build_signed_url',
      '  CRISPMADE_SIGNING_SECRET  HMAC signing secret (cms_...) for build_signed_url',
      '  CRISPMADE_API_ORIGIN      Optional API origin (default: https://img.crispmade.com)',
      '',
      'Docs & free 50-credit API key: https://img.crispmade.com',
      '',
    ].join('\n'),
  );
  process.exit(0);
}

runStdioServer({ server: createMcpServer() });
