import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { withContext } from "../../../../../lib/db";
import { requireMembership } from "../../../../../lib/session";
import { openLocalObject } from "../../../../../lib/storage/local-filesystem";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ attachmentId: string }> },
) {
  const context = await requireMembership();
  const { attachmentId } = await params;
  if (!UUID.test(attachmentId)) return new NextResponse("Nenalezeno.", { status: 404 });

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

  if (!attachment || !ALLOWED_MIME.has(attachment.file.mime_type)) {
    return new NextResponse("Soubor nebyl nalezen nebo k němu nemáte přístup.", { status: 404 });
  }

  try {
    const stream = await openLocalObject(attachment.file.storage_key);
    const filename = (attachment.file.original_filename ?? "soubor").replace(/[\r\n"]/g, "_");
    const body = Readable.toWeb(stream) as ReadableStream;
    return new Response(body, {
      headers: {
        "Content-Type": attachment.file.mime_type,
        "Content-Length": attachment.file.size_bytes.toString(),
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
