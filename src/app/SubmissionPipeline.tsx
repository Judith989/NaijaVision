"use client";

import { useEffect, useState } from "react";
import { getSupabase } from "./lib/supabase";
import { reviewStage, reviewStageLabel, reviewWorkStatuses, isCountedSubmission } from "./lib/reviewWorkflow";
import { recordedCategories, type CategoryRecording } from "./lib/recordedCategories";

type Staff = { user_id?: string | number | boolean | null; display_name?: string | number | boolean | null; participant_id?: string | number | boolean | null; role?: string | number | boolean | null; account_status?: string | number | boolean | null; selectedLanguagesLabel?: string | number | boolean | null };
type Submission = {
  id: string; participant_id: string; user_id: string; status: string; assigned_reviewer_id: string | null;
  created_at: string; submitted_at: string | null; reviewed_at: string | null; updated_at: string;
  recordings: (CategoryRecording & {id: string})[];
  reviews: {recording_id: string; decision: string; comments: string | null; reviewed_at: string}[];
  submission_recommendations: {recommendation: string; admin_review_status: string; comments: string | null; admin_feedback: string | null; updated_at: string}[];
};
const stages = { all: "Submitted contributions", reviewer: "With reviewer", handoff_pending: "Redo marked, not sent", participant: "Returned to participant", reviewer_correction: "Returned to reviewer", admin: "Final approval", payment: "Payment pending", completed: "Completed", draft: "Not submitted", closed: "Rejected / withdrawn" };
function state(row: Submission) {
  const rec = row.submission_recommendations?.[0];
  return {status: row.status, recommendation: rec?.recommendation, recommendation_status: rec?.admin_review_status,
    marked_clips: new Set(row.reviews.filter((r) => ["rejected", "changes_requested"].includes(r.decision)).map((r) => r.recording_id)).size};
}
export function SubmissionPipeline({ staff, onOpen }: {staff: Staff[]; onOpen?: (id: string) => void}) {
  const [rows, setRows] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState("");
  async function refresh() {
    const db = getSupabase(); if (!db) return;
    setLoading(true); setError("");
    const result: Submission[] = [];
    for (let offset = 0; ; offset += 100) {
      const {data, error} = await db.from("submissions").select("id,participant_id,user_id,status,assigned_reviewer_id,created_at,submitted_at,reviewed_at,updated_at,recordings(id,language,prompt_assignments(prompt_id)),reviews(recording_id,decision,comments,reviewed_at),submission_recommendations(recommendation,admin_review_status,comments,admin_feedback,updated_at)").order("created_at", {ascending: false}).order("id").range(offset, offset + 99);
      if (error) {setError(error.message); setLoading(false); return;}
      // PostgREST represents a unique one-to-one relationship as an object.
      result.push(...(data || []).map((row) => ({...row, submission_recommendations: Array.isArray(row.submission_recommendations) ? row.submission_recommendations : row.submission_recommendations ? [row.submission_recommendations] : []})) as unknown as Submission[]);
      if ((data || []).length < 100) break;
    }
    setRows(result); setLoading(false);
  }
  useEffect(() => { const timer = window.setTimeout(() => void refresh(), 0); return () => window.clearTimeout(timer); }, []);
  async function assign(row: Submission) {
    setSaving(row.id);
    const {error} = await getSupabase()!.rpc("assign_submission", {p_submission_id: row.id, p_reviewer_id: selected[row.id] || row.assigned_reviewer_id});
    if (error) setError(error.message); else await refresh();
    setSaving("");
  }
  const submitted = rows.filter(isCountedSubmission);
  const visible = rows.filter((row) => (filter === "all" ? isCountedSubmission(row) : reviewStage(state(row)) === filter) && `${row.participant_id} ${row.id}`.toLowerCase().includes(search.toLowerCase().trim()));
  return <section className="ops-card wide-ops-card" aria-label="All submissions and review progress">
    <div className="section-head"><div><h3>Submitted contributions and review progress</h3><p>See who needs to act, read feedback, and assign reviewers. Marking clips for redo does not send them to the participant until the reviewer completes the return.</p></div><button disabled={loading} onClick={() => void refresh()}>Refresh submissions</button></div>
    <div className="form-grid"><label><span>Find participant or submission</span><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Participant or submission ID" /></label><label><span>Current stage</span><select value={filter} onChange={(e) => setFilter(e.target.value)}>{Object.entries(stages).map(([key,label]) => <option key={key} value={key}>{label} ({key === "all" ? submitted.length : rows.filter((row) => reviewStage(state(row)) === key).length})</option>)}</select></label></div>
    {error && <p role="alert">Could not refresh: {error}. Retry before acting on this list.</p>}
    {loading ? <p role="status">Loading all submissions...</p> : <p>{visible.length} shown. {submitted.length} submitted contributions in total. Drafts and closed records are available separately in the stage filter.</p>}
    {!loading && visible.map((row) => {
      const workflow = state(row); const stage = reviewStage(workflow); const rec = row.submission_recommendations[0];
      const assigned = staff.find((person) => person.user_id === row.assigned_reviewer_id);
      const eligible = staff.filter((person) => person.role === "reviewer" && person.account_status === "active" && person.user_id !== row.user_id);
      const canAssign = reviewWorkStatuses.includes(row.status);
      const selectedId = selected[row.id] ?? row.assigned_reviewer_id ?? "";
      return <article className="pipeline-submission" key={row.id}>
        <div className="section-head"><div><h4>{row.participant_id}</h4><small>Submission {row.id.slice(0,8)} | {row.recordings.length} recordings</small></div><span className="status needs-review">{reviewStageLabel(workflow)}</span></div>
        <p><b>Next action: </b>{stage === "participant" ? "Participant replaces marked clips and resubmits." : stage === "handoff_pending" ? "Reviewer completes the return with instructions. Participant cannot edit yet." : stage === "reviewer_correction" ? "Reviewer addresses administrator feedback, then returns clips or submits a revised review." : stage === "reviewer" ? (row.assigned_reviewer_id ? "Assigned reviewer reviews recordings and submits a decision." : "Administrator assigns a reviewer.") : stage === "admin" ? "Administrator reviews the recommendation." : stage === "payment" ? "Administrator processes payment." : stage === "draft" ? "Participant completes and submits recordings." : "No pending review task."}</p>
        <p>Reviewer: {String(assigned?.display_name || assigned?.participant_id || row.assigned_reviewer_id || "Not assigned")}</p>
        <small>Recorded categories: {recordedCategories(row.recordings).map((c) => c.language + (c.safeSpeech ? " (NaijaSafeSpeech)" : "")).join(", ") || "None yet"}</small>
        <p><small>Submitted: {row.submitted_at ? new Date(row.submitted_at).toLocaleString() : "Not submitted"} | Last updated: {new Date(row.updated_at).toLocaleString()}</small></p>
        <details><summary>Feedback and review progress ({workflow.marked_clips} clips marked for redo)</summary>
          <p>Raw status: {row.status.replaceAll("_", " ")} | {new Set(row.reviews.map((r) => r.recording_id)).size} of {row.recordings.length} clips have a saved review.</p>
          {rec?.comments && <p><b>Reviewer feedback: </b>{rec.comments}</p>}{rec?.admin_feedback && <p><b>Administrator feedback: </b>{rec.admin_feedback}</p>}
          {row.reviews.length ? row.reviews.map((r,i) => { const clip = row.recordings.find((c) => c.id === r.recording_id); const assignment = clip?.prompt_assignments; const prompt = Array.isArray(assignment) ? assignment[0]?.prompt_id : assignment?.prompt_id; return <p key={`${r.recording_id}-${i}`}><b>{prompt || r.recording_id.slice(0,8)}: {r.decision.replaceAll("_", " ")}</b><br />{r.comments || "No clip comment provided."}<br /><small>{new Date(r.reviewed_at).toLocaleString()}</small></p>; }) : <p>No clip decisions saved yet.</p>}
        </details>
        {canAssign && <div className="footer-actions"><label><span>Assign reviewer by language</span><select value={selectedId} disabled={Boolean(saving)} onChange={(e) => setSelected((old) => ({...old,[row.id]: e.target.value}))}><option value="">Select reviewer</option>{eligible.map((person) => <option key={String(person.user_id)} value={String(person.user_id)}>{String(person.display_name || person.participant_id)} | {String(person.selectedLanguagesLabel || "Languages unavailable")}</option>)}</select></label><button disabled={Boolean(saving) || !eligible.some((person) => person.user_id === selectedId)} onClick={() => void assign(row)}>{saving === row.id ? "Saving..." : row.assigned_reviewer_id ? "Reassign reviewer" : "Assign reviewer"}</button></div>}
        {onOpen && row.submitted_at && <button onClick={() => onOpen(row.id)}>Open recordings and review</button>}
      </article>;
    })}
  </section>;
}
