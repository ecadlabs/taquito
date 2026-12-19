#!/usr/bin/env node
'use strict';

const { mkdir, writeFile } = require('node:fs/promises');
const { dirname, resolve } = require('node:path');
const { extractContractAbi, formatContractAbisModule } = require('../dist/lib/abi');

const USAGE = `Usage: taquito-pull-contracts --rpc <rpc-url> <KT1...> [KT1...] [options]

Options:
  --rpc <url>          Tezos RPC endpoint URL (required)
  --out <file>         Write output to file instead of stdout
  --format <ts|json>   Output format (default: ts, or json if --out ends with .json)
  --block <id>         Block identifier (default: head)
  -h, --help           Show this help message
`;

function parseArgs(argv) {
  let rpcUrl;
  let outFile;
  let format;
  let block = 'head';
  const addresses = [];

  const requireValue = (flag, nextIndex) => {
    const val = argv[nextIndex];
    if (val === undefined || val === '' || val.startsWith('-')) {
      throw new Error(`Missing value for option: ${flag}`);
    }
    return val;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      return { help: true };
    } else if (arg === '--rpc') {
      rpcUrl = requireValue('--rpc', ++i);
    } else if (arg === '--out') {
      outFile = requireValue('--out', ++i);
    } else if (arg === '--format') {
      format = requireValue('--format', ++i);
    } else if (arg === '--block') {
      block = requireValue('--block', ++i);
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      addresses.push(arg);
    }
  }

  if (!rpcUrl) {
    throw new Error('Missing required option: --rpc <url>');
  }
  if (addresses.length === 0) {
    throw new Error('Provide at least one KT1 contract address');
  }
  const resolvedFormat = format ?? (outFile && outFile.endsWith('.json') ? 'json' : 'ts');
  if (resolvedFormat !== 'ts' && resolvedFormat !== 'json') {
    throw new Error(`Invalid --format "${resolvedFormat}": expected "ts" or "json"`);
  }

  return {
    help: false,
    rpcUrl: rpcUrl.replace(/\/+$/, ''),
    outFile,
    format: resolvedFormat,
    block,
    addresses,
  };
}

function sanitizeForTerminal(text) {
  return String(text)
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .trim()
    .slice(0, 500);
}

function containsGlobalConstant(expr) {
  if (!expr || typeof expr !== 'object') {
    return false;
  }
  if (Array.isArray(expr)) {
    return expr.some(containsGlobalConstant);
  }
  if (expr.prim === 'constant') {
    return true;
  }
  return Array.isArray(expr.args) && expr.args.some(containsGlobalConstant);
}

async function fetchContractScript(rpcUrl, address, block) {
  const baseUrl = `${rpcUrl}/chains/main/blocks/${encodeURIComponent(block)}/context/contracts/${encodeURIComponent(address)}/script`;
  const normalizedResponse = await fetch(`${baseUrl}/normalized`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ unparsing_mode: 'Optimized' }),
  });
  if (normalizedResponse.ok) {
    return normalizedResponse.json();
  }
  if (normalizedResponse.status !== 404 && normalizedResponse.status !== 405) {
    throw new Error(
      `RPC request failed (${normalizedResponse.status}) for ${address}: ${sanitizeForTerminal(await normalizedResponse.text())}`
    );
  }
  const response = await fetch(baseUrl, { headers: { Accept: 'application/json' } });
  if (!response.ok) {
    throw new Error(
      `RPC request failed (${response.status}) for ${address}: ${sanitizeForTerminal(await response.text())}`
    );
  }
  const script = await response.json();
  if (containsGlobalConstant(script.code)) {
    throw new Error(
      `Contract ${address} references unresolved global constants and the RPC endpoint does not support /script/normalized`
    );
  }
  return script;
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    process.stdout.write(USAGE);
    return;
  }

  const abis = {};
  let totalRawBytes = 0;
  let totalAbiBytes = 0;

  for (const address of parsed.addresses) {
    const script = await fetchContractScript(parsed.rpcUrl, address, parsed.block);
    const abi = extractContractAbi(script);
    abis[address] = abi;

    const rawBytes = Buffer.byteLength(JSON.stringify(script), 'utf8');
    const abiBytes = Buffer.byteLength(JSON.stringify(abi), 'utf8');
    totalRawBytes += rawBytes;
    totalAbiBytes += abiBytes;
    const reductionPct =
      rawBytes > 0 ? (((rawBytes - abiBytes) / rawBytes) * 100).toFixed(1) : '0.0';
    process.stderr.write(
      `[taquito-pull-contracts] ${address}: ${rawBytes} B -> ${abiBytes} B (-${reductionPct}%)\n`
    );
  }

  const output = formatContractAbisModule(abis, parsed.format);
  if (parsed.outFile) {
    const targetPath = resolve(process.cwd(), parsed.outFile);
    await mkdir(dirname(targetPath), { recursive: true });
    await writeFile(targetPath, output, 'utf8');
    const totalReductionPct =
      totalRawBytes > 0
        ? (((totalRawBytes - totalAbiBytes) / totalRawBytes) * 100).toFixed(1)
        : '0.0';
    process.stderr.write(
      `[taquito-pull-contracts] Wrote ${parsed.addresses.length} contract ABI(s) to ${parsed.outFile} (${totalRawBytes} B -> ${totalAbiBytes} B, -${totalReductionPct}%)\n`
    );
  } else {
    process.stdout.write(output);
  }
}

main().catch((err) => {
  process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
