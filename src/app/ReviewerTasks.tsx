"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getSupabase } from "./lib/supabase";
import { reviewStage, reviewWorkStatuses } from "./lib/reviewWorkflow";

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
          .in("status", reviewWorkStatuses).order("created_at");
        if (error) throw error;
        const next = (data || []).map((row): Task => {
          const rec = Array.isArray(row.submission_recommendations) ? row.submission_recommendations[0] : row.submission_recommendations;
          const marked = new Set(row.reviews.filter((review) => ["rejected", "changes_requested"].includes(review.decision)).map((review) => review.recording_id)).size;
          return {id: row.id, participant_id: row.participant_id, marked, feedback: rec?.admin_feedback || null,
            stage: reviewStage({status: row.status, recommendation: rec?.recommendation, recommendation_status: rec?.admin_review_status, marked_clips: marked})};
        }).filter((task) => ["reviewer", "handoff_pending", "reviewer_correction"].includes(task.stage))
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
  return <section className="dashboard-card reviewer-pending-tasks" aria-label="Your pending reviewer tasks">
    <h2>Your pending reviewer tasks{!loading && !error ? ` (${tasks.length})` : ""}</h2>
    {error && <p role="alert">{error}</p>}
    {loading ? <p role="status">Checking your assigned reviews...</p> : !error && !tasks.length ? <p>No reviews currently need action from you. Work awaiting participants or administrator decisions is not counted here.</p> : null}
    {tasks.map((task) => <article className="pipeline-submission" key={task.id}>
      <h3>{task.stage === "handoff_pending" ? "Action required: return not sent" : task.stage === "reviewer_correction" ? "Action required: administrator requested corrections" : "Review needed"}</h3>
      <p>Participant {task.participant_id} | Submission {task.id.slice(0,8)}</p>
      <p>{task.stage === "handoff_pending" ? `You marked ${task.marked} recording${task.marked === 1 ? "" : "s"} for redo. The participant cannot redo them yet. Open this task, add return instructions, then click Return marked clips to participant.` : task.stage === "reviewer_correction" ? "Read the administrator's feedback below. Open the review, address the corrections, then submit a revised recommendation or return marked clips to the participant." : "Open the recordings, save your decisions, then recommend approval or return problem clips to the participant."}</p>
      {task.stage === "reviewer_correction" && <p><b>Administrator feedback: </b>{task.feedback || "Open the review to check the return instructions."}</p>}
      {onOpen ? <button className="primary" onClick={() => onOpen(task.id)}>Open task</button> : <Link className="primary" href={`/?reviewer=1&submission=${task.id}`}>Open task</Link>}
    </article>)}
  </section>;
}
