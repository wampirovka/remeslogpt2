import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function storageRoot() {
  const configured = process.env.FILE_STORAGE_ROOT;
  if (!configured) throw new Error("FILE_STORAGE_ROOT není nastaven.");
  if (!path.isAbsolute(configured)) throw new Error("FILE_STORAGE_ROOT musí být absolutní cesta.");

  const root = path.resolve(configured);
  const publicRoot = path.resolve(process.cwd(), "public");
  if (root === publicRoot || root.startsWith(publicRoot + path.sep)) {
    throw new Error("Privátní úložiště nesmí být uvnitř veřejné složky public.");
  }
  return root;
}

function objectPath(companyId: string, fileId: string) {
  if (!UUID.test(companyId) || !UUID.test(fileId)) throw new Error("Neplatný identifikátor souboru.");
  const root = storageRoot();
  const result = path.resolve(root, companyId, fileId);
  if (!result.startsWith(root + path.sep)) throw new Error("Neplatný klíč úložiště.");
  return result;
}

async function ensurePrivateDirectory(directory: string) {
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await fs.lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error("Cílová složka úložiště není bezpečný adresář.");
  }
}

export function localStorageKey(companyId: string, fileId: string) {
  objectPath(companyId, fileId);
  return companyId + "/" + fileId;
}

function pathFromStorageKey(key: string) {
  const parts = key.split("/");
  if (parts.length !== 2) throw new Error("Neplatný klíč úložiště.");
  const result = objectPath(parts[0], parts[1]);
  return result;
}

/** Creates an immutable object. Existing keys are never overwritten. */
export async function writeLocalObject(key: string, data: Uint8Array) {
  const target = pathFromStorageKey(key);
  await ensurePrivateDirectory(path.dirname(target));
  await fs.writeFile(target, data, { flag: "wx", mode: 0o600 });
}

export function openLocalObject(key: string) {
  return createReadStream(pathFromStorageKey(key));
}

export async function localObjectExists(key: string) {
  try {
    const info = await fs.lstat(pathFromStorageKey(key));
    return info.isFile() && !info.isSymbolicLink();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** Idempotent removal; callers must verify DB references before invoking it. */
export async function deleteLocalObject(key: string) {
  try {
    await fs.unlink(pathFromStorageKey(key));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export async function readLocalObject(key: string) {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const stream = openLocalObject(key);
    stream.on("data", (chunk: Buffer | string) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    stream.on("error", reject);
    stream.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

export function localObjectStream(key: string): Readable {
  return openLocalObject(key);
}
