// Acesso ao Supabase (service role). DB_MEMORY=1 usa memória (apenas para testes locais).
import { createClient } from '@supabase/supabase-js';
import { normOS } from './infraspeak.mjs';

let _sb;
export const sb = () => _sb ||= createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});
const MEM = process.env.DB_MEMORY === '1' ? (globalThis.__mem ||= { inst: new Map(), logs: [], ver: new Map() }) : null;

const toRow = (inst) => ({
  deal_id: String(inst.dealId), status: inst.status,
  os_numero: inst.os?.numero ? normOS(inst.os.numero) : null,
  criado_em: inst.criadoEm, atualizado_em: new Date().toISOString(), dados: inst
});
const ok = ({ data, error }) => { if (error) throw new Error('Supabase: ' + error.message); return data; };

export async function obter(dealId) {
  if (MEM) return MEM.inst.get(String(dealId)) || null;
  const r = ok(await sb().from('instalacoes').select('dados').eq('deal_id', String(dealId)).maybeSingle());
  return r?.dados || null;
}

// Insere só se não existir. Retorna true se criou.
export async function criar(inst) {
  if (MEM) { if (MEM.inst.has(inst.dealId)) return false; MEM.inst.set(inst.dealId, inst); return true; }
  const r = ok(await sb().from('instalacoes').upsert(toRow(inst), { onConflict: 'deal_id', ignoreDuplicates: true }).select('deal_id'));
  return r.length > 0;
}

export async function salvar(inst) {
  if (MEM) { MEM.inst.set(inst.dealId, inst); return; }
  ok(await sb().from('instalacoes').update(toRow(inst)).eq('deal_id', String(inst.dealId)));
}

export async function porOS(nums) {
  const alvo = [...new Set(nums.map(normOS).filter(Boolean))];
  if (!alvo.length) return [];
  if (MEM) return [...MEM.inst.values()].filter(i => i.os?.numero && alvo.includes(normOS(i.os.numero)));
  return ok(await sb().from('instalacoes').select('dados').in('os_numero', alvo)).map(r => r.dados);
}

export async function abertasComOS() {
  if (MEM) return [...MEM.inst.values()].filter(i => i.os?.numero && !['finalizado', 'cancelado'].includes(i.status));
  return ok(await sb().from('instalacoes').select('dados').not('os_numero', 'is', null).not('status', 'in', '(finalizado,cancelado)')).map(r => r.dados);
}

export async function existentes(ids) {
  ids = ids.map(String);
  if (MEM) return new Set(ids.filter(i => MEM.inst.has(i)));
  const out = new Set();
  for (let i = 0; i < ids.length; i += 200)
    ok(await sb().from('instalacoes').select('deal_id').in('deal_id', ids.slice(i, i + 200))).forEach(r => out.add(r.deal_id));
  return out;
}

export async function verificados(ids) {
  ids = ids.map(String);
  if (MEM) return new Map(ids.filter(i => MEM.ver.has(i)).map(i => [i, MEM.ver.get(i)]));
  const out = new Map();
  for (let i = 0; i < ids.length; i += 200)
    ok(await sb().from('negocios_verificados').select('deal_id,verificado_em').in('deal_id', ids.slice(i, i + 200)))
      .forEach(r => out.set(r.deal_id, r.verificado_em));
  return out;
}
export async function marcarVerificado(dealId, motivo) {
  if (MEM) { MEM.ver.set(String(dealId), new Date().toISOString()); return; }
  ok(await sb().from('negocios_verificados').upsert({ deal_id: String(dealId), motivo, verificado_em: new Date().toISOString() }));
}

export async function log(tipo, msg) {
  console.log(`[${tipo}] ${msg}`);
  try {
    if (MEM) { MEM.logs.unshift({ em: new Date().toISOString(), tipo, msg }); return; }
    await sb().from('logs').insert({ tipo, msg: String(msg).slice(0, 1000) });
  } catch { /* log nunca derruba o fluxo */ }
}
export async function logs(n = 100) {
  if (MEM) return MEM.logs.slice(0, n);
  return ok(await sb().from('logs').select('em,tipo,msg').order('id', { ascending: false }).limit(n));
}
