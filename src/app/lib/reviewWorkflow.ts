export const reviewWorkStatuses = ["submitted", "automated_qc", "awaiting_review", "resubmitted"];
export const adminReviewStatuses = [...reviewWorkStatuses, "changes_requested", "approved", "payment_eligible", "payment_processing", "paid", "rejected", "withdrawn"];

type SubmissionState = { status: string; recommendation?: string; recommendation_status?: string; marked_clips?: number };

export function reviewStage(item: SubmissionState) {
  if (["draft", "recording", "uploading"].includes(item.status)) return "draft";
  if (item.status === "changes_requested") return "participant";
  if (["rejected", "withdrawn"].includes(item.status)) return "closed";
  if (["approved", "paid"].includes(item.status)) return "completed";
  if (["payment_eligible", "payment_processing"].includes(item.status)) return "payment";
  // A previous return marker can remain after the participant resubmits.
  if (item.recommendation_status === "returned") return "reviewer_correction";
  if ((item.marked_clips || 0) > 0) return "handoff_pending";
  if (item.recommendation && item.recommendation_status === "pending") return "admin";
  return "reviewer";
}

export function reviewStageLabel(item: SubmissionState) {
  const stage = reviewStage(item);
  if (stage === "participant") return "Returned to participant: awaiting corrected recordings";
  if (stage === "reviewer_correction") return "Returned to reviewer: awaiting revised review";
  if (stage === "handoff_pending") return "Redo marked, not sent: admin or reviewer can return to participant";
  if (stage === "draft") return "Participant recording: not submitted";
  if (stage === "admin") return "Reviewer finished: awaiting administrator decision";
  if (stage === "payment") return "Approved: awaiting payment";
  if (stage === "reviewer") return item.status === "resubmitted" ? "Resubmitted: awaiting reviewer" : "Awaiting reviewer decision and handoff";
  return item.status.replaceAll("_", " ");
}

// Submitted contributions only. Drafts and closed records have separate history views.
export function isCountedSubmission(item: { status: string }) {
  return [...reviewWorkStatuses, "changes_requested", "approved", "payment_eligible", "payment_processing", "paid"].includes(item.status);
}

export const reviewerGroups = [
  {key: "action", label: "Recordings needing review", stages: ["reviewer", "handoff_pending", "reviewer_correction"]},
  {key: "admin", label: "Awaiting admin approval", stages: ["admin"]},
  {key: "participant", label: "Returned to participant", stages: ["participant"]},
  {key: "completed", label: "Approved / completed", stages: ["payment", "completed"]},
];
export function reviewerNeedsAction(item: SubmissionState) {
  return reviewerGroups[0].stages.includes(reviewStage(item));
}
