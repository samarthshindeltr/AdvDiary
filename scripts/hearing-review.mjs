import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const mode = process.argv[2];
assert.equal(process.argv.length, 3);
assert.ok(['--production-read-only','--emulator'].includes(mode));
const local = mode === '--emulator';
const host = process.env.FIRESTORE_EMULATOR_HOST;
if (local) assert.match(host ?? '', /^127\.0\.0\.1:\d+$/);
else assert.ok(!host, 'Unset the emulator host before checking production.');
const project = local ? 'demo-advdiary' : 'adv-diary-100ff';
const base = (local ? 'http://' + host : 'https://firestore.googleapis.com')
  + '/v1/projects/' + project + '/databases/(default)/documents/';

// Firestore runQuery is read-only. Never log responses, account names, IDs or credentials.
const token = local ? 'owner' : execFileSync('gcloud', ['auth','print-access-token'],
  { encoding:'utf8', stdio:['ignore','pipe','ignore'] }).trim();
async function request(url, body) {
  const response = await fetch(url, {
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
    redirect:'error', signal:AbortSignal.timeout(60000)
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}
const summary = {project, cases:0, sharedFees:0, caseWorkspaces:0, cleared:0, juniors:0,
  hearings:0, legacy:0, missingCanonical:0, legacyMismatch:0, invalid:0,
  orphans:0, wrongOwner:0, duplicateOpenDates:0, nextDateMismatch:0, unexpectedPaths:0};
const cases = new Map(), hearings = new Map(), legacy = [], owners = new Set();
const readTime = new Date(Date.now()-5000).toISOString();
async function scan(collectionId, fields, visit) {
  const rows = await request(base.slice(0,-1)+':runQuery', {
    ...(local ? {} : {readTime}),
    structuredQuery:{from:[{collectionId,allDescendants:true}],
      select:{fields:fields.split(' ').map(fieldPath=>({fieldPath}))}}
  });
  for (const {document:d} of rows) {
    if (!d) continue;
    const path = d.name.split('/documents/').slice(1).join('/documents/').split('/');
    const data = Object.fromEntries(Object.entries(d.fields??{}).map(([k,v])=>[k,Object.values(v)[0]]));
    visit(path,data);
  }
}
try {
  await scan('cases','fee feesPaid nextHearingDate deletedAt status',([root,ws,col,id,...more],d)=>{
    if(root!=='users'||col!=='cases'||!id||more.length) {summary.unexpectedPaths++;return;}
    cases.set(ws+'/'+id,{...d,dates:new Set()});
    owners.add(ws);
    if('fee' in d || 'feesPaid' in d) summary.sharedFees++;
  });
  summary.cases=cases.size;
  summary.caseWorkspaces=owners.size;
  await scan('hearings','date caseId completed ownerId',(p,h)=>{
    const [root,ws,col,id]=p;
    if(root==='users' && col==='cases' && p.length===6) {
      const key=/^initial-\d{4}-\d{2}-\d{2}$/.test(p[5])?'initial-'+id+'-'+p[5].slice(8):p[5];
      legacy.push([ws+'/'+key,id,h,ws]);return;
    }
    if(root!=='users'||col!=='hearings'||p.length!==4) {summary.unexpectedPaths++;return;}
    hearings.set(ws+'/'+id,h);
    if(h.ownerId!==ws) summary.wrongOwner++;
    const parent=cases.get(ws+'/'+h.caseId);
    if(!parent) summary.orphans++;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(h.date)||!Number.isFinite(Date.parse(h.date))||
      new Date(h.date).toISOString().slice(0,10)!==h.date||typeof h.completed!=='boolean') summary.invalid++;
    else if(parent && !h.completed) {
      if(parent.dates.has(h.date)) summary.duplicateOpenDates++;
      parent.dates.add(h.date);
    }
  });
  summary.hearings=hearings.size;
  summary.legacy=legacy.length;
  const day = offset => new Date(Date.parse(readTime)+19800000+offset*86400000).toISOString().slice(0,10);
  const urgent = {today:0,tomorrow:0,days2to7:0,later:0,past:0};
  const result = {project,indiaDate:day(0),cases:cases.size,canonical:hearings.size,legacy:legacy.length,
    missing:0,matchedButDifferent:0,missingParent:0,inactiveParent:0,completed:0,invalid:0,
    completionUnknown:0,anotherOpenMatch:0,coveredByCaseDate:0,unlisted:urgent,
    summaryOnly:0,summaryMissing:0,summaryDifferent:0,summaryOnlyUrgent:0};
  for(const [key,id,h,ws] of legacy) {
    const now=hearings.get(key);
    if(now) {
      if(now.caseId!==id||now.date!==h.date||now.completed!==h.completed) result.matchedButDifferent++;
      continue;
    }
    result.missing++;
    const c=cases.get(ws+'/'+id);
    if(!c) {result.missingParent++;continue;}
    if(c.deletedAt||c.status==='Closed') {result.inactiveParent++;continue;}
    if(h.completed===true) {result.completed++;continue;}
    if(h.completed!==false) result.completionUnknown++;
    const d=h.date;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d))||
      new Date(d).toISOString().slice(0,10)!==d) {result.invalid++;continue;}
    if(c.dates.has(d)) result.anotherOpenMatch++;
    else if(c.nextHearingDate===d) result.coveredByCaseDate++;
    else urgent[d<day(0)?'past':d===day(0)?'today':d===day(1)?'tomorrow':d<=day(7)?'days2to7':'later']++;
  }
  for(const c of cases.values()) {
    if(c.deletedAt||c.status==='Closed') continue;
    const first=[...c.dates].sort()[0];
    if(!first && c.nextHearingDate) {
      result.summaryOnly++;
      if([day(0),day(1)].includes(c.nextHearingDate)) result.summaryOnlyUrgent++;
    } else if(first && !c.nextHearingDate) result.summaryMissing++;
    else if(first && first!==c.nextHearingDate) result.summaryDifferent++;
  }
  console.log(JSON.stringify(result));
} catch(e) {
  console.error('Incomplete scan',/^HTTP \d+$/.test(e.message)?e.message:'check authentication and configuration');
  process.exitCode=1;
}
