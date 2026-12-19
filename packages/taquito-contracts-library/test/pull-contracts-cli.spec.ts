import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { extractContractAbi } from '../src/abi';
import { script2 } from './data/contract-script';

const execFileAsync = promisify(execFile);
const packageDir = path.resolve(__dirname, '..');
const cli = path.join(packageDir, 'bin', 'pull-contracts.cjs');
const address = 'KT1HN6wQquJDFBvRH4Tsbx9SVazK7KzHXZYs';

// Captured from Octez 26.0 on Shadownet (POST .../helpers/scripts/run_code with FAILWITH).
const octezErrorBody =
  '[{"kind":"temporary","id":"proto.026-PtUSHuai.michelson_v1.runtime_error","contract_handle":"KT1BEqzn5Wx8uJrZNvuS9DVHmLvG9td3fDLi","contract_code":"Deprecated"}]';

type Mode = 'normalized' | 'no-normalized' | 'error';

const runCli = async (args: string[]) => {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [cli, ...args]);
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string };
    return { code: failed.code, stdout: failed.stdout, stderr: failed.stderr };
  }
};

describe('taquito-pull-contracts CLI', () => {
  let server: Server;
  let rpc: string;
  let mode: Mode;
  let requests: string[];

  beforeAll(async () => {
    // The CLI loads the compiled ABI helpers, like the published package does.
    if (!existsSync(path.join(packageDir, 'dist', 'lib', 'abi.js'))) {
      throw new Error('Build @taquito/contracts-library before running the CLI tests');
    }
    server = createServer((request, response) => {
      requests.push(`${request.method} ${request.url}`);
      const isNormalized = request.url?.endsWith('/script/normalized');
      if (mode === 'error') {
        response.writeHead(500, { 'Content-Type': 'application/json' }).end(octezErrorBody);
      } else if (isNormalized && mode === 'no-normalized') {
        response.writeHead(405).end();
      } else {
        response
          .writeHead(200, { 'Content-Type': 'application/json' })
          .end(JSON.stringify(script2));
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    rpc = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    mode = 'normalized';
    requests = [];
  });

  it('prints a TypeScript module with the type-only ABI', async () => {
    const { code, stdout, stderr } = await runCli(['--rpc', `${rpc}/`, address]);

    expect(code).toBe(0);
    expect(requests).toEqual([
      `POST /chains/main/blocks/head/context/contracts/${address}/script/normalized`,
    ]);
    expect(stdout).toContain(`import type { ContractsAbiData } from '@taquito/contracts-library';`);
    const json = stdout.slice(stdout.indexOf('= ') + 2, stdout.lastIndexOf(';'));
    expect(JSON.parse(json)).toEqual({ [address]: extractContractAbi(script2) });
    expect(stderr).toMatch(new RegExp(`${address}: \\d+ B -> \\d+ B \\(-\\d+\\.\\d%\\)`));
  });

  it('falls back to /script and writes JSON when --out ends in .json', async () => {
    mode = 'no-normalized';
    const dir = await mkdtemp(path.join(tmpdir(), 'taquito-pull-contracts-'));
    try {
      const out = path.join(dir, 'nested', 'abi.json');
      const { code } = await runCli(['--rpc', rpc, '--block', '123', '--out', out, address]);

      expect(code).toBe(0);
      expect(requests).toEqual([
        `POST /chains/main/blocks/123/context/contracts/${address}/script/normalized`,
        `GET /chains/main/blocks/123/context/contracts/${address}/script`,
      ]);
      expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({
        [address]: extractContractAbi(script2),
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('exits 1 with the HTTP status when the node returns an error', async () => {
    mode = 'error';
    const { code, stdout, stderr } = await runCli(['--rpc', rpc, address]);

    expect(code).toBe(1);
    expect(stdout).toBe('');
    expect(stderr).toContain(`Error: RPC request failed (500) for ${address}:`);
    expect(stderr).toContain('proto.026-PtUSHuai.michelson_v1.runtime_error');
  });

  it.each([
    [[address], 'Missing required option: --rpc <url>'],
    [['--rpc', 'http://127.0.0.1:1'], 'Provide at least one KT1 contract address'],
    [['--rpc', 'http://127.0.0.1:1', '--format', 'yaml', address], 'Invalid --format "yaml"'],
  ])('rejects invalid arguments %j before any request', async (args, message) => {
    const { code, stderr } = await runCli(args);

    expect(code).toBe(1);
    expect(stderr).toContain(message);
    expect(requests).toEqual([]);
  });
});
