import assert from 'node:assert/strict';
import test from 'node:test';
import { markedClipCount, adminReviewStatuses, reviewStage, isCountedSubmission, reviewerNeedsAction, reviewerGroups } from '../src/app/lib/reviewWorkflow.ts';

test('returned and rejected submissions remain visible to administrators', () => {
  for (const status of ['changes_requested', 'rejected', 'withdrawn']) assert.ok(adminReviewStatuses.includes(status));
  assert.equal(reviewStage({status:'changes_requested'}), 'participant');
  assert.equal(reviewStage({status:'changes_requested',recommendation:'approved',recommendation_status:'pending'}), 'participant');
  assert.equal(reviewStage({status:'rejected',recommendation:'rejected',recommendation_status:'pending'}), 'closed');
});
test('handoffs distinguish reviewer work, participant returns and resubmissions', () => {
  assert.equal(reviewStage({status:'awaiting_review'}), 'reviewer');
  assert.equal(reviewStage({status:'awaiting_review',recommendation:'approved',recommendation_status:'pending'}), 'admin');
  assert.equal(reviewStage({status:'awaiting_review',recommendation:'approved',recommendation_status:'returned'}), 'reviewer_correction');
  assert.equal(reviewStage({status:'resubmitted',recommendation:'changes_requested',recommendation_status:'participant_returned'}), 'reviewer');
  for (const status of ['paid','approved']) assert.equal(reviewStage({status,recommendation_status:'returned'}), 'completed');
  assert.equal(reviewStage({status:'payment_eligible'}), 'payment');
});

test('submitted totals exclude drafts and closed records while preserving approved archives', () => {
 const rows = ['awaiting_review','changes_requested','paid','withdrawn','deleted','rejected','draft','recording','uploading'].map(status => ({status}));
 assert.deepEqual(rows.filter(isCountedSubmission).map(row => row.status), ['awaiting_review','changes_requested','paid']);
});

test('reviewer groups separate handoffs from actionable work', () => {
 const cases = [
  [{status:'awaiting_review',recommendation:'approved',recommendation_status:'pending'},'admin',false],
  [{status:'changes_requested',marked_clips:24},'participant',false],
  [{status:'awaiting_review',marked_clips:7},'action',true],
  [{status:'awaiting_review',recommendation:'changes_requested',recommendation_status:'participant_returned'},'action',true],
  [{status:'paid'},'completed',false],
  [{status:'payment_eligible'},'completed',false],
  [{status:'awaiting_review',recommendation:'approved',recommendation_status:'returned'},'action',true],
 ];
 for(const [item,key,action] of cases){
  assert.deepEqual(reviewerGroups.filter(g=>g.stages.includes(reviewStage(item))).map(g=>g.key),[key]);
  assert.equal(reviewerNeedsAction(item),action);
 }
});

test('superseded redo never hides final approval, even with unordered reviews', () => {
  const old = {recording_id:'clip', id:'1', reviewed_at:'2026-12-11T04:08:02.000001Z', decision:'changes_requested'};
  const latest = {...old, id:'2', decision:'approved'};
  const marked_clips = markedClipCount([latest,old]);
  assert.equal(marked_clips,0);
  assert.equal(reviewStage({status:'awaiting_review',recommendation:'approved',recommendation_status:'pending',marked_clips}), 'admin');
  assert.equal(markedClipCount([latest,{...old,reviewed_at:'2026-12-11T04:08:02.000002Z'}]),1);
});
