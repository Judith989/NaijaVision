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
const stages = { needs_admin: "Needs admin action", unassigned: "Unassigned reviews", all: "Submitted contributions", reviewer: "With reviewer", handoff_pending: "Redo marked, not sent", participant: "Returned to participant", reviewer_correction: "Returned to reviewer", admin: "Final approval", payment: "Payment pending", completed: "Completed", draft: "Not submitted", closed: "Rejected / withdrawn" };
function state(row: Submission) {
  const rec = row.submission_recommendations?.[0];
  return {status: row.status, recommendation: rec?.recommendation, recommendation_status: rec?.admin_review_status,
    marked_clips: new Set(row.reviews.filter((r) => ["rejected", "changes_requested"].includes(r.decision)).map((r) => r.recording_id)).size};
}
export function SubmissionPipeline({ staff, onOpen, initialFilter = "all" }: {staff: Staff[]; onOpen?: (id: string) => void; initialFilter?: string}) {
  const [rows, setRows] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState(initialFilter);
  const [detailId, setDetailId] = useState("");
  const [returnId, setReturnId] = useState("");
  const [returnComments, setReturnComments] = useState("");
  const [notice, setNotice] = useState("");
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
  function matches(row: Submission, key: string): boolean {
    const stage = reviewStage(state(row));
    if (key === "all") return isCountedSubmission(row);
    if (key === "unassigned") return reviewWorkStatuses.includes(row.status) && !row.assigned_reviewer_id;
    if (key === "needs_admin") return matches(row, "unassigned") || ["admin", "payment"].includes(stage);
    return stage === key;
  }
  useEffect(() => { if (detailId) document.getElementById("admin-feedback-panel")?.scrollIntoView({behavior: "smooth", block: "nearest"}); }, [detailId]);
  useEffect(() => { if (returnId) document.getElementById("admin-return-panel")?.scrollIntoView({behavior: "smooth", block: "nearest"}); }, [returnId]);
  async function returnToParticipant() {
    const row = rows.find((item) => item.id === returnId); if (!row) return;
    if (!window.confirm(`Return ${state(row).marked_clips} marked clips to ${row.participant_id}? Their reviewer stays assigned and keeps payment attribution.`)) return;
    setSaving(row.id); setError("");
    const {error} = await getSupabase()!.rpc("admin_return_clips_to_participant", {p_submission_id: row.id, p_comments: returnComments.trim()});
    if (error) setError(error.message);
    else {setReturnId(""); setReturnComments(""); setNotice("Returned to participant. The reviewer remains assigned; payment follows final approval."); await refresh();}
    setSaving("");
  }
  const submitted = rows.filter(isCountedSubmission);
  const visible = rows.filter((row) => matches(row, filter) && `${row.participant_id} ${row.id} ${staff.find((person) => person.user_id === row.assigned_reviewer_id)?.display_name || ""}`.toLowerCase().includes(search.toLowerCase().trim()));
  const detail = rows.find((row) => row.id === detailId);
  const returnRow = rows.find((row) => row.id === returnId);
  const shortStage = (row: Submission) => matches(row, "unassigned") ? "Unassigned" : stages[reviewStage(state(row)) as keyof typeof stages] || row.status;
  return <section className="ops-card wide-ops-card compact-pipeline" aria-label="All submissions and review progress">
    <div className="section-head"><div><h3>{initialFilter === "needs_admin" ? "Admin tasks" : "Submissions & reviewer assignment"}</h3><p>Assign work, track handoffs, and open feedback. Closed records and drafts are separate from submitted totals.</p></div><button disabled={loading} onClick={() => void refresh()}>Refresh</button></div>
    <div className="admin-task-counts">{(["needs_admin","unassigned","admin","payment","handoff_pending"] as const).map((key) => <button className={filter === key ? "active" : ""} key={key} onClick={() => setFilter(key)}>{stages[key]} <b>{loading ? "…" : rows.filter((row) => matches(row,key)).length}</b></button>)}</div>
    <div className="pipeline-filters"><label><span>Search ID or reviewer</span><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Participant, submission or reviewer" /></label><label><span>Stage</span><select value={filter} onChange={(e) => setFilter(e.target.value)}>{Object.entries(stages).map(([key,label]) => <option key={key} value={key}>{label} ({rows.filter((row) => matches(row,key)).length})</option>)}</select></label></div>
    {error && <p role="alert">Could not complete the request: {error}</p>}{notice && <p role="status">{notice}</p>}
    {returnRow && <section id="admin-return-panel" className="admin-inline-panel" aria-label="Admin return to participant"><h4>Return marked clips: {returnRow.participant_id}</h4><p>{state(returnRow).marked_clips} clips will be unlocked for correction. The assigned reviewer keeps attribution; this does not pay or approve the submission.</p><label><span>Instructions for the participant</span><textarea value={returnComments} onChange={(e) => setReturnComments(e.target.value)} /></label><div className="inline-actions"><button disabled={Boolean(saving) || returnComments.trim().length < 10} onClick={() => void returnToParticipant()}>Confirm return to participant</button><button disabled={Boolean(saving)} onClick={() => setReturnId("")}>Cancel</button></div></section>}
    {loading ? <p role="status">Loading submissions...</p> : <p className="table-caption">{visible.length} shown · {submitted.length} submitted contributions</p>}
    <div className="admin-table-scroll"><table className="admin-data-table"><thead><tr><th>Participant / submission</th><th>Stage</th><th>Recordings / languages</th><th>Reviewer / assignment</th><th>Updated</th><th>Actions</th></tr></thead><tbody>
    {!loading && visible.map((row) => {
      const assigned = staff.find((person) => person.user_id === row.assigned_reviewer_id);
      const eligible = staff.filter((person) => person.role === "reviewer" && person.account_status === "active" && person.user_id !== row.user_id);
      const canAssign = reviewWorkStatuses.includes(row.status);
      const selectedId = selected[row.id] ?? row.assigned_reviewer_id ?? "";
      const categories = recordedCategories(row.recordings).map((c) => c.language + (c.safeSpeech ? " (NaijaSafeSpeech)" : "")).join(", ");
      return <tr key={row.id}><td><b>{row.participant_id}</b><small>{row.id.slice(0,8)}</small></td>
        <td><span className="table-status" title={reviewStageLabel(state(row))}>{shortStage(row)}</span></td>
        <td><b>{row.recordings.length} clips</b><details><summary>Languages</summary><small>{categories || "None yet"}</small></details></td>
        <td className="assignment-cell"><span>{String(assigned?.display_name || assigned?.participant_id || (row.assigned_reviewer_id ? "Name unavailable" : "Not assigned"))}</span>{canAssign && <><select aria-label={`Reviewer for ${row.participant_id} ${row.id.slice(0,8)}`} value={selectedId} disabled={Boolean(saving)} onChange={(e) => setSelected((old) => ({...old,[row.id]: e.target.value}))}><option value="">Choose reviewer</option>{eligible.map((person) => <option key={String(person.user_id)} value={String(person.user_id)}>{String(person.display_name || person.participant_id)} | {String(person.selectedLanguagesLabel || "Languages unavailable")}</option>)}</select><button disabled={Boolean(saving) || !eligible.some((person) => person.user_id === selectedId) || selectedId === row.assigned_reviewer_id} onClick={() => void assign(row)}>{saving === row.id ? "Saving..." : row.assigned_reviewer_id ? "Reassign" : "Assign"}</button></>}</td>
        <td>{new Date(row.updated_at).toLocaleDateString()}<small>{new Date(row.updated_at).toLocaleTimeString([], {hour:"2-digit", minute:"2-digit"})}</small></td>
        <td><div className="table-actions"><button onClick={() => setDetailId(detailId === row.id ? "" : row.id)}>Feedback</button>{onOpen && row.submitted_at && <button onClick={() => onOpen(row.id)}>Review</button>}{canAssign && state(row).marked_clips > 0 && row.assigned_reviewer_id && <button onClick={() => {setReturnId(row.id); setReturnComments(row.submission_recommendations[0]?.comments || "");}}>Return to participant</button>}</div></td>
      </tr>;
    })}
    {!loading && !visible.length && <tr><td colSpan={6}>No submissions match this filter.</td></tr>}
    </tbody></table></div>
    {detail && <section id="admin-feedback-panel" className="admin-inline-panel" aria-label="Submission feedback"><div className="section-head"><h4>Feedback: {detail.participant_id} / {detail.id.slice(0,8)}</h4><button onClick={() => setDetailId("")}>Close</button></div><p>{reviewStageLabel(state(detail))}</p><p><b>Reviewer: </b>{detail.submission_recommendations[0]?.comments || "No summary provided."}</p><p><b>Administrator: </b>{detail.submission_recommendations[0]?.admin_feedback || "No admin correction feedback."}</p><div className="admin-table-scroll"><table className="admin-data-table"><thead><tr><th>Clip</th><th>Decision</th><th>Feedback</th><th>Reviewed</th></tr></thead><tbody>{detail.reviews.map((r,i) => {const recording = detail.recordings.find((clip) => clip.id === r.recording_id); const assignment = recording?.prompt_assignments; return <tr key={i}><td>{(Array.isArray(assignment) ? assignment[0]?.prompt_id : assignment?.prompt_id) || r.recording_id.slice(0,8)}</td><td>{r.decision.replaceAll("_"," ")}</td><td className="feedback-text">{r.comments || "No comment"}</td><td>{new Date(r.reviewed_at).toLocaleDateString()}</td></tr>;})}</tbody></table></div></section>}
  </section>;
}
