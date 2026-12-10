import { expect } from "chai";
import * as fs from "fs";
import * as path from "path";
import { AccountInfo, Keypair, PublicKey } from "@solana/web3.js";
import {
  AccountLayout,
  ACCOUNT_SIZE,
  AccountState,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction,
  createSyncNativeInstruction,
  getAssociatedTokenAddressSync,
  MintLayout,
  MINT_SIZE,
  NATIVE_MINT,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  TokenAccountNotFoundError,
  TokenInvalidAccountError,
  TokenInvalidAccountOwnerError,
  TokenInvalidAccountSizeError,
  TokenInvalidMintError,
  TokenOwnerOffCurveError,
  unpackAccount,
  unpackMint,
} from "../sdk/token";
import {
  coinCreatorVaultAtaPda,
  coinCreatorVaultAuthorityPda,
} from "../sdk/pda";
import { OnlinePumpAmmSdk } from "../sdk/onlinePumpAmm";
import { stubConnection } from "./utils";

const ROOT = path.resolve(__dirname, "../..");

const U64_MAX = BigInt("18446744073709551615");
// Values that sit on every u64 boundary a byte-by-byte or Number based codec gets wrong.
const U64_EDGES = [
  BigInt(0),
  BigInt(1),
  BigInt(255),
  BigInt(256),
  BigInt("4294967295"),
  BigInt("4294967296"),
  BigInt("9007199254740991"),
  BigInt("9007199254740993"),
  BigInt("9223372036854775807"),
  BigInt("9223372036854775808"),
  U64_MAX,
];

const key = () => Keypair.generate().publicKey;

/**
 * A token account written straight into the on-chain byte offsets (165 bytes: mint 0, owner 32,
 * amount 64, delegate option 72, delegate 76, state 108, native option 109, native amount 113,
 * delegated amount 121, close authority option 129, close authority 133), independent of the
 * SDK's layout, so a codec that is wrong in both directions cannot hide behind a round trip.
 */
function rawTokenAccount(
  mint: PublicKey,
  owner: PublicKey,
  amount: bigint,
  extra: { delegatedAmount?: bigint; isNative?: bigint } = {},
): Buffer {
  const data = Buffer.alloc(165);
  mint.toBuffer().copy(data, 0);
  owner.toBuffer().copy(data, 32);
  data.writeBigUInt64LE(amount, 64);
  data[108] = 1;
  if (extra.isNative !== undefined) {
    data.writeUInt32LE(1, 109);
    data.writeBigUInt64LE(extra.isNative, 113);
  }
  if (extra.delegatedAmount !== undefined) {
    data.writeBigUInt64LE(extra.delegatedAmount, 121);
  }
  return data;
}

/** A mint at the on-chain offsets (82 bytes: authority option 0, authority 4, supply 36, decimals 44, initialized 45, freeze option 46, freeze authority 50). */
function rawMint(supply: bigint, decimals: number): Buffer {
  const data = Buffer.alloc(82);
  data.writeUInt32LE(1, 0);
  key().toBuffer().copy(data, 4);
  data.writeBigUInt64LE(supply, 36);
  data[44] = decimals;
  data[45] = 1;
  return data;
}

function info(data: Buffer, owner: PublicKey): AccountInfo<Buffer> {
  return { data, owner, executable: false, lamports: 1 };
}

