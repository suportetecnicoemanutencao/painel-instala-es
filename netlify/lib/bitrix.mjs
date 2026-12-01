// Bitrix24 via webhook de entrada (REST).
import { detectarInstalacao } from './detect.mjs';

const base = () => (process.env.BITRIX_WEBHOOK_URL || '').replace(/\/?$/, '/');

export async function call(method, params = {}) {
  if (!process.env.BITRIX_WEBHOOK_URL) throw new Error('BITRIX_WEBHOOK_URL não configurado');
  const r = await fetch(base() + method + '.json', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params)
  });
  const j = await r.json().catch(() => ({}));
  if (j.error) throw new Error(`Bitrix ${method}: ${j.error_description || j.error}`);
  return j;
}

async function listAll(method, params = {}, maxPaginas = 10) {
  let out = [], start = 0;
  for (let i = 0; i < maxPaginas; i++) {
    const j = await call(method, { ...params, start });
    out = out.concat(j.result || []);
    if (j.next === undefined) break;
    start = j.next;
  }
  return out;
}

// ---- etapas (cache enquanto a function estiver "quente") ----
let cacheEtapas = null, cacheEm = 0;
async function etapas() {
  if (cacheEtapas && Date.now() - cacheEm < 3600e3) return cacheEtapas;
  const st = await listAll('crm.status.list', { order: { SORT: 'ASC' } });
  cacheEtapas = {};
  st.filter(s => String(s.ENTITY_ID).startsWith('DEAL_STAGE')).forEach(s => (cacheEtapas[s.STATUS_ID] = s.NAME));
  cacheEm = Date.now();
  return cacheEtapas;
}
export async function idsEtapaGatilho() {
  if (process.env.TRIGGER_STAGE_ID) return process.env.TRIGGER_STAGE_ID.split(';').map(s => s.trim()).filter(Boolean);
  const nomes = (process.env.TRIGGER_STAGE_NAME || 'Pedido De Venda Enviado').split(';').map(n => n.trim().toLowerCase());
  const e = await etapas();
  return Object.keys(e).filter(id => nomes.includes(String(e[id]).trim().toLowerCase()));
}

export async function lerNegocio(id) {
  const deal = (await call('crm.deal.get', { id })).result;
  const [comentarios, contato, empresa, usuario, e] = await Promise.all([
    listAll('crm.timeline.comment.list', { filter: { ENTITY_ID: id, ENTITY_TYPE: 'deal' }, select: ['ID', 'CREATED', 'COMMENT'] }, 3).catch(() => []),
    Number(deal.CONTACT_ID) ? call('crm.contact.get', { id: deal.CONTACT_ID }).then(r => r.result).catch(() => ({})) : {},
    Number(deal.COMPANY_ID) ? call('crm.company.get', { id: deal.COMPANY_ID }).then(r => r.result).catch(() => ({})) : {},
    deal.ASSIGNED_BY_ID ? call('user.get', { ID: deal.ASSIGNED_BY_ID }).then(r => r.result?.[0]).catch(() => null) : null,
    etapas().catch(() => ({}))
  ]);
  const responsavel = usuario ? `${usuario.NAME || ''} ${usuario.LAST_NAME || ''}`.trim() : '';
  return { deal, comentarios, contato: contato || {}, empresa: empresa || {}, responsavel, etapaNome: e[deal.STAGE_ID] || deal.STAGE_ID };
}

// Comentário mais recente que tenha instalação (também olha o campo Comentário do negócio)
export function acharInstalacao(neg) {
  const fontes = [...neg.comentarios].sort((a, b) => new Date(b.CREATED) - new Date(a.CREATED)).map(c => ({ texto: c.COMMENT, em: c.CREATED }));
  if (neg.deal.COMMENTS) fontes.push({ texto: neg.deal.COMMENTS, em: neg.deal.DATE_CREATE });
  for (const f of fontes) {
    const d = detectarInstalacao(f.texto);
    if (d) return { ...d, comentarioEm: f.em };
  }
  return null;
}

export function montarRegistro(neg, det) {
  const d = neg.deal, c = neg.contato, emp = neg.empresa;
  const nomeContato = [c.NAME, c.LAST_NAME].filter(Boolean).join(' ');
  return {
    dealId: String(d.ID),
    titulo: d.TITLE,
    pedido: (String(d.TITLE).match(/pedido\s*(\d+)/i) || [])[1] || String(d.ID),
    cliente: emp.TITLE || nomeContato || d.TITLE,
    contato: nomeContato,
    telefone: (c.PHONE || emp.PHONE || [])[0]?.VALUE || '',
    email: (c.EMAIL || emp.EMAIL || [])[0]?.VALUE || '',
    endereco: [c.ADDRESS || emp.ADDRESS, c.ADDRESS_CITY || emp.ADDRESS_CITY, c.ADDRESS_PROVINCE || emp.ADDRESS_PROVINCE].filter(Boolean).join(' - '),
    responsavel: neg.responsavel,
    etapa: neg.etapaNome,
    ...det
  };
}

export async function comentar(dealId, texto) {
  if (process.env.BITRIX_COMENTAR === '0') return;
  return call('crm.timeline.comment.add', { fields: { ENTITY_ID: Number(dealId), ENTITY_TYPE: 'deal', COMMENT: texto } });
}
export async function moverEtapa(dealId, stageId) {
  if (!stageId) return;
  return call('crm.deal.update', { id: dealId, fields: { STAGE_ID: stageId } });
}
export async function negociosNaEtapa(ids) {
  if (!ids.length) return [];
  return listAll('crm.deal.list', { filter: { STAGE_ID: ids }, select: ['ID'], order: { ID: 'DESC' } }, 4);
}
