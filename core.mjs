export const COLLECTIONS = Object.freeze(['devices','backups','network','notes']);
export const MAX_BACKUP_BYTES = 2*1024*1024;
const LIMITS = Object.freeze({devices:500,backups:500,network:500,notes:500,total:1000,string:4000});
const FIELDS = Object.freeze({
  devices:['id','name','type','make','location','os','purchase','details','updatedAt'],
  backups:['id','name','device','method','frequency','nextDue','details','updatedAt'],
  network:['id','name','type','location','model','connected','details','updatedAt'],
  notes:['id','name','device','date','symptom','steps','updatedAt']
});
const fail = (code, message=code) => Object.assign(new Error(message),{code});
export const emptyRecords = () => Object.fromEntries(COLLECTIONS.map(name=>[name,[]]));
const validDate = value => value === '' || (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0,10) === value);
const validTimestamp = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value));
function validateRecord(kind, record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw fail('INVALID_RECORD');
  const allowed = FIELDS[kind];
  if (Object.keys(record).some(key=>!allowed.includes(key))) throw fail('INVALID_RECORD');
  if (typeof record.id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(record.id)) throw fail('INVALID_RECORD');
  if (typeof record.name !== 'string' || !record.name.trim() || record.name.length>120) throw fail('INVALID_RECORD');
  for (const key of allowed) {
    if (key==='id' || key==='updatedAt') continue;
    const value = record[key];
    if (typeof value !== 'string' || value.length>LIMITS.string) throw fail('INVALID_RECORD');
  }
  if (!validTimestamp(record.updatedAt)) throw fail('INVALID_RECORD');
  const choices={devices:{type:['Computer','Phone / tablet','Printer','Router / network','Smart TV / streaming','Other']},backups:{method:['External drive','Cloud service','Another computer / NAS','Other'],frequency:['Daily','Weekly','Monthly','Before major changes','Other']},network:{type:['Router','Modem','Mesh node / access point','Switch','Printer','Other']}};
  for (const [key,allowedValues] of Object.entries(choices[kind]||{})) if (!allowedValues.includes(record[key])) throw fail('INVALID_RECORD');
  if (kind==='devices' && !validDate(record.purchase)) throw fail('INVALID_RECORD');
  if (kind==='backups' && !validDate(record.nextDue)) throw fail('INVALID_RECORD');
  if (kind==='notes' && !validDate(record.date)) throw fail('INVALID_RECORD');
  return Object.fromEntries(allowed.map(key=>[key,record[key]]));
}
export function validateRecords(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length!==COLLECTIONS.length || COLLECTIONS.some(key=>!Array.isArray(input[key]))) throw fail('INVALID_RECORDS');
  const total = COLLECTIONS.reduce((sum,key)=>sum+input[key].length,0);
  if (total>LIMITS.total || COLLECTIONS.some(key=>input[key].length>LIMITS[key])) throw fail('INVALID_RECORDS');
  const ids = new Set();
  const result = emptyRecords();
  for (const key of COLLECTIONS) for (const record of input[key]) {
    const clean = validateRecord(key,record);
    if (ids.has(clean.id)) throw fail('DUPLICATE_ID');
    ids.add(clean.id);
    result[key].push(clean);
  }
  return result;
}
const byteLength = text => new TextEncoder().encode(text).byteLength;
const backupText = (records, exportedAt) => JSON.stringify({product:'Macetopia Home Tech Companion',version:1,exportedAt,records},null,2);
export const backupSize = records => byteLength(backupText(validateRecords(records),'2000-01-01T00:00:00.000Z'));
export function parseBackupJson(text, fileBytes) {
  if (fileBytes>MAX_BACKUP_BYTES || byteLength(text)>MAX_BACKUP_BYTES) throw fail('IMPORT_TOO_LARGE');
  let payload;
  try { payload=JSON.parse(text); } catch { throw fail('INVALID_JSON'); }
  if (!payload || typeof payload!=='object' || Array.isArray(payload) || payload.product!=='Macetopia Home Tech Companion' || payload.version!==1 || !validTimestamp(payload.exportedAt)) throw fail('INVALID_BACKUP');
  let records;
  try { records=validateRecords(payload.records); } catch { throw fail('INVALID_BACKUP'); }
  if (backupSize(records)>MAX_BACKUP_BYTES) throw fail('IMPORT_TOO_LARGE');
  return records;
}
export function serializeBackup(records, exportedAt = new Date().toISOString()) {
  const text=backupText(validateRecords(records),exportedAt);
  if (byteLength(text)>MAX_BACKUP_BYTES) throw fail('BACKUP_LIMIT');
  return text;
}
export function readRaw(storage,key) {
  try { return storage.getItem(key); } catch { throw fail('STORAGE_READ_FAILED'); }
}
export function recordsFromRaw(raw) {
  if (raw===null) return emptyRecords();
  try { return validateRecords(JSON.parse(raw)); } catch { throw fail('STORAGE_READ_INVALID'); }
}
export function loadRecords(storage,key) { return recordsFromRaw(readRaw(storage,key)); }
// Caller must hold the same origin-wide exclusive Web Lock during this synchronous
// compare-and-write. The raw snapshot also detects sequential writes by older clients.
// Non-cooperating older pages cannot be made atomic by localStorage.
export function saveRecords(storage,key,records,{expectedRaw,recoverInvalid=false}={}) {
  const valid=validateRecords(records);
  const current=readRaw(storage,key);
  if (current!==expectedRaw) throw fail('STORAGE_CONFLICT');
  let previous;
  try { previous=recordsFromRaw(current); } catch(error) {
    if (!(recoverInvalid && error.code==='STORAGE_READ_INVALID')) throw error;
  }
  const nextSize=backupSize(valid);
  if (nextSize>MAX_BACKUP_BYTES && (recoverInvalid || !previous || nextSize>=backupSize(previous))) throw fail('BACKUP_LIMIT');
  const nextRaw=JSON.stringify(valid);
  try { storage.setItem(key,nextRaw); } catch { throw fail('STORAGE_WRITE_FAILED'); }
  return {raw:nextRaw,oversized:nextSize>MAX_BACKUP_BYTES};
}
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g,character=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
}
export function formatDate(value) {
  if (!validDate(value) || value==='') return '';
  return new Intl.DateTimeFormat(undefined,{year:'numeric',month:'short',day:'numeric',timeZone:'UTC'}).format(new Date(value+'T00:00:00Z'));
}
