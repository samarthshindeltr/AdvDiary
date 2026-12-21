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
import { createHash } from 'node:crypto';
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
const cases = new Map(), hearings = new Map(), legacy = [], audited = new Set(), owners = new Set();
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
async function optional(fn) {
  try {return await fn();} catch(e) {return /^HTTP \d+$/.test(e.message)?e.message:'unverified';}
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
  await scan('casePrivacyAudits','feeFieldsRemoved',(p,d)=>{
    if(p.length===2 && d.feeFieldsRemoved===true && owners.has(p[1])) audited.add(p[1]);
  });
  summary.cleared=audited.size;
  await scan('members','role status',(p,d)=>{
    if(p[0]==='workspaces' && p.length===4 && d.status==='active' && d.role==='junior') summary.juniors++;
  });
  await scan('hearings','date caseId completed ownerId',(p,h)=>{
    const [root,ws,col,id]=p;
    if(root==='users' && col==='cases' && p.length===6) {
      const key=/^initial-\d{4}-\d{2}-\d{2}$/.test(p[5])?'initial-'+id+'-'+p[5].slice(8):p[5];
      legacy.push([ws+'/'+key,id,h]);return;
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
  for(const [key,id,h] of legacy) {
    const now=hearings.get(key);
    if(!now) summary.missingCanonical++;
    else if(now.caseId!==id||now.date!==h.date||now.completed!==h.completed) summary.legacyMismatch++;
  }
  for(const c of cases.values()) {
    if(!c.deletedAt && c.status!=='Closed' && (c.nextHearingDate??null)!==([...c.dates].sort()[0]??null))
      summary.nextDateMismatch++;
  }
  if(!local){
    const db=base.replace(/\/documents\/$/,'');
    // Recent monitoring counts are an estimate, not a billing or quota measurement.
    for (const target of [project,'adv-diary-staging']) {
      const usage={};
      for (const kind of ['read','write','delete']) {
        usage[kind]=await optional(async()=>{
          const url=new URL('https://monitoring.googleapis.com/v3/projects/'+target+'/timeSeries');
          url.searchParams.set('filter','metric.type="firestore.googleapis.com/document/'+kind+'_count"');
          url.searchParams.set('interval.startTime',new Date(Date.parse(readTime)-86400000).toISOString());
          url.searchParams.set('interval.endTime',readTime);
          url.searchParams.set('aggregation.alignmentPeriod','3600s');
          url.searchParams.set('aggregation.perSeriesAligner','ALIGN_SUM');
          const r=await request(url);
          if(r.nextPageToken||r.executionErrors?.length) return 'partial';
          if(!r.timeSeries?.length) return 'no samples';
          return r.timeSeries.flatMap(t=>t.points).reduce((n,p)=>n+Number(p.value.int64Value??p.value.doubleValue),0);
        });
      }
      summary[target+'-24h']=usage;
    }
    summary.schedules=await optional(async()=> (await request(db+'/backupSchedules')).backupSchedules?.length??0);
    summary.pitr=await optional(async()=> (await request(db)).pointInTimeRecoveryEnablement??'unspecified');
    summary.latestReadyBackup=await optional(async()=>{
      const r=await request('https://firestore.googleapis.com/v1/projects/'+project+'/locations/-/backups');
      if(r.nextPageToken||r.unreachable?.length) return 'incomplete';
      return (r.backups??[]).filter(b=>b.database==='projects/'+project+'/databases/(default)'&&b.state==='READY')
        .map(b=>b.snapshotTime).sort().at(-1)??'none';
    });
    summary.rules=await optional(async()=>{
      const api='https://firebaserules.googleapis.com/v1/';
      const release=await request(api+'projects/'+project+'/releases/cloud.firestore');
      const files=(await request(api+release.rulesetName)).source.files;
      if(files.length!==1) return 'different';
      const digest=createHash('sha256').update(files[0].content.replaceAll('\r\n','\n')).digest('hex');
      return ({'9510cc41a0992f8bb3ced75f04f53490d926ef674921d513f7ae6291710d9fb1':'main',
        '43e36f561945575b56fec685f17adbe16fd3456dcb965d56fab282284d90d459':'PR6'})[digest]??'different';
    });
  }
  console.log(JSON.stringify(summary));
} catch(e) {
  console.error('Incomplete scan',/^HTTP \d+$/.test(e.message)?e.message:'check authentication and configuration');
  process.exitCode=1;
}
