// ═══════════════════════════════════════════════════════════════
// 보험 고객 관리툴 — Google Apps Script 서버 (보안 강화판)
//
//  · 모든 관리 요청은 비밀 키(SECRET_KEY)가 있어야 함 (POST 본문으로 전달)
//  · doGet 은 데이터를 주지 않음 (안내 문구만)
//  · 고객 링크는 "고객별 토큰"으로 그 고객 데이터만 조회 (getCustomerView)
//  · 저장은 개정번호(rev) 확인 + 잠금 + 줄어듦 방지 + 하루 1회 자동 백업
//
//  처음 설정:  createSecretKey() 를 한 번 실행 → 실행 로그의 키를 복사
//  키가 새면:  rotateSecretKey() 로 교체 (모든 기기에서 새 키 재입력)
// ═══════════════════════════════════════════════════════════════

const ROOT_FOLDER  = '보험관리툴';
const DATA_FILE    = '보험관리툴_데이터.json';
const PDF_SUB      = '제안서';
const BACKUP_SUB   = '백업';
const KEEP_DAYS    = 30;                    // 백업 보관 일수 (2026-11-12: 14 → 30일)
const MAX_JSON_LEN = 10 * 1024 * 1024;      // 데이터 파일 상한
const MAX_B64_LEN  = 22 * 1024 * 1024;      // PDF(base64) 상한 ≈ 16MB
const TZ           = 'Asia/Seoul';

// ── 진입점 ─────────────────────────────────────────
function doGet(e) {
  return out({ ok: false, error: 'POST로만 사용할 수 있어요.' });
}

function doPost(e) {
  let body;
  try { body = JSON.parse((e && e.postData && e.postData.contents) || ''); }
  catch (_) { return out({ ok: false, error: '잘못된 요청이에요.' }); }
  if (!isObj(body) || typeof body.action !== 'string') {
    return out({ ok: false, error: '잘못된 요청이에요.' });
  }

  try {
    // 고객 링크: 관리 키 대신 고객별 토큰으로 인증
    if (body.action === 'getCustomerView') return out(getCustomerView(body));

    // 그 외 모든 동작은 비밀 키 필요
    if (!checkKey(body.key)) {
      Utilities.sleep(300);
      return out({ ok: false, error: 'unauthorized' });
    }
    switch (body.action) {
      case 'ping':       return out({ ok: true });
      case 'meta':       return out(metaInfo());
      case 'load':       return out(loadData());
      case 'save':       return out(saveData(body));
      case 'uploadFile': return out(handleUpload(body));
      case 'listBackups': return out(listBackups());
      case 'getBackup':  return out(getBackup(body));
      case 'checkTrialGuard': return out(handleCheckTrialGuard(body));
      default:           return out({ ok: false, error: '알 수 없는 요청이에요.' });
    }
  } catch (err) {
    return out({ ok: false, error: String((err && err.message) || err) });
  }
}

// ── 비밀 키 ────────────────────────────────────────
function secretKey() {
  return PropertiesService.getScriptProperties().getProperty('SECRET_KEY') || '';
}

// 길이 확인 후 끝까지 비교 (조기 종료 없음)
function safeEqual(a, b) {
  a = String(a == null ? '' : a);
  b = String(b == null ? '' : b);
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function checkKey(k) {
  const s = secretKey();
  if (!s || s.length < 32) return false;      // 미설정이면 전부 거절
  return safeEqual(k, s);
}

function newKey() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');  // 64자
}

function createSecretKey() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('SECRET_KEY')) {
    Logger.log('이미 비밀 키가 있어요. 바꾸려면 rotateSecretKey() 를 실행하세요.');
    return;
  }
  const key = newKey();
  props.setProperty('SECRET_KEY', key);
  Logger.log('비밀 키 (앱의 ⚙️ 서버 설정에 입력, 다른 곳에 공유 금지):\n' + key);
}

