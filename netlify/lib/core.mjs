// Regras do painel: entrada de pedidos, status da O.S., finalização.
import * as bitrix from './bitrix.mjs';
import * as infra from './infraspeak.mjs';
import * as db from './db.mjs';

export const agora = () => new Date().toISOString();
export const fmtData = (d) => (d ? d.split('-').reverse().join('/') : '');
export const brl = (v) => 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function hist(inst, por, texto) { (inst.historico ||= []).unshift({ em: agora(), por, texto }); }
const publicUrl = () => (process.env.PUBLIC_URL || process.env.URL || '').replace(/\/$/, '');
export const linkPainel = (id) => `${publicUrl()}/#pedido/${id}`;
const silencioso = (p) => p.catch(e => db.log('erro', e.message));

// Lê o negócio no Bitrix e cria o registro se estiver na etapa gatilho e tiver instalação
export async function processarNegocio(dealId, origem, forcar = false) {
  dealId = String(dealId);
  const existe = await db.obter(dealId);
  const neg = await bitrix.lerNegocio(dealId);
  if (existe) {
    if (existe.etapa !== neg.etapaNome) { existe.etapa = neg.etapaNome; await db.salvar(existe); }
    return { atualizado: true };
  }
  const gatilho = await bitrix.idsEtapaGatilho();
  if (!forcar && !gatilho.includes(neg.deal.STAGE_ID)) return { ignorado: 'fora da etapa' };

  const det = bitrix.acharInstalacao(neg);
  if (!det) { await db.marcarVerificado(dealId, 'sem instalação'); return { ignorado: 'sem instalação no comentário' }; }

  const inst = { ...bitrix.montarRegistro(neg, det), status: 'aguardando', criadoEm: agora(), agendamento: {}, os: {}, historico: [] };
  hist(inst, origem, `Pedido detectado com instalação (${det.valorInstalacao ? brl(det.valorInstalacao) : 'inclusa'})`);
  if (!(await db.criar(inst))) return { atualizado: true }; // outro processo criou antes
  await db.log('bitrix', `Novo pedido com instalação: ${inst.titulo}`);
  await silencioso(bitrix.comentar(dealId,
    `🔧 [b]Instalação incluída[/b] — pedido enviado para o Painel de Instalações para agendamento com o cliente.\nAbrir: ${linkPainel(dealId)}`));
  return { criado: true };
}

// Varredura da etapa gatilho (respeita limite de tempo da function)
export async function sincronizar(origem = 'Varredura', limiteMs = 20000) {
  const t0 = Date.now();
  const ids = await bitrix.idsEtapaGatilho();
  if (!ids.length) { await db.log('erro', 'Etapa gatilho não encontrada no Bitrix — confira TRIGGER_STAGE_NAME'); return { verificados: 0, novos: 0 }; }
  const deals = (await bitrix.negociosNaEtapa(ids)).map(d => String(d.ID));
  const [ja, ver] = await Promise.all([db.existentes(deals), db.verificados(deals)]);
  const pend = deals.filter(id => !ja.has(id) && !(ver.has(id) && Date.now() - new Date(ver.get(id)) < 60 * 60e3));
  let novos = 0, lidos = 0;
  for (const id of pend) {
    if (Date.now() - t0 > limiteMs) break;
    const r = await processarNegocio(id, origem).catch(e => (db.log('erro', `Negócio ${id}: ${e.message}`), {}));
    lidos++; if (r.criado) novos++;
  }
  return { verificados: deals.length, lidos, pendentes: pend.length - lidos, novos };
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
