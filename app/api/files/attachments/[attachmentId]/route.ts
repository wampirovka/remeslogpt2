import { Readable } from "node:stream";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "../../../../../lib/auth";
import { db, withContext } from "../../../../../lib/db";
import { requireMembership } from "../../../../../lib/session";
import { getPortalAttachment } from "../../../../../lib/portal-attachment";
import { openLocalObject } from "../../../../../lib/storage/local-filesystem";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ attachmentId: string }> },
) {
  const { attachmentId } = await params;
  if (!UUID.test(attachmentId)) return new NextResponse("Nenalezeno.", { status: 404 });

  let file: {storage_key:string;mime_type:string;size_bytes:bigint;original_filename:string|null} | null = null;
  const session = await auth.api.getSession({ headers: await headers() });
  if (session?.user?.id && session.user.emailVerified) {
    const portalFile = await getPortalAttachment(session.user.id, attachmentId);
    if (portalFile) {
      file = {
        storage_key: portalFile.storage_key,
        mime_type: portalFile.mime_type,
        size_bytes: BigInt(portalFile.size_bytes),
        original_filename: portalFile.original_filename,
      };
    }
  }

  if (!file) {
    const context = await requireMembership();
    const canViewAll = context.permissions.has("*") || context.permissions.has("jobs.view_all");
    const attachment = await withContext(context.user.id, context.membership.company_id, (tx) =>
      tx.fileAttachment.findFirst({
        where: {
          id: attachmentId,
          company_id: context.membership.company_id,
          diary_entry: {
            voided_at: null,
            job: {
              archived_at: null,
              ...(canViewAll ? {} : { jobAssignments: { some: { membership_id: context.membership.id, valid_to: null } } }),
            },
          },
          file: { status: "ready", storage_provider: "local" },
        },
        include: { file: true },
      }),
    );
    if (attachment) file = attachment.file;
  }

  if (!file || !ALLOWED_MIME.has(file.mime_type)) {
    return new NextResponse("Soubor nebyl nalezen nebo k němu nemáte přístup.", { status: 404 });
  }

  try {
    const stream = await openLocalObject(file.storage_key);
    const filename = (file.original_filename ?? "soubor").replace(/[\\r\\n"]/g, "_");
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      headers: {
        "Content-Type": file.mime_type,
        "Content-Length": file.size_bytes.toString(),
        "Content-Disposition": "attachment; filename=\"soubor\"; filename*=UTF-8" + String.fromCharCode(39,39) + encodeURIComponent(filename),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store, max-age=0",
        "Pragma": "no-cache",
      },
    });
  } catch {
    return new NextResponse("Soubor není dostupný.", { status: 404 });
  }
}