function rotateSecretKey() {
  const key = newKey();
  PropertiesService.getScriptProperties().setProperty('SECRET_KEY', key);
  Logger.log('새 비밀 키 (모든 기기에서 다시 입력해야 해요):\n' + key);
}

// ── 데이터 읽기/검증 ────────────────────────────────
function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

function readData(file) {
  const txt = file.getBlob().getDataAsString();
  let d;
  try { d = JSON.parse(txt); }
  catch (_) {
    // 비어 있는 새 파일이 아니라면 손상으로 보고 중단 (빈 데이터로 덮어쓰지 않도록)
    if (txt && txt.trim().length > 2) {
      throw new Error('데이터 파일을 읽을 수 없어요. 드라이브의 백업 폴더를 확인해주세요.');
    }
    d = {};
  }
  if (!isObj(d)) d = {};
  d.contracts = Array.isArray(d.contracts) ? d.contracts : [];
  d.monthly   = Array.isArray(d.monthly)   ? d.monthly   : [];
  d.groups    = isObj(d.groups)    ? d.groups    : {};
  d.coverages = isObj(d.coverages) ? d.coverages : {};
  d.memos     = isObj(d.memos)     ? d.memos     : {};
  d.shares    = isObj(d.shares)    ? d.shares    : {};
  d.tombstones = isObj(d.tombstones) ? d.tombstones : {};
  d.settings  = isObj(d.settings)  ? d.settings  : {};
  d.reminders = isObj(d.reminders) ? d.reminders : {};
  d.rev       = Number(d.rev) || 0;
  return d;
}

function metaInfo() {
  const d = readData(getDataFile());
  return {
    ok: true, rev: d.rev, savedAt: d.savedAt || '',
    counts: {
      contracts: d.contracts.length,
      customers: Object.keys(d.coverages).length,
      memos: Object.keys(d.memos).length
    }
  };
}

function loadData() {
  const d = readData(getDataFile());
  return { ok: true, rev: d.rev, data: d };
}

// ── 저장 (개정번호 확인 + 잠금 + 줄어듦 방지 + 백업) ───
function saveData(body) {
  const inc = body.data;
  if (!isObj(inc)) return { ok: false, error: '잘못된 데이터예요.' };
  if (!Array.isArray(inc.contracts) || !Array.isArray(inc.monthly) ||
      !isObj(inc.groups) || !isObj(inc.coverages) || !isObj(inc.memos)) {
    return { ok: false, error: '데이터 모양이 올바르지 않아요.' };
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    return { ok: false, error: '다른 저장이 진행 중이에요. 잠시 후 다시 시도해주세요.' };
  }
  try {
    const file = getDataFile();
    const cur  = readData(file);
    const force = body.force === true;

    // 앱이 마지막으로 본 개정번호와 다르면 덮어쓰지 않고 서버 데이터를 돌려줌
    if (!force && Number(body.baseRev) !== cur.rev) {
      return { ok: false, conflict: true, rev: cur.rev, data: cur };
    }

    // 줄어듦 방지: 계약 수 / 고객(보장분석) 수가 절반 아래로 줄면 중단
    if (!force) {
      const shrunk = (before, after) => before >= 4 && after < before / 2;
      if (shrunk(cur.contracts.length, inc.contracts.length) ||
          shrunk(Object.keys(cur.coverages).length, Object.keys(inc.coverages).length)) {
        return { ok: false, error: 'shrink', rev: cur.rev };
      }
    }

    const next = {
      contracts: inc.contracts,
      monthly:   inc.monthly,
      groups:    inc.groups,
      coverages: inc.coverages,
      memos:     inc.memos,
      shares:    isObj(inc.shares) ? inc.shares : cur.shares,          // 칸이 없는 저장(옛 화면)이면 기존 값 유지
      tombstones: isObj(inc.tombstones) ? inc.tombstones : cur.tombstones,
      settings:  isObj(inc.settings)  ? inc.settings  : cur.settings,
      // 날짜 알림 (고객 화면에는 절대 안 보냄). 이 칸을 모르는 옛 화면이 저장하면 칸이 아예 없으니 기존 알림을 유지
      reminders: isObj(inc.reminders) ? inc.reminders : cur.reminders,
      version:   2,
      rev:       cur.rev + 1,
      savedAt:   new Date().toISOString()
    };
    const text = JSON.stringify(next);
    if (text.length > MAX_JSON_LEN) return { ok: false, error: '데이터가 너무 커요.' };

    // 계약·보장분석 고객이 줄어드는 저장(삭제·합치기 등)은 하루 백업과 별개로 항상 직전 상태를 남김
    const fewer = inc.contracts.length < cur.contracts.length || Object.keys(inc.coverages).length < Object.keys(cur.coverages).length;
    backupBefore(file, force, fewer);
    file.setContent(text);
    return { ok: true, rev: next.rev, savedAt: next.savedAt };
  } finally {
    lock.releaseLock();
  }
}

