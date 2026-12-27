import { COLLECTIONS, emptyRecords, escapeHtml, formatDate, parseBackupJson, readRaw, recordsFromRaw, saveRecords, validateRecords, serializeBackup, backupSize, MAX_BACKUP_BYTES } from './core.mjs';

const STORAGE_KEY = 'macetopia-home-tech-companion-v0.2';
const definitions = {
  devices: {label:'Device',icon:'▣',fields:[['name','Device name','text',true],['type','Type','select',true,['Computer','Phone / tablet','Printer','Router / network','Smart TV / streaming','Other']],['make','Make / model','text'],['location','Location','text'],['os','Operating system','text'],['purchase','Purchase date','date'],['details','Details','textarea']]},
  backups: {label:'Backup plan',icon:'↻',fields:[['name','Plan name','text',true],['device','Device or data','text',true],['method','Backup method','select',true,['External drive','Cloud service','Another computer / NAS','Other']],['frequency','How often','select',true,['Daily','Weekly','Monthly','Before major changes','Other']],['nextDue','Next due','date'],['details','Notes','textarea']]},
  network: {label:'Network item',icon:'◉',fields:[['name','Name','text',true],['type','Type','select',true,['Router','Modem','Mesh node / access point','Switch','Printer','Other']],['location','Location','text'],['model','Make / model','text'],['connected','Connected devices / area','text'],['details','Notes','textarea']]},
  notes: {label:'Troubleshooting note',icon:'▤',fields:[['name','Short title','text',true],['device','Device','text'],['date','Date','date'],['symptom','What happened','textarea',true],['steps','What you tried / result','textarea']]}
};

const main = document.querySelector('#main');
const modal = document.querySelector('#modal');
const form = document.querySelector('#recordform');
const fields = document.querySelector('#formfields');
const toastNode = document.querySelector('#toast');
const importInput = document.querySelector('#importfile');
let view = 'overview';
let editing = null;
let formKind = null;
let restoreFocus = null;
let storageIssue = '';
let initialReadFailed = false;
let data = emptyRecords();
let snapshot;
let saving = false;
let conflict = false;
const LOCK_KEY = STORAGE_KEY + '-exclusive-write';

try {
  snapshot = readRaw(localStorage, STORAGE_KEY);
  data = recordsFromRaw(snapshot);
} catch (error) {
  initialReadFailed = true;
  storageIssue = error?.code === 'STORAGE_READ_INVALID'
    ? 'Saved browser data could not be read. Your existing data was left untouched. Import a valid backup to recover.'
    : 'Browser storage is unavailable. No changes will be reported as saved.';
}

function toast(message, kind = 'info') {
  toastNode.textContent = message;
  toastNode.dataset.kind = kind;
  toastNode.classList.add('show');
  window.clearTimeout(toastNode._timer);
  toastNode._timer = window.setTimeout(() => toastNode.classList.remove('show'), 3200);
}

async function commitRecords(candidate, successMessage = 'Saved on this device', recoverInvalid = false) {
  if (saving) return false;
  if (snapshot === undefined || (initialReadFailed && !recoverInvalid)) { toast('Existing records could not be loaded. Reload or import a verified backup before making changes.','error'); return false; }
  saving = true;
  try {
    const valid = validateRecords(candidate);
    if (!navigator.locks?.request) throw Object.assign(new Error('Lock unavailable'),{code:'LOCK_UNAVAILABLE'});
    const expectedRaw = snapshot;
    const result = await navigator.locks.request(LOCK_KEY,{mode:'exclusive'},()=>saveRecords(localStorage, STORAGE_KEY, valid, {expectedRaw,recoverInvalid}));
    snapshot = result.raw;
    data = valid;
    initialReadFailed = false;
    conflict = false;
    storageIssue = result.oversized ? 'Legacy records are above the backup limit. This reduction was saved. Continue reducing records to enable export.' : '';
    render();
    toast(result.oversized ? 'Reduction saved. Keep reducing to enable export.' : successMessage);
    return true;
  } catch (error) {
    const reason = ({
      STORAGE_CONFLICT:'Records changed in another tab. Nothing was saved. Reload latest records before retrying.',
      LOCK_UNAVAILABLE:'This browser cannot safely coordinate writes. Use an up-to-date browser; records were not changed.',
      STORAGE_WRITE_FAILED:'Browser storage refused the save. Your current records are unchanged.',
      STORAGE_READ_INVALID:'Existing browser data is unreadable and remains untouched. Import a valid backup to recover.',
      STORAGE_READ_FAILED:'Browser storage could not be read. Your current records are unchanged.',
      BACKUP_LIMIT:'This save would exceed the 2 MiB backup limit. Shorten records or remove unneeded records; nothing was changed.'
    })[error?.code] || 'The record could not be saved. Your current records are unchanged.';
    if (error?.code==='STORAGE_CONFLICT') conflict = true;
    storageIssue = reason;
    render();
    toast(reason, 'error');
    return false;
  } finally { saving = false; }
}

