// Regras do painel: entrada de pedidos, status da O.S., finalização.
import * as bitrix from './bitrix.mjs';
import * as infra from './infraspeak.mjs';
import * as db from './db.mjs';
import { detectarInstalacao, rotuloInstalacao } from './detect.mjs';

export const agora = () => new Date().toISOString();
export const fmtData = (d) => (d ? d.split('-').reverse().join('/') : '');
export const brl = (v) => 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function hist(inst, por, texto) { (inst.historico ||= []).unshift({ em: agora(), por, texto }); }
const publicUrl = () => (process.env.PUBLIC_URL || process.env.URL || '').replace(/\/$/, '');
export const linkPainel = (id) => `${publicUrl()}/#pedido/${id}`;
const silencioso = (p) => p.catch(e => db.log('erro', e.message));

// Data mínima de criação dos negócios considerados (evita trazer pedidos antigos)
export const criadosDesde = () => process.env.DATA_INICIO ? new Date(process.env.DATA_INICIO + 'T00:00:00-03:00').toISOString() : null;

// Lê o negócio no Bitrix e cria/atualiza o registro se houver informação de instalação
export async function processarNegocio(dealId, origem, forcar = false) {
  dealId = String(dealId);
  const existe = await db.obter(dealId);
  const neg = await bitrix.lerNegocio(dealId);
  const d = neg.deal;

  if (existe) {
    let mudou = false;
    if (existe.etapa !== neg.etapaNome) { existe.etapa = neg.etapaNome; mudou = true; }
    if (d.STAGE_SEMANTIC_ID === 'F' && !['cancelado', 'finalizado'].includes(existe.status)) {
      existe.status = 'cancelado'; hist(existe, origem, `Negócio perdido/cancelado no Bitrix (${neg.etapaNome})`); mudou = true;
    }
    if (existe.status === 'aguardando') { // atualiza dados da instalação se o comentário mudar
      const det = bitrix.acharInstalacao(neg);
      if (det && (det.tipoInstalacao !== existe.tipoInstalacao || det.valorInstalacao !== existe.valorInstalacao)) {
        Object.assign(existe, det); hist(existe, origem, `Instalação atualizada no Bitrix: ${rotuloInstalacao(det)}`); mudou = true;
      }
    }
    if (mudou) await db.salvar(existe);
    return { atualizado: true };
  }

  if (!forcar) {
    if (d.STAGE_SEMANTIC_ID === 'F') return { ignorado: 'negócio perdido' };
    const funis = bitrix.funisPermitidos();
    if (funis.length && !funis.includes(String(d.CATEGORY_ID))) return { ignorado: 'funil fora da lista' };
    const desde = criadosDesde();
    if (desde && new Date(d.DATE_CREATE) < new Date(desde)) return { ignorado: 'criado antes de DATA_INICIO' };
  }

  const det = bitrix.acharInstalacao(neg);
  if (!det) { await db.marcarVerificado(dealId, 'sem instalação'); return { ignorado: 'sem informação de instalação nos comentários' }; }

  const inst = { ...bitrix.montarRegistro(neg, det), status: 'aguardando', criadoEm: agora(), agendamento: {}, os: {}, historico: [] };
  hist(inst, origem, `Pedido de ${inst.tipo.toLowerCase()} detectado com instalação ${rotuloInstalacao(det)}`);
  if (!(await db.criar(inst))) return { atualizado: true }; // outro processo criou antes
  await db.log('bitrix', `Novo pedido com instalação: ${inst.titulo}`);
  await silencioso(bitrix.comentar(dealId,
    `🔧 [b]Instalação ${rotuloInstalacao(det)}[/b] — pedido enviado para o Painel de Instalações para agendamento com o cliente.\nAbrir: ${linkPainel(dealId)}`));
  return { criado: true };
}

// Varredura: negócios modificados nos últimos "dias"; lê comentários em lote e só abre os que têm instalação
export async function sincronizar(origem = 'Varredura', limiteMs = 20000, dias = 3) {
  const t0 = Date.now();
  const desde = new Date(Date.now() - dias * 864e5).toISOString();
  const deals = await bitrix.negociosRecentes(desde, criadosDesde());
  const ids = deals.map(d => String(d.ID));
  const ja = await db.existentes(ids);
  const novos = deals.filter(d => !ja.has(String(d.ID)));
  const coment = await bitrix.comentariosEmLote(novos.map(d => String(d.ID)));
  const comInstalacao = novos.filter(d =>
    detectarInstalacao(d.COMMENTS) || (coment[String(d.ID)] || []).some(c => detectarInstalacao(c.COMMENT)));
  let criados = 0, lidos = 0;
  for (const d of comInstalacao) {
    if (Date.now() - t0 > limiteMs) break;
    const r = await processarNegocio(d.ID, origem).catch(e => (db.log('erro', `Negócio ${d.ID}: ${e.message}`), {}));
    lidos++; if (r.criado) criados++;
  }
  return { verificados: deals.length, comInstalacao: comInstalacao.length, novos: criados, pendentes: comInstalacao.length - lidos };
}

export async function finalizar(inst, origem, info = {}) {
  inst.status = 'finalizado';
  inst.os ||= {};
  inst.os.finalizadoEm = agora();
  hist(inst, origem, (inst.os.numero ? `O.S. ${inst.os.numero} finalizada pelo técnico` : 'Instalação finalizada') + (info.estado ? ` (${info.estado})` : ''));
  await db.salvar(inst);
  await silencioso(bitrix.comentar(inst.dealId,
    `✅ [b]Instalação finalizada[/b]${inst.os.numero ? ' — O.S. Infraspeak nº ' + inst.os.numero : ''} concluída${inst.agendamento?.tecnico ? ' pelo técnico ' + inst.agendamento.tecnico : ''}.`));
  await silencioso(bitrix.moverEtapa(inst.dealId, process.env.STAGE_ID_AO_FINALIZAR));
}

export async function aplicarStatusOS(info, origem) {
  const lista = await db.porOS(info.ids);
  if (!lista.length) { await db.log('infraspeak', `O.S. ${info.ids.join('/')} não está vinculada a nenhum pedido`); return 0; }
  for (const inst of lista) {
    inst.os.estado = info.estado || inst.os.estado;
    inst.os.ultimoEvento = info.evento || inst.os.ultimoEvento;
    inst.os.verificadoEm = agora();
    if (info.finalizado && inst.status !== 'finalizado') { await finalizar(inst, origem, info); continue; }
    if (info.iniciado && ['aguardando', 'agendado'].includes(inst.status)) {
      inst.status = 'em_execucao'; hist(inst, origem, `Técnico iniciou a O.S. ${inst.os.numero}`);
    }
    await db.salvar(inst);
  }
  return lista.length;
}

export { bitrix, infra, db, silencioso };