// ── 백업 (하루 1회, 30일 보관 / 복원 저장 직전엔 항상) ─
function backupBefore(file, force, fewer) {
  const folder = getFolder(BACKUP_SUB, getRoot());
  const now = new Date();
  const day = Utilities.formatDate(now, TZ, 'yyyy-MM-dd');
  let name;
  if (force) {
    name = '보험관리툴_데이터_' + day + '_' + Utilities.formatDate(now, TZ, 'HHmmss') + '_복원전.json';
  } else if (fewer) {
    name = '보험관리툴_데이터_' + day + '_' + Utilities.formatDate(now, TZ, 'HHmmss') + '_줄어들기전.json';
  } else {
    name = '보험관리툴_데이터_' + day + '.json';
    if (folder.getFilesByName(name).hasNext()) { pruneBackups(folder); return; }
  }
  file.makeCopy(name, folder);
  pruneBackups(folder);
}

// ── 백업 목록 / 꺼내기 (앱의 "☁️ 서버 백업에서 되돌리기") ─────
const BACKUP_NAME = /^보험관리툴_데이터_[0-9]{4}-[0-9]{2}-[0-9]{2}(_[0-9]{6}_(복원전|줄어들기전))?\.json$/;
function listBackups() {
  const folder = getFolder(BACKUP_SUB, getRoot());
  pruneBackups(folder);                        // 목록을 열 때도 30일 지난 백업을 정리 (저장이 없어도 보관 기간이 지켜지게)
  const it = folder.getFiles(), files = [];
  while (it.hasNext()) { const f = it.next(); if (BACKUP_NAME.test(f.getName())) files.push(f); }
  files.sort(function (a, b) { return b.getDateCreated().getTime() - a.getDateCreated().getTime(); });
  const list = files.slice(0, 60).map(function (f) {
    let c = null, p = null;
    try { const d = JSON.parse(f.getBlob().getDataAsString()); c = Array.isArray(d.contracts) ? d.contracts.length : null; p = isObj(d.coverages) ? Object.keys(d.coverages).length : null; } catch (_) {}
    return { name: f.getName(), at: f.getDateCreated().toISOString(), contracts: c, people: p };
  });
  return { ok: true, backups: list };
}
function getBackup(body) {
  const name = String((body && body.name) || '');
  if (!BACKUP_NAME.test(name)) return { ok: false, error: '백업 이름이 올바르지 않아요.' };
  const it = getFolder(BACKUP_SUB, getRoot()).getFilesByName(name);
  if (!it.hasNext()) return { ok: false, error: '그 백업을 찾지 못했어요.' };
  let d;
  try { d = JSON.parse(it.next().getBlob().getDataAsString()); } catch (_) { return { ok: false, error: '백업 파일을 읽지 못했어요.' }; }
  if (!isObj(d) || !Array.isArray(d.contracts)) return { ok: false, error: '백업 파일 모양이 올바르지 않아요.' };
  return { ok: true, name: name, data: d };
}

