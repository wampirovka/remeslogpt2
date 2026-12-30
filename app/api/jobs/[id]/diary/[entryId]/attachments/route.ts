import { createHash, randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { withContext } from "../../../../../../../lib/db";
import { requirePermission } from "../../../../../../../lib/session";
import { recordAuditEvent } from "../../../../../../../lib/audit";
import { localStorageKey, writeLocalObject, deleteLocalObject } from "../../../../../../../lib/storage/local-filesystem";

export const runtime = "nodejs";

const MAX_BYTES = 20 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function detectMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  if (bytes.length >= 5 && String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-") return "application/pdf";
  return null;
}

function safeFilename(value: string) {
  const cleaned = value.normalize("NFKC").replace(/[\\/\u0000-\u001f\u007f]/g, "_").replace(/^\.+/, "").trim().slice(0, 255);
  return cleaned || "soubor";
}

function extensionMatches(name: string, mime: string) {
  const ext = name.toLowerCase().split(".").pop();
  const allowed: Record<string, string[]> = {
    "image/jpeg": ["jpg", "jpeg"],
    "image/png": ["png"],
    "image/webp": ["webp"],
    "application/pdf": ["pdf"],
  };
  return allowed[mime]?.includes(ext ?? "") ?? false;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; entryId: string }> },
) {
  const context = await requirePermission("jobs.diary.create");
  const { id: jobId, entryId } = await params;
  if (!UUID.test(jobId) || !UUID.test(entryId)) return new NextResponse("Neplatný identifikátor.", { status: 400 });

  const contentLengthHeader = request.headers.get("content-length");
  const declaredLength = contentLengthHeader ? Number(contentLengthHeader) : 0;
  if (!Number.isSafeInteger(declaredLength) || declaredLength < 1) return new NextResponse("Požadavek musí obsahovat platnou velikost.", { status: 411 });
  if (declaredLength > MAX_BYTES + 256 * 1024) return new NextResponse("Soubor překračuje limit 20 MiB.", { status: 413 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return new NextResponse("Upload se nepodařilo načíst.", { status: 400 });
  }
  const candidate = form.get("file");
  if (!(candidate instanceof File) || candidate.size < 1 || candidate.size > MAX_BYTES) {
    return new NextResponse("Soubor musí mít velikost 1 B až 20 MiB.", { status: 400 });
  }

  const filename = safeFilename(candidate.name);
  const bytes = new Uint8Array(await candidate.arrayBuffer());
  const mime = detectMime(bytes);
  if (!mime || (candidate.type && mime !== candidate.type) || !extensionMatches(filename, mime)) {
    return new NextResponse("Povolené jsou pouze platné soubory JPG, PNG, WebP a PDF.", { status: 415 });
  }

  const fileId = randomUUID();
  const companyId = context.membership.company_id;
  const key = localStorageKey(companyId, fileId);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  let stored = false;

  try {
    await withContext(context.user.id, companyId, async (tx) => {
      const canViewAll = context.permissions.has("*") || context.permissions.has("jobs.view_all");
      const entry = await tx.diaryEntry.findFirst({
        where: {
          id: entryId,
          company_id: companyId,
          job_id: jobId,
          voided_at: null,
          job: {
            archived_at: null,
            ...(canViewAll ? {} : { jobAssignments: { some: { membership_id: context.membership.id, valid_to: null } } }),
          },
        },
        select: { id: true },
      });
      if (!entry) throw new Error("TARGET_NOT_FOUND");

      await writeLocalObject(key, bytes);
      stored = true;
      await tx.file.create({
        data: {
          id: fileId,
          company_id: companyId,
          storage_key: key,
          storage_provider: "local",
          original_filename: filename,
          mime_type: mime,
          size_bytes: BigInt(bytes.byteLength),
          sha256,
          status: "ready",
          uploaded_at: new Date(),
          verified_at: new Date(),
          uploaded_by: context.membership.id,
        },
      });
      const attachment = await tx.fileAttachment.create({
        data: {
          company_id: companyId,
          file_id: fileId,
          diary_entry_id: entryId,
          created_by: context.membership.id,
        },
        select: { id: true },
      });
      await recordAuditEvent(tx, {
        companyId,
        userId: context.user.id,
        action: "job.diary_file_attached",
        entity: "file_attachment",
        entityId: attachment.id,
        data: { jobId, entryId, fileId, mimeType: mime, sizeBytes: bytes.byteLength, sha256 },
      });
    });
  } catch (error) {
    if (stored) await deleteLocalObject(key).catch(() => undefined);
    if (error instanceof Error && error.message === "TARGET_NOT_FOUND") {
      return new NextResponse("Zápis neexistuje nebo k němu nemáte přístup.", { status: 404 });
    }
    return new NextResponse("Soubor se nepodařilo bezpečně uložit.", { status: 500 });
  }

  return NextResponse.redirect(new URL(`/jobs/${jobId}?diary=file-added`, request.url), 303);
}
