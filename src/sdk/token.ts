/**
 * The slice of the SPL Token and Associated Token Account programs this SDK speaks: program
 * ids, the legacy and Token-2022 wrapped SOL mints, ATA derivation, the three token
 * instructions the swap flows emit, and the mint and token account decoders.
 *
 * It replaces a runtime dependency on `@solana/spl-token`. That package reads every u64 field
 * through `@solana/buffer-layout-utils`, which calls `bigint-buffer`, whose `toBigIntLE` has an
 * unpatched buffer overflow (GHSA-3gc7-fjrx-p6mg) and no fixed release. A package manager
 * override cannot help the SDK's consumers, so the fix is to not load that code: u64 fields here
 * are read and written with `DataView`, and the byte layouts match the on-chain programs.
 */
import { Layout, struct, u32, u8 } from "@solana/buffer-layout";
import {
  AccountInfo,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
} from "@solana/web3.js";

/** Address of the SPL Token program. */
export const TOKEN_PROGRAM_ID = new PublicKey(
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
);

/** Address of the SPL Token 2022 program. */
export const TOKEN_2022_PROGRAM_ID = new PublicKey(
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
);

/** Address of the SPL Associated Token Account program. */
export const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey(
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
);

/** Wrapped native SOL mint of the SPL Token program. */
export const NATIVE_MINT = new PublicKey(
  "So11111111111111111111111111111111111111112",
);

/** Wrapped native SOL mint of the SPL Token 2022 program. */
export const NATIVE_MINT_2022 = new PublicKey(
  "9pan9bMn5HatX4EJdBwg9VgCa7Uz5HL8N1m5D3NdXejP",
);

const U64_MAX = (BigInt(1) << BigInt(64)) - BigInt(1);

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Little-endian unsigned 64-bit integer decoded to a `bigint`. */
class U64Layout extends Layout<bigint> {
  constructor(property: string) {
    super(8, property);
  }

  decode(b: Uint8Array, offset = 0): bigint {
    return view(b).getBigUint64(offset, true);
  }

  encode(src: bigint, b: Uint8Array, offset = 0): number {
    if (src < BigInt(0) || src > U64_MAX) {
      throw new RangeError(`u64 out of range: ${src}`);
    }
    view(b).setBigUint64(offset, src, true);
    return this.span;
  }
}

/** A 32-byte public key. */
class PublicKeyLayout extends Layout<PublicKey> {
  constructor(property: string) {
    super(32, property);
  }

  decode(b: Uint8Array, offset = 0): PublicKey {
    return new PublicKey(b.slice(offset, offset + 32));
  }

  encode(src: PublicKey, b: Uint8Array, offset = 0): number {
    b.set(src.toBytes(), offset);
    return this.span;
  }
}

/** A single byte that is `true` unless zero. */
class BoolLayout extends Layout<boolean> {
  constructor(property: string) {
    super(1, property);
  }

  decode(b: Uint8Array, offset = 0): boolean {
    return b[offset] !== 0;
  }

  encode(src: boolean, b: Uint8Array, offset = 0): number {
    b[offset] = src ? 1 : 0;
    return this.span;
  }
}

const u64 = (property: string) => new U64Layout(property);
const publicKey = (property: string) => new PublicKeyLayout(property);
const bool = (property: string) => new BoolLayout(property);

export enum AccountState {
  Uninitialized = 0,
  Initialized = 1,
  Frozen = 2,
}

/** Token account as stored by the program. */
export interface RawAccount {
  mint: PublicKey;
  owner: PublicKey;
  amount: bigint;
  delegateOption: 1 | 0;
  delegate: PublicKey;
  state: AccountState;
  isNativeOption: 1 | 0;
  isNative: bigint;
  delegatedAmount: bigint;
  closeAuthorityOption: 1 | 0;
  closeAuthority: PublicKey;
}

/** Mint as stored by the program. */
export interface RawMint {
  mintAuthorityOption: 1 | 0;
  mintAuthority: PublicKey;
  supply: bigint;
  decimals: number;
  isInitialized: boolean;
  freezeAuthorityOption: 1 | 0;
  freezeAuthority: PublicKey;
}

/** Buffer layout for de/serializing a token account. */
export const AccountLayout = struct<RawAccount>([
  publicKey("mint"),
  publicKey("owner"),
  u64("amount"),
  u32("delegateOption"),
  publicKey("delegate"),
  u8("state"),
  u32("isNativeOption"),
  u64("isNative"),
  u64("delegatedAmount"),
  u32("closeAuthorityOption"),
  publicKey("closeAuthority"),
]);

