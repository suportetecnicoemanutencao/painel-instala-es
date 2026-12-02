// Webhook de SAÍDA do Bitrix — eventos: ONCRMDEALADD, ONCRMDEALUPDATE, ONCRMTIMELINECOMMENTADD (x-www-form-urlencoded)
import { processarNegocio, bitrix, db } from '../lib/core.mjs';

export default async (req) => {
  if (req.method !== 'POST') return new Response('ok');
  const p = new URLSearchParams(await req.text());
  const token = p.get('auth[application_token]');
  if (process.env.BITRIX_OUTBOUND_TOKEN && token !== process.env.BITRIX_OUTBOUND_TOKEN) return new Response('token', { status: 403 });
  const evento = String(p.get('event') || '').toUpperCase();
  const id = p.get('data[FIELDS][ID]');
  if (!id) return new Response('ok');
  try {
    let dealId = id;
    if (evento.includes('TIMELINECOMMENT')) dealId = await bitrix.dealDoComentario(id);
    if (dealId) await processarNegocio(dealId, 'Webhook Bitrix');
  } catch (e) { await db.log('erro', `${evento || 'Webhook'} ${id}: ${e.message}`); }
  return new Response('ok');
};

export const config = { path: '/webhook/bitrix' };
