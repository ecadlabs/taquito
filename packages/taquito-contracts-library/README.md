# Taquito Contracts Library package

`@taquito/contracts-library` allows developers to specify static data related to contracts (i.e., script and entrypoints) avoiding Taquito to fetch them from the network. The `contracts-library` module provide a `ContractsLibrary` class that can be injected as an extension to a TezosToolkit instance in order to increase dApps performance.

```ts
import { ContractsLibrary } from '@taquito/contracts-library';

const contractsLibrary = new ContractsLibrary();
contractsLibrary.addContract({
    'contractAddress1': {
        script: script1, // obtained from Tezos.rpc.getNormalizedScript('contractAddress1')
        entrypoints: entrypoints1 // obtained from Tezos.rpc.getEntrypoints('contractAddress1')
    },
    'contractAddress2': {
        script: script2,
        entrypoints: entrypoints2
    }
})
Tezos.addExtension(contractsLibrary);
```

## Type-only ABIs

A contract can also be registered with its types only: the `parameter` and `storage` types, and optionally its on-chain views and `EMIT` events. Entrypoints are derived from the `parameter` type when `entrypoints` is not given.

```ts
contractsLibrary.addContract({
  'KT1...': {
    parameter: {
      prim: 'or',
      args: [
        { prim: 'int', annots: ['%decrement'] },
        { prim: 'int', annots: ['%increment'] },
      ],
    },
    storage: { prim: 'int' },
  },
});
```

`extractContractAbi(script)` builds this object from a script returned by `Tezos.rpc.getNormalizedScript()`.

The library holds no storage value for these contracts. `contract.storage()` and `Tezos.contract.getStorage()` read the storage from the node. A contract created with `at()` at `head` has `contract.script.storage` set to the placeholder `{ prim: 'Unit' }`; read the storage with `contract.storage()` instead. At an earlier block, `contract.script.storage` holds the storage read at that block.

## Pulling ABIs with `taquito-pull-contracts`

The package installs a `taquito-pull-contracts` command that reads contract scripts from a node and writes their ABIs as a TypeScript module or a JSON file:

```sh
npx taquito-pull-contracts --rpc https://YOUR_PREFERRED_RPC_URL KT1... KT1... --out src/contracts-abi.ts
```

| Option                | Meaning                                                                        |
| --------------------- | ------------------------------------------------------------------------------ |
| `--rpc <url>`         | RPC node URL (required)                                                        |
| `--out <file>`        | Write to a file instead of stdout                                              |
| `--format <ts\|json>` | Output format. Defaults to `json` when `--out` ends in `.json`, otherwise `ts` |
| `--block <id>`        | Block to read the scripts at (default `head`)                                  |

The command requests `/script/normalized` first, so global constants are expanded. If the node answers 404 or 405 it reads `/script`, and stops with an error when that script references a global constant. For each contract it prints the script and ABI sizes in bytes to stderr. Any failure exits with status 1.

The TypeScript output exports `contractsAbi`, typed as `ContractsAbiData`:

```ts
import { contractsAbi } from './contracts-abi';

contractsLibrary.addContractAbi(contractsAbi);
```

See the top-level [https://github.com/taquito-io/taquito](https://github.com/taquito-io/taquito) file for details on reporting issues, contributing and versioning.

## API Documentation

TypeDoc style documentation is available on-line [here](https://taquito.io/typedoc/modules/_taquito_contracts_library.html)

## Disclaimer

THIS SOFTWARE IS PROVIDED "AS IS" AND ANY EXPRESSED OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE REGENTS OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
