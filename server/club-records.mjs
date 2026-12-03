import {unlistedPhotoSources} from './photo-curation.mjs';
import {archiveAwards, archiveVideos, reviewedResults} from './records-data.mjs';

function recordEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
}

function dateParts(date) {
  return /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(date || '') ? date.split('-') : [];
}

function archiveDateKey(date) {
  const [year='9999',month='99',day='99'] = dateParts(date);
  return [year,month,day].join('-');
}

function dateMarkup(date) {
  const [year,month,day] = dateParts(date);
  if (!year) return '날짜 미확인';
  return '<time datetime="'+date+'">'+year+'년'+(month?' '+Number(month)+'월':'')+(day?' '+Number(day)+'일':'')+'</time>';
}

function rowYoutubeId(value) {
  try {
    const url = new URL(value);
    if (!['www.youtube.com', 'youtube.com', 'm.youtube.com', 'youtu.be'].includes(url.hostname)) return '';
    const id = url.hostname === 'youtu.be' ? url.pathname.slice(1) : url.searchParams.get('v');
    return /^[a-zA-Z0-9_-]{11}$/.test(id || '') ? id : '';
  } catch { return ''; }
}

function typedMemberResult(row) {
  const [placing, ...people] = (row.placing || '').split(/\s+\|\s+/);
  const names = (row.member_names || people.join(' ')).split(/\s*[,·]\s*/).filter(Boolean);
  return {date:row.date,event:row.title,division:row.category,placing,members:names,photoId:row.visible_photo_id};
}

export function publicRecordRows(kind, live=[]) {
  const baselines = new Map(reviewedResults.map(seed => [seed.sourceId,seed]));
  const overrides = new Map(live.filter(row => row.source_id).map(row => [row.source_id,row]));
  let rows;
  if (kind === 'honours') {
    const needsReplacement = row => {
      const seed = baselines.get(row.source_id);
      return !seed || (row.edited && ['title','date','category','placing'].some(key => row[key] !== seed[key]));
    };
    rows = [];
    for (const entry of archiveAwards) {
      const row = overrides.get(entry.sourceId);
      if (!row) { rows.push(entry); continue; }
      if (row.deleted || needsReplacement(row)) continue;
      if (!row.edited) { rows.push(entry); continue; }
      const details = typedMemberResult(row);
      rows.push({...entry, members:details.members.length ? details.members : entry.members,
        photoId:details.photoId || entry.photoId});
    }
    for (const row of live) {
      if (row.deleted || !row.placing || !needsReplacement(row)) continue;
      const entry = typedMemberResult(row);
      if (/(?:^|\s)8\s*강(?:전)?(?:\s*진출)?\s*$/.test(entry.placing)) continue;
      entry.placing = entry.placing.replace(/(^|\s)(?:4\s*강(?:전)?(?:\s*진출)?|공동\s*3\s*위)\s*$/, '$1입상');
      rows.push(entry);
    }
  } else {
    const videos = new Map();
    for (const video of archiveVideos) {
      const row = overrides.get(video.sourceId);
      if (!row || (!row.deleted && (!row.edited || rowYoutubeId(row.youtube) === video.id))) videos.set(video.id,video);
    }
    for (const row of live) {
      const id = rowYoutubeId(row.youtube);
      if (!row.deleted && id && !videos.has(id)) videos.set(id,{id,title:row.title,date:row.date,dateType:'event'});
    }
    rows = [...videos.values()];
  }
  return rows.sort((a,b) => archiveDateKey(a.startDate || a.date).localeCompare(archiveDateKey(b.startDate || b.date)) ||
    (a.event || a.title).localeCompare(b.event || b.title,'ko'));
}

function awardMarkup(row) {
  const photo = /^[\da-f-]{36}$/i.test(row.photoId || '') ? '/api/honours/photos/'+row.photoId+'/thumb' : '';
  const image = photo ? '<a class="record-image" href="'+photo+'" aria-label="'+recordEscape(row.event)+' 입상 사진 보기"><img loading="lazy" width="320" height="220" src="'+photo+'" alt=""></a>' : '';
  let when = dateMarkup(row.date);
  if (dateParts(row.startDate).length===3 && dateParts(row.endDate).length===3) {
    when = dateMarkup(row.startDate)+' ~ '+dateMarkup(row.endDate);
  }
  const title = recordEscape(row.event);
  // Only curated public competition sources are stored on an archive row.
  const titleMarkup = row.sourceUrl && row.sourceUrl.startsWith('https://') ? '<a href="'+recordEscape(row.sourceUrl)+'" target="_blank" rel="noopener noreferrer">'+title+'</a>' : title;
  const meta = [row.division,row.placing].filter(Boolean).map(recordEscape).join(' · ');
  const people = [row.team, ...row.members]
    .map(name => name?.trim())
    .filter(name => name && name !== '미확인' && name !== '회원명 미확인')
    .map(recordEscape).join(' · ');
  const peopleMarkup = people ? '<p class="record-people">'+people+'</p>' : '';
  return '<li class="record-row">'+image+'<div class="record-main"><p class="record-date">'+when+'</p><h3 class="record-title">'+titleMarkup+'</h3><p class="record-meta">'+meta+'</p>'+peopleMarkup+'</div></li>';
}