function pruneBackups(folder) {
  const limit = Date.now() - KEEP_DAYS * 86400000;
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (f.getDateCreated().getTime() < limit) f.setTrashed(true);
  }
}

// ── 고객 링크: 토큰이 그 고객을 정하고, 그 고객 데이터만 반환 ────
// 링크에 들어 있는 이름은 화면 표시용일 뿐 믿지 않아요 → 이름을 바꿔도 링크는 그대로 열려요.
// shares 의 열쇠는 가입자 고유 번호(pid_…) 이고, 번호가 생기기 전의 예전 링크(열쇠가 이름)도 그대로 열려요.
function isPidKey(k) { return /^pid_[a-z0-9_]+$/.test(String(k)); }

// 고객 화면에 보내는 보장분석 기록: 화면이 쓰는 칸만 골라서 (2026-11-15 점검)
// 예전엔 기록을 통째로 보내서, 리모델링 계획(어떤 보험을 해지할지)·공개 전 비교 초안·생년월일·
// 계약자 이름·다른 가족 이름이 고객 브라우저에 그대로 내려갔어요.
function pickKeys(o, keys) {
  const out = {};
  if (!isObj(o)) return out;
  keys.forEach(function (k) { if (o[k] !== undefined) out[k] = o[k]; });
  return out;
}
function customerItem(it) {
  return isObj(it) ? pickKeys(it, ['name', 'amount', 'unit', 'price', 'std']) : null;
}
function customerBm(b) {
  if (!isObj(b)) return undefined;
  const o = pickKeys(b, ['id', 'type', 'gen', 'issue', 'maturity', 'insured', 'paid', 'total', 'done', 'paidAmt', 'remainAmt', 'payEnd', 'terms', 'warning']);
  if (Array.isArray(b.extra)) {                                          // 다른 피보험자(가족)의 특약·이름은 빼요
    o.extra = b.extra.filter(function (x) { return isObj(x) && !x.who; })
      .map(function (x) { return pickKeys(x, ['name', 'amount', 'st', 'until']); });
  }
  return o;
}
function customerPolicy(p, withProposal) {
  if (!isObj(p)) return null;
  const o = pickKeys(p, ['id', 'co', 'n', 'name', 'pr', 'price', 'payPeriod', 'covPeriod', 'renewable', 'termsUrl']);
  o.items = Array.isArray(p.items) ? p.items.map(customerItem).filter(Boolean) : [];
  if (isObj(p.bm)) o.bm = customerBm(p.bm);
  if (withProposal) o.proposalUrl = driveUrlOnly(p.proposalUrl);       // 외부·기존 보험의 제안서 주소는 Drive 주소만
  return o;
}
function customerCoverage(rec) {
  if (!isObj(rec)) return { policies: [] };
  const out = pickKeys(rec, ['matrixView', 'matrixNames', 'itemOrder', 'covNameVer']);
  out.policies = Array.isArray(rec.policies) ? rec.policies.map(function (p) { return customerPolicy(p, false); }).filter(Boolean) : [];
  ['externalPolicies', 'otherPolicies'].forEach(function (f) {
    if (Array.isArray(rec[f])) out[f] = rec[f].map(function (p) { return customerPolicy(p, true); }).filter(Boolean);
  });
  if (isObj(rec.person) && rec.person.name) out.person = { name: String(rec.person.name) };
  const cs = rec.compareShare;                                           // 비교 분석은 "고객 공개"를 켠 것만, 공개한 숫자(snap)만
  if (isObj(cs) && cs.on === true && isObj(cs.snap)) out.compareShare = pickKeys(cs, ['make', 'on', 'blocks', 'note', 'snap']);
  return out;
}
// 제안서 파일 주소는 Google Drive 주소만 고객에게 보내요 (다른 주소·javascript: 같은 값은 빈 문자열로)
function driveUrlOnly(u) {
  return /^https:\/\/drive\.google\.com\//.test(String(u == null ? '' : u)) ? String(u) : '';
}