/** Buffer layout for de/serializing a mint. */
export const MintLayout = struct<RawMint>([
  u32("mintAuthorityOption"),
  publicKey("mintAuthority"),
  u64("supply"),
  u8("decimals"),
  bool("isInitialized"),
  u32("freezeAuthorityOption"),
  publicKey("freezeAuthority"),
]);

/** Byte length of a token account. */
export const ACCOUNT_SIZE = AccountLayout.span;

/** Byte length of a mint. */
export const MINT_SIZE = MintLayout.span;

/** Byte length of a multisig account, which shares the 165 to 355 byte range with extended accounts. */
const MULTISIG_SIZE = 355;

/** Token-2022 accounts carry one account type byte after the base account bytes. */
const ACCOUNT_TYPE_SIZE = 1;

enum AccountType {
  Uninitialized = 0,
  Mint = 1,
  Account = 2,
}

/** Base class for token decoding errors. */
export abstract class TokenError extends Error {}

/** Thrown if an account is not found at the expected address. */
export class TokenAccountNotFoundError extends TokenError {
  name = "TokenAccountNotFoundError";
}

/** Thrown if a program state account is not a valid token account. */
export class TokenInvalidAccountError extends TokenError {
  name = "TokenInvalidAccountError";
}

/** Thrown if a program state account is not owned by the expected token program. */
export class TokenInvalidAccountOwnerError extends TokenError {
  name = "TokenInvalidAccountOwnerError";
}

/** Thrown if the byte length of a program state account does not match the expected size. */
export class TokenInvalidAccountSizeError extends TokenError {
  name = "TokenInvalidAccountSizeError";
}

/** Thrown if a mint account is not a valid mint. */
export class TokenInvalidMintError extends TokenError {
  name = "TokenInvalidMintError";
}

/** Thrown if the owner of a token account is a PDA (off the ed25519 curve). */
export class TokenOwnerOffCurveError extends TokenError {
  name = "TokenOwnerOffCurveError";
}

/** Information about a token account. */
export interface Account {
  address: PublicKey;
  mint: PublicKey;
  owner: PublicKey;
  amount: bigint;
  delegate: PublicKey | null;
  delegatedAmount: bigint;
  isInitialized: boolean;
  isFrozen: boolean;
  isNative: boolean;
  rentExemptReserve: bigint | null;
  closeAuthority: PublicKey | null;
  tlvData: Buffer;
}

/** Information about a mint. */
export interface Mint {
  address: PublicKey;
  mintAuthority: PublicKey | null;
  supply: bigint;
  decimals: number;
  isInitialized: boolean;
  freezeAuthority: PublicKey | null;
  tlvData: Buffer;
}

/**
 * Decode a token account. Token-2022 accounts with extensions (more than 165 bytes, with an
 * account type byte after the base layout) are accepted and their extension bytes returned as
 * `tlvData`.
 */
export function unpackAccount(
  address: PublicKey,
  info: AccountInfo<Buffer> | null,
  programId: PublicKey = TOKEN_PROGRAM_ID,
): Account {
  if (!info) throw new TokenAccountNotFoundError();
  if (!info.owner.equals(programId)) throw new TokenInvalidAccountOwnerError();
  if (info.data.length < ACCOUNT_SIZE) throw new TokenInvalidAccountSizeError();

  const rawAccount = AccountLayout.decode(info.data.slice(0, ACCOUNT_SIZE));
  let tlvData = Buffer.alloc(0);
  if (info.data.length > ACCOUNT_SIZE) {
    if (info.data.length === MULTISIG_SIZE) {
      throw new TokenInvalidAccountSizeError();
    }
    if (info.data[ACCOUNT_SIZE] !== AccountType.Account) {
      throw new TokenInvalidAccountError();
    }
    tlvData = info.data.slice(ACCOUNT_SIZE + ACCOUNT_TYPE_SIZE);
  }

  return {
    address,
    mint: rawAccount.mint,
    owner: rawAccount.owner,
    amount: rawAccount.amount,
    delegate: rawAccount.delegateOption ? rawAccount.delegate : null,
    delegatedAmount: rawAccount.delegatedAmount,
    isInitialized: rawAccount.state !== AccountState.Uninitialized,
    isFrozen: rawAccount.state === AccountState.Frozen,
    isNative: !!rawAccount.isNativeOption,
    rentExemptReserve: rawAccount.isNativeOption ? rawAccount.isNative : null,
    closeAuthority: rawAccount.closeAuthorityOption
      ? rawAccount.closeAuthority
      : null,
    tlvData,
  };
}

