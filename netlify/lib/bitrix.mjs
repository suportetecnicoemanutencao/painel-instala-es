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
// ---- funis (categorias) ----
let cacheCat = null;
async function categorias() {
  if (cacheCat) return cacheCat;
  const r = await call('crm.category.list', { entityTypeId: 2 }).catch(() => ({}));
  cacheCat = { 0: 'Geral' };
  (r.result?.categories || []).forEach(c => (cacheCat[c.id] = c.name));
  return cacheCat;
}

export function tipoPedido(titulo, categoria) {
  if (/alug|loca[çc]/i.test(titulo)) return 'Aluguel';
  if (/venda/i.test(titulo)) return 'Venda';
  if (/alug|loca[çc]/i.test(categoria)) return 'Aluguel';
  if (/venda/i.test(categoria)) return 'Venda';
  return categoria || 'Outro';
}

// Funis aceitos (IDs separados por ;). Vazio = todos.
export const funisPermitidos = () => (process.env.FUNIS_IDS || '').split(';').map(s => s.trim()).filter(Boolean);

export async function lerNegocio(id) {
  const deal = (await call('crm.deal.get', { id })).result;
  const [comentarios, contato, empresa, usuario, e, cats] = await Promise.all([
    listAll('crm.timeline.comment.list', { filter: { ENTITY_ID: id, ENTITY_TYPE: 'deal' }, select: ['ID', 'CREATED', 'COMMENT'] }, 3).catch(() => []),
    Number(deal.CONTACT_ID) ? call('crm.contact.get', { id: deal.CONTACT_ID }).then(r => r.result).catch(() => ({})) : {},
    Number(deal.COMPANY_ID) ? call('crm.company.get', { id: deal.COMPANY_ID }).then(r => r.result).catch(() => ({})) : {},
    deal.ASSIGNED_BY_ID ? call('user.get', { ID: deal.ASSIGNED_BY_ID }).then(r => r.result?.[0]).catch(() => null) : null,
    etapas().catch(() => ({})),
    categorias()
  ]);
  const responsavel = usuario ? `${usuario.NAME || ''} ${usuario.LAST_NAME || ''}`.trim() : '';
  return { deal, comentarios, contato: contato || {}, empresa: empresa || {}, responsavel, etapaNome: e[deal.STAGE_ID] || deal.STAGE_ID, funil: cats[deal.CATEGORY_ID] || '' };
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
    funil: neg.funil,
    tipo: tipoPedido(d.TITLE, neg.funil),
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
// Negócio dono de um comentário da timeline (evento ONCRMTIMELINECOMMENTADD)
export async function dealDoComentario(commentId) {
  const c = (await call('crm.timeline.comment.get', { id: commentId })).result || {};
  return String(c.ENTITY_TYPE).toLowerCase() === 'deal' ? String(c.ENTITY_ID) : null;
}

// Negócios modificados desde "desde" (ISO), criados a partir de "criadosDesde", fora dos perdidos
export async function negociosRecentes(desde, criadosDesde) {
  const filter = { '>DATE_MODIFY': desde, '!STAGE_SEMANTIC_ID': 'F' };
  if (criadosDesde) filter['>=DATE_CREATE'] = criadosDesde;
  const funis = funisPermitidos();
  if (funis.length) filter.CATEGORY_ID = funis;
  return listAll('crm.deal.list', { filter, select: ['ID', 'TITLE', 'COMMENTS'], order: { ID: 'DESC' } }, 20);
}

// Comentários de vários negócios de uma vez (batch de até 50)
export async function comentariosEmLote(ids) {
  const out = {};
  for (let i = 0; i < ids.length; i += 50) {
    const cmd = {};
    ids.slice(i, i + 50).forEach(id => {
      cmd['d' + id] = `crm.timeline.comment.list?filter[ENTITY_ID]=${id}&filter[ENTITY_TYPE]=deal&select[]=COMMENT&select[]=CREATED`;
    });
    const r = await call('batch', { halt: 0, cmd });
    const res = r.result?.result || {};
    for (const k in res) out[k.slice(1)] = res[k] || [];
  }
  return out;
}
