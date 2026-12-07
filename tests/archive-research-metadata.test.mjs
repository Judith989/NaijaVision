import test from 'node:test';
import assert from 'node:assert/strict';
import {validateResearchLinks} from '../scripts/archive-research-metadata.mjs';
const s=[{id:'submission-1',user_id:'speaker-1',survey_id:'survey-1',consent_id:'consent-1'},{id:'submission-2',user_id:'speaker-1',survey_id:'survey-1',consent_id:'consent-1'}];
const p=[{user_id:'speaker-1'}], surveys=[{id:'survey-1',user_id:'speaker-1'}], consents=[{id:'consent-1',user_id:'speaker-1',consent_version_id:'version-1'}], versions=[{id:'version-1'}];
test('multiple contributions can retain the same exact survey and consent',()=>assert.doesNotThrow(()=>validateResearchLinks(s,p,surveys,consents,versions)));
test('export stops when linked research records are missing or belong to another participant',()=>{
 assert.throws(()=>validateResearchLinks(s,p,[],consents,versions),/Missing or mismatched survey/);
 assert.throws(()=>validateResearchLinks(s,p,[{...surveys[0],user_id:'another-speaker'}],consents,versions),/Missing or mismatched survey/);
 assert.throws(()=>validateResearchLinks(s,p,surveys,[{...consents[0],user_id:'another-speaker'}],versions),/Missing or mismatched consent/);
 assert.throws(()=>validateResearchLinks(s,p,surveys,consents,[]),/Missing consent wording/);
 assert.throws(()=>validateResearchLinks(s,[],surveys,consents,versions),/Missing profile/);
});