/**
 * Decode a mint. Token-2022 mints with extensions (more than 82 bytes, padded to the account
 * size, with an account type byte after the padding) are accepted and their extension bytes
 * returned as `tlvData`.
 */
export function unpackMint(
  address: PublicKey,
  info: AccountInfo<Buffer> | null,
  programId: PublicKey = TOKEN_PROGRAM_ID,
): Mint {
  if (!info) throw new TokenAccountNotFoundError();
  if (!info.owner.equals(programId)) throw new TokenInvalidAccountOwnerError();
  if (info.data.length < MINT_SIZE) throw new TokenInvalidAccountSizeError();

  const rawMint = MintLayout.decode(info.data.slice(0, MINT_SIZE));
  let tlvData = Buffer.alloc(0);
  if (info.data.length > MINT_SIZE) {
    if (info.data.length <= ACCOUNT_SIZE) {
      throw new TokenInvalidAccountSizeError();
    }
    if (info.data.length === MULTISIG_SIZE) {
      throw new TokenInvalidAccountSizeError();
    }
    if (info.data[ACCOUNT_SIZE] !== AccountType.Mint) {
      throw new TokenInvalidMintError();
    }
    tlvData = info.data.slice(ACCOUNT_SIZE + ACCOUNT_TYPE_SIZE);
  }

  return {
    address,
    mintAuthority: rawMint.mintAuthorityOption ? rawMint.mintAuthority : null,
    supply: rawMint.supply,
    decimals: rawMint.decimals,
    isInitialized: rawMint.isInitialized,
    freezeAuthority: rawMint.freezeAuthorityOption
      ? rawMint.freezeAuthority
      : null,
    tlvData,
  };
}

/**
 * Address of the associated token account of `owner` for `mint`. A PDA owner is rejected unless
 * `allowOwnerOffCurve` is set.
 */
export function getAssociatedTokenAddressSync(
  mint: PublicKey,
  owner: PublicKey,
  allowOwnerOffCurve = false,
  programId: PublicKey = TOKEN_PROGRAM_ID,
  associatedTokenProgramId: PublicKey = ASSOCIATED_TOKEN_PROGRAM_ID,
): PublicKey {
  if (!allowOwnerOffCurve && !PublicKey.isOnCurve(owner.toBuffer())) {
    throw new TokenOwnerOffCurveError();
  }
  const [address] = PublicKey.findProgramAddressSync(
    [owner.toBuffer(), programId.toBuffer(), mint.toBuffer()],
    associatedTokenProgramId,
  );
  return address;
}

/** Create `associatedToken` for `owner` and `mint`, doing nothing if it already exists. */
export function createAssociatedTokenAccountIdempotentInstruction(
  payer: PublicKey,
  associatedToken: PublicKey,
  owner: PublicKey,
  mint: PublicKey,
  programId: PublicKey = TOKEN_PROGRAM_ID,
  associatedTokenProgramId: PublicKey = ASSOCIATED_TOKEN_PROGRAM_ID,
): TransactionInstruction {
  return new TransactionInstruction({
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: associatedToken, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: programId, isSigner: false, isWritable: false },
    ],
    programId: associatedTokenProgramId,
    data: Buffer.from([1]),
  });
}

const CLOSE_ACCOUNT_INSTRUCTION = 9;
const SYNC_NATIVE_INSTRUCTION = 17;

/** Close `account`, sending its lamports to `destination`; `authority` signs. */
export function createCloseAccountInstruction(
  account: PublicKey,
  destination: PublicKey,
  authority: PublicKey,
  programId: PublicKey = TOKEN_PROGRAM_ID,
): TransactionInstruction {
  return new TransactionInstruction({
    keys: [
      { pubkey: account, isSigner: false, isWritable: true },
      { pubkey: destination, isSigner: false, isWritable: true },
      { pubkey: authority, isSigner: true, isWritable: false },
    ],
    programId,
    data: Buffer.from([CLOSE_ACCOUNT_INSTRUCTION]),
  });
}

/** Update the token balance of a wrapped SOL account to match its lamports. */
export function createSyncNativeInstruction(
  account: PublicKey,
  programId: PublicKey = TOKEN_PROGRAM_ID,
): TransactionInstruction {
  return new TransactionInstruction({
    keys: [{ pubkey: account, isSigner: false, isWritable: true }],
    programId,
    data: Buffer.from([SYNC_NATIVE_INSTRUCTION]),
  });
}
