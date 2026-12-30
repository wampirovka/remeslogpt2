import { withContext } from "../../../lib/db";
import { createDiaryEntry } from "../diary-actions";

export default async function DiaryPanel({
  jobId,
  userId,
  companyId,
  membershipId,
  canCreate,
}: {
  jobId: string;
  userId: string;
  companyId: string;
  membershipId: string;
  canCreate: boolean;
}) {
  const entries = await withContext(userId, companyId, (tx) =>
    tx.diaryEntry.findMany({
      where: { company_id: companyId, job_id: jobId, voided_at: null },
      orderBy: [{ occurred_at: "desc" }, { received_at: "desc" }],
      include: {
        author: { include: { user: true } },
        diaryEntryRevisions: {
          orderBy: { revision: "desc" },
          take: 1,
          include: { editor: { include: { user: true } } },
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
            const revision = entry.diaryEntryRevisions[0];
            return (
              <li key={entry.id} style={{ marginBottom: 18 }}>
                <p><strong>{entry.occurred_at.toLocaleString("cs-CZ")}</strong> · {entry.author.user.name}</p>
                <p style={{ whiteSpace: "pre-wrap" }}>{revision?.text ?? "Text zápisu není dostupný."}</p>
                <small>Revize {revision?.revision ?? "?"}{revision ? " · naposledy upravil/a " + revision.editor.user.name : ""}</small>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
