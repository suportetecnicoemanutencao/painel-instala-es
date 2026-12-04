// Infraspeak: webhook (FAILURE_*) + consulta opcional pela API v3.
import crypto from 'node:crypto';

const estadosFinal = () => (process.env.INFRASPEAK_ESTADOS_FINAL || 'CLOSED;COMPLETED;COMPLETED_CONFIRMED;CONCLUDED')
  .split(';').map(s => s.trim().toUpperCase()).filter(Boolean);
const EVENTOS_FINAL = ['FAILURE_CLOSED', 'FAILURE_COMPLETED_CONFIRMED', 'SCHEDULED_WORK_COMPLETED', 'SCHEDULED_WORK_COMPLETED_CONFIRMED'];

export const normOS = (v) => String(v ?? '').replace(/[^\dA-Za-z-]/g, '');

// HMAC-SHA256 do corpo cru no header X-Hook-Secret (aceita hex ou base64)
export function assinaturaValida(raw, header) {
  const secret = process.env.INFRASPEAK_WEBHOOK_SECRET;
  if (!secret) return true;
  if (!header) return false;
  const dig = crypto.createHmac('sha256', secret).update(raw).digest();
  const recebido = String(header).replace(/^sha256=/i, '').trim();
  return [dig.toString('hex'), dig.toString('base64')].some(c =>
    c.length === recebido.length && crypto.timingSafeEqual(Buffer.from(c), Buffer.from(recebido)));
}

// Payload: { data: { type, id, attributes: { failure_id, local_id, state, ... } } }; evento no header X-Is-Topic
export function lerPayload(body, topic) {
  const d = body?.data || body || {};
  const a = d.attributes || {};
  const ids = [d.id, a.failure_id, a.scheduled_work_id, a.local_id, a.code, a.number].filter(v => v !== undefined && v !== null && v !== '').map(String);
  const estado = String(a.state || a.status || '').toUpperCase();
  const evento = String(topic || body?.event || '').toUpperCase();
  return {
    ids, estado, evento,
    finalizado: EVENTOS_FINAL.includes(evento) || estadosFinal().includes(estado),
    iniciado: evento === 'FAILURE_STARTED' || ['IN_PROGRESS', 'STARTED', 'ONGOING'].includes(estado)
  };
}

// Token limpo: remove espaços, quebras de linha, aspas e "Bearer " colado por engano
const tokenLimpo = () => String(process.env.INFRASPEAK_TOKEN || '').trim().replace(/^["']|["']$/g, '').replace(/^Bearer\s+/i, '').replace(/\s+/g, '');

export async function consultarOS(numero) {
  const tk = tokenLimpo();
  if (!tk) throw new Error('INFRASPEAK_TOKEN não configurado — a confirmação chega pelo webhook');
  const base = (process.env.INFRASPEAK_API_URL || 'https://api.infraspeak.com/v3').trim().replace(/\/$/, '');
  const r = await fetch(`${base}/failures/${encodeURIComponent(numero)}`, {
    headers: { Authorization: `Bearer ${tk}`, Accept: 'application/json' }
  });
  if (!r.ok) {
    const det = await r.text().catch(() => '');
    const msg = (() => { try { const j = JSON.parse(det); return j.message || j.error || j.errors?.[0]?.detail || j.errors?.[0]?.title || ''; } catch { return det.slice(0, 120); } })();
    if (r.status === 401) throw new Error(`Infraspeak recusou o token (401)${msg ? ': ' + msg : ''} — confira se INFRASPEAK_TOKEN é o token de PRODUÇÃO da API (não o secret do webhook) e faça novo deploy`);
    if (r.status === 404) throw new Error(`O.S. ${numero} não encontrada na API do Infraspeak (404)`);
    throw new Error(`Infraspeak respondeu ${r.status} para a O.S. ${numero}${msg ? ': ' + msg : ''}`);
  }
  const info = lerPayload(await r.json(), '');
  info.ids = [String(numero)];
  return info;
}
