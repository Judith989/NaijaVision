import {createHash, randomUUID} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {safePathSegment} from './archive-recordings-lib.mjs';

const unique = (values) => [...new Set(values)];
async function fetchIds(db, table, column, ids) {
  const rows = [];
  for (let start = 0; start < ids.length; start += 50) {
    for (let offset = 0; ; offset += 500) {
      const {data, error} = await db.from(table).select('*').in(column, ids.slice(start, start + 50)).order(column).range(offset, offset + 499);
      if (error) throw error;
      rows.push(...data);
      if (data.length < 500) break;
    }
  }
  return rows;
}

export function validateResearchLinks(submissions, profiles, surveys, consents, versions) {
  const profileMap = new Map(profiles.map(r => [r.user_id, r]));
  const surveyMap = new Map(surveys.map(r => [r.id, r]));
  const consentMap = new Map(consents.map(r => [r.id, r]));
  const versionMap = new Map(versions.map(r => [r.id, r]));
  for (const s of submissions) {
    if (!profileMap.has(s.user_id)) throw new Error(`Missing profile for submission ${s.id}`);
    if (!surveyMap.has(s.survey_id) || surveyMap.get(s.survey_id).user_id !== s.user_id) throw new Error(`Missing or mismatched survey for submission ${s.id}`);
    if (!consentMap.has(s.consent_id) || consentMap.get(s.consent_id).user_id !== s.user_id) throw new Error(`Missing or mismatched consent for submission ${s.id}`);
    if (!versionMap.has(consentMap.get(s.consent_id).consent_version_id)) throw new Error(`Missing consent wording for submission ${s.id}`);
  }
}

// Read-only database export. Fails before media deletion if a linked record is missing.
export async function exportResearchMetadata(db, outputRoot, submissionIds) {
  const ids = unique(submissionIds);
  if (!ids.length) return null;
  const submissions = await fetchIds(db, 'submissions', 'id', ids);
  if (submissions.length !== ids.length) throw new Error('Some requested submissions could not be exported');
  const userIds = unique(submissions.map(s => s.user_id));
  const [profiles, surveys, consents, withdrawals] = await Promise.all([
    fetchIds(db, 'profiles', 'user_id', userIds),
    fetchIds(db, 'surveys', 'id', unique(submissions.map(s => s.survey_id))),
    fetchIds(db, 'consents', 'id', unique(submissions.map(s => s.consent_id))),
    fetchIds(db, 'withdrawal_requests', 'submission_id', ids),
  ]);
  const versions = await fetchIds(db, 'consent_versions', 'id', unique(consents.map(c => c.consent_version_id)));
  validateResearchLinks(submissions, profiles, surveys, consents, versions);
  const exportedAt = new Date().toISOString();
  const run = exportedAt.replaceAll(':', '-') + '-' + randomUUID().slice(0, 8);
  const root = path.resolve(outputRoot);
  const directory = path.join(root, 'research-metadata', run);
  await mkdir(directory, {recursive: true});
  const files = [];
  async function save(name, data) {
    const bytes = Buffer.from(JSON.stringify(data, null, 2) + '\n');
    const filename = path.join(directory, name);
    await mkdir(path.dirname(filename), {recursive: true});
    await writeFile(filename, bytes, {flag: 'wx'});
    const disk = await readFile(filename);
    if (!disk.equals(bytes)) throw new Error('Metadata disk verification failed');
    files.push({path: name.replaceAll('\\', '/'), bytes: bytes.length, sha256: createHash('sha256').update(disk).digest('hex')});
  }
  await save('submissions.json', submissions);
  await save('participant-profiles.json', profiles);
  await save('surveys.json', surveys);
  await save('consents.json', consents);
  await save('consent-versions.json', versions);
  await save('withdrawal-requests.json', withdrawals);
  const links = [];
  for (const s of submissions) {
    const survey = surveys.find(r => r.id === s.survey_id);
    const consent = consents.find(r => r.id === s.consent_id);
    const relative = `by-submission/${safePathSegment(s.participant_id)}/${s.id}.json`;
    await save(relative, {exported_at: exportedAt, submission: s, participant_profile: profiles.find(p => p.user_id === s.user_id), survey, consent, consent_version: versions.find(v => v.id === consent.consent_version_id), withdrawal_requests: withdrawals.filter(w => w.submission_id === s.id)});
    links.push({submission_id: s.id, participant_id: s.participant_id, user_id: s.user_id, survey_id: s.survey_id, consent_id: s.consent_id, consent_version_id: consent.consent_version_id, metadata_file: relative});
  }
  await save('submission-links.json', links);
  await save('survey-field-index.json', unique(surveys.flatMap(s => Object.keys(s.responses || {}))).sort());
  const summary = {schema_version: 1, exported_at: exportedAt, submissions: submissions.length, participants: profiles.length, surveys: surveys.length, consents: consents.length, consent_versions: versions.length, withdrawal_requests: withdrawals.length, verified_files: files};
  await save('export-manifest.json', {...summary, verified_files: [...files]});
  await writeFile(path.join(directory, 'README.txt'), 'Private research metadata snapshot. Contains participant identifiers and unredacted survey answers; not a public dataset release.\nDemographics and all saved survey answers are in surveys.json under responses.\nsubmission-links.json joins each archived submission to its exact survey and consent record.\nconsent-versions.json preserves the agreement wording/version; consents.json preserves each response and timestamp.\nby-submission contains self-contained copies for each submission. withdrawal-requests.json preserves related requests.\nRecords reflect the database at export time; earlier answers overwritten in the source cannot be reconstructed. Recheck consent and withdrawal status before release.\nRaw authentication accounts, credentials and payout accounts are not exported by this tool.\n', {flag:'wx'});
  await writeFile(path.join(root, 'research-metadata', 'LATEST.json'), JSON.stringify({directory: run, ...summary}, null, 2));
  return {directory, submissions: submissions.length, participants: profiles.length, surveys: surveys.length, consents: consents.length, consent_versions: versions.length, files: files.length};
}
