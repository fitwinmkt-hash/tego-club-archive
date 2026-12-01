// Published competition dates reviewed on 2026-11-29 (Asia/Seoul).
// End dates are inclusive. A KTA date range is the organizer's competition window.
const kata = 'https://kata-tennis.com/tournaments';
const kta = 'https://join.kortennis.or.kr/sportsForAll/sportsForAll.do';
const kato = id => 'https://kato.kr/openGame/' + id;
const events = [];
function add(org, title, start, end, detail, location, source, time = '') {
  events.push({ org, title, start, end: end || start, detail, location, source, time });
}
function division(id, title, date, detail, location) {
  add('KATO', title, date, date, detail, location, kato(id), '09:00');
}
for (const [date, title, detail] of [
  ['2026-11-06','파주시장배','개나리부'], ['2026-11-07','파주시장배','신인부 · 베테랑부'],
  ['2026-11-08','파주시장배','국화부 · 오픈부'], ['2026-11-12','하나은행컵','국화부 · 올림픽'],
  ['2026-11-20','철원여명배','개나리부'], ['2026-11-21','안산시장배','신인부'],
  ['2026-11-22','철원여명배','신인부'], ['2026-11-23','안산시장배','개나리부'],
  ['2026-11-24','안산시장배','국화부'], ['2026-11-25','한성백제배','개나리부'],
  ['2026-11-26','한성백제배','개나리부'], ['2026-11-27','레코드오픈','개나리부'],
  ['2026-11-28','레코드오픈','오픈부'], ['2026-11-29','레코드오픈','신인부']
]) add('KATA', title, date, date, detail, '', kata);

for (const [date, detail] of [['2026-11-27','국화부'],['2026-11-28','개나리부'],['2026-11-29','챌린저부']]) {
  division('0334','제3회 생거진천군수배',date,detail,'진천스포츠타운 테니스코트 외');
}
for (const [date, detail] of [['2026-11-28','국화부'],['2026-11-29','개나리부']]) {
  division('0333','제5회 대전 백목련 단미배',date,detail,'충남대학교 테니스코트 외');
}
division('0335','수원시테니스협회장배','2026-11-30','개나리부','수원 만석공원 외');
division('0327','제5회 구미 금오산배','2026-12-05','개나리부 · 마스터스부','금오테니스장 외');
division('0327','제5회 구미 금오산배','2026-12-06','챌린저부 · 국화부','금오테니스장 외');
division('0324','제3회 문경 에이스배','2026-12-12','개나리부','문경 영강테니스장 외');
for (const [date, detail] of [['2027-01-20','개나리부'],['2027-01-21','국화부 · 베테랑부'],['2027-01-22','혼합복식부'],['2027-01-23','마스터스부'],['2027-01-24','챌린저부']]) {
  division('0337','제23회 서귀포칠십리',date,detail,'서귀포테니스장 외');
}
add('KTA','제20회 경북드림밸리 전국동호인테니스대회','2026-11-27','2026-12-05','대회 기간 · CA그룹','김천종합스포츠타운 테니스장',kta);
add('KTA','제25회 거제시장배 전국동호인테니스대회','2026-12-04','2026-12-06','대회 기간 · CA그룹','거제 삼성테니스장 외',kta);
add('KTA','공룡나라고성군수배 전국동호인테니스대회','2026-12-18','2026-12-20','대회 기간 · FU그룹','경남 고성군 스포츠파크 테니스장 외',kta);

export const tournaments = events.sort((a,b) => a.start.localeCompare(b.start) || a.org.localeCompare(b.org) || a.title.localeCompare(b.title));