function newId() {
  return globalThis.crypto?.randomUUID?.() || `mhtc-${Date.now()}-${Math.random().toString(36).slice(2,10)}`;
}

function counts() {
  return Object.fromEntries(COLLECTIONS.map(key => [key, data[key].length]));
}

function renderStats() {
  const c = counts();
  const entries = [['Devices',c.devices],['Backup plans',c.backups],['Network items',c.network],['Notes',c.notes]];
  document.querySelector('#stats').innerHTML = entries.map(([label,count]) => `<div class="stat"><b>${count}</b><span>${label}</span></div>`).join('');
}

function itemCard(kind, item) {
  const def = definitions[kind];
  let lines = [];
  if (kind === 'devices') lines = [item.type,item.make,item.os,item.location,item.purchase && `Purchased ${formatDate(item.purchase)}`,item.details];
  if (kind === 'backups') lines = [`For: ${item.device}`,`${item.method} · ${item.frequency}`,item.nextDue && `Next planned: ${formatDate(item.nextDue)}`,item.details];
  if (kind === 'network') lines = [item.type,item.model,item.location,item.connected,item.details];
  if (kind === 'notes') lines = [item.device,item.date && formatDate(item.date),item.symptom,item.steps];
  const detail = lines.filter(Boolean);
  return `<article class="item"><div class="titleline"><div><h3>${def.icon} ${escapeHtml(item.name)}</h3><small>${escapeHtml(detail.slice(0,2).join(' · '))}</small></div><div class="item-actions"><button class="iconbtn" data-edit="${kind}:${escapeHtml(item.id)}">Edit</button><button class="iconbtn" data-delete="${kind}:${escapeHtml(item.id)}" aria-label="Delete ${escapeHtml(item.name)}">Delete</button></div></div>${detail.slice(2).map(line=>`<p>${escapeHtml(line)}</p>`).join('')}</article>`;
}

function sectionHeader(title, subtitle, kind) {
  return `<div class="section-head"><div><h2>${title}</h2><p>${subtitle}</p></div>${kind ? `<div class="actions"><button class="btn primary" data-add="${kind}">＋ Add ${definitions[kind].label.toLowerCase()}</button></div>` : ''}</div>`;
}

function collection(kind) {
  const list = data[kind];
  if (!list.length) return `<div class="empty"><div class="emptyicon">${definitions[kind].icon}</div><h3>No ${definitions[kind].label.toLowerCase()} records yet</h3><p>Add only the information that helps you remember and care for your home technology.</p><button class="btn primary" data-add="${kind}">＋ Add ${definitions[kind].label.toLowerCase()}</button></div>`;
  return `<div class="list">${list.map(item=>itemCard(kind,item)).join('')}</div>`;
}

