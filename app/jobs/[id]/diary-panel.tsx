import Link from "next/link";
import { withContext } from "../../../lib/db";
import { createDiaryEntry, reviseDiaryEntry, removeDiaryAttachment, updateDiaryAttachment, updateDiaryEntryVisibility } from "../diary-actions";

export default async function DiaryPanel({
  jobId,
  userId,
  companyId,
  canCreate,
  canEdit,
}: {
  jobId: string;
  userId: string;
  companyId: string;
  canCreate: boolean;
  canEdit: boolean;
}) {
  const entries = await withContext(userId, companyId, (tx) =>
    tx.diaryEntry.findMany({
      where: { company_id: companyId, job_id: jobId, voided_at: null },
      orderBy: [{ occurred_at: "desc" }, { received_at: "desc" }],
      include: {
        author: { include: { user: true } },
        diaryEntryRevisions: {
          orderBy: { revision: "desc" },
          include: { editor: { include: { user: true } } },
        },
        fileAttachments: {
          where: { file: { status: "ready" } },
          orderBy: [{ sort_order: "asc" }, { created_at: "asc" }],
          include: { file: true },
        },
      },
    }),
  );

  return (
    <section style={{ border: "1px solid #bbb", borderRadius: 12, padding: 16, marginBottom: 20 }}>
      <h2>Stavební deník</h2>
      {canCreate && (
        <form action={createDiaryEntry} style={{ display: "grid", gap: 10, marginBottom: 20 }}>
          <input type="hidden" name="job_id" value={jobId} />
          <label>
            Datum a čas zápisu
            <input name="occurred_at" type="datetime-local" style={{ display: "block", padding: 9, width: "100%", maxWidth: 320 }} />
          </label>
          <label>
            Průběh prací, počasí, překážky a další poznámky
            <textarea name="text" required minLength={1} maxLength={10000} rows={5} style={{ display: "block", padding: 10, width: "100%", boxSizing: "border-box" }} />
          </label>
          <button type="submit" style={{ padding: 10, justifySelf: "start" }}>Přidat zápis do deníku</button>
        </form>
      )}
      {entries.length === 0 ? <p>Deník zatím neobsahuje žádné zápisy.</p> : (
        <ol style={{ paddingLeft: 22 }}>
          {entries.map((entry) => {
            const latest = entry.diaryEntryRevisions[0];
            return (
              <li key={entry.id} style={{ marginBottom: 22 }}>
                <p><strong>{entry.occurred_at.toLocaleString("cs-CZ")}</strong> · {entry.author.user.name}</p>
                <p style={{ whiteSpace: "pre-wrap" }}>{latest?.text ?? "Text zápisu není dostupný."}</p>
                <small>Aktuální revize {latest?.revision ?? "?"}{latest ? " · upravil/a " + latest.editor.user.name + " · " + latest.edited_at.toLocaleString("cs-CZ") : ""}</small>
                {canEdit && (
                  <form action={updateDiaryEntryVisibility} style={{ marginTop: 8 }}>
                    <input type="hidden" name="job_id" value={jobId} />
                    <input type="hidden" name="entry_id" value={entry.id} />
                    <label>
                      <input type="checkbox" name="customer_visible" defaultChecked={entry.customer_visible} />
                      Zveřejnit tento zápis zákazníkovi v portálu
                    </label>
                    <button type="submit" style={{ marginLeft: 8 }}>Uložit viditelnost</button>
                  </form>
                )}
                {entry.customer_visible && <small> · Zápis je zveřejněn zákazníkovi</small>}
                {entry.fileAttachments.length > 0 && (
                  <div style={{ marginTop: 10 }}>
                    <strong>Přílohy</strong>
                    <ul>
                      {entry.fileAttachments.map((attachment) => (
                        <li key={attachment.id}>
                          {attachment.file.mime_type.startsWith("image/") && (
                            <a href={`/api/files/attachments/${attachment.id}/preview`} target="_blank" rel="noreferrer">
                              <img
                                src={`/api/files/attachments/${attachment.id}/preview`}
                                alt={attachment.caption ?? attachment.file.original_filename ?? "Fotografie ze zakázky"}
                                loading="lazy"
                                style={{ display: "block", maxWidth: 240, maxHeight: 180, objectFit: "contain", borderRadius: 6, margin: "8px 0" }}
                              />
                            </a>
                          )}
                          <Link href={`/api/files/attachments/${attachment.id}`} target="_blank">{attachment.file.original_filename ?? "Soubor"}</Link>
                          {" · "}{Number(attachment.file.size_bytes) < 1024 * 1024
                            ? `${Math.ceil(Number(attachment.file.size_bytes) / 1024)} kB`
                            : `${(Number(attachment.file.size_bytes) / (1024 * 1024)).toFixed(1)} MB`}
                          {attachment.caption && <p style={{ margin: "4px 0" }}>{attachment.caption}</p>}
                          {attachment.customer_visible && <small> · Viditelné zákazníkovi</small>}
                          {canEdit && (
                            <>
                              <details style={{ marginTop: 6 }}>
                                <summary>Upravit popisek a viditelnost</summary>
                                <form action={updateDiaryAttachment} style={{ display: "grid", gap: 6, maxWidth: 360, marginTop: 6 }}>
                                  <input type="hidden" name="job_id" value={jobId} />
                                  <input type="hidden" name="attachment_id" value={attachment.id} />
                                  <label>Popisek
                                    <input name="caption" maxLength={500} defaultValue={attachment.caption ?? ""} style={{ display: "block", width: "100%", padding: 6 }} />
                                  </label>
                                  <label>Pořadí
                                    <input name="sort_order" type="number" min={0} max={100000} defaultValue={attachment.sort_order} style={{ display: "block", width: 100, padding: 6 }} />
                                  </label>
                                  <label>
                                    <input name="customer_visible" type="checkbox" defaultChecked={attachment.customer_visible} /> Zobrazit zákazníkovi
                                  </label>
                                  <button type="submit">Uložit nastavení přílohy</button>
                                </form>
                              </details>
                              <form action={removeDiaryAttachment} style={{ display: "inline", marginLeft: 10 }}>
                                <input type="hidden" name="job_id" value={jobId} />
                                <input type="hidden" name="attachment_id" value={attachment.id} />
                                <button type="submit" formNoValidate>Odstranit přílohu</button>
                              </form>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {canCreate && (
                  <form action={`/api/jobs/${jobId}/diary/${entry.id}/attachments`} method="post" encType="multipart/form-data" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end", marginTop: 10 }}>
                    <label>
                      Přidat fotografii nebo PDF
                      <input name="file" type="file" accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf" required />
                    </label>
                    <button type="submit">Nahrát přílohu</button>
                  </form>
                )}
                {canEdit && latest && (
                  <details style={{ marginTop: 10 }}>
                    <summary>Upravit zápis (vytvořit novou revizi)</summary>
                    <form action={reviseDiaryEntry} style={{ display: "grid", gap: 8, marginTop: 8 }}>
                      <input type="hidden" name="job_id" value={jobId} />
                      <input type="hidden" name="entry_id" value={entry.id} />
                      <input type="hidden" name="revision" value={latest.revision} />
                      <textarea name="text" required maxLength={10000} rows={5} defaultValue={latest.text} style={{ display: "block", padding: 10, width: "100%", boxSizing: "border-box" }} />
                      <button type="submit" style={{ padding: 9, justifySelf: "start" }}>Uložit jako novou revizi</button>
                    </form>
                  </details>
                )}
                {entry.diaryEntryRevisions.length > 1 && (
                  <details style={{ marginTop: 8 }}>
                    <summary>Historie revizí ({entry.diaryEntryRevisions.length})</summary>
                    <ol>
                      {entry.diaryEntryRevisions.map((revision) => (
                        <li key={revision.revision} style={{ marginTop: 8 }}>
                          <small>Revize {revision.revision} · {revision.edited_at.toLocaleString("cs-CZ")} · {revision.editor.user.name}</small>
                          <p style={{ whiteSpace: "pre-wrap" }}>{revision.text}</p>
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