function personNameOfContracts(cs) {              // 가장 많이 쓰인 이름 (동률이면 최근 계약의 이름)
  // ⚠ index.html personNameOfContracts 와 쌍둥이 구현 — 로직을 바꾸면 양쪽을 같이 고칠 것
  const cnt = {};
  cs.forEach(function (c) { cnt[c.p] = (cnt[c.p] || 0) + 1; });
  let best = null;
  cs.slice().sort(function (a, b) { return (Number(b.id) || 0) - (Number(a.id) || 0); }).forEach(function (c) {
    if (best === null || cnt[c.p] > cnt[best]) best = c.p;
  });
  return best === null ? '' : String(best);
}

function getCustomerView(body) {
  const token = String(body.token == null ? '' : body.token);
  const d = readData(getDataFile());
  const has = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };

  // 모든 항목을 끝까지 비교해요 (일찍 멈추지 않음)
  let key = '';
  Object.keys(d.shares).forEach(function (k) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
    const t = String(d.shares[k]);
    if (safeEqual(token, t) && t.length >= 32) key = k;
  });
  if (!key) { Utilities.sleep(300); return { ok: false, error: 'invalid' }; }

  // 번호(pid_) 열쇠는 그 번호 그대로. 이름 열쇠(번호가 붙기 전의 옛 링크)는 번호가 없는 옛 기록만 —
  // 번호가 붙은 다른 사람(같은 이름의 다른 고객)의 계약이 옛 링크로 새지 않게 (2026-11-17 점검)
  const belongs = function (c) {
    if (!c) return false;
    if (isPidKey(key)) return c.pid === key;
    return c.p === key && !c.pid;
  };
  const all  = d.contracts.filter(belongs);
  const mine = all.filter(function (c) { return c.s === '계약완료'; });
  // 고객 화면에 필요한 최소 필드만 (계약자·그룹·메모 등은 제외). 제안서 주소는 Drive 주소만 보내요
  // — 사용자 결정(2026-11-06): 제안서는 설계사와 고객 모두 볼 수 있어야 한다
  const contracts = mine.map(function (c) {
    return { id: c.id, s: c.s, d: c.d, p: c.p, pid: c.pid || '', co: c.co, n: c.n, pr: c.pr,
             proposalUrl: driveUrlOnly(c.proposalUrl) };
  });
  const coverages = {};
  coverages[key] = customerCoverage(has(d.coverages, key) ? d.coverages[key] : null);
  // 관리 화면과 같은 담보 그룹으로 보이도록 그룹 설정만 전달 (다른 설정은 보내지 않음)
  const settings = {};
  if (isObj(d.settings.covGroups)) settings.covGroups = d.settings.covGroups;
  return {
    ok: true, key: key,
    name: isPidKey(key) ? personNameOfContracts(all) : key,
    contracts: contracts, coverages: coverages, settings: settings
  };
}

// ── PDF 업로드: 보험관리툴/제안서/고객이름/파일.pdf ─────
function handleUpload(body) {
  const b64 = String(body.base64 == null ? '' : body.base64);
  if (!b64 || b64.length > MAX_B64_LEN) {
    return { ok: false, error: '파일이 비어 있거나 너무 커요.' };
  }
  const bytes = Utilities.base64Decode(b64);
  // PDF 파일 머리글(%PDF-) 확인
  if (!(bytes.length > 5 && bytes[0] === 37 && bytes[1] === 80 && bytes[2] === 68 &&
        bytes[3] === 70 && bytes[4] === 45)) {
    return { ok: false, error: 'PDF 파일만 올릴 수 있어요.' };
  }
  let filename = sanitize(body.filename || '제안서.pdf');
  if (!/\.pdf$/i.test(filename)) filename += '.pdf';
  const customer = sanitize(body.customerFolder || '미분류');

  const dir = getFolder(customer, getFolder(PDF_SUB, getRoot()));
  const old = dir.getFilesByName(filename);
  while (old.hasNext()) old.next().setTrashed(true);

  const blob  = Utilities.newBlob(bytes, MimeType.PDF, filename);
  const saved = dir.createFile(blob);
  saved.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return {
    ok: true,
    viewUrl: saved.getUrl(),
    downloadUrl: 'https://drive.google.com/uc?export=download&id=' + saved.getId(),
    fileId: saved.getId(),
    path: ROOT_FOLDER + '/' + PDF_SUB + '/' + customer + '/' + filename
  };
}