function overview() {
  const recent = [...data.notes].sort((a,b)=>(b.date||'').localeCompare(a.date||'')).slice(0,3);
  const due = [...data.backups].filter(item=>item.nextDue).sort((a,b)=>a.nextDue.localeCompare(b.nextDue)).slice(0,3);
  return `${sectionHeader('Your home tech','A quick view of the records you keep here.')}
    <div class="cards"><article class="card"><div class="row"><h3>Devices</h3><span class="tag">${data.devices.length} tracked</span></div><p>Keep model, location, and operating system details handy.</p><div class="meta"><button class="btn" data-view="devices">Open device list</button><button class="btn primary" data-add="devices">＋ Add device</button></div></article>
    <article class="card"><div class="row"><h3>Backup plans</h3><span class="tag">${data.backups.length} plans</span></div><p>Record what you plan to back up and when you plan to check it. This app does not verify that a backup ran.</p>${due.length?`<div class="meta">${due.map(item=>`<span class="tag">${escapeHtml(item.name)} · ${formatDate(item.nextDue)}</span>`).join('')}</div>`:''}<div class="meta"><button class="btn" data-view="backups">Open plans</button><button class="btn primary" data-add="backups">＋ Add plan</button></div></article>
    <article class="card"><div class="row"><h3>Home network</h3><span class="tag">${data.network.length} items</span></div><p>Remember router, modem, mesh, printer, and room details without storing Wi-Fi passwords.</p><div class="meta"><button class="btn" data-view="network">Open network list</button><button class="btn primary" data-add="network">＋ Add item</button></div></article>
    <article class="card"><div class="row"><h3>Recent notes</h3><span class="tag">${data.notes.length} saved</span></div>${recent.length?recent.map(item=>`<p><strong>${escapeHtml(item.name)}</strong>${item.date?` · ${formatDate(item.date)}`:''}</p>`).join(''):'<p>Capture a symptom and what you tried, so you do not have to start from memory next time.</p>'}<div class="meta"><button class="btn" data-view="notes">Open notes</button><button class="btn primary" data-add="notes">＋ Add note</button></div></article></div>
    <div class="callout"><strong>Keep it safe.</strong> Do not store passwords, PINs, recovery codes, payment details, or remote-access codes here. Records stay in this browser; they do not sync between devices.</div>`;
}

function render() {
  renderStats();
  document.querySelectorAll('.nav button').forEach(button=>{
    const current = button.dataset.view === view;
    button.classList.toggle('active',current);
    if (current) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  });
  const issue = storageIssue ? `<div class="callout storage-error" role="alert">${escapeHtml(storageIssue)}${conflict?' <button class="btn" id="reload-latest">Reload latest records</button>':''}</div>` : '';
  if (view === 'overview') main.innerHTML = issue + overview();
  else {
    const subtitles = {devices:'A lightweight inventory for your household devices.',backups:'A reminder list, not proof that a backup completed.',network:'Record equipment and coverage notes. Never record Wi-Fi passwords.',notes:'Keep practical troubleshooting history for your own reference.'};
    main.innerHTML = issue + sectionHeader(definitions[view].label+'s',subtitles[view],view) + collection(view);
  }
}

function openForm(kind, id = null, trigger = document.activeElement) {
  const def = definitions[kind];
  formKind = kind;
  editing = id ? {kind,id} : null;
  restoreFocus = trigger;
  const item = id ? data[kind].find(record=>record.id===id) : {};
  document.querySelector('#formtitle').textContent = (id?'Edit ':'Add ') + def.label.toLowerCase();
  fields.innerHTML = def.fields.map(([key,label,type,required,options])=>{
    const fieldId = `field-${kind}-${key}`;
    const fieldClass = type === 'textarea' ? 'field full' : 'field';
    let control;
    if (type === 'textarea') control = `<textarea id="${fieldId}" name="${key}" maxlength="4000" ${required?'required':''}>${escapeHtml(item?.[key]||'')}</textarea>`;
    else if (type === 'select') control = `<select id="${fieldId}" name="${key}" ${required?'required':''}><option value="">Choose…</option>${options.map(option=>`<option value="${escapeHtml(option)}" ${item?.[key]===option?'selected':''}>${escapeHtml(option)}</option>`).join('')}</select>`;
    else control = `<input id="${fieldId}" name="${key}" type="${type}" maxlength="${key==='name'?120:240}" value="${escapeHtml(item?.[key]||'')}" ${required?'required':''}>`;
    return `<div class="${fieldClass}"><label for="${fieldId}">${label}${required?' *':''}</label>${control}</div>`;
  }).join('');
  modal.classList.add('open');
  fields.querySelector('input,select,textarea')?.focus();
}

function closeForm() {
  modal.classList.remove('open');
  editing = null;
  formKind = null;
  if (restoreFocus?.isConnected) restoreFocus.focus();
  else document.querySelector('.nav button[data-view="' + view + '"]')?.focus();
}

