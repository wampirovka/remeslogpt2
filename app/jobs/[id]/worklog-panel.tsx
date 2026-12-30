"use client";

import { useEffect, useState } from "react";
import { createWorkLog, reviewWorkLog } from "../worklog-actions";

type WorkLogItem = {
  id: string;
  started_at: Date;
  ended_at: Date;
  break_minutes: number;
  description: string | null;
  status: "submitted" | "approved" | "rejected";
  version: number;
  membership: { user: { name: string } };
};

const STATUS: Record<WorkLogItem["status"], string> = {
  submitted: "Ke schválení",
  approved: "Schváleno",
  rejected: "Zamítnuto",
};

function duration(log: WorkLogItem) {
  const minutes = Math.max(0, Math.round((log.ended_at.getTime() - log.started_at.getTime()) / 60000) - log.break_minutes);
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

export default function WorkLogPanel({
  jobId,
  workLogs,
  canCreate,
  canReview,
}: {
  jobId: string;
  workLogs: WorkLogItem[];
  canCreate: boolean;
  canReview: boolean;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const totalMinutes = workLogs.reduce((sum, log) => sum + Math.max(0, Math.round((log.ended_at.getTime() - log.started_at.getTime()) / 60000) - log.break_minutes), 0);
  return (
    <section className="worklog-panel">
      <div className="section-heading">
        <div><div className="eyebrow">EVIDENCE PRÁCE</div><h2>Pracovní výkazy</h2></div>
        <span className="customer-count">{Math.floor(totalMinutes / 60)} h {String(totalMinutes % 60).padStart(2, "0")} min</span>
      </div>
      {canCreate && (
        <form action={createWorkLog} className="worklog-form" onSubmit={(event) => {
          const started = event.currentTarget.elements.namedItem("started_at") as HTMLInputElement | null;
          const ended = event.currentTarget.elements.namedItem("ended_at") as HTMLInputElement | null;
          const startedOffset = event.currentTarget.elements.namedItem("started_timezone_offset") as HTMLInputElement | null;
          const endedOffset = event.currentTarget.elements.namedItem("ended_timezone_offset") as HTMLInputElement | null;
          if (started?.value && startedOffset) startedOffset.value = String(new Date(started.value).getTimezoneOffset());
          if (ended?.value && endedOffset) endedOffset.value = String(new Date(ended.value).getTimezoneOffset());
        }}>
          <input type="hidden" name="job_id" value={jobId} />
          <input type="hidden" name="started_timezone_offset" value="0" />
          <input type="hidden" name="ended_timezone_offset" value="0" />
          <label>Začátek práce<input type="datetime-local" name="started_at" required /></label>
          <label>Konec práce<input type="datetime-local" name="ended_at" required /></label>
          <label>Přestávka (min)<input type="number" name="break_minutes" min="0" max="1439" defaultValue="0" required /></label>
          <label className="worklog-description">Popis práce<input type="text" name="description" maxLength={2000} placeholder="Např. montáž sádrokartonu" /></label>
          <button type="submit">Odeslat výkaz</button>
        </form>
      )}
      {workLogs.length === 0 ? <p className="empty-state">Zatím zde nejsou žádné pracovní výkazy.</p> : (
        <div className="worklog-list">
          {workLogs.map((log) => (
            <article className="worklog-row" key={log.id}>
              <div className="worklog-main">
                <strong>{log.membership.user.name} · {duration(log)}</strong>
                <span>{mounted ? log.started_at.toLocaleString("cs-CZ") : log.started_at.toISOString()} až {mounted ? log.ended_at.toLocaleString("cs-CZ") : log.ended_at.toISOString()}</span>
                {log.description && <p>{log.description}</p>}
              </div>
              <span className={"status-pill worklog-" + log.status}>{STATUS[log.status]}</span>
              {canReview && log.status === "submitted" && (
                <div className="worklog-actions">
                  <form action={reviewWorkLog}>
                    <input type="hidden" name="job_id" value={jobId} />
                    <input type="hidden" name="work_log_id" value={log.id} />
                    <input type="hidden" name="version" value={log.version} />
                    <input type="hidden" name="decision" value="approved" />
                    <button type="submit">Schválit</button>
                  </form>
                  <form action={reviewWorkLog}>
                    <input type="hidden" name="job_id" value={jobId} />
                    <input type="hidden" name="work_log_id" value={log.id} />
                    <input type="hidden" name="version" value={log.version} />
                    <input type="hidden" name="decision" value="rejected" />
                    <button type="submit" className="secondary-button">Zamítnout</button>
                  </form>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
