const test = require('node:test');
const assert = require('node:assert/strict');

const { typedocPages } = require('./check-typedoc-links.js');

test('typedocPages returns the TypeDoc page path of every taquito.io/typedoc link', () => {
  const markdown = [
    '*TypeDoc style documentation is available [here](https://taquito.io/typedoc/modules/_taquito_http_utils.html)*',
    'See https://taquito.io/typedoc/classes/_taquito_rpc.RpcClient.html#getBlock and',
    '[the index](https://taquito.io/typedoc) or [docs](https://taquito.io/docs/next/rpc)',
  ].join('\n');

  assert.deepEqual(typedocPages(markdown), [
    'modules/_taquito_http_utils.html',
    'classes/_taquito_rpc.RpcClient.html',
    'index.html',
  ]);
});