describe("SPL Token layouts: u64 fields", () => {
  it("has the on-chain account and mint sizes", () => {
    expect(ACCOUNT_SIZE).to.equal(165);
    expect(MINT_SIZE).to.equal(82);
  });

  for (const value of U64_EDGES) {
    it(`decodes u64 ${value} from raw token account and mint bytes`, () => {
      const mint = key();
      const owner = key();
      const account = AccountLayout.decode(
        rawTokenAccount(mint, owner, value, {
          delegatedAmount: U64_MAX - value,
          isNative: value,
        }),
      );
      expect(account.mint.equals(mint)).to.eq(true);
      expect(account.owner.equals(owner)).to.eq(true);
      expect(account.amount).to.equal(value);
      expect(account.delegatedAmount).to.equal(U64_MAX - value);
      expect(account.isNative).to.equal(value);
      expect(account.state).to.equal(AccountState.Initialized);

      const decodedMint = MintLayout.decode(rawMint(value, 9));
      expect(decodedMint.supply).to.equal(value);
      expect(decodedMint.decimals).to.equal(9);
      expect(decodedMint.isInitialized).to.eq(true);
    });

    it(`encodes u64 ${value} to the on-chain little-endian bytes`, () => {
      const mint = key();
      const owner = key();
      const encoded = Buffer.alloc(ACCOUNT_SIZE);
      AccountLayout.encode(
        {
          mint,
          owner,
          amount: value,
          delegateOption: 0,
          delegate: PublicKey.default,
          state: AccountState.Initialized,
          isNativeOption: 1,
          isNative: value,
          delegatedAmount: U64_MAX - value,
          closeAuthorityOption: 0,
          closeAuthority: PublicKey.default,
        },
        encoded,
      );
      expect(
        encoded.equals(
          rawTokenAccount(mint, owner, value, {
            delegatedAmount: U64_MAX - value,
            isNative: value,
          }),
        ),
      ).to.eq(true);

      const raw = rawMint(value, 6);
      const encodedMint = Buffer.alloc(MINT_SIZE);
      MintLayout.encode(MintLayout.decode(raw), encodedMint);
      expect(encodedMint.equals(raw)).to.eq(true);
      expect(MintLayout.decode(encodedMint).supply).to.equal(value);
    });
  }

  it("reads the same bytes from a Buffer view with a non-zero byteOffset", () => {
    const pool = Buffer.alloc(1024);
    const data = rawTokenAccount(key(), key(), U64_MAX - BigInt(12345));
    data.copy(pool, 77);
    const slice = pool.subarray(77, 77 + ACCOUNT_SIZE);
    expect(slice.byteOffset).to.not.equal(0);
    expect(AccountLayout.decode(slice).amount).to.equal(
      U64_MAX - BigInt(12345),
    );
  });

  it("refuses to truncate a value that does not fit in 64 bits", () => {
    const base = {
      mint: key(),
      owner: key(),
      delegateOption: 0 as const,
      delegate: PublicKey.default,
      state: AccountState.Initialized,
      isNativeOption: 0 as const,
      isNative: BigInt(0),
      delegatedAmount: BigInt(0),
      closeAuthorityOption: 0 as const,
      closeAuthority: PublicKey.default,
    };
    for (const amount of [U64_MAX + BigInt(1), BigInt(-1)]) {
      expect(() =>
        AccountLayout.encode({ ...base, amount }, Buffer.alloc(ACCOUNT_SIZE)),
      ).to.throw(RangeError);
    }
  });
});

