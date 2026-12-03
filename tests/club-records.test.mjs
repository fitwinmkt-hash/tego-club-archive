import assert from 'node:assert/strict';
import test from 'node:test';
import {publicRecordRows, renderClubRecords, serveClubRecords} from '../server/club-records.mjs';
import {archiveAwards, archiveVideos, reviewedResults} from '../server/records-data.mjs';

const shell = '<main><!--CLUB_RECORDS--></main>';
const sourceId = 'unit-test-award';
const seed = {sourceId,date:'2023-05-10',event:'테스트 대회 A',division:'복식',placing:'우승',members:[]};
const baseline = {sourceId,title:seed.event,date:seed.date,category:seed.division,placing:seed.placing};
const testVideos = [
  {sourceId,id:'EXAMPLE0001',title:'테스트 경기 A',date:'2024',dateType:'event'},
  {id:'EXAMPLE0002',title:'테스트 경기 B',date:'2023-09',dateType:'upload'}
];
const extras = new Map([
  [archiveAwards,[seed,{date:'2022',event:'테스트 대회 B',placing:'우승',members:[]}]],
  [reviewedResults,[baseline]],
  [archiveVideos,testVideos]
]);
test.before(() => { for (const [target,entries] of extras) target.push(...entries); });
test.after(() => { for (const [target,entries] of extras) target.splice(-entries.length); });
test('public honours apply the same placement rules to member submissions and the archive', () => {
  const live = ['오픈부 8강 진출','4강 진출 | 김회원','공동3위','3위','우승']
    .map((placing,index)=>({title:'회원 대회 '+index,date:'2026-11-01',placing}));
  const rows = publicRecordRows('honours',live);
  const memberRows = rows.filter(row=>row.event.startsWith('회원 대회 '));
  assert.deepEqual(memberRows.map(row=>row.placing),['입상','입상','3위','우승']);
  assert.deepEqual(memberRows[0].members,['김회원']);
  assert.ok(rows.every(row=>!['8강','4강','4강 진출','공동 3위'].includes(row.placing)));
});

test('both public collections are chronological, retain partial dates and link each video once', () => {
  for (const kind of ['honours','videos']) {
    const rows = publicRecordRows(kind);
    assert.ok(rows.length>=2);
    const dates=rows.map(row=>(row.startDate || row.date || '9999').padEnd(10,'~'));
    assert.deepEqual(dates,[...dates].sort());
    assert.doesNotMatch(renderClubRecords(shell,kind),/<!--CLUB_RECORDS-->|\/members\?|>undefined</);
  }
  assert.equal(archiveVideos.length,new Set(archiveVideos.map(row=>row.id)).size);
  for (const row of archiveVideos) assert.match(row.id,/^[a-zA-Z0-9_-]{11}$/);
  for (const row of archiveAwards) {
    assert.ok(row.event && row.placing && Array.isArray(row.members));
    if (row.photoId) assert.match(row.photoId,/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/);
  }
});

test('member results are visible anonymously without account information and follow edits and removal', async () => {
  assert.ok(reviewedResults.some(row=>row.sourceId===seed.sourceId));
  const memberRow={source_id:null,title:'클럽 결승 <test>',date:'2024-05-03',category:'단체전',placing:'준우승 | 선수갑, 선수을',youtube:'https://www.youtube.com/watch?v=AAAAAAAAAAA',owner_name:'UNPUBLISHED-OWNER',email:'UNPUBLISHED-EMAIL'};
  const changed={...memberRow,source_id:seed.sourceId,edited:1};
  const awards=publicRecordRows('honours',[changed]);
  assert.equal(awards.some(row=>row.sourceId===seed.sourceId),false);
  assert.deepEqual(awards.find(row=>row.event===memberRow.title).members,['선수갑','선수을']);
  assert.equal(publicRecordRows('honours',[{...changed,deleted:1}]).some(row=>row.event===memberRow.title),false);
  const seeded={...memberRow,source_id:seed.sourceId,edited:0};
  assert.equal(publicRecordRows('honours',[seeded]).length,archiveAwards.length);
  const original=reviewedResults.find(row=>row.sourceId===seed.sourceId);
  const videoEdit={...original,source_id:seed.sourceId,edited:1,youtube:'https://www.youtube.com/watch?v=BBBBBBBBBBB'};
  assert.equal(publicRecordRows('honours',[videoEdit]).length,archiveAwards.length);
  assert.ok(publicRecordRows('honours',[videoEdit]).some(row=>row.sourceId===seed.sourceId));
  const html=await serveClubRecords(shell,'honours',{DB:{prepare(){return {all:async()=>({results:[memberRow]})};}}});
  assert.match(html,/클럽 결승 &lt;test&gt;/);
  assert.doesNotMatch(html,/UNPUBLISHED/);
  const withPhoto={...memberRow,placing:'우승',member_names:'회원가,회원나',visible_photo_id:'12345678-aaaa-bbbb-cccc-111111111111'};
  const newHtml=renderClubRecords(shell,'honours',[withPhoto]);
  assert.match(newHtml,/회원가 · 회원나/);
  assert.match(newHtml,/src="\/api\/honours\/photos\/12345678-aaaa-bbbb-cccc-111111111111\/thumb"/);
  assert.doesNotMatch(newHtml,/["']\/api\/photos\//);
  const rendered=renderClubRecords(shell,'videos',[memberRow,{...memberRow}]);
  assert.equal((rendered.match(/src="https:\/\/i\.ytimg\.com\/vi\/AAAAAAAAAAA/g)||[]).length,1);
  assert.equal(await serveClubRecords(shell,'honours',{DB:{prepare(){throw new Error('offline');}}}),renderClubRecords(shell,'honours'));
});