// ── 드라이브 유틸 ───────────────────────────────────
function getRoot() { return getFolder(ROOT_FOLDER, null); }

function getFolder(name, parent) {
  const it = parent ? parent.getFoldersByName(name) : DriveApp.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  return parent ? parent.createFolder(name) : DriveApp.createFolder(name);
}

function getDataFile() {
  const root  = getRoot();
  const files = root.getFilesByName(DATA_FILE);
  if (files.hasNext()) return files.next();
  return root.createFile(
    DATA_FILE,
    JSON.stringify({ contracts: [], monthly: [], groups: {}, coverages: {}, memos: {}, shares: {}, rev: 0 }),
    MimeType.PLAIN_TEXT
  );
}

function sanitize(name) {
  return String(name == null ? '' : name)
    .replace(/[\u0000-\u001f\/\\:*?"<>|]/g, '_')
    .trim()
    .slice(0, 80) || '미분류';
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ── 무료 체험 · 경쟁사 방어 서버 경계 가드 ─────────────────
const GS_TRIAL_LIMIT = 5;
const GS_DISPOSABLE_DOMAINS = [
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'tempmail.com',
  'temp-mail.org', '10minutemail.com', 'yopmail.com', 'throwawaymail.com',
  'trashmail.com', 'getnada.com', 'sharklasers.com', 'maildrop.cc',
  'dispostable.com', 'fakeinbox.com', 'mintemail.com', 'mohmal.com',
  'tempail.com', 'emailondeck.com', 'burnermail.io', 'mailnesia.com'
];
const GS_PERSONAL_DOMAINS = [
  'naver.com', 'gmail.com', 'daum.net', 'kakao.com', 'hanmail.net',
  'nate.com', 'icloud.com', 'outlook.com', 'hotmail.com'
];
const GS_COMPETITOR_KEYWORDS = [
  'insurtech', 'fintech', 'bomapp', 'banksalad', 'lemonclip', 'signalplanner',
  'goodrich', 'richnco', 'kakaopay', 'finda', 'crawler', 'scraper',
  'software', 'labs', 'analytics', 'qa-test', 'dev-test'
];

function gsMatchDomain(domain, list) {
  return list.some(function (d) { return domain === d || domain.endsWith('.' + d); });
}

function checkTrialQuotaServer(state, opts) {
  const s = isObj(state) ? state : {};
  const o = isObj(opts) ? opts : {};
  const status = String(s.verificationStatus || 'unverified');
  const used = Math.max(0, Number(s.analysisCount !== undefined ? s.analysisCount : (s.customerCount || 0)) || 0);
  if (status === 'verified_planner' || status === 'verified') {
    return { allowed: true, tier: 'verified_planner', unlimited: true, remaining: Infinity, used: used, limit: Infinity, reason: 'ok' };
  }
  if (status === 'blocked' || status === 'disposable_blocked') {
    return { allowed: false, tier: 'blocked', unlimited: false, remaining: 0, used: used, limit: 0, reason: 'blocked_account' };
  }
  const rawLimit = Number(o.limit !== undefined ? o.limit : (s.trialLimit !== undefined ? s.trialLimit : GS_TRIAL_LIMIT));
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : GS_TRIAL_LIMIT;
  const remaining = Math.max(0, limit - used);
  const allowed = o.nextCount !== undefined ? (Number(o.nextCount) <= limit) : (used < limit);
  return { allowed: allowed, tier: 'trial', unlimited: false, remaining: remaining, used: used, limit: limit, reason: allowed ? 'within_trial_quota' : 'trial_quota_exceeded' };
}

function canExportBulkServer(state, format) {
  const s = isObj(state) ? state : {};
  const normFormat = String(format || 'json').trim().toLowerCase();
  const status = String(s.verificationStatus || 'unverified');
  if (status === 'verified_planner' || status === 'verified') {
    return { allowed: true, reason: 'verified_planner', format: normFormat };
  }
  return { allowed: false, reason: 'verification_required', requiredStatus: 'verified_planner', format: normFormat };
}

function classifySignupRiskServer(input) {
  const inp = typeof input === 'string' ? { email: input } : (isObj(input) ? input : {});
  const email = String(inp.email || '').trim().toLowerCase();
  const m = email.match(/^[a-z0-9._%+-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/);
  if (!m) return { action: 'block', risk: 'high', reason: 'invalid_email', domain: '' };
  const domain = m[1];
  if (gsMatchDomain(domain, GS_DISPOSABLE_DOMAINS)) {
    return { action: 'block', risk: 'high', reason: 'disposable_email', domain: domain };
  }
  const gaList = Array.isArray(inp.verifiedGaDomains)
    ? inp.verifiedGaDomains.map(function (d) { return String(d || '').trim().toLowerCase(); }).filter(Boolean)
    : [];
  if (inp.isVerifiedGa === true || (gaList.length > 0 && gsMatchDomain(domain, gaList))) {
    return { action: 'allow', risk: 'low', reason: 'verified_ga_domain', domain: domain };
  }
  const fpCount = Math.max(0, Number(inp.recentTrialCount !== undefined ? inp.recentTrialCount : (inp.fingerprintCount || 0)) || 0);
  const fpThreshold = Math.max(2, Number(inp.fingerprintThreshold || 3) || 3);
  if (fpCount >= fpThreshold) {
    return { action: 'manual_review', risk: 'medium', reason: 'repeated_trial_fingerprint', domain: domain };
  }
  if (gsMatchDomain(domain, GS_PERSONAL_DOMAINS)) {
    return { action: 'allow', risk: 'low', reason: 'personal_email', domain: domain };
  }
  const hasComp = GS_COMPETITOR_KEYWORDS.some(function (kw) { return domain.indexOf(kw) !== -1; });
  if (hasComp || /\.(io|dev|ai)$/.test(domain)) {
    return { action: 'manual_review', risk: 'medium', reason: 'suspicious_competitor_domain', domain: domain };
  }
  return { action: 'allow', risk: 'low', reason: 'standard_domain', domain: domain };
}

function isValidPlannerRegNoServer(regNo) {
  const raw = String(regNo == null ? '' : regNo).trim();
  if (!raw || !/^[0-9\-\s]+$/.test(raw)) return false;
  const digits = raw.replace(/[\-\s]/g, '');
  if (digits.length < 10 || digits.length > 14) return false;
  if (/^(\d)\1+$/.test(digits)) return false;
  if ('012345678901234'.indexOf(digits) !== -1 || '987654321098765'.indexOf(digits) !== -1) return false;
  return true;
}

function handleCheckTrialGuard(body) {
  const tc = isObj(body.trialContext) ? body.trialContext : {};
  const quota = checkTrialQuotaServer(tc);
  const bulkExport = canExportBulkServer(tc, tc.exportFormat || 'json');
  const signupRisk = tc.email ? classifySignupRiskServer(tc) : { action: 'allow', risk: 'low', reason: 'not_provided', domain: '' };
  const regNoValid = tc.regNo ? isValidPlannerRegNoServer(tc.regNo) : false;
  return { ok: true, quota: quota, bulkExport: bulkExport, signupRisk: signupRisk, regNoValid: regNoValid };
}