describe("unpackAccount and unpackMint", () => {
  it("returns the exact u64 amount and supply for a legacy token account and mint", () => {
    const mint = key();
    const account = unpackAccount(
      key(),
      info(rawTokenAccount(mint, key(), U64_MAX), TOKEN_PROGRAM_ID),
      TOKEN_PROGRAM_ID,
    );
    expect(account.amount).to.equal(U64_MAX);
    expect(account.isInitialized).to.eq(true);
    expect(account.delegate).to.eq(null);
    expect(account.tlvData.length).to.equal(0);

    const decodedMint = unpackMint(
      mint,
      info(rawMint(BigInt("9007199254740993"), 6), TOKEN_PROGRAM_ID),
    );
    expect(decodedMint.supply).to.equal(BigInt("9007199254740993"));
    expect(decodedMint.decimals).to.equal(6);
    expect(decodedMint.freezeAuthority).to.eq(null);
  });

  it("reads Token-2022 accounts and mints that carry extension bytes", () => {
    const tlv = Buffer.from([7, 0, 3, 0, 1, 2, 3]);
    const account = Buffer.concat([
      rawTokenAccount(key(), key(), BigInt("9223372036854775808")),
      Buffer.from([2]),
      tlv,
    ]);
    const decoded = unpackAccount(
      key(),
      info(account, TOKEN_2022_PROGRAM_ID),
      TOKEN_2022_PROGRAM_ID,
    );
    expect(decoded.amount).to.equal(BigInt("9223372036854775808"));
    expect(decoded.tlvData.equals(tlv)).to.eq(true);

    const mintBytes = Buffer.alloc(ACCOUNT_SIZE + 1 + tlv.length);
    rawMint(U64_MAX, 9).copy(mintBytes);
    mintBytes[ACCOUNT_SIZE] = 1;
    tlv.copy(mintBytes, ACCOUNT_SIZE + 1);
    const decodedMint = unpackMint(
      key(),
      info(mintBytes, TOKEN_2022_PROGRAM_ID),
      TOKEN_2022_PROGRAM_ID,
    );
    expect(decodedMint.supply).to.equal(U64_MAX);
    expect(decodedMint.tlvData.equals(tlv)).to.eq(true);
  });

  it("rejects missing, foreign-owned, short, mistyped and multisig-sized data", () => {
    const good = rawTokenAccount(key(), key(), BigInt(1));
    const address = key();
    expect(() => unpackAccount(address, null)).to.throw(
      TokenAccountNotFoundError,
    );
    expect(() =>
      unpackAccount(address, info(good, TOKEN_2022_PROGRAM_ID)),
    ).to.throw(TokenInvalidAccountOwnerError);
    expect(() =>
      unpackAccount(address, info(good.subarray(0, 100), TOKEN_PROGRAM_ID)),
    ).to.throw(TokenInvalidAccountSizeError);
    expect(() =>
      unpackAccount(address, info(Buffer.alloc(355), TOKEN_PROGRAM_ID)),
    ).to.throw(TokenInvalidAccountSizeError);
    const wrongType = Buffer.concat([good, Buffer.from([1, 0])]);
    expect(() =>
      unpackAccount(address, info(wrongType, TOKEN_PROGRAM_ID)),
    ).to.throw(TokenInvalidAccountError);

    expect(() => unpackMint(address, null)).to.throw(TokenAccountNotFoundError);
    expect(() =>
      unpackMint(address, info(rawMint(BigInt(1), 6), TOKEN_2022_PROGRAM_ID)),
    ).to.throw(TokenInvalidAccountOwnerError);
    expect(() =>
      unpackMint(address, info(Buffer.alloc(50), TOKEN_PROGRAM_ID)),
    ).to.throw(TokenInvalidAccountSizeError);
    expect(() =>
      unpackMint(address, info(Buffer.alloc(100), TOKEN_PROGRAM_ID)),
    ).to.throw(TokenInvalidAccountSizeError);
    const notAMint = Buffer.alloc(170);
    notAMint[ACCOUNT_SIZE] = 2;
    expect(() =>
      unpackMint(address, info(notAMint, TOKEN_PROGRAM_ID)),
    ).to.throw(TokenInvalidMintError);
  });
});

describe("OnlinePumpAmmSdk reads u64 balances through the token decoders", () => {
  const creator = key();
  const vaultAuthority = coinCreatorVaultAuthorityPda(creator);
  const vault = coinCreatorVaultAtaPda(
    vaultAuthority,
    NATIVE_MINT,
    TOKEN_PROGRAM_ID,
  );

  for (const amount of [
    BigInt("5000000000"),
    BigInt("9007199254740993"),
    U64_MAX,
  ]) {
    it(`getCoinCreatorVaultBalance returns ${amount} exactly`, async () => {
      const accounts = new Map([
        [
          vault.toBase58(),
          info(
            rawTokenAccount(NATIVE_MINT, vaultAuthority, amount),
            TOKEN_PROGRAM_ID,
          ),
        ],
      ]);
      const sdk = new OnlinePumpAmmSdk(stubConnection(accounts));
      const balance = await sdk.getCoinCreatorVaultBalance(creator);
      expect(balance.toString()).to.equal(amount.toString());
    });
  }
});