function flagConflict() {
  conflict = true;
  storageIssue = 'Records changed in another tab. Reload latest records before saving or exporting.';
  render();
}
window.addEventListener('storage',event=>{
  if (event.storageArea===localStorage && (event.key===STORAGE_KEY || event.key===null)) {
    try { if (readRaw(localStorage,STORAGE_KEY)!==snapshot) flagConflict(); } catch { flagConflict(); }
  }
});
function handleExport() {
  if (initialReadFailed) { toast('Existing data is unreadable. No empty backup was exported. Import a valid backup to recover.','error'); return; }
  try {
    if (readRaw(localStorage,STORAGE_KEY)!==snapshot) { flagConflict(); toast('Reload latest records before exporting. No backup was created.','error'); return; }
    const blob = new Blob([serializeBackup(data)],{type:'application/json'});
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `macetopia-home-tech-backup-${new Date().toISOString().slice(0,10)}.json`;
    anchor.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
    toast('Backup file downloaded');
  } catch (error) {
    toast(error?.code==='BACKUP_LIMIT'?'Records exceed the 2 MiB backup limit. Reduce their size before exporting; nothing was changed.':'Could not create an export. Your records were not changed.','error');
  }
}

document.addEventListener('click', event=>{
  if (event.target.closest('#reload-latest')) { if (!modal.classList.contains('open') || confirm('Discard unsaved form changes and reload latest records?')) location.reload(); return; }
  const target = event.target.closest('[data-view],[data-add],[data-edit],[data-delete]');
  if (!target) { if (event.target === modal) closeForm(); return; }
  if (target.dataset.view) {
    const fromOverviewCard = !target.closest('.nav');
    view = target.dataset.view;
    render();
    // The source card is removed by render(); keep keyboard focus on its destination.
    if (fromOverviewCard) document.querySelector('.nav button[aria-current="page"]')?.focus();
    return;
  }
  if (target.dataset.add) { openForm(target.dataset.add,null,target); return; }
  if (target.dataset.edit) { const [kind,id]=target.dataset.edit.split(':'); openForm(kind,id,target); return; }
  if (target.dataset.delete) {
    const [kind,id]=target.dataset.delete.split(':');
    if (!confirm('Delete this record from this browser?')) return;
    const candidate = JSON.parse(JSON.stringify(data));
    candidate[kind] = candidate[kind].filter(item=>item.id!==id);
    commitRecords(candidate,'Record deleted');
  }
});

form.addEventListener('submit', async event=>{
  event.preventDefault();
  const kind = formKind;
  if (!definitions[kind]) return;
  const values = Object.fromEntries(new FormData(form).entries());
  const id = editing?.id || newId();
  const record = {...values,id,updatedAt:new Date().toISOString()};
  const candidate = JSON.parse(JSON.stringify(data));
  const index = candidate[kind].findIndex(item=>item.id===id);
  if (index < 0) candidate[kind].unshift(record); else candidate[kind][index]=record;
  if (await commitRecords(candidate)) closeForm();
});

document.querySelector('#closemodal').addEventListener('click',closeForm);
document.querySelector('#cancelmodal').addEventListener('click',closeForm);
document.querySelector('#export').addEventListener('click',handleExport);
document.querySelector('#import').addEventListener('click',()=>importInput.click());
importInput.addEventListener('change',async event=>{
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const imported = parseBackupJson(await file.text(),file.size);
    const totals = COLLECTIONS.map(key=>`${key}: ${imported[key].length}`).join(' · ');
    if (confirm(`Import will replace current records in this browser.\n\n${totals}\n\nContinue?`)) await commitRecords(imported,'Backup imported',true);
  } catch (error) {
    const messages = {
      IMPORT_TOO_LARGE:'Backup is too large (maximum 2 MiB). Existing records were not changed.',
      INVALID_JSON:'This file is not valid JSON. Existing records were not changed.',
      INVALID_BACKUP:'This backup does not match the Home Tech Companion format. Existing records were not changed.'
    };
    toast(messages[error?.code] || 'Backup validation failed. Existing records were not changed.','error');
  } finally { importInput.value=''; }
});

document.addEventListener('keydown',event=>{
  if (!modal.classList.contains('open')) return;
  if (event.key==='Escape') { event.preventDefault(); closeForm(); return; }
  if (event.key!=='Tab') return;
  const focusable=[...modal.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled])')];
  if (!focusable.length) return;
  const first=focusable[0],last=focusable[focusable.length-1];
  if (event.shiftKey && document.activeElement===first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement===last) { event.preventDefault(); first.focus(); }
});

if (!initialReadFailed && backupSize(data)>MAX_BACKUP_BYTES) storageIssue = 'Legacy records are above the 2 MiB backup limit. Remove unneeded records or shorten them gradually to enable export.';
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('./sw.js',{scope:'./'}).catch(()=>{});
render();
