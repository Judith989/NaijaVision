"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getSupabase } from "./lib/supabase";
import { reviewStage, reviewWorkStatuses, reviewerGroups } from "./lib/reviewWorkflow";

type Task = { id: string; participant_id: string; stage: string; marked: number; feedback: string | null };

export function ReviewerTasks({ onOpen }: { onOpen?: (id: string) => void }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let refreshing = false;
    async function refresh() {
      if (refreshing) return;
      const db = getSupabase(); if (!db) return;
      refreshing = true;
      try {
        const {data: auth, error: authError} = await db.auth.getUser();
        if (authError) throw authError;
        if (!auth.user) return;
        const {data, error} = await db.from("submissions")
          .select("id,participant_id,status,reviews(recording_id,decision),submission_recommendations(recommendation,admin_review_status,admin_feedback)")
          .eq("assigned_reviewer_id", auth.user.id).neq("user_id", auth.user.id)
          .in("status", [...reviewWorkStatuses, "changes_requested", "approved", "payment_eligible", "payment_processing", "paid"]).order("created_at");
        if (error) throw error;
        const next = (data || []).map((row): Task => {
          const rec = Array.isArray(row.submission_recommendations) ? row.submission_recommendations[0] : row.submission_recommendations;
          const marked = new Set(row.reviews.filter((review) => ["rejected", "changes_requested"].includes(review.decision)).map((review) => review.recording_id)).size;
          return {id: row.id, participant_id: row.participant_id, marked, feedback: rec?.admin_feedback || null,
            stage: reviewStage({status: row.status, recommendation: rec?.recommendation, recommendation_status: rec?.admin_review_status, marked_clips: marked})};
        })
          .sort((a,b) => Number(b.stage !== "reviewer") - Number(a.stage !== "reviewer"));
        if (active) {setTasks(next); setError("");}
      } catch {
        if (active) setError("Your pending review tasks could not be refreshed. Open the reviewer workspace or refresh to retry.");
      } finally {refreshing = false; if (active) setLoading(false);}
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15000);
    const focus = () => void refresh();
    window.addEventListener("focus", focus);
    return () => {active = false; window.clearInterval(timer); window.removeEventListener("focus", focus);};
  }, []);
  const actionCount = tasks.filter((task) => reviewerGroups[0].stages.includes(task.stage)).length;
  return <section className="dashboard-card reviewer-pending-tasks" aria-label="Reviewer submission progress">
    <h2>Your reviewer work{!loading && !error ? ` (${actionCount} need your action)` : ""}</h2>
    <p>Only recordings needing review require action from you. Approval and participant corrections are tracked separately.</p>
    {error && <p role="alert">{error}</p>}
    {loading ? <p role="status">Loading assigned submissions...</p> : !error && reviewerGroups.map((group) => {
      const rows = tasks.filter((task) => group.stages.includes(task.stage));
      return <section key={group.key} aria-label={group.label}>
        <h3>{group.label} ({rows.length})</h3>
        <p>{group.key === "action" ? "Review new or replaced clips, finish unsent returns, or respond to administrator feedback." : group.key === "admin" ? "Your recommendation has been sent. The administrator must act next; no further review is required now." : group.key === "participant" ? "The return was sent. Wait for the participant to replace the marked recordings." : "Review complete. These records are available for reference, not pending review tasks."}</p>
        {rows.length ? <div className="admin-table-scroll"><table className="admin-data-table"><thead><tr><th>Participant / submission</th><th>Next action</th><th>Open</th></tr></thead><tbody>{rows.map((task) => <tr key={task.id}>
          <td><b>{task.participant_id}</b><small>{task.id.slice(0,8)}</small></td>
          <td>{task.stage === "handoff_pending" ? `${task.marked} clips marked for redo: return not sent` : task.stage === "reviewer_correction" ? "Administrator requested corrections" : task.stage === "admin" ? "Awaiting administrator decision" : task.stage === "participant" ? "Awaiting participant corrections" : task.stage === "payment" ? "Approved: payment pending" : task.stage === "completed" ? "Completed" : "Review new or replacement recordings"}{task.stage === "reviewer_correction" && <small>{task.feedback || "Open the review for administrator feedback."}</small>}</td>
          <td>{onOpen ? <button onClick={() => onOpen(task.id)}>{group.key === "action" ? "Open task" : "View status"}</button> : <Link href={`/?reviewer=1&submission=${task.id}`}>{group.key === "action" ? "Open task" : "View status"}</Link>}</td>
        </tr>)}</tbody></table></div> : <p>None in this category.</p>}
      </section>;
    })}
  </section>;
}