describe("SPL Token address and instruction builders", () => {
  it("pins the program ids and the wrapped SOL mints", () => {
    expect(TOKEN_PROGRAM_ID.toBase58()).to.equal(
      "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    );
    expect(TOKEN_2022_PROGRAM_ID.toBase58()).to.equal(
      "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
    );
    expect(ASSOCIATED_TOKEN_PROGRAM_ID.toBase58()).to.equal(
      "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
    );
    expect(NATIVE_MINT.toBase58()).to.equal(
      "So11111111111111111111111111111111111111112",
    );
  });

  it("derives the associated token address from owner, token program and mint", () => {
    const owner = key();
    const mint = key();
    for (const program of [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID]) {
      const [expected] = PublicKey.findProgramAddressSync(
        [owner.toBuffer(), program.toBuffer(), mint.toBuffer()],
        ASSOCIATED_TOKEN_PROGRAM_ID,
      );
      expect(
        getAssociatedTokenAddressSync(mint, owner, false, program).equals(
          expected,
        ),
      ).to.eq(true);
    }
    // Default token program is the legacy one.
    expect(
      getAssociatedTokenAddressSync(mint, owner).equals(
        getAssociatedTokenAddressSync(mint, owner, false, TOKEN_PROGRAM_ID),
      ),
    ).to.eq(true);
  });

  it("refuses a PDA owner unless it is explicitly allowed", () => {
    const [pda] = PublicKey.findProgramAddressSync(
      [Buffer.from("owner")],
      TOKEN_PROGRAM_ID,
    );
    expect(() => getAssociatedTokenAddressSync(NATIVE_MINT, pda)).to.throw(
      TokenOwnerOffCurveError,
    );
    expect(
      getAssociatedTokenAddressSync(NATIVE_MINT, pda, true).toBase58(),
    ).to.have.length.greaterThan(30);
  });

  it("builds the idempotent ATA create, close account and sync native instructions", () => {
    const payer = key();
    const owner = key();
    const mint = key();
    const ata = getAssociatedTokenAddressSync(
      mint,
      owner,
      false,
      TOKEN_2022_PROGRAM_ID,
    );

    const create = createAssociatedTokenAccountIdempotentInstruction(
      payer,
      ata,
      owner,
      mint,
      TOKEN_2022_PROGRAM_ID,
    );
    expect(create.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)).to.eq(true);
    expect([...create.data]).to.deep.equal([1]);
    expect(
      create.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]),
    ).to.deep.equal([
      [payer.toBase58(), true, true],
      [ata.toBase58(), false, true],
      [owner.toBase58(), false, false],
      [mint.toBase58(), false, false],
      ["11111111111111111111111111111111", false, false],
      [TOKEN_2022_PROGRAM_ID.toBase58(), false, false],
    ]);

    const destination = key();
    const close = createCloseAccountInstruction(ata, destination, owner);
    expect(close.programId.equals(TOKEN_PROGRAM_ID)).to.eq(true);
    expect([...close.data]).to.deep.equal([9]);
    expect(
      close.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]),
    ).to.deep.equal([
      [ata.toBase58(), false, true],
      [destination.toBase58(), false, true],
      [owner.toBase58(), true, false],
    ]);

    const sync = createSyncNativeInstruction(ata);
    expect(sync.programId.equals(TOKEN_PROGRAM_ID)).to.eq(true);
    expect([...sync.data]).to.deep.equal([17]);
    expect(
      sync.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]),
    ).to.deep.equal([[ata.toBase58(), false, true]]);
  });
});

describe("dependency hygiene", () => {
  // bigint-buffer has an unpatched buffer overflow (GHSA-3gc7-fjrx-p6mg) and arrives only through
  // @solana/spl-token -> @solana/buffer-layout-utils. Consumers cannot override it for us, so
  // the SDK must not depend on that chain, and `npm audit` must stay clean.
  it("does not depend on @solana/spl-token or pull bigint-buffer into the lockfile", () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(ROOT, "package.json"), "utf8"),
    );
    const declared = {
      ...pkg.dependencies,
      ...pkg.devDependencies,
      ...pkg.peerDependencies,
      ...pkg.optionalDependencies,
    };
    expect(declared).to.not.have.property("@solana/spl-token");
    expect(declared).to.not.have.property("@solana/buffer-layout-utils");

    const lock = JSON.parse(
      fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8"),
    );
    const installed = Object.keys(lock.packages);
    expect(installed).to.not.include("node_modules/bigint-buffer");
    expect(installed).to.not.include("node_modules/@solana/spl-token");
    expect(installed).to.not.include(
      "node_modules/@solana/buffer-layout-utils",
    );
  });

  it("never imports @solana/spl-token from source", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (
          full.endsWith(".ts") &&
          !full.endsWith("token.spec.ts") &&
          /from ["']@solana\/spl-token["']/.test(fs.readFileSync(full, "utf8"))
        ) {
          offenders.push(path.relative(ROOT, full));
        }
      }
    };
    walk(path.join(ROOT, "src"));
    expect(offenders).to.deep.equal([]);
  });
});