function videoMarkup(row) {
  const url = 'https://www.youtube.com/watch?v='+row.id;
  const external = ' target="_blank" rel="noopener noreferrer"';
  const date = dateParts(row.date).length ? dateMarkup(row.date)+' '+(row.dateType==='upload'?'게시':'경기') : '날짜 미확인';
  return '<li class="record-row"><a class="record-image" href="'+url+'"'+external+' aria-label="'+recordEscape(row.title)+' 유튜브에서 보기"><img width="320" height="180" loading="lazy" referrerpolicy="no-referrer" src="https://i.ytimg.com/vi/'+row.id+'/mqdefault.jpg" alt=""></a><div class="record-main"><p class="record-date">'+date+'</p><h3 class="record-title"><a href="'+url+'"'+external+'>'+recordEscape(row.title)+'</a></h3>'+(row.channel?'<p class="record-meta">'+recordEscape(row.channel)+'</p>':'')+'</div></li>';
}

export function renderClubRecords(template,kind,live=[],withdrawn=new Set()) {
  const rows = publicRecordRows(kind,live);
  const groups = new Map();
  for (const row of rows) {
    const year = dateParts(row.date)[0] || 'unknown';
    if (!groups.has(year)) groups.set(year,[]);
    groups.get(year).push(row.photoId && withdrawn.has(row.photoId) ? {...row,photoId:null} : row);
  }
  const label = year => year === 'unknown' ? '날짜 미확인' : year;
  const years = [...groups.keys()].map(year => '<a href="#year-'+year+'">'+label(year)+'</a>').join('');
  const heading = '<p class="record-count">'+(kind==='honours'?'입상 기록 '+rows.length+'건':'경기 영상 '+rows.length+'편')+'</p>';
  const nav = years ? '<nav class="records-index" aria-label="연도별 바로가기">'+years+'</nav>' : '';
  const sections = [...groups].map(([year,items]) => '<section class="records-section" aria-labelledby="year-'+year+'"><h2 id="year-'+year+'">'+label(year)+'</h2><ul class="record-list">'+items.map(kind==='honours'?awardMarkup:videoMarkup).join('')+'</ul></section>').join('');
  return template.replace('<!--CLUB_RECORDS-->',()=>heading+nav+sections);
}

async function liveClubRecords(database, photoId) {
  const query = 'SELECT r.source_id,r.title,r.date,r.category,r.placing,r.youtube,r.edited,r.deleted,r.member_names, '+
    'p.id AS visible_photo_id,p.source_id AS photo_source_id FROM results r '+
    'LEFT JOIN photos p ON r.photo_id=p.id AND p.deleted=0';
  let stmt;
  if (photoId) {
    // Include edits/removals of archive awards originally showing this photo,
    // plus live awards that now point at it.
    const seedIds = archiveAwards.filter(row=>row.photoId===photoId && row.sourceId).map(row=>row.sourceId);
    stmt = database.prepare(query+' WHERE r.photo_id=? OR r.source_id IN (SELECT value FROM json_each(?))')
      .bind(photoId,JSON.stringify(seedIds));
  } else stmt = database.prepare(query);
  const {results} = await stmt.all();
  const excluded = new Set(unlistedPhotoSources);
  return results.map(row => excluded.has(row.photo_source_id) ? {...row,visible_photo_id:null} : row);
}

export async function isPublicHonoursPhoto(database,photoId) {
  const live = await liveClubRecords(database,photoId);
  return publicRecordRows('honours',live).some(row=>row.photoId===photoId);
}

export async function serveClubRecords(template,kind,env) {
  let rows=[];
  const withdrawn = new Set();
  if (env.DB) {
    try {
      rows = await liveClubRecords(env.DB);
      if (kind === 'honours') {
        const photos = archiveAwards.map(item => item.photoId).filter(Boolean);
        const hidden = await env.DB.prepare('SELECT id FROM photos WHERE deleted<>0 AND id IN (SELECT value FROM json_each(?))')
          .bind(JSON.stringify(photos)).all();
        for (const photo of hidden.results) withdrawn.add(photo.id);
      }
    } catch {
      // The independently verified archive is also available while the member database is offline.
    }
  }
  return renderClubRecords(template,kind,rows,withdrawn);
}
